import { AwsClient, AwsV4Signer } from 'aws4fetch';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { config } from '../config.ts';
import type { Queryable } from '../db/index.ts';

/** up: sent by a browser or stranger and not yet checked. blob: usable. raw: a received message as it arrived, checked. in: raw incoming mail not yet checked. q: quarantine. */
export type Area = 'up' | 'blob' | 'raw' | 'in' | 'q';
const KEY = /^(?:(up|blob|raw|in|q)\/)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const areaOf = (key: string): Area => {
  const m = KEY.exec(key);
  if (!m) throw new Error('Invalid storage key');
  return (m[1] ?? 'blob') as Area;
};
export const newKey = (area: Area) => `${area}/${randomUUID()}`;

/** Where file bytes live. Callers decide who may touch a key; nothing here knows about people. */
export interface BlobStore {
  put(area: Area, data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer>;
  /** Null when nothing is stored there. */
  size(key: string): Promise<number | null>;
  remove(key: string): Promise<void>;
  /**
   * Short-lived links that let a browser send a file straight to storage. Absent when files live on this machine's disk.
   * There is no such link for reading: whoever could change the stored bytes could change them after they were checked.
   */
  direct?: {
    upload(key: string, size: number, type: string): Promise<{ url: string; headers: Record<string, string> }>;
  };
}

export function diskStore(root = join(config.dataDir, 'blobs')): BlobStore {
  const path = (key: string) => {
    areaOf(key);
    const id = key.split('/').at(-1)!;
    return join(root, key.includes('/') ? key.split('/')[0]! : '', id.slice(0, 2), id);
  };
  return {
    async put(area, data) {
      const key = newKey(area);
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), data, { mode: 0o600, flush: true });
      return key;
    },
    get: (key) => readFile(path(key)),
    size: (key) => stat(path(key)).then((s) => s.size, (err) => { if (err.code === 'ENOENT') return null; throw err; }),
    remove: (key) => rm(path(key), { force: true }),
  };
}

export const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
export class IntegrityError extends Error {
  constructor() { super('A stored file no longer matches what was checked'); }
}
/**
 * Reads bytes back and proves they are the ones that were checked. The caller must use the returned buffer and never
 * read the key again: only these bytes were proven. A mismatch is read once more first, to rule out a bad transfer.
 */
export async function readChecked(blobs: BlobStore, key: string, expected: string | null | undefined): Promise<Buffer> {
  if (!expected) throw new Error('This file has no recorded hash, so it has to be checked again');
  for (let attempt = 0; attempt < 2; attempt++) {
    const data = await blobs.get(key);
    if (sha256(data) === expected) return data;
  }
  throw new IntegrityError();
}

const UPLOAD_SECONDS = 600;

export function s3Store(s3 = config.s3!): BlobStore {
  const keys = { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey, region: s3.region, service: 's3' };
  const client = new AwsClient({ ...keys, retries: 2 });
  const url = (key: string) => {
    const priv = ['in', 'q'].includes(areaOf(key));
    if (priv && !s3.mailBucket) throw new Error('This process has no access to raw or quarantined mail.');
    return `${s3.endpoint}/${priv ? s3.mailBucket : s3.bucket}/${key}`;
  };
  const call = async (method: string, key: string, init: RequestInit = {}, allowMissing = false) => {
    const res = await client.fetch(url(key), { method, signal: AbortSignal.timeout(60_000), ...init });
    if (!res.ok && !(allowMissing && res.status === 404)) {
      await res.body?.cancel();
      throw new Error(`Storage answered ${res.status} to ${method}`);
    }
    return res;
  };
  const sign = async (method: string, key: string, seconds: number, headers: Record<string, string>) => {
    const target = new URL(url(key));
    target.searchParams.set('X-Amz-Expires', String(seconds));
    return (await new AwsV4Signer({ ...keys, method, url: target.href, headers, signQuery: true, allHeaders: true }).sign()).url.href;
  };
  return {
    async put(area, data) {
      const key = newKey(area);
      // The hash makes storage refuse bytes that were damaged on the way.
      await call('PUT', key, { body: new Uint8Array(data), headers: { 'x-amz-content-sha256': sha256(data) } });
      return key;
    },
    get: async (key) => Buffer.from(await (await call('GET', key)).arrayBuffer()),
    async size(key) {
      const res = await call('HEAD', key, {}, true);
      return res.status === 404 ? null : Number(res.headers.get('content-length'));
    },
    remove: async (key) => { await call('DELETE', key, {}, true); },
    direct: {
      // The length is part of the signature, so the link can't be used for a bigger file than was approved.
      upload: async (key, size, type) => ({ url: await sign('PUT', key, UPLOAD_SECONDS, { 'content-length': String(size), 'content-type': type }), headers: { 'content-type': type } }),
    },
  };
}

/** Files in the database itself: for the personal service, which has few, and only while they are being sent. */
export function databaseStore(db: Queryable): BlobStore {
  return {
    async put(area, data) {
      const key = newKey(area);
      await db.query('insert into stored_files (key, data) values ($1,$2)', [key, data]);
      return key;
    },
    async get(key) {
      const [row] = await db.query('select data from stored_files where key = $1', [key]);
      if (!row) throw new Error('Nothing is stored under that key');
      return Buffer.from(row.data);
    },
    size: async (key) => (await db.query('select length(data) as n from stored_files where key = $1', [key]))[0]?.n ?? null,
    async remove(key) { await db.query('delete from stored_files where key = $1', [key]); },
  };
}

export function openStore(db: Queryable): BlobStore {
  if (config.personal) return databaseStore(db);
  if (config.s3) {
    if (config.processes.some((p) => p !== 'api') && !config.s3.mailBucket) throw new Error('S3_MAIL_BUCKET is required on the mail host.');
    return s3Store();
  }
  if (config.production && config.split) throw new Error('S3_BUCKET is required when the web app and mail host run separately.');
  return diskStore();
}

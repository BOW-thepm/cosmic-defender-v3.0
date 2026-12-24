import { AwsClient, AwsV4Signer } from 'aws4fetch';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { config } from '../config.ts';

/** up: sent by a browser or stranger and not yet checked. blob: usable. in: raw incoming mail. q: quarantine. */
export type Area = 'up' | 'blob' | 'in' | 'q';
const KEY = /^(?:(up|blob|in|q)\/)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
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
  /** Short-lived links a browser can use directly. Absent when files live on this machine's disk. */
  direct?: {
    upload(key: string, size: number, type: string): Promise<{ url: string; headers: Record<string, string> }>;
    download(key: string, disposition: string, type: string): Promise<string>;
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
/** Reads bytes back and proves they are the ones that were checked. Anything recorded before hashes were kept passes. */
export async function readChecked(blobs: BlobStore, key: string, expected: string | null | undefined): Promise<Buffer> {
  const data = await blobs.get(key);
  if (expected && sha256(data) !== expected) throw new Error('A stored file no longer matches what was checked');
  return data;
}

const UPLOAD_SECONDS = 600, DOWNLOAD_SECONDS = 60;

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
  const sign = async (method: string, key: string, seconds: number, query: Record<string, string>, headers: Record<string, string>) => {
    const target = new URL(url(key));
    for (const [k, v] of Object.entries({ 'X-Amz-Expires': String(seconds), ...query })) target.searchParams.set(k, v);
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
      upload: async (key, size, type) => ({ url: await sign('PUT', key, UPLOAD_SECONDS, {}, { 'content-length': String(size), 'content-type': type }), headers: { 'content-type': type } }),
      download: (key, disposition, type) => sign('GET', key, DOWNLOAD_SECONDS, { 'response-content-disposition': disposition, 'response-content-type': type, 'response-cache-control': 'private, no-store' }, {}),
    },
  };
}

export function openStore(): BlobStore {
  if (config.s3) {
    if (config.processes.some((p) => p !== 'api') && !config.s3.mailBucket) throw new Error('S3_MAIL_BUCKET is required on the mail host.');
    return s3Store();
  }
  if (config.production && config.split) throw new Error('S3_BUCKET is required when the web app and mail host run separately.');
  return diskStore();
}

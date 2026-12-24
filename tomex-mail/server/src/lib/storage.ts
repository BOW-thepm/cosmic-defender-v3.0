import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { config } from '../config.ts';
import type { Database } from '../db/index.ts';

/** Where attachment bytes live. Swap in an S3-compatible store by implementing these three methods. */
export interface BlobStore {
  put(data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export function diskStore(root = join(config.dataDir, 'blobs')): BlobStore {
  const path = (key: string) => {
    if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error('Invalid blob key');
    return join(root, key.slice(0, 2), key);
  };
  return {
    async put(data) {
      const key = randomUUID();
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), data, { mode: 0o600 });
      return key;
    },
    get: (key) => readFile(path(key)),
    remove: (key) => rm(path(key), { force: true }),
  };
}

/** Keeps bytes in PostgreSQL. Suits small installations on hosts without a disk; move to object storage as it grows. */
export function databaseStore(db: Database): BlobStore {
  return {
    async put(data) { return (await db.query('insert into blobs (data) values ($1) returning key', [data]))[0]!.key; },
    async get(key) {
      const [row] = await db.query('select data from blobs where key = $1', [key]);
      if (!row) throw new Error('Attachment bytes are missing');
      return Buffer.from(row.data);
    },
    async remove(key) { await db.query('delete from blobs where key = $1', [key]); },
  };
}

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { config } from '../config.ts';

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

/**
 * The API as a single Vercel Function. It only answers requests: sending, receiving, scanning and clean-up
 * all happen on the mail host, which shares nothing with this but the database and object storage.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildApp } from './app.ts';
import { assertReady } from './config.ts';
import { openDatabase } from './db/index.ts';
import { log } from './lib/log.ts';
import { openStore } from './lib/storage.ts';

async function start() {
  assertReady();
  const blobs = openStore();
  const app = await buildApp({ db: await openDatabase(), blobs }, { logger: true });
  await app.ready();
  return app;
}

let app: ReturnType<typeof start> | undefined;
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    (await (app ??= start())).server.emit('request', req, res);
  } catch (err) {
    app = undefined; // try again on the next request
    log('error', 'start_failed', { error: (err as Error).message });
    res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(JSON.stringify({ error: { code: 'starting', message: 'Tomex can’t reach its database right now. Try again in a moment.' } }));
  }
}

/**
 * The API as a single Vercel Function. Vercel has no long-running worker, so queued mail moves when people use Tomex,
 * and a daily scheduled call does the clean-up. It can't listen for SMTP: incoming outside mail needs a separate server.
 */
import { waitUntil } from '@vercel/functions';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildApp } from './app.ts';
import { config } from './config.ts';
import type { Ctx } from './context.ts';
import { openDatabase } from './db/index.ts';
import { hashToken } from './lib/crypto.ts';
import { databaseStore } from './lib/storage.ts';
import { deliverExternal, dispatchDue } from './services/delivery.ts';
import { sweep } from './worker.ts';

const deliver = async (ctx: Ctx) => { await dispatchDue(ctx); await deliverExternal(ctx); };
const quietly = (work: Promise<unknown>) => waitUntil(work.catch((err) => console.error('worker', err)));

async function start() {
  const db = await openDatabase();
  const ctx: Ctx = { db, blobs: databaseStore(db) };
  const app = await buildApp(ctx, { logger: true });
  let lastRun = 0;
  app.addHook('onResponse', async (req, reply) => {
    if (reply.statusCode < 400 && /^\/api\/mail\/drafts\/[^/]+\/send$/.test(req.url)) {
      // Stay up until the undo window has passed, then send.
      quietly(new Promise((r) => setTimeout(r, config.undoSeconds * 1000 + 300)).then(() => deliver(ctx)));
    } else if (Date.now() - lastRun > 5000) {
      lastRun = Date.now();
      quietly(deliver(ctx));
    }
  });
  app.get('/api/cron', async (req, reply) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || hashToken(req.headers.authorization ?? '') !== hashToken(`Bearer ${secret}`)) return reply.status(401).send();
    await deliver(ctx);
    await sweep(ctx);
    return { ok: true };
  });
  await app.ready();
  return app;
}

let app: ReturnType<typeof start> | undefined;
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    (await (app ??= start())).server.emit('request', req, res);
  } catch (err) {
    app = undefined; // try again on the next request
    console.error('Tomex could not start:', (err as Error).message);
    res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(JSON.stringify({ error: { code: 'starting', message: 'Tomex can’t reach its database right now. Try again in a moment.' } }));
  }
}

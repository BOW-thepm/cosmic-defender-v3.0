import { buildApp } from './app.ts';
import { config } from './config.ts';
import { openDatabase } from './db/index.ts';
import { diskStore } from './lib/storage.ts';
import { inboundServer } from './services/inbound.ts';
import { startWorker } from './worker.ts';

const ctx = { db: await openDatabase(), blobs: diskStore() };
const stops: (() => unknown)[] = [];

if (config.processes.includes('api')) {
  const app = await buildApp(ctx, { logger: true });
  await app.listen({ host: config.host, port: config.port });
  stops.push(() => app.close());
  console.info(`Tomex Mail is at ${config.origin}`);
}
if (config.processes.includes('worker')) stops.push(startWorker(ctx));
if (config.processes.includes('smtp') && config.inbound.port) {
  const smtp = inboundServer(ctx);
  smtp.on('error', (err) => console.error('smtp', err.message));
  smtp.listen(config.inbound.port, config.host);
  stops.push(() => new Promise<void>((r) => smtp.close(r)));
  console.info(`Accepting mail on port ${config.inbound.port}`);
}
if (!config.outbound.smtpUrl) console.info('Outside delivery is off: mail to other providers will be held, not sent.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    for (const stop of stops) await stop();
    await ctx.db.close();
    process.exit(0);
  });
}

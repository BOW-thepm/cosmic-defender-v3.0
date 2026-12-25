import { buildApp } from './app.ts';
import { assertReady, config } from './config.ts';
import { openDatabase } from './db/index.ts';
import { certificate, refreshCertificate } from './lib/certificate.ts';
import { fault, log } from './lib/log.ts';
import { openStore } from './lib/storage.ts';
import { inboundServer } from './services/inbound.ts';
import { startSmtpDuties, startWorker } from './worker.ts';

assertReady();
export const db = await openDatabase();
const ctx = { db, blobs: openStore(db) };
const stops: (() => unknown)[] = [];

if (config.processes.includes('api')) {
  const app = await buildApp(ctx, { logger: true });
  await app.listen({ host: config.host, port: config.port });
  stops.push(() => app.close());
  log('info', 'started', { note: `Tomex Mail is at ${config.origin}` });
}
if (config.processes.includes('worker')) stops.push(startWorker(ctx));
if (config.processes.includes('smtp') && config.inbound.port && !config.personal) {
  let cert = certificate();
  const smtp = inboundServer(ctx);
  smtp.on('error', (err) => fault('inbound', err));
  smtp.listen(config.inbound.port, config.host);
  stops.push(() => new Promise<void>((r) => smtp.close(r)), startSmtpDuties(ctx, () => { cert = refreshCertificate(smtp, cert); }));
  log('info', 'started', { note: `Accepting mail on port ${config.inbound.port}` });
}
if (config.processes.includes('worker') && !config.outbound.smtpUrl && !config.personal) log('warn', 'outside_delivery_off', { note: 'Outside delivery is off: mail to other providers will be held, not sent.' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await Promise.all(stops.map((stop) => stop()));
    await ctx.db.close();
    process.exit(0);
  });
}

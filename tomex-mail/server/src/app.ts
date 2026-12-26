import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';
import type { Ctx } from './context.ts';
import { AppError } from './lib/errors.ts';
import { fault } from './lib/log.ts';
import { within } from './lib/ratelimit.ts';
import { accountRoutes } from './routes/account.ts';
import { authRoutes } from './routes/auth.ts';
import { mailboxRoutes } from './routes/mailboxes.ts';
import { mailRoutes } from './routes/mail.ts';
import { mailStatus } from './services/status.ts';

export async function buildApp(ctx: Ctx, opts: { logger?: boolean } = {}) {
  const app = Fastify({
    trustProxy: config.trustProxy, bodyLimit: 3 * 1024 * 1024,
    logger: opts.logger ? { level: 'warn', redact: ['req.headers.cookie', 'req.headers.authorization'] } : false,
  });
  await app.register(cookie);
  await app.register(multipart, { limits: { files: 1, fields: 0 } });
  const storage = config.s3 ? [new URL(config.s3.endpoint).origin] : []; // browsers send files straight to storage, and get them back only through Tomex
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
        // https: is needed so a reader can choose to load images in a message. Message frames block them by default.
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        fontSrc: ["'self'"], connectSrc: ["'self'", ...storage], frameSrc: ["'self'"], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"],
        ...(config.production ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
    strictTransportSecurity: config.production ? { maxAge: 31536000, includeSubDomains: true } : false,
  });

  // A custom header can't be sent cross-site without CORS, which we never grant. With SameSite cookies, this stops CSRF.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-tomex'] !== '1') throw new AppError(403, 'bad_origin', 'This request was blocked. Reload Tomex and try again.');
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send({ error: { code: err.code, message: err.message, field: err.field } });
    if (err.statusCode === 413) return reply.status(413).send({ error: { code: 'too_large', message: 'That is too large to upload.' } });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: { code: 'invalid', message: 'Tomex could not read that request. Reload and try again.' } });
    fault('api', err, { method: req.method, route: req.routeOptions.url ?? 'unknown' });
    within(ctx.db, 'faults:api', 1e9, 600).catch(() => {}); // counted where the health check on the mail host can see it
    return reply.status(500).send({ error: { code: 'server', message: 'Something broke on our side. Nothing was lost. Try again in a moment.' } });
  });

  for (const routes of [authRoutes, accountRoutes, mailRoutes, ...(config.personal ? [mailboxRoutes] : [])]) routes(app, ctx);
  // For an outside uptime monitor: fails when the mail host has gone quiet, which nobody would otherwise notice from the website.
  app.get('/api/health/mail', async (req, reply) => {
    if (config.personal) { // no mail host here: what can go quiet is a provider, or a mailbox's password
      const [bad] = await ctx.db.query(`select 1 from mailboxes where status = 'sign_in' or (status = 'unreachable' and synced_at < now() - interval '30 minutes') limit 1`);
      return reply.status(bad ? 503 : 200).send(bad ? { ok: false, problems: ['mailbox'] } : { ok: true });
    }
    const s = await mailStatus(ctx.db);
    const [urgent] = await ctx.db.query(`select 1 from alerts where level = 'urgent' and resolved_at is null limit 1`);
    // Anyone can read this, so it says which half to look at and nothing about why.
    const problems = [s.worker !== 'up' && 'worker', s.smtp === 'down' && 'incoming', urgent && 'alert'].filter(Boolean);
    return reply.status(problems.length ? 503 : 200).send(problems.length ? { ok: false, problems } : { ok: true });
  });
  app.get('/api/health', async (req, reply) => {
    try { await ctx.db.query('select 1'); return { ok: true }; } catch (err) { fault('database', err); return reply.status(503).send({ ok: false, problems: ['database'] }); }
  });

  const dist = join(config.root, 'web/dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, {
      root: dist, wildcard: false,
      setHeaders: (res: any, path) => { (res.raw ?? res).setHeader('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.method !== 'GET' || !existsSync(dist)) return reply.status(404).send({ error: { code: 'not_found', message: 'Nothing here.' } });
    return reply.sendFile('index.html');
  });
  return app;
}

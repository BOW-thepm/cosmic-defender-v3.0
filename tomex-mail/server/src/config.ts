import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const env = process.env;
/** Vercel functions have no lasting disk, share many small instances, and cap requests at 4.5 MB. */
const vercel = Boolean(env.VERCEL);
const production = env.NODE_ENV === 'production' || vercel;
const dataDir = resolve(env.DATA_DIR ?? join(root, '.data'));

/** Production must supply APP_SECRET. Development keeps a generated one in .data so restarts don't break 2FA. */
function appSecret(): string {
  if (env.APP_SECRET) {
    if (env.APP_SECRET.length < 32) throw new Error('APP_SECRET must be at least 32 characters.');
    return env.APP_SECRET;
  }
  if (production) throw new Error('APP_SECRET is required in production.');
  const file = join(dataDir, 'dev-secret');
  if (!existsSync(file)) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8');
}

export const config = {
  root,
  production,
  dataDir,
  host: env.HOST ?? '127.0.0.1',
  port: Number(env.PORT ?? 4000),
  origin: env.APP_ORIGIN ?? (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : `http://localhost:${env.PORT ?? 4000}`),
  /** Set only when running behind a reverse proxy that overwrites X-Forwarded-For. */
  trustProxy: vercel || env.TRUST_PROXY === 'true',
  mailDomain: (env.MAIL_DOMAIN ?? 'tomex.com').toLowerCase(),
  mailHost: env.MAIL_HOST ?? `mx1.${env.MAIL_DOMAIN ?? 'tomex.com'}`,
  secret: appSecret(),
  databaseUrl: env.DATABASE_URL,
  databasePool: vercel ? 4 : 20,
  /** Comma-separated: any of api, worker, smtp. */
  processes: (env.PROCESSES ?? 'api,worker,smtp').split(',').map((s) => s.trim()),
  requireAdmin2fa: env.REQUIRE_ADMIN_2FA ? env.REQUIRE_ADMIN_2FA === 'true' : production,
  outbound: {
    smtpUrl: env.OUTBOUND_SMTP_URL,
    dkimSelector: env.DKIM_SELECTOR ?? 'tomex1',
    dkimKey: env.DKIM_PRIVATE_KEY_FILE ? readFileSync(env.DKIM_PRIVATE_KEY_FILE, 'utf8') : undefined,
  },
  inbound: {
    port: env.INBOUND_SMTP_PORT ? Number(env.INBOUND_SMTP_PORT) : undefined,
    tlsCert: env.INBOUND_TLS_CERT_FILE ? readFileSync(env.INBOUND_TLS_CERT_FILE) : undefined,
    tlsKey: env.INBOUND_TLS_KEY_FILE ? readFileSync(env.INBOUND_TLS_KEY_FILE) : undefined,
  },
  clamd: env.CLAMD_HOST ? { host: env.CLAMD_HOST, port: Number(env.CLAMD_PORT ?? 3310) } : undefined,
  maxAttachmentBytes: (vercel ? 4 : 20) * 1024 * 1024,
  maxMessageBytes: 25 * 1024 * 1024,
  /** How long a sent message waits in the outbox so it can be called back. */
  undoSeconds: 10,
};
export type Config = typeof config;

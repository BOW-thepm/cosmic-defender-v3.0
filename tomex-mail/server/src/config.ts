import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const env = process.env;
/** Vercel functions have no lasting disk, share many small instances, and cap requests at 4.5 MB (files go straight to storage). */
const vercel = Boolean(env.VERCEL);
const production = env.NODE_ENV === 'production' || vercel;
const publicService = env.PUBLIC_SERVICE === 'true';
const dataDir = resolve(env.DATA_DIR ?? join(root, '.data'));

/** Comma-separated: any of api, worker, smtp. A Vercel function only ever serves the API. */
const processes = vercel ? ['api'] : (env.PROCESSES ?? 'api,worker,smtp').split(',').map((s) => s.trim());

/**
 * APP_SECRET encrypts two-step secrets and belongs to the web app alone. INTERNAL_SECRET is shared by the web app and
 * the mail host, and signs what they tell each other. Development derives both from one generated file in .data.
 */
function secret(name: 'APP_SECRET' | 'INTERNAL_SECRET'): string {
  const value = env[name];
  if (value) {
    if (value.length < 32) throw new Error(`${name} must be at least 32 characters.`);
    return value;
  }
  if (production) return ''; // assertReady() stops anything that would need it
  const file = join(dataDir, 'dev-secret');
  if (!existsSync(file)) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return name === 'APP_SECRET' ? readFileSync(file, 'utf8') : `${readFileSync(file, 'utf8')}/internal`;
}

function need(name: string): string {
  if (!env[name]) throw new Error(`${name} is required when S3_BUCKET is set.`);
  return env[name];
}

export const config = {
  root,
  production,
  /** True when some of the work happens on another machine, so nothing may rely on this machine's disk. */
  split: !['api', 'worker', 'smtp'].every((p) => processes.includes(p)),
  dataDir,
  host: env.HOST ?? '127.0.0.1',
  port: Number(env.PORT ?? 4000),
  origin: env.APP_ORIGIN ?? (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : `http://localhost:${env.PORT ?? 4000}`),
  /** Set only when running behind a reverse proxy that overwrites X-Forwarded-For. */
  trustProxy: vercel || env.TRUST_PROXY === 'true',
  mailDomain: (env.MAIL_DOMAIN ?? 'tomex.com').toLowerCase(),
  mailHost: env.MAIL_HOST ?? `mx1.${env.MAIL_DOMAIN ?? 'tomex.com'}`,
  secret: secret('APP_SECRET'),
  internalSecret: secret('INTERNAL_SECRET'),
  databaseUrl: env.DATABASE_URL,
  databasePool: vercel ? 4 : 20,
  /** Production connections are encrypted and the server's certificate is checked. "off" is for a database on the same private machine. */
  databaseTls: production && (vercel || env.DATABASE_TLS !== 'off'),
  databaseCa: env.DATABASE_CA_FILE ? readFileSync(env.DATABASE_CA_FILE, 'utf8') : env.DATABASE_CA,
  processes,
  /** S3-compatible storage. Without it, files live in dataDir, which only works when everything runs on one machine. */
  s3: env.S3_BUCKET ? {
    endpoint: need('S3_ENDPOINT').replace(/\/+$/, ''), region: env.S3_REGION ?? 'auto', bucket: env.S3_BUCKET,
    /** Raw incoming mail and quarantined files. Only the mail host has this bucket's name and keys. */
    mailBucket: env.S3_MAIL_BUCKET, accessKeyId: need('S3_ACCESS_KEY_ID'), secretAccessKey: need('S3_SECRET_ACCESS_KEY'),
  } : undefined,
  /** Off: a private company service where administrators create every mailbox. On: public sign-up, plans and marketing pages return. */
  publicService,
  requireAdmin2fa: env.REQUIRE_ADMIN_2FA ? env.REQUIRE_ADMIN_2FA === 'true' : production,
  /** Everyone, not only staff. A company installation in production can't turn it off. */
  requireTwoStep: !publicService && (production || env.REQUIRE_TWO_STEP !== 'false'),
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
  maxAttachmentBytes: 20 * 1024 * 1024,
  maxMessageBytes: 25 * 1024 * 1024,
  /** How long a sent message waits in the outbox so it can be called back. */
  undoSeconds: 10,
};
export type Config = typeof config;

/** Called before serving anything. One-off tasks such as migrations run without the secrets. */
export function assertReady() {
  if (!config.internalSecret) throw new Error('INTERNAL_SECRET is required in production.');
  if (!config.secret && config.processes.includes('api')) throw new Error('APP_SECRET is required in production.');
  if (config.secret && config.secret === config.internalSecret) throw new Error('APP_SECRET and INTERNAL_SECRET must be different.');
}

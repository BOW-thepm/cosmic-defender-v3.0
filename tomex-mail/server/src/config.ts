import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const env = process.env;
/** Vercel functions have no lasting disk, share many small instances, and cap requests at 4.5 MB (files go straight to storage). */
const vercel = Boolean(env.VERCEL);
const production = env.NODE_ENV === 'production' || vercel;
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

function megabytes(name: string, fallback: number): number {
  const n = Number(env[name] || fallback);
  if (!(n >= 64)) throw new Error(`${name} must be a number of megabytes, 64 or more.`);
  return n * 1024 * 1024;
}

export interface MailServer { host: string; port: number; /** TLS from the first byte. Otherwise STARTTLS, which is then required. */ secure: boolean; /** Only ever true for a server on this same machine. */ plain: boolean }
const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];
/** Passwords and mail never travel unencrypted, except to a test server on this machine. */
function mailServer(kind: 'IMAP' | 'SMTP', host: string, port: number): MailServer {
  const s = { host: (env[`${kind}_HOST`] || host).toLowerCase(), port: Number(env[`${kind}_PORT`] || port) };
  if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) throw new Error(`${kind}_PORT must be a port number.`);
  const plain = env[`${kind}_TLS`] === 'off';
  if (plain && !LOOPBACK.includes(s.host)) throw new Error(`${kind}_TLS=off is only for a server on this same machine.`);
  return { ...s, secure: !plain && ![143, 587].includes(s.port), plain };
}

/** The key to every mailbox goes with each request, so it only travels encrypted, except to a test server on this machine. */
function apiUrl(): string {
  const u = new URL(env.MAIL_API_URL || 'https://purelymail.com');
  if (u.protocol !== 'https:' && !LOOPBACK.includes(u.hostname)) throw new Error('MAIL_API_URL must start with https://.');
  return u.origin;
}
const signUp = env.SIGN_UP || (production ? 'invited' : 'open');
if (!['open', 'invited'].includes(signUp)) throw new Error('SIGN_UP must be open or invited.');

const mode = env.TOMEX_MODE || 'public';
if (!['public', 'personal'].includes(mode)) throw new Error('TOMEX_MODE must be public or personal.');
/** Accounts whose mailboxes live at an outside provider. The provider is chosen here. The browser is never told which it is. */
const personal = mode === 'personal' ? {
  imap: mailServer('IMAP', 'imap.purelymail.com', 993), smtp: mailServer('SMTP', 'smtp.purelymail.com', 465),
  /** The name the provider signs its sender checks with. Lines under any other name may have been written by the sender. */
  authServer: (env.AUTH_RESULTS_SERVER || 'purelymail.com').toLowerCase(),
  /**
   * The provider's own interface for making mailboxes. Its key can do anything to every mailbox, so only lib/hosting.ts uses it,
   * and only to make things. Without a key nobody can sign up or add an address, and everything else works.
   */
  api: { url: apiUrl(), token: env.MAIL_API_TOKEN || '' },
  /** open: anyone. invited: whoever has the link that ends in this key, which keeps strangers from filling the owner's paid plan. */
  signUp: signUp as 'open' | 'invited', signUpKey: env.SIGN_UP_KEY || '',
} : undefined;

export const config = {
  root,
  production,
  personal,
  /** True when some of the work happens on another machine, so nothing may rely on this machine's disk. */
  split: !['api', 'worker', 'smtp'].every((p) => processes.includes(p)),
  dataDir,
  host: env.HOST ?? '127.0.0.1',
  port: Number(env.PORT ?? 4000),
  origin: env.APP_ORIGIN ?? (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : `http://localhost:${env.PORT ?? 4000}`),
  /** Set only when running behind a reverse proxy that overwrites X-Forwarded-For. */
  trustProxy: vercel || env.TRUST_PROXY === 'true',
  mailDomain: (env.MAIL_DOMAIN || (personal ? 'tomexmail.com' : 'tomex.com')).toLowerCase(),
  mailHost: env.MAIL_HOST || `mx1.${env.MAIL_DOMAIN || 'tomex.com'}`,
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
  outbound: {
    smtpUrl: env.OUTBOUND_SMTP_URL,
    /** Production refuses to hand mail to a relay over an unencrypted connection, except one on this same machine. "off" turns that rule off. */
    requireTls: production && env.OUTBOUND_TLS !== 'off',
    dkimSelector: env.DKIM_SELECTOR ?? 'tomex1',
    dkimKey: env.DKIM_PRIVATE_KEY_FILE ? readFileSync(env.DKIM_PRIVATE_KEY_FILE, 'utf8') : undefined,
  },
  inbound: {
    port: env.INBOUND_SMTP_PORT ? Number(env.INBOUND_SMTP_PORT) : undefined,
    /** Read again while running, so a renewed certificate is picked up without a restart. */
    tlsCertFile: env.INBOUND_TLS_CERT_FILE, tlsKeyFile: env.INBOUND_TLS_KEY_FILE,
    /** Messages still arriving wait here, up to this much in total. It should be a disk, not memory. */
    spoolDir: resolve(env.SPOOL_DIR || join(dataDir, 'spool')), spoolBytes: megabytes('SPOOL_MB', 1024),
  },
  /** How much of this machine's memory large messages may use at once, in each process. */
  workMemory: megabytes('WORK_MEMORY_MB', 400),
  /** An outside spam filter (Rspamd). Without it, or while it is down, Tomex's own rules decide. */
  spamFilter: env.SPAM_FILTER_URL ? { url: env.SPAM_FILTER_URL.replace(/\/+$/, ''), password: env.SPAM_FILTER_PASSWORD } : undefined,
  /** Alerts are also posted here, so that they arrive when Tomex's own mail doesn't. */
  alertWebhook: env.ALERT_WEBHOOK_URL,
  clamd: env.CLAMD_HOST ? { host: env.CLAMD_HOST, port: Number(env.CLAMD_PORT ?? 3310) } : undefined,
  /** Without storage that browsers can send to directly, a file has to fit in one request to Vercel. */
  maxAttachmentBytes: (personal && vercel ? 4 : 20) * 1024 * 1024,
  maxMessageBytes: 25 * 1024 * 1024,
  /** How long a sent message waits in the outbox so it can be called back. */
  undoSeconds: 10,
  /** Zero bits a new account's browser has to find. Each one doubles the work: 16 takes a phone about a second. */
  signupWork: Number(env.SIGNUP_WORK ?? 16),
};
export type Config = typeof config;

/** Addresses are permanent, so production never guesses the domain they live on. */
export function assertDomain() {
  if (config.production && !env.MAIL_DOMAIN) throw new Error('MAIL_DOMAIN is required in production. Set it to the domain that addresses end in.');
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(config.mailDomain)) throw new Error('MAIL_DOMAIN must be a domain such as example.com.');
}

/** Called before serving anything. One-off tasks such as migrations run without the secrets. */
export function assertReady() {
  assertDomain();
  if (!config.internalSecret) throw new Error('INTERNAL_SECRET is required in production.');
  if (config.personal?.signUp === 'invited' && config.personal.signUpKey.length < 20) throw new Error('SIGN_UP_KEY is required while sign-up is by invitation: at least 20 random characters. It ends the link you give to people who may sign up.');
  if (!config.secret && config.processes.includes('api')) throw new Error('APP_SECRET is required in production.');
  if (config.secret && config.secret === config.internalSecret) throw new Error('APP_SECRET and INTERNAL_SECRET must be different.');
}

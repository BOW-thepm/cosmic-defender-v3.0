/**
 * Runs the two halves the way production will: the packed Vercel function on one side, the mail host on the other,
 * sharing only PostgreSQL (over TLS, with the limited logins) and private object storage. Then it breaks things.
 *
 * Needs a throwaway Linux machine with root, PostgreSQL 16, minio, mc, clamd, postfix and openssl installed.
 * Usage: PATH=$PATH:<minio and mc> node e2e/split.mjs     About a minute and a half.
 * With MAILHOST_IMAGE=<image>, the mail host runs from that built image, locked down the way mailhost/compose.yml does it.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chownSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SMTPServer } from 'smtp-server';
import tls from 'node:tls';
import pg from 'pg';
import { totp } from './totp.mjs';

const root = resolve(import.meta.dirname, '..'), dir = mkdtempSync(join(tmpdir(), 'tomex-split-'));
execFileSync('chmod', ['755', dir]);
const P = { web: 4201, db: 5601, s3: 9601, clamd: 3601, relay: 2601, mx: 2602 };
const PASSWORD = 'harbour-lantern-42', hex = () => randomBytes(24).toString('hex');
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, seconds = 25) => { const end = Date.now() + seconds * 1000; let last; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(250); } throw new Error(`Timed out: ${what}${last ? ` (${last.message})` : ''}`); };
const children = new Set();
const start = (name, cmd, args, env = {}, opts = {}) => {
  const child = spawn(cmd, args, { cwd: root, env: { PATH: process.env.PATH, HOME: dir, NODE_EXTRA_CA_CERTS: join(dir, 'ca.pem'), ...env }, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  child.log = ''; for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { child.log += d; });
  child.gone = new Promise((r) => child.on('exit', (code) => { children.delete(child); r(code); }));
  child.label = name; children.add(child); return child;
};
const stop = async (child, signal = 'SIGTERM') => { if (child.box) { try { run('docker', ['kill', '-s', signal, child.box]); } catch {} } else child.kill(signal); return child.gone; };
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`ok    ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${String(e.stack).split('\n').slice(0, 7).join('\n      ')}`); } };

// --- Certificates, database, storage, scanner, a sending relay and an outside mail server ---
run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', `${dir}/ca.key`, '-out', `${dir}/ca.pem`, '-subj', '/CN=Tomex test CA']);
run('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/key.pem`, '-out', `${dir}/req.pem`, '-subj', '/CN=localhost']);
writeFileSync(`${dir}/ext`, 'subjectAltName=DNS:localhost');
run('openssl', ['x509', '-req', '-in', `${dir}/req.pem`, '-CA', `${dir}/ca.pem`, '-CAkey', `${dir}/ca.key`, '-CAcreateserial', '-days', '2', '-extfile', `${dir}/ext`, '-out', `${dir}/cert.pem`]);
tls.setDefaultCACertificates([...tls.getCACertificates('bundled'), readFileSync(`${dir}/ca.pem`, 'utf8')]); // for this script's own requests

const uid = Number(run('id', ['-u', 'postgres'])), gid = Number(run('id', ['-g', 'postgres']));
const asPg = { uid, gid }, bin = '/usr/lib/postgresql/16/bin', pgdata = join(dir, 'pg');
mkdirSync(pgdata); chownSync(pgdata, uid, gid);
for (const f of ['cert.pem', 'key.pem']) { run('install', ['-o', 'postgres', '-m', '600', `${dir}/${f}`, `${dir}/pg-${f}`]); }
run(`${bin}/initdb`, ['-D', pgdata, '-U', 'owner', '--auth=trust', '-N'], { ...asPg, cwd: '/' });
writeFileSync(`${pgdata}/pg_hba.conf`, 'hostssl all owner 127.0.0.1/32 trust\nhostssl all all 127.0.0.1/32 scram-sha-256\n');
const startPg = () => start('postgres', `${bin}/postgres`, ['-D', pgdata, '-p', String(P.db), '-k', '', '-c', 'ssl=on', '-c', `ssl_cert_file=${dir}/pg-cert.pem`, '-c', `ssl_key_file=${dir}/pg-key.pem`, '-c', 'fsync=off'], {}, { ...asPg, cwd: '/' });
let postgres = startPg();
const secrets = { web: hex(), mail: hex(), app: hex(), internal: hex(), ops: hex(), s3root: hex(), s3web: hex(), s3mail: hex() };
const dbUrl = (user, password = '', name = 'tomex') => `postgresql://${user}:${password}@localhost:${P.db}/${name}`;
const connect = async (user, password, name) => { const c = new pg.Client({ connectionString: dbUrl(user, password, name), ssl: { ca: readFileSync(`${dir}/ca.pem`, 'utf8') } }); c.on('error', () => {}); await c.connect(); return c; };

mkdirSync(`${dir}/certs`); mkdirSync(`${dir}/certs/CAs`);
run('cp', [`${dir}/cert.pem`, `${dir}/certs/public.crt`]); run('cp', [`${dir}/key.pem`, `${dir}/certs/private.key`]);
start('minio', 'minio', ['server', `${dir}/s3`, '--address', `localhost:${P.s3}`, '--certs-dir', `${dir}/certs`, '--quiet'], { MINIO_ROOT_USER: 'root-user', MINIO_ROOT_PASSWORD: secrets.s3root });
mkdirSync(`${dir}/mc/certs/CAs`, { recursive: true }); run('cp', [`${dir}/ca.pem`, `${dir}/mc/certs/CAs/ca.crt`]);
const mc = (...args) => run('mc', ['--config-dir', `${dir}/mc`, '--quiet', ...args]);

const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR', '-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join('');
mkdirSync(`${dir}/clam`);
writeFileSync(`${dir}/clam/test.ndb`, `Eicar.Test:0:*:${Buffer.from(EICAR).toString('hex')}\n`);
writeFileSync(`${dir}/clamd.conf`, `Foreground yes\nDatabaseDirectory ${dir}/clam\nTCPSocket ${P.clamd}\nTCPAddr 127.0.0.1\nUser root\n${readFileSync(join(root, 'mailhost/clamd.conf'), 'utf8').split('\n').filter((l) => /^(Stream|MaxFile|MaxScan|Alert)/.test(l)).join('\n')}\n`);
const startClamd = () => start('clamd', 'clamd', ['-c', `${dir}/clamd.conf`]);
let clamd = startClamd();

let relayRefuses = false; const relayed = []; // what left Tomex for other providers
const relay = new SMTPServer({ authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'], onMailFrom: (_a, _s, done) => done(relayRefuses && Object.assign(new Error('5.7.1 Sender domain is not verified'), { responseCode: 550 })), onData(s, session, done) { let raw = ''; s.on('data', (c) => (raw += c)); s.on('end', () => { relayed.push({ from: session.envelope.mailFrom.address, to: session.envelope.rcptTo.map((r) => r.address), raw: raw.replace(/=\r\n/g, '').replace(/=3D/g, '=') }); done(); }); } });
await new Promise((r) => relay.listen(P.relay, '127.0.0.1', r));

const pf = `${dir}/postfix`; // an ordinary outside mail server, standing in for another provider
for (const d of ['', '/queue', '/data']) mkdirSync(pf + d);
run('chown', ['postfix', `${pf}/data`]);
run('cp', [['/usr/share/postfix/master.cf.dist', '/etc/postfix/master.cf'].find(existsSync), `${pf}/master.cf`]);
writeFileSync(`${pf}/main.cf`, `compatibility_level = 3.6\nqueue_directory = ${pf}/queue\ndata_directory = ${pf}/data\nmyhostname = mail.friend.example\nmydestination =\ninet_interfaces = loopback-only\ninet_protocols = ipv4\nrelayhost = [127.0.0.1]:${P.mx}\nsmtp_host_lookup = native\nmaillog_file = ${pf}/log\nmaillog_file_prefixes = ${dir}\nminimal_backoff_time = 5s\nmaximal_backoff_time = 5s\nqueue_run_delay = 5s\nsmtp_dns_support_level = disabled\nalias_maps =\nalias_database =\ntransport_maps = inline:{ { gone.example = error:5.1.1 No such person here } }\n`);
writeFileSync(`${pf}/master.cf`, readFileSync(`${pf}/master.cf`, 'utf8').replace(/^(smtp\s+inet)/m, '#$1') + '\npostlog unix-dgram n - n - 1 postlogd\n');
const post = (args, input) => execFileSync(args[0], args.slice(1), { input, encoding: 'utf8', env: { ...process.env, MAIL_CONFIG: pf } });
run('postfix', ['-c', pf, 'start'], { stdio: 'ignore' });

// --- The two halves, each with only its own secrets ---
const s3 = (user, password) => ({ S3_ENDPOINT: `https://localhost:${P.s3}`, S3_REGION: 'us-east-1', S3_BUCKET: 'tomex-files', S3_ACCESS_KEY_ID: user, S3_SECRET_ACCESS_KEY: password });
const both = { INTERNAL_SECRET: secrets.internal, MAIL_DOMAIN: 'tomex.com', APP_ORIGIN: `http://localhost:${P.web}`, DATABASE_CA_FILE: `${dir}/ca.pem` };
const webEnv = { ...both, VERCEL: '1', APP_SECRET: secrets.app, DATABASE_URL: dbUrl('tomex_web', secrets.web), ...s3('web-user', secrets.s3web) };
const mailEnv = { ...both, NODE_ENV: 'production', DATABASE_URL: dbUrl('tomex_mail', secrets.mail), ...s3('mail-user', secrets.s3mail), S3_MAIL_BUCKET: 'tomex-mail-private', CLAMD_HOST: '127.0.0.1', CLAMD_PORT: String(P.clamd), OUTBOUND_SMTP_URL: `smtp://127.0.0.1:${P.relay}`, MAIL_HOST: 'mx1.tomex.com', DATA_DIR: `${dir}/none` };
const image = process.env.MAILHOST_IMAGE; let boxes = 0;
const mailHost = (name, env) => {
  if (!image) return start(name, 'node', ['server/src/main.ts'], env);
  const box = `tomex-split-${process.pid}-${++boxes}`, all = { NODE_EXTRA_CA_CERTS: join(dir, 'ca.pem'), ...env, DATA_DIR: '/tmp/tomex' };
  const child = start(name, 'docker', ['run', '--rm', '--name', box, '--network', 'host', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
    '--health-cmd', 'node server/src/healthcheck.ts', '--health-interval', '2s', '--health-timeout', '10s', '--health-retries', '2',
    ...['ca.pem', 'other.pem'].filter((f) => existsSync(join(dir, f))).flatMap((f) => ['-v', `${dir}/${f}:${dir}/${f}:ro`]), ...Object.entries(all).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image]);
  child.box = box; return child;
};
const healthy = (child) => run('docker', ['inspect', '-f', '{{.State.Health.Status}}', child.box]).trim();
const startWorker = (extra) => mailHost('worker', { ...mailEnv, PROCESSES: 'worker', ...extra });
const startSmtp = () => mailHost('smtp', { ...mailEnv, PROCESSES: 'smtp', INBOUND_SMTP_PORT: String(P.mx) });
// Vercel in miniature: the packed static files with their headers, and the packed function.
writeFileSync(`${dir}/vercel.mjs`, `
import http from 'node:http'; import { existsSync, readFileSync, statSync } from 'node:fs'; import { extname, join } from 'node:path';
const out = ${JSON.stringify(join(root, '.vercel/output'))}, { default: fn } = await import(join(out, 'functions/api.func/index.mjs'));
const headers = JSON.parse(readFileSync(join(out, 'config.json'))).routes.find((r) => r.headers?.['content-security-policy']).headers;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path.startsWith('/api')) { if (Number(req.headers['content-length']) > 4.5e6) return res.writeHead(413).end();
    // A whole answer over 4.5 MB is refused by Vercel, and a streamed one isn't.
    for (const k of ['write', 'end']) { const real = res[k].bind(res); res[k] = (d, ...a) => { if (d?.length > 4.5e6) throw new Error('FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE'); return real(d, ...a); }; }
    return fn(req, res); }
  let file = join(out, 'static', path); if (!existsSync(file) || statSync(file).isDirectory()) file = join(out, 'static/index.html');
  res.writeHead(200, { ...headers, 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
}).listen(${P.web});`);

/** Production is by invitation. The operator's tool makes the links. */
let invitation;
class Person {
  cookie = ''; key = '';
  async call(method, path, body) {
    const res = await fetch(`http://localhost:${P.web}/api${path}`, { method, redirect: 'manual', headers: { 'x-tomex': '1', cookie: this.cookie, 'x-tomex-account': this.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const set = res.headers.getSetCookie()[0]; if (set) this.cookie = set.split(';')[0];
    const data = await res.json().catch(() => null); if (/^\/auth\/(login|register)/.test(path) && data?.key) this.key = data.key;
    return { status: res.status, headers: res.headers, body: data };
  }
  async register(name, recoveryEmail) {
    const c = (await this.get('/auth/challenge')).body; let answer = 0;
    while (createHash('sha256').update(`${c.salt}${answer}`).digest().readUInt32BE() >>> (32 - c.bits)) answer++;
    return this.post('/auth/register', { invite: await invitation(), firstName: name, lastName: 'Test', username: name, password: PASSWORD, recoveryEmail, work: { ...c, answer } });
  }
  get = (p) => this.call('GET', p); post = (p, b = {}) => this.call('POST', p, b);
  find = async (subject, folder = 'inbox') => { const hits = (await this.get(`/mail/messages?folder=${folder}`)).body.items.filter((m) => m.subject === subject); return hits.length ? { count: hits.length, ...(await this.get(`/mail/messages/${hits[0].id}`)).body } : null; };
  async write(to, subject) { const { id } = (await this.post('/mail/drafts', { mode: 'new' })).body; await this.call('PUT', `/mail/drafts/${id}`, { to: [{ name: '', address: to }], cc: [], bcc: [], subject, html: '<p>Hello</p>' }); return id; }
  send = async (to, subject) => { const id = await this.write(to, subject); assert.equal((await this.post(`/mail/drafts/${id}/send`)).status, 200); return id; };
  async attach(draft, name, data) {
    const r = await this.post(`/mail/drafts/${draft}/uploads`, { filename: name, size: data.length, contentType: 'application/pdf' }); assert.equal(r.status, 200, JSON.stringify(r.body));
    const put = await fetch(r.body.upload.url, { method: 'PUT', headers: r.body.upload.headers, body: data }); assert.equal(put.status, 200, await put.text());
    assert.equal((await this.post(`/mail/drafts/${draft}/attachments/${r.body.file.id}/uploaded`)).status, 200);
    return r.body.file.id;
  }
  async download(id) {
    const res = await fetch(`http://localhost:${P.web}/api/mail/attachments/${id}?a=${this.key}`, { redirect: 'manual', headers: { cookie: this.cookie } }), data = Buffer.from(await res.arrayBuffer());
    assert.equal(res.headers.get('location'), null, 'never a link to storage');
    if (res.ok) { assert.equal(res.headers.get('cache-control'), 'private, no-store'); assert.equal(res.headers.get('repr-digest'), `sha-256=:${createHash('sha256').update(data).digest('base64')}:`); }
    return { status: res.status, type: res.headers.get('content-disposition'), data };
  }
}
const sha = (b) => createHash('sha256').update(b).digest('hex');
let worker, smtp, web, browser, owner;

try {
  await until('postgres', async () => { const c = await connect('owner', '', 'postgres'); await c.query('create database tomex').catch((e) => { if (e.code !== '42P04') throw e; }); await c.end(); return true; });
  await until('minio', () => { mc('alias', 'set', 't', `https://localhost:${P.s3}`, 'root-user', secrets.s3root); return true; });
  const allow = (statement) => JSON.stringify({ Version: '2012-10-17', Statement: statement });
  const files = 'arn:aws:s3:::tomex-files', priv = 'arn:aws:s3:::tomex-mail-private', S3 = { read: 's3:GetObject', write: 's3:PutObject', del: 's3:DeleteObject' };
  writeFileSync(`${dir}/web.json`, allow([{ Effect: 'Allow', Action: [S3.read, S3.write], Resource: [`${files}/*`] }, { Effect: 'Allow', Action: ['s3:ListBucket'], Resource: [files] }]));
  writeFileSync(`${dir}/mail.json`, allow([{ Effect: 'Allow', Action: Object.values(S3), Resource: [`${files}/*`, `${priv}/*`] }, { Effect: 'Allow', Action: ['s3:ListBucket'], Resource: [files, priv] }]));
  for (const b of ['tomex-files', 'tomex-mail-private']) mc('mb', `t/${b}`);
  for (const [who, pass] of [['web', secrets.s3web], ['mail', secrets.s3mail]]) { mc('admin', 'policy', 'create', 't', who, `${dir}/${who}.json`); mc('admin', 'user', 'add', 't', `${who}-user`, pass); mc('admin', 'policy', 'attach', 't', who, '--user', `${who}-user`); }
  await until('clamd', () => /Self checking/.test(clamd.log));
  owner = await connect('owner');
  await owner.query(readFileSync(join(root, 'server/src/db/roles.sql'), 'utf8').replace("'REPLACE'", `'${secrets.web}'`).replace("'REPLACE'", `'${secrets.mail}'`).replace("'REPLACE'", `'${secrets.ops}'`));

  if (!existsSync(join(root, 'web/dist'))) run('npm', ['run', 'build'], { cwd: root });
  run('node', ['scripts/build-vercel.mjs'], { cwd: root, env: { ...process.env, S3_ENDPOINT: `https://localhost:${P.s3}` } });

  await check('neither half starts on a database that has not been migrated', async () => {
    const early = startWorker(); assert.equal(await early.gone, 1); assert.match(early.log, /npm run migrate/);
  });
  await check('a database with an untrusted certificate is refused', async () => {
    writeFileSync(`${dir}/other.pem`, run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', `${dir}/o.key`, '-subj', '/CN=Other']));
    const bad = startWorker({ DATABASE_CA_FILE: `${dir}/other.pem`, NODE_EXTRA_CA_CERTS: '' }); assert.notEqual(await bad.gone, 0); assert.match(bad.log, /self-signed|unable to verify|certificate/i);
  });
  await check('migrations run as their own step and set each login’s permissions', async () => {
    const m = start('migrate', 'node', ['server/src/migrate.ts'], { NODE_ENV: 'production', DATABASE_CA_FILE: `${dir}/ca.pem`, MIGRATE_DATABASE_URL: dbUrl('owner') });
    assert.equal(await m.gone, 0, m.log); assert.match(m.log, /Permissions set/);
  });
  web = start('web', 'node', [`${dir}/vercel.mjs`], webEnv); worker = startWorker(); smtp = startSmtp();
  await until('web', async () => (await fetch(`http://localhost:${P.web}/api/health`)).ok);
  await until('mail host note', async () => (await fetch(`http://localhost:${P.web}/api/health/mail`)).ok);

  if (image) await check('container: both services report healthy, as an ordinary user on a read-only disk', async () => {
    for (const c of [worker, smtp]) {
      await until(`${c.label} healthy`, () => healthy(c) === 'healthy');
      assert.equal(run('docker', ['exec', c.box, 'id', '-un']).trim(), 'node');
      assert.throws(() => run('docker', ['exec', c.box, 'touch', '/app/x']), /Read-only/);
    }
    const files = run('docker', ['run', '--rm', '--entrypoint', 'ls', image, '-A', '/app', '/app/server']); assert.doesNotMatch(files, /\.env|web|e2e|test|keys/, files);
    const same = (f) => sha(run('docker', ['run', '--rm', '--entrypoint', 'cat', image, `/app/${f}`])) === sha(readFileSync(join(root, f), 'utf8'));
    for (const f of ['server/src/db/migrations/006_readiness.sql', 'server/src/services/operations.ts', 'server/src/services/scanning.ts', 'server/src/lib/storage.ts']) assert.ok(same(f), `${f} is the current version`);
  });

  const ada = new Person(), ben = new Person();
  const recoveryLink = (path, after = 0) => relayed.slice(after).map((m) => m.raw.match(new RegExp(`/${path}#token=([\\w-]+)`))?.[1]).find(Boolean);
  /** The operator's shell, with its own login and none of the web app's secrets. */
  const ops = async (...args) => { const c = start('ops', 'node', ['server/src/ops.ts', ...args], { ...both, NODE_ENV: 'production', DATABASE_URL: dbUrl('tomex_ops', secrets.ops) }); const code = await c.gone; return { code, log: c.log }; };
  invitation = async () => (await does('invite')).match(/#invite=([\w-]+)/)[1];
  const does = async (...args) => { const r = await ops(...args, '--by', 'Test Operator', '--reason', 'Checking the tools'); assert.equal(r.code, 0, r.log); return r.log; };
  await check('sign-up needs an invitation; a recovery email is confirmed by a link that leaves through the relay', async () => {
    const form = { firstName: 'A', lastName: 'B', username: 'no.sum', password: PASSWORD };
    assert.equal((await ada.post('/auth/register', form)).body.error.code, 'invite_needed'); assert.equal((await ada.get('/auth/username?u=ada')).body.error.code, 'invite_needed');
    assert.equal((await ada.post('/auth/register', { ...form, invite: await invitation() })).status, 400, 'not without the sum');
    for (const [p, name] of [[ada, 'ada'], [ben, 'ben']]) {
      const n = relayed.length, made = await p.register(name, `${name}@friend.example`); assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.equal((await p.get('/mail/counts')).status, 200, 'the mailbox is open at once');
      const token = await until('the confirmation link', () => recoveryLink('verify', n));
      assert.equal((await new Person().post('/auth/verify-recovery', { token })).status, 200);
      assert.equal((await p.get('/me')).body.recoveryEmailVerified, true);
      assert.equal((await new Person().post('/auth/verify-recovery', { token })).status, 400, 'a link works once');
    }
    ada.secret = (await ada.post('/account/two-step/begin', { currentPassword: PASSWORD })).body.secret;
    assert.equal((await ada.post('/account/two-step/enable', { code: totp(ada.secret) })).status, 200);
  });
  await check('operator tools: work with their own login, need a name and a reason, and can stop sign-ups', async () => {
    const bare = await ops('registration', 'close'); assert.equal(bare.code, 1); assert.match(bare.log, /--by/);
    await does('registration', 'close'); assert.equal((await new Person().register('too.late')).body.error.code, 'registration_closed');
    assert.equal((await ada.get('/mail/counts')).status, 200, 'everyone else carries on');
    await does('registration', 'open'); await does('operations-mailbox', 'ada'); await does('trust', 'bank.example');
    const { log } = await ops('status'); assert.match(log, /worker on, incoming server on|worker \S+, incoming server \S+/); assert.match(log, /relay configured/); assert.match(log, /goes to ada/);
    for (const look of [['suspects'], ['reports'], ['trusted'], ['account', 'ada'], ['trace', 'ada'], ['log']]) { const r = await ops(...look); assert.equal(r.code, 0, r.log); assert.doesNotMatch(r.log, /friend\.example.*token|scrypt/); }
    assert.match((await ops('log')).log, /Test Operator/);
  });

  await check('each login reaches only what its half needs', async () => {
    const w = await connect('tomex_web', secrets.web), m = await connect('tomex_mail', secrets.mail);
    const denied = async (c, sql) => assert.rejects(c.query(sql), (e) => e.code === '42501', sql);
    for (const column of ['password_hash', 'totp_secret_enc', 'recovery_key_hash', '*']) await denied(m, `select ${column} from users`);
    for (const sql of ['select token_hash from sessions', 'select code_hash from backup_codes', 'select token_hash from tokens', 'select 1 from security_events', 'update recovery_requests set ready_at = now()', 'insert into recovery_requests default values', 'select 1 from audit_log', 'insert into trusted_senders (pattern) values (null)', "update users set password_hash = 'x'", 'insert into sessions default values', 'update settings set value = null', 'create table x (a int)', 'alter table users add x int']) await denied(m, sql);
    for (const sql of ["update service_status set info = '{}'", 'delete from users', 'delete from quarantine', 'select 1 from audit_log', 'insert into trusted_senders (pattern) values (null)', 'update settings set value = null', 'update inbound_queue set status = null', 'select message from outgoing_copies', "update originals set state = 'ready'", 'delete from originals', 'create table x (a int)', 'drop table messages']) await denied(w, sql);
    const o = await connect('tomex_ops', secrets.ops);
    for (const sql of ['select password_hash from users', 'select recovery_email from users', 'select totp_secret_enc from users', 'select subject from messages', 'select body_text from messages', 'select token_hash from sessions', 'insert into sessions default values', 'select 1 from backup_codes', 'select 1 from security_events', 'select storage_key from attachments', 'update audit_log set detail = null', 'delete from audit_log', 'delete from users', 'delete from messages', 'select storage_key from originals', 'select 1 from outgoing_copies', 'create table x (a int)']) await denied(o, sql);
    await m.query('select tidy_security_events()'); await denied(w, 'select tidy_security_events()'); await denied(m, 'delete from security_events');
    await w.end(); await m.end(); await o.end();
  });
  await check('storage is private, and the web app’s key can’t reach raw or quarantined mail', async () => {
    const draft = await ada.write('ben@tomex.com', 'Storage rules');
    const { upload, file } = (await ada.post(`/mail/drafts/${draft}/uploads`, { filename: 'a.pdf', size: 5, contentType: 'application/pdf' })).body;
    assert.equal((await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: 'too many bytes' })).status, 403, 'a bigger file than approved');
    assert.equal((await fetch(upload.url, { method: 'PUT', headers: { 'content-type': 'text/html' }, body: '12345' })).status, 403, 'another type');
    assert.ok((await fetch(upload.url)).status >= 400, 'an upload link can’t read');
    assert.equal((await fetch(upload.url.split('?')[0])).status, 403, 'no public address');
    assert.equal((await ada.post(`/mail/drafts/${draft}/attachments/${file.id}/uploaded`)).status, 409);
    mc('alias', 'set', 'w', `https://localhost:${P.s3}`, 'web-user', secrets.s3web);
    assert.throws(() => mc('ls', 'w/tomex-mail-private'), /denied/i);
    mc('cp', `${dir}/ext`, 't/tomex-files/up/probe');
    assert.throws(() => mc('rm', 'w/tomex-files/up/probe'), /denied/i);
    mc('rm', 't/tomex-files/up/probe');
  });

  const { chromium } = createRequire(import.meta.url)('playwright');
  browser = await chromium.launch();
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(20_000);
  const big = randomBytes(18 * 1024 * 1024), shots = join(root, 'e2e/shots'), errors = []; mkdirSync(shots, { recursive: true });
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()); }); page.on('pageerror', (e) => errors.push(e.message));
  const compose = async (to, subject, name, buffer) => {
    await page.goto(`http://localhost:${P.web}/mail/inbox`); await page.getByRole('button', { name: /^(Compose|Write|New message)/ }).first().click();
    await page.getByRole('combobox', { name: 'To' }).fill(to); await page.keyboard.press('Enter'); await page.getByLabel('Subject').fill(subject);
    await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/pdf', buffer });
  };
  await check('browser: an 18 MB file goes straight to storage, is checked, delivered and downloaded intact, through the check', async () => {
    const puts = []; page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes(`:${P.s3}`)) puts.push(r.url()); });
    await page.goto(`http://localhost:${P.web}/login`);
    await page.getByLabel('Email address').fill('ada'); await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByLabel('Code').fill(totp(ada.secret)); await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL('**/mail/inbox');
    await compose('ben@tomex.com', 'Big file', 'survey.pdf', big);
    await page.getByText('Virus-checked').waitFor(); await page.screenshot({ path: join(shots, 'split-attached.png') });
    assert.equal(puts.length, 1);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const got = await until('delivery', () => ben.find('Big file'));
    const file = await ben.download(got.attachments[0].id);
    assert.equal(sha(file.data), sha(big)); assert.match(file.type, /^attachment; filename\*=UTF-8''survey\.pdf$/);
    assert.equal((await ada.get(`/mail/attachments/${got.attachments[0].id}`)).status, 404, 'each person’s copy is their own');
    await page.goto(`http://localhost:${P.web}/mail/sent`); await page.getByText('Big file').first().click();
    const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download survey.pdf' }).click()]);
    assert.equal(saved.suggestedFilename(), 'survey.pdf'); assert.equal(sha(readFileSync(await saved.path())), sha(big));
  });
  await check('a file replaced in storage: refused in the browser, operators told, and unlocked once the right bytes are back', async () => {
    const got = await ben.find('Big file'), id = got.attachments[0].id, [{ storage_key: key }] = (await owner.query('select storage_key from attachments where id = $1', [id])).rows;
    mc('cp', `t/tomex-files/${key}`, `${dir}/kept`); writeFileSync(`${dir}/swapped`, Buffer.alloc(big.length, 'x')); mc('cp', `${dir}/swapped`, `t/tomex-files/${key}`);
    await page.getByRole('button', { name: 'Download survey.pdf' }).click();
    await page.getByText('Locked: it no longer matches the file that was checked', { exact: false }).or(page.getByText('it no longer matches the file that was checked')).first().waitFor(); await page.screenshot({ path: join(shots, 'split-damaged.png') });
    const refused = await ben.download(id); assert.equal(refused.status, 409); assert.ok(refused.data.length < 500);
    assert.ok(await until('the notice', () => ada.find('A stored file was changed or damaged')));
    assert.match((await ops('status')).log, /[1-9] damaged/);
    await owner.query('update attachments set next_scan_at = now()'); await sleep(4000); assert.equal((await ben.download(id)).status, 409, 'the scanner doesn’t accept the replacement either');
    mc('cp', `${dir}/kept`, `t/tomex-files/${key}`); await owner.query('update attachments set next_scan_at = now()');
    await until('the file coming back', async () => (await ben.download(id)).status === 200);
    assert.equal(sha((await ben.download(id)).data), sha(big));
  });
  await check('browser: a virus is caught, named and quarantined', async () => {
    await compose('ben@tomex.com', 'Infected', 'invoice.pdf', Buffer.from(EICAR));
    await page.getByText('Virus found').waitFor(); await page.screenshot({ path: join(shots, 'split-infected.png') });
    await page.getByRole('button', { name: 'Send', exact: true }).click(); await page.getByText('invoice.pdf contains a virus. Remove it before sending.').waitFor();
    assert.equal((await owner.query(`select signature from quarantine`)).rows[0].signature, 'Eicar.Test.UNOFFICIAL');
    assert.match(mc('ls', '--recursive', 't/tomex-mail-private/q/'), /q\/|[0-9a-f-]{36}/);
    await page.goto(`http://localhost:${P.web}/mail/inbox`);
    assert.deepEqual(errors, []);
  });

  await check('scanner down: files stay locked and mail waits, then both recover by themselves', async () => {
    await stop(clamd);
    const draft = await ada.write('ben@tomex.com', 'Patience');
    const file = await ada.attach(draft, 'plan.pdf', Buffer.from('plan'));
    await ada.post(`/mail/drafts/${draft}/send`);
    await until('a failed check', async () => (await ada.get(`/mail/messages/${draft}/files`)).body[file] === 'failed');
    assert.equal((await ada.get(`/mail/attachments/${file}`)).status, 423);
    await sleep(12_000); // past the undo window
    assert.equal(await ben.find('Patience'), null);
    clamd = startClamd(); await until('clamd', () => /Self checking/.test(clamd.log));
    await owner.query('update attachments set next_scan_at = now()'); // the retry is a minute away; bring it forward
    const got = await until('delivery', () => ben.find('Patience'));
    assert.equal((await ben.download(got.attachments[0].id)).data.toString(), 'plan');
  });

  const outside = (subject, attachment, to = 'ada@tomex.com') => post(['sendmail', '-f', 'zoe@friend.example', to], [`From: Zoe <zoe@friend.example>`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${subject.replace(/\W/g, '')}@friend.example>`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'Hello', '--b', 'Content-Type: application/pdf; name=r.pdf', 'Content-Disposition: attachment; filename=r.pdf', 'Content-Transfer-Encoding: base64', '', Buffer.from(attachment).toString('base64'), '--b--', ''].join('\n'));
  const queue = () => post(['postqueue', '-p']);
  await check('incoming server down: the sender’s mail server keeps the message and delivers it once we return', async () => {
    await stop(smtp);
    outside('Sent while down', 'report');
    await until('the outside queue', () => /Connection refused/.test(queue()));
    assert.equal(await ada.find('Sent while down'), null);
    smtp = startSmtp(); await until('smtp', () => /Accepting mail/.test(smtp.log));
    const got = await until('arrival', () => ada.find('Sent while down'), 40);
    assert.equal(got.count, 1); assert.equal((await ada.download(got.attachments[0].id)).data.toString(), 'report');
    await until('an empty outside queue', () => /queue is empty/.test(queue()));
  });
  await check('worker killed: accepted mail is on record and filed after the restart', async () => {
    await stop(worker, 'SIGKILL');
    outside('Accepted, not filed', EICAR);
    await until('acceptance', async () => (await owner.query('select 1 from inbound_queue')).rowCount === 1);
    await until('the sender letting go', () => /queue is empty/.test(queue()));
    await ada.send('ben@tomex.com', 'Written while down');
    await sleep(1000); assert.equal(await ada.find('Accepted, not filed', 'spam'), null);
  });
  await check('worker down: recovery says so honestly, then the link arrives and works', async () => {
    const n = relayed.length;
    await owner.query(`update service_status set info = jsonb_set(info, '{at}', '0') where role = 'worker'`); // stands in for 90 quiet seconds
    assert.equal((await fetch(`http://localhost:${P.web}/api/health/mail`)).status, 503);
    const r = await new Person().post('/auth/recover/request', { address: 'ada' }); assert.equal(r.status, 200); assert.notEqual(r.body.sending, 'on');
    const [row] = (await owner.query(`select system_mail, status from deliveries where message_id is null order by created_at desc limit 1`)).rows;
    assert.deepEqual(row, { system_mail: { kind: 'password_reset' }, status: 'queued' }, 'no link is stored');
    worker = startWorker();
    const token = await until('the reset link', () => recoveryLink('recover', n));
    assert.equal((await new Person().post('/auth/recover/token', { token, password: 'orange-bicycle-lamp' })).status, 200);
    assert.equal((await ada.get('/me')).status, 401);
    const step = (await ada.post('/auth/login', { address: 'ada', password: 'orange-bicycle-lamp' })).body; assert.equal(step.step, 'code', 'a new password doesn’t skip the second step');
    assert.equal((await ada.post('/auth/login/code', { ticket: step.ticket, code: totp(ada.secret) })).status, 200);
    const bad = await until('the accepted mail', () => ada.find('Accepted, not filed', 'spam'));
    assert.deepEqual([bad.count, bad.attachments[0].scan], [1, 'infected']);
    await until('the message written while down', () => ben.find('Written while down'));
  });
  await check('browser: the reader shows what happened to infected and waiting files', async () => {
    await page.goto(`http://localhost:${P.web}/login`);
    await page.getByLabel('Email address').fill('ada'); await page.getByLabel('Password', { exact: true }).fill('orange-bicycle-lamp'); await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByLabel('Code').fill(totp(ada.secret)); await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL('**/mail/inbox');
    await page.goto(`http://localhost:${P.web}/mail/spam`); await page.getByText('Accepted, not filed').first().click();
    await page.getByText('Removed: it contained a virus').waitFor(); await page.screenshot({ path: join(shots, 'split-incoming-infected.png') });
    const { log } = await ops('status'); assert.match(log, /1 set aside|0 set aside/); assert.match(log, /[1-9] in quarantine/); assert.match(log, /ClamAV 1\.\d/);
  });
  await check('browser: signing up from the packed pages, with the sum done under the real content rules', async () => {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage(), wrong = []; p.setDefaultTimeout(20_000);
    p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) wrong.push(m.text()); }); p.on('pageerror', (e) => wrong.push(e.message));
    const workers = []; p.on('worker', (w) => workers.push(w.url()));
    await p.goto(`http://localhost:${P.web}/register?u=cleo#invite=${await invitation()}`); await p.getByText('cleo@tomex.com is available.').waitFor();
    await p.getByLabel('Password', { exact: true }).fill(PASSWORD); await p.getByLabel('Confirm password').fill(PASSWORD); await p.getByRole('button', { name: 'Create account' }).click(); await p.getByText('cleo@tomex.com is ready').waitFor();
    await p.getByRole('checkbox').check(); await p.getByRole('button', { name: 'Open my inbox' }).click(); await p.getByText('Welcome to Tomex').first().waitFor();
    assert.equal(workers.length, 1, 'the sum ran in the background'); assert.deepEqual(wrong, []);
  });
  await check('suspended account: signed out, outside mail is still kept, and it all comes back. Unknown addresses and relaying are refused and logged', async () => {
    const [{ id }] = (await owner.query(`select id from users where username = 'ben'`)).rows;
    await does('suspend', 'ben'); assert.equal((await ben.get('/me')).status, 401);
    outside('While suspended', 'kept', 'ben@tomex.com');
    await until('it being filed', async () => (await owner.query(`select 1 from messages where subject = 'While suspended' and user_id = $1`, [id])).rowCount === 1);
    await does('restore', 'ben'); assert.equal((await ben.post('/auth/login', { address: 'ben', password: PASSWORD })).status, 200);
    assert.equal((await ben.download((await ben.find('While suspended')).attachments[0].id)).data.toString(), 'kept');
    outside('To nobody', 'x', 'nobody.here@tomex.com');
    // Postfix then tries to return its bounce to zoe through us, its only route here. That is relaying, and is refused and logged too.
    const refused = () => owner.query(`select recipient, times from inbound_log where outcome = 'rejected' order by recipient`).then((r) => r.rows);
    await until('both refusals', async () => (await refused()).length === 2);
    assert.deepEqual((await refused()).map((r) => [r.recipient, r.times]), [['nobody.here@tomex.com', 1], ['zoe@friend.example', 1]]);
    assert.match((await ops('trace', 'nobody.here@tomex.com')).log, /rejected/);
  });
  await check('originals: the web app hands out exactly what arrived, and never one that is locked', async () => {
    const m = await ada.find('Sent while down'), [o] = (await owner.query('select o.* from originals o join messages m on m.original_id = o.id where m.id = $1', [m.id])).rows;
    const get = async (path) => { const r = await fetch(`http://localhost:${P.web}/api/mail/${path}${path.includes('?') ? '&' : '?'}a=${ada.key}`, { headers: { cookie: ada.cookie } }); return { status: r.status, how: r.headers.get('x-tomex-original'), data: Buffer.from(await r.arrayBuffer()) }; };
    const got = await get(`messages/${m.id}/original`), kept = got.data.subarray(got.data.length - Number(o.size_bytes));
    assert.deepEqual([got.status, got.how, o.state], [200, 'as-received', 'ready']); assert.equal(sha(kept), o.sha256); assert.match(kept.toString(), /^Received: by mail\.friend\.example \(Postfix/m);
    assert.equal((await get(`messages/${(await ada.find('Accepted, not filed', 'spam')).id}/original`)).status, 410, 'one with a virus stays shut');
    const parts = (await ada.get('/mail/export')).body, file = await get(`export/part?from=${parts[0].from}&to=${parts[0].to}`);
    assert.equal(file.status, 200); assert.ok(file.data.includes(kept.subarray(-200))); assert.ok(!file.data.includes(EICAR));
    await page.goto(`http://localhost:${P.web}/mail/inbox`); await page.getByText('Sent while down').first().click(); await page.locator('.letter h1').waitFor(); await page.getByRole('button', { name: 'More', exact: true }).last().click();
    const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download message' }).click()]);
    assert.equal(sha(readFileSync(await saved.path())), sha(got.data)); assert.match(saved.suggestedFilename(), /^Sent while down\.eml$/);
  });
  await check('the relay refuses Tomex: nobody is blamed, a deleted message still leaves, and operators can see why', async () => {
    relayRefuses = true; const n = relayed.length, id = await ada.send('zoe@friend.example', 'Through the outage');
    const row = async () => (await owner.query(`select d.status, d.failure, d.fault, d.message_id from deliveries d where recipient = 'zoe@friend.example' and system_mail is null order by created_at desc limit 1`)).rows[0];
    await until('the refusal', async () => (await row())?.failure === 'service'); assert.equal((await row()).status, 'deferred'); assert.match((await row()).fault, /not verified/);
    assert.doesNotMatch(JSON.stringify((await ada.get(`/mail/messages/${id}`)).body.deliveries), /not verified/);
    for (const action of ['trash', 'delete']) assert.equal((await ada.post('/mail/act', { ids: [id], action })).status, 200);
    assert.equal((await row()).message_id, null);
    assert.equal((await owner.query(`select 1 from users where sending_paused_until is not null`)).rowCount, 0);
    for (const look of [['alerts'], ['limits']]) { const r = await ops(...look); assert.equal(r.code, 0, r.log); }
    relayRefuses = false; await owner.query(`update deliveries set next_attempt_at = now() where status = 'deferred'`);
    assert.match((await until('it leaving', () => relayed.slice(n).find((m) => m.to.includes('zoe@friend.example')), 40)).raw, /Through the outage/);
  });
  await check('a real mail server’s own bounce comes back to the signed return address and reaches the person who wrote', async () => {
    const n = relayed.length; await ada.send('lost@gone.example', 'Are you there?');
    const left = await until('it leaving', () => relayed.slice(n).find((m) => m.to.includes('lost@gone.example'))); assert.match(left.from, /^bounces\+[0-9a-f]{32}-[0-9a-f]{16}@tomex\.com$/);
    const status = async () => (await owner.query(`select status, detail from deliveries where recipient = 'lost@gone.example'`)).rows[0]; assert.equal((await status()).status, 'accepted');
    post(['sendmail', '-f', left.from, 'lost@gone.example'], left.raw); // the next provider along, which has no such person
    await until('the bounce', async () => (await status()).status === 'bounced', 40); assert.match((await status()).detail, /No such person here/);
    assert.ok((await ada.get('/mail/messages?folder=inbox')).body.items.some((m) => /lost@gone\.example/.test(m.subject + m.preview) || /deliver/i.test(m.subject)));
    post(['sendmail', '-f', left.from.replace(/.@/, (c) => (c[0] === '0' ? '1@' : '0@')), 'lost@gone.example'], left.raw); // a made-up return address
    await until('its refusal', async () => (await owner.query(`select 1 from inbound_log where outcome = 'rejected' and recipient like 'bounces+%'`)).rowCount === 1);
  });
  await check('no confirmation or reset link appears in the output of either half', async () => {
    for (const c of [web, worker, smtp]) assert.doesNotMatch(c.log, /token=|#token|setup\?/, c.label);
  });
  await check('database gone: the web answers 5xx and incoming mail is asked to come back; both recover', async () => {
    await stop(postgres, 'SIGINT');
    outside('Database outage', 'x');
    assert.ok((await fetch(`http://localhost:${P.web}/api/health`)).status >= 500);
    await until('the outside queue', () => /Temporary failure|Too many connections/.test(queue()));
    postgres = startPg();
    await until('web', async () => (await fetch(`http://localhost:${P.web}/api/health`)).ok);
    owner = await connect('owner');
    await until('arrival', () => ada.find('Database outage'), 40);
  });
  await check('backup and restore: a fresh database and bucket hold the same accounts, mail and files', async () => {
    const env = { ...process.env, PGSSLMODE: 'verify-full', PGSSLROOTCERT: `${dir}/ca.pem` };
    run(`${bin}/pg_dump`, ['-Fc', '-f', `${dir}/backup.dump`, dbUrl('owner')], { env });
    mc('mirror', 't/tomex-files', `${dir}/files-backup`);
    await owner.query('create database restored');
    run(`${bin}/pg_restore`, ['--exit-on-error', '-d', dbUrl('owner', '', 'restored'), `${dir}/backup.dump`], { env });
    const copy = await connect('owner', '', 'restored');
    for (const table of ['users', 'messages', 'attachments', 'deliveries', 'labels', 'category_choices', 'recovery_requests', 'security_events', 'audit_log', 'trusted_senders', 'inbound_log', 'settings', 'originals', 'outgoing_copies']) assert.deepEqual((await copy.query(`select count(*), md5(string_agg(t::text, '' order by t::text)) from (select * from ${table}) t`)).rows, (await owner.query(`select count(*), md5(string_agg(t::text, '' order by t::text)) from (select * from ${table}) t`)).rows, table);
    const [file] = (await copy.query(`select storage_key from attachments where filename = 'survey.pdf' limit 1`)).rows;
    assert.equal(sha(readFileSync(join(dir, 'files-backup', file.storage_key))), sha(big));
    const orphans = (await copy.query('select storage_key from attachments where storage_key is not null')).rows.filter((r) => !existsSync(join(dir, 'files-backup', r.storage_key)) && !r.storage_key.startsWith('up/'));
    assert.deepEqual(orphans, []);
    assert.ok((await copy.query(`select storage_key from originals where state = 'ready'`)).rows.every((r) => existsSync(join(dir, 'files-backup', r.storage_key))), 'originals too');
    const w = await connect('tomex_web', secrets.web, 'restored'); await w.query('select count(*) from users'); await w.end(); await copy.end();
  });
  if (image) await check('container: health turns bad when a service stops reporting, and good again', async () => {
    await until('healthy after the outage', () => healthy(worker) === 'healthy', 40);
    run('docker', ['pause', worker.box]); await owner.query(`update service_status set info = jsonb_set(info, '{at}', '0') where role = 'worker'`);
    assert.equal((await fetch(`http://localhost:${P.web}/api/health/mail`)).status, 503, 'the web app notices too');
    run('docker', ['unpause', worker.box]); await until('healthy again', () => healthy(worker) === 'healthy', 40);
    await until('the web app agreeing', async () => (await fetch(`http://localhost:${P.web}/api/health/mail`)).ok);
  });
  await check('both mail processes stop cleanly', async () => { assert.deepEqual(await Promise.all([stop(worker), stop(smtp)]), [0, 0]); });
  await owner.end();
} catch (e) {
  failed++; console.log('FAIL ', e.stack); for (const c of children) console.log(`--- ${c.label}\n${c.log.slice(-1200)}`);
} finally {
  if (failed) for (const c of [web, worker, smtp]) if (c?.log) console.log(`--- ${c.label}\n${c.log.slice(-2500)}`);
  await browser?.close(); relay.close(); try { run('postfix', ['-c', pf, 'stop'], { stdio: 'ignore' }); } catch {}
  await Promise.all([...children].map((c) => stop(c, 'SIGKILL')));
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'Both halves work apart, and recover from every failure tried.');
process.exit(failed ? 1 : 0);

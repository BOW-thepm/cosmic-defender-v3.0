/**
 * A mail provider on this machine, for tests only: Dovecot, a mail server many providers run, for IMAP, and a small SMTP server
 * in front of it with a provider's manners. It never reaches the internet, so what passes here is a local test and not proof
 * that a real provider behaves the same.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SMTPServer } from 'smtp-server';

const DOVECOT = '/usr/sbin/dovecot', NOBODY = 65534;
export const available = () => existsSync(DOVECOT) && existsSync('/usr/lib/dovecot/imap') && process.getuid?.() === 0;

const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as any; s.close(() => ok(port)); }); });
const until = async (check: () => boolean | Promise<boolean>, what: string) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`Timed out: ${what}`); };
const answers = (port: number) => new Promise<boolean>((ok) => { const s = connect(port, '127.0.0.1'); s.on('data', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });

export async function startProvider(accounts: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'provider-'));
  chmodSync(dir, 0o755);
  const passwords = new Map(Object.entries(accounts));
  const imapPort = await freePort(), imapsPort = await freePort();
  const home = (address: string) => join(dir, 'mail', address);
  mkdirSync(join(dir, 'mail'));
  chownSync(join(dir, 'mail'), NOBODY, NOBODY);
  const savePasswords = () => writeFileSync(join(dir, 'users'), [...passwords].map(([a, p]) => `${a}:{PLAIN}${p}::::::\n`).join(''), { mode: 0o644 });
  savePasswords();
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  writeFileSync(join(dir, 'dovecot.conf'), `
protocols = imap
listen = 127.0.0.1
base_dir = ${dir}/run
state_dir = ${dir}/state
log_path = ${dir}/log
ssl = yes
ssl_cert = <${dir}/cert.pem
ssl_key = <${dir}/key.pem
disable_plaintext_auth = no
auth_failure_delay = 0
mail_max_userip_connections = 50
mail_location = maildir:~/Maildir
first_valid_uid = 1
first_valid_gid = 1
passdb {
  driver = passwd-file
  args = ${dir}/users
}
userdb {
  driver = static
  args = uid=${NOBODY} gid=${NOBODY} home=${dir}/mail/%u
}
namespace inbox {
  inbox = yes
  separator = /
  mailbox Drafts {
    special_use = \\Drafts
    auto = subscribe
  }
  mailbox Sent {
    special_use = \\Sent
    auto = subscribe
  }
  mailbox Junk {
    special_use = \\Junk
    auto = subscribe
  }
  mailbox Trash {
    special_use = \\Trash
    auto = subscribe
  }
}
service imap-login {
  inet_listener imap {
    port = ${imapPort}
  }
  inet_listener imaps {
    port = ${imapsPort}
    ssl = yes
  }
}
service stats {
  unix_listener stats-writer {
    mode = 0666
  }
}
`);

  let imap: ChildProcess | undefined;
  const startImap = async () => {
    imap = spawn(DOVECOT, ['-F', '-c', join(dir, 'dovecot.conf')], { stdio: 'ignore', detached: true });
    await until(() => answers(imapPort), `Dovecot\n${existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8') : ''}`);
  };
  const stopImap = async () => { if (!imap) return; const gone = new Promise((r) => imap!.once('exit', r)); const { pid } = imap; imap.kill('SIGTERM'); await gone; imap = undefined; try { process.kill(-pid!, 'SIGKILL'); } catch { /* nobody was left */ } }; // the processes that hold connections can outlive the one that made them
  await startImap();

  let n = 0;
  /** Puts bytes into a mailbox, as the provider's own delivery does. */
  function deliver(address: string, raw: string | Buffer, folder = '') {
    const box = join(home(address), 'Maildir', folder ? `.${folder}` : '');
    const made: string[] = [];
    for (const d of [home(address), join(home(address), 'Maildir'), box, join(box, 'tmp'), join(box, 'new'), join(box, 'cur')]) if (!existsSync(d)) { mkdirSync(d); made.push(d); }
    for (const d of made) chownSync(d, NOBODY, NOBODY);
    const name = `${Math.floor(Date.now() / 1000)}.M${++n}P${process.pid}.test`, tmp = join(box, 'tmp', name);
    writeFileSync(tmp, raw);
    chownSync(tmp, NOBODY, NOBODY);
    renameSync(tmp, join(box, 'new', name));
  }

  const state = {
    /** everything the SMTP server took, whoever it was for */
    accepted: [] as { from: string; to: string[]; raw: string }[],
    signIns: 0,
    /** hangup: takes the whole message and then drops the line without a word */
    smtp: 'ok' as 'ok' | 'busy' | 'hangup' | 'refuse',
  };
  const smtp = new SMTPServer({
    authOptional: false, allowInsecureAuth: true, disabledCommands: ['STARTTLS'], logger: false, size: 30_000_000,
    onAuth(auth, _s, done) {
      state.signIns++;
      if (passwords.get(auth.username ?? '') === auth.password) return done(null, { user: auth.username });
      done(Object.assign(new Error('5.7.8 Authentication failed'), { responseCode: 535 }));
    },
    onMailFrom: (a, s, done) => done(a.address === s.user ? null : Object.assign(new Error('5.7.1 You may not send as this address'), { responseCode: 553 })),
    onRcptTo(a, _s, done) {
      if (state.smtp === 'busy' || a.address.startsWith('later@')) return done(Object.assign(new Error('4.7.1 Greylisted, try again later'), { responseCode: 451 }));
      if (state.smtp === 'refuse' || a.address.startsWith('nobody@')) return done(Object.assign(new Error('5.1.1 No such user'), { responseCode: 550 }));
      done();
    },
    onData(stream, s, done) {
      const got: Buffer[] = [];
      stream.on('data', (c) => got.push(c));
      stream.on('end', () => {
        const raw = Buffer.concat(got).toString('latin1'), from = (s.envelope.mailFrom as any).address as string, to = s.envelope.rcptTo.map((r) => r.address.toLowerCase());
        state.accepted.push({ from, to, raw });
        for (const a of to) if (passwords.has(a)) deliver(a, Buffer.from(`Return-Path: <${from}>\r\nAuthentication-Results: mail.test; dkim=pass header.d=${from.split('@')[1]}; spf=pass smtp.mailfrom=${from}; dmarc=pass header.from=${from.split('@')[1]}\r\n${raw}`, 'latin1'));
        if (state.smtp === 'hangup') return void [...(smtp as any).connections].forEach((c: any) => c._socket.destroy());
        done(null, 'OK queued as 1234');
      });
    },
  });
  smtp.on('error', () => {});
  const smtpPort = await new Promise<number>((ok) => { const l = smtp.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });

  return {
    state, deliver, dir, imapPort, imapsPort, smtpPort, startImap, stopImap,
    setPassword(address: string, password: string) { passwords.set(address, password); savePasswords(); },
    log: () => readFileSync(join(dir, 'log'), 'utf8'),
    async stop() { await stopImap(); await new Promise<void>((r) => smtp.close(() => r())); rmSync(dir, { recursive: true, force: true }); },
  };
}
export type Provider = Awaited<ReturnType<typeof startProvider>>;

/** A message as another mail server would deliver it. */
export function letter(o: { from: string; to: string; subject: string; text?: string; html?: string; id?: string; date?: string; headers?: string[]; files?: { name: string; type?: string; data: Buffer; cid?: string; disposition?: string }[] }) {
  const text = o.html ? `Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(o.html).toString('base64')}` : `Content-Type: text/plain; charset=utf-8\r\n\r\n${o.text ?? 'Hello'}`;
  const head = [...(o.headers ?? []), `From: ${o.from}`, `To: ${o.to}`, `Subject: ${o.subject}`, `Message-ID: ${o.id ?? `<${Math.random().toString(36).slice(2)}@friend.example>`}`, `Date: ${o.date ?? new Date().toUTCString()}`, 'MIME-Version: 1.0'].join('\r\n');
  if (!o.files) return `${head}\r\n${text}\r\n`;
  const parts = o.files.map((f) => `Content-Type: ${f.type ?? 'application/octet-stream'}; name="${f.name}"\r\nContent-Transfer-Encoding: base64\r\n${f.cid ? `Content-ID: <${f.cid}>\r\n` : ''}Content-Disposition: ${f.disposition ?? 'attachment'}; filename="${f.name}"\r\n\r\n${f.data.toString('base64').replace(/.{76}/g, '$&\r\n')}`);
  return `${head}\r\nContent-Type: multipart/mixed; boundary=zz\r\n\r\n${[text, ...parts].map((p) => `--zz\r\n${p}\r\n`).join('')}--zz--\r\n`;
}

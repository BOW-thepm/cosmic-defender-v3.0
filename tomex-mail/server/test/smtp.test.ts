/** Real SMTP over real sockets, both directions. Only DNS is faked. */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { after, test } from 'node:test';
import nodemailer from 'nodemailer';
import { dkimVerify } from 'mailauth';
import { SMTPServer } from 'smtp-server';
import { boot, config, delivery } from './helpers.ts';
import { setOperationsMailbox } from '../src/services/operations.ts';
import { inboundServer, processInbound } from '../src/services/inbound.ts';

const t = await boot();
const ada = await t.signUp('ada');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

const zone: Record<string, string> = {
  'tomex1._domainkey.tomex.com': `v=DKIM1; k=rsa; p=${pub}`,
  's1._domainkey.friend.example': `v=DKIM1; k=rsa; p=${pub}`,
  '_dmarc.friend.example': 'v=DMARC1; p=reject', '_dmarc.strict.example': 'v=DMARC1; p=reject',
  'open.example': 'v=spf1 ip4:127.0.0.1 -all',
};
const resolver = async (name: string, type: string) => {
  if (type === 'TXT' && zone[name]) return [[zone[name]]];
  throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
};

const received: { to: string[]; raw: Buffer }[] = [];
let mode: 'ok' | 'busy' | 'refuse' = 'ok';
const sink = new SMTPServer({
  authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'],
  onRcptTo: (a, _s, done) => done(mode === 'busy' ? Object.assign(new Error('Busy'), { responseCode: 451 }) : mode === 'refuse' ? Object.assign(new Error('No such user'), { responseCode: 550 }) : null),
  onData(stream, session, done) {
    const chunks: Buffer[] = [];
    stream.on('data', (c: Buffer) => chunks.push(c));
    stream.on('end', () => { received.push({ to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(chunks) }); done(); });
  },
});
const listen = (s: SMTPServer) => new Promise<number>((ok) => { const l = s.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });
const sinkPort = await listen(sink);
const mx = inboundServer(t.ctx, resolver);
const mxPort = await listen(mx);
after(async () => { delivery.relay().close(); await new Promise<void>((r) => sink.close(() => r())); await new Promise<void>((r) => mx.close(() => r())); await t.close(); });

(config.outbound as any).smtpUrl = `smtp://127.0.0.1:${sinkPort}`;
(config.outbound as any).dkimKey = pem;
delivery.resetRelay();

const deliveriesOf = async (id: string) => (await ada.get(`/api/mail/messages/${id}`)).body.deliveries;

test('outgoing: the relay gets signed mail that verifies, without bcc', async () => {
  const id = await ada.draft(['zoe@friend.example'], 'Grüße', '<p>Hello <b>Zoe</b></p>', { bcc: [{ name: '', address: 'quiet@friend.example' }] });
  await ada.post(`/api/mail/drafts/${id}/send`);
  await t.flush();
  assert.deepEqual((await deliveriesOf(id)).map((d: any) => d.status), ['queued', 'queued']);
  await delivery.deliverExternal(t.ctx);
  assert.deepEqual((await deliveriesOf(id)).map((d: any) => d.status), ['accepted', 'accepted']);
  assert.deepEqual(received.map((r) => r.to).sort(), [['quiet@friend.example'], ['zoe@friend.example']]);
  for (const r of received) assert.ok(!r.raw.toString().includes('quiet@'), 'bcc never appears in headers');
  const result = await dkimVerify(received[0]!.raw, { resolver } as any);
  assert.equal(result.results[0]!.status.result, 'pass');
});

test('outgoing: a busy server means retry, a refusal means a bounce notice', async () => {
  mode = 'busy';
  const id = await ada.send(['zoe@friend.example'], 'Busy signal');
  await t.flush();
  await delivery.deliverExternal(t.ctx);
  assert.equal((await deliveriesOf(id))[0].status, 'deferred');
  assert.equal(await delivery.deliverExternal(t.ctx), 0, 'backs off');
  mode = 'refuse';
  await t.db.query(`update deliveries set next_attempt_at = now() where status = 'deferred'`);
  await delivery.deliverExternal(t.ctx);
  assert.equal((await deliveriesOf(id))[0].status, 'bounced');
  assert.ok((await ada.list()).some((m) => m.subject === 'Not delivered: Busy signal'));
  mode = 'ok';
});

const client = nodemailer.createTransport({ host: '127.0.0.1', port: mxPort, secure: false, ignoreTLS: true, name: 'mail.friend.example' } as any);
const signed = nodemailer.createTransport({ host: '127.0.0.1', port: mxPort, secure: false, ignoreTLS: true, name: 'mail.friend.example', dkim: { domainName: 'friend.example', keySelector: 's1', privateKey: pem } } as any);

test('incoming: signed mail lands in the inbox with its attachment, once', async () => {
  const mail = {
    from: 'Zoe <zoe@friend.example>', to: 'Ada <ada@tomex.com>', subject: 'Holiday photos', messageId: '<photos-1@friend.example>',
    html: '<p>Look!</p><img src="cid:pic"><script>steal()</script>', attachments: [{ filename: 'pic.png', content: Buffer.from('89504e470d0a1a0a', 'hex'), cid: 'pic' }],
  };
  await signed.sendMail(mail);
  await signed.sendMail(mail);
  assert.equal(await processInbound(t.ctx), 2);
  const found = (await ada.list()).filter((m) => m.subject === 'Holiday photos');
  assert.equal(found.length, 1);
  const { body } = await ada.get(`/api/mail/messages/${found[0]!.id}`);
  assert.equal(body.auth.dkim, 'pass');
  assert.equal(body.auth.dmarc, 'pass');
  assert.doesNotMatch(body.html, /script/);
  assert.match(body.html, new RegExp(`/api/mail/attachments/${body.attachments[0].id}`));
});

test('incoming: unknown mailboxes, relaying, forged senders and programs are refused', async () => {
  const send = (o: object) => client.sendMail({ from: 'x@open.example', to: 'ada@tomex.com', subject: 's', text: 't', ...o });
  await assert.rejects(send({ to: 'ghost@tomex.com' }), /No such mailbox/);
  await assert.rejects(send({ to: 'someone@elsewhere.example' }), /No such mailbox/);
  await assert.rejects(send({ from: 'ceo@strict.example' }), /DMARC/);
  await assert.rejects(send({ from: 'security@tomex.com' }), /Unauthenticated/);
  await assert.rejects(send({ attachments: [{ filename: 'invoice.pdf.exe', content: 'MZ' }] }), /not accepted/);
  await assert.rejects(send({ to: 'postmaster@tomex.com' }), /No such mailbox/); // nobody has been chosen to read it yet
  await setOperationsMailbox(t.ctx.db, 'Test', 'ada');
  for (const role of ['postmaster', 'abuse', 'dmarc']) await send({ to: `${role}@tomex.com`, subject: `For ${role}` });
  await processInbound(t.ctx);
  const owned = await ada.list();
  for (const role of ['postmaster', 'abuse', 'dmarc']) assert.ok(owned.some((m) => m.subject === `For ${role}`));
  await send({ subject: 'Plain and fine' });
  await client.sendMail({ from: 'x@open.example', to: 'ada@tomex.com', subject: 'YOU HAVE WON BIG!!!', text: 'Claim your prize now. Act now! No risk, wire transfer.' });
  await processInbound(t.ctx);
  assert.ok((await ada.list()).some((m) => m.subject === 'Plain and fine'));
  assert.ok((await ada.list('folder=spam')).some((m) => m.subject.startsWith('YOU HAVE WON')));
});

/** Fills an empty development database with sample accounts and mail. Every company and person here is invented. */
import { randomBytes } from 'node:crypto';
import { config } from './config.ts';
import { openDatabase, type Row } from './db/index.ts';
import { addressOf, type Address } from './lib/address.ts';
import { openStore, sha256 } from './lib/storage.ts';
import { encryptField, newTotpSecret } from './lib/crypto.ts';
import { register } from './services/accounts.ts';
import { createMailbox } from './services/mailboxes.ts';
import { deliverLocal, newMessageId } from './services/delivery.ts';
import { textToHtml } from './lib/html.ts';

if (config.production) throw new Error('Sample data is for development only.');
const ctx = { db: await openDatabase(), blobs: openStore() };
const { db } = ctx;
if ((await db.query('select 1 from users limit 1')).length) {
  console.log(`The database already has accounts. Delete ${config.dataDir} to start over.`);
  process.exit(0);
}
const password = process.env.DEMO_PASSWORD ?? randomBytes(9).toString('base64url');
const twoStepKey = process.env.DEMO_TWO_STEP_KEY ?? newTotpSecret();
const client = { ip: '127.0.0.1', userAgent: 'Sample data' };
const DAY = 86_400_000;
const now = Date.now();
const ago = (days: number, hours = 0) => new Date(now - days * DAY - hours * 3_600_000);

const users: Record<string, Row> = {};
for (const [first, last] of [['Abraham', 'Johnson'], ['David', 'Okafor'], ['Sarah', 'Lindqvist'], ['Amara', 'Bello'], ['Tomas', 'Reyes'], ['Mei', 'Tanaka'], ['Kwame', 'Mensah'], ['Elena', 'Petrova'], ['Noor', 'Haddad']] as const) {
  await register(ctx, { firstName: first, lastName: last, username: first.toLowerCase(), password }, client);
  users[first] = (await db.query('select u.*, p.storage_bytes from users u join plans p on p.id = u.plan_id where username = $1', [first.toLowerCase()]))[0]!;
}
await db.query(`update users set recovery_email = username || '@personal.example' where recovery_email is null`);
await db.query('update users set recovery_email_verified_at = now(), totp_secret_enc = $1, totp_enabled_at = now()', [encryptField(twoStepKey)]);
if (config.publicService) {
  await db.query('update users set totp_secret_enc = null, totp_enabled_at = null');
  await db.query(`update settings set value = 'true' where key = 'registration_open'`);
}
await db.query(`update users set created_at = now() - interval '9 months'`);
await db.query(`update users set created_at = now() - interval '3 days' where username in ('noor','elena')`);
await db.query(`update users set role = 'owner' where username = 'amara'`);
await db.query(`update users set plan_id = 'premium' where username in ('abraham','mei')`);
await db.query(`update messages set date = now() - interval '9 months', is_read = true`);
await db.query('delete from rate_limits');
await db.query('delete from sessions');

const abraham = users.Abraham!;
const me: Address = { name: 'Abraham Johnson', address: addressOf('abraham') };
const inside = (n: string): Address => ({ name: `${users[n]!.first_name} ${users[n]!.last_name}`, address: addressOf(users[n]!.username) });

const labels: Record<string, string> = {};
for (const [name, color] of [['Family', 'rose'], ['Work', 'sea'], ['Travel', 'sky'], ['Receipts', 'marigold']]) {
  labels[name!] = (await db.query('insert into labels (user_id, name, color) values ($1,$2,$3) returning id', [abraham.id, name, color]))[0]!.id;
}
await db.query(`insert into rules (user_id, field, contains, action, label_id) values ($1,'subject','receipt','label',$2)`, [abraham.id, labels.Receipts]);

interface Sample { from: Address; subject: string; text?: string; html?: string; at: Date; label?: string; read?: boolean; star?: boolean; important?: boolean; archive?: boolean; files?: [string, string, string][]; replyTo?: string; cc?: Address[] }

async function receive(s: Sample) {
  const messageId = newMessageId();
  const files = await Promise.all((s.files ?? []).map(async ([filename, contentType, body]) => {
    const data = Buffer.from(body);
    return { filename, contentType, size: data.length, storageKey: await ctx.blobs.put('blob', data), scan: 'not_scanned' as const, sha256: sha256(data) };
  }));
  const r = await deliverLocal(db, abraham, {
    from: s.from, to: [me], cc: s.cc ?? [], subject: s.subject, html: s.html ?? textToHtml(s.text!), text: s.html ? '' : s.text!, messageId, date: s.at, files,
    inReplyTo: s.replyTo ?? null, auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass', verified: s.from.address.split('@')[1]!, trusted: false },
  });
  if (!r.ok) throw new Error(r.reason);
  await db.query(`update messages set is_read = $2, is_starred = $3, is_important = $4, folder = case when $5::boolean then 'archive' else folder end where id = $1`,
    [r.id, s.read ?? false, s.star ?? false, s.important ?? false, s.archive ?? false]);
  if (s.label) await db.query('insert into message_labels values ($1,$2,$3) on conflict do nothing', [r.id, labels[s.label], abraham.id]);
  return messageId;
}

async function wrote(to: Address, subject: string, text: string, at: Date, opts: { replyTo?: string; status?: string; folder?: string } = {}) {
  const messageId = newMessageId();
  const [thread] = opts.replyTo ? await db.query('select thread_id from messages where message_id = $1 and user_id = $2', [opts.replyTo, abraham.id]) : [];
  const [m] = await db.query(
    `insert into messages (user_id, thread_id, folder, from_name, from_address, recipients_to, recipients_text, subject, preview, body_html, body_text, is_read, message_id, in_reply_to, size_bytes, date)
     values ($1, coalesce($2::uuid, gen_random_uuid()), $3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,true,$12,$13,$14,$15) returning id`,
    [abraham.id, thread?.thread_id ?? null, opts.folder ?? 'sent', me.name, me.address, JSON.stringify([to]), `${to.name} ${to.address}`, subject, text.replace(/\s+/g, ' ').slice(0, 180), textToHtml(text), text, messageId, opts.replyTo ?? null, text.length * 2, at]);
  if (!opts.folder) await db.query(`insert into deliveries (user_id, message_id, recipient, route, status, detail, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$7)`,
    [abraham.id, m!.id, to.address, to.address.endsWith(config.mailDomain) ? 'internal' : 'external', opts.status ?? 'delivered', opts.status === 'held' ? 'Not sent. Tomex is not connected to other mail providers yet.' : '', at]);
  return messageId;
}

const newsletter = `<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3efe6"><tr><td align="center" style="padding:24px">
<table width="560" cellpadding="0" cellspacing="0" style="background-color:#ffffff;font-family:Georgia,serif;color:#23302b"><tr><td style="padding:32px">
<h1 style="font-size:28px;margin:0 0 8px">The Slow Kitchen</h1><p style="color:#6b756f;margin:0 0 24px">Issue 48: things to do with a glut of tomatoes</p>
<img src="https://images.example.com/slow-kitchen/48.jpg" alt="Tomatoes on a wooden board" width="496" height="220">
<h2 style="font-size:20px">Roast them low, then leave them alone</h2><p style="line-height:1.6">Halve them, salt them, and give them three hours at 120°C. They keep for a week under oil and improve nearly everything: eggs, beans, toast, a plain bowl of rice.</p>
<h2 style="font-size:20px">A soup for the end of summer</h2><p style="line-height:1.6">One onion, two garlic cloves, a kilo of the ugliest tomatoes you own. The trick is a heel of stale bread, blended in at the end.</p>
<p><a href="https://slowkitchen.example.com/48" style="color:#2f6b4f">Read the full recipes</a></p></td></tr></table></td></tr></table>`;

const sarah1 = await receive({ from: inside('Sarah'), subject: 'Saturday at the lake', at: ago(2, 5), read: true, label: 'Family',
  text: `Hi Abraham,\n\nThe cabin is free on Saturday after all. David can drive if we leave before nine. Could you bring the small stove? Mine finally gave up.\n\nForecast says dry until evening.\n\nSarah` });
const reply1 = await wrote(inside('Sarah'), 'Re: Saturday at the lake', `Count me in. I'll bring the stove and enough coffee for three.\n\nNine is optimistic for David, but let's try.\n\nAbraham`, ago(2, 2), { replyTo: sarah1 });
await receive({ from: inside('Sarah'), subject: 'Re: Saturday at the lake', at: ago(0, 1), replyTo: reply1, star: true, label: 'Family',
  text: `Ha. I told him eight.\n\nI've put a packing list below so we don't end up with three tents and no food again:\n\n- Stove and fuel (you)\n- Coffee (you)\n- Tent, big one (me)\n- Everything else (David, as a lesson)\n\nSee you at the corner by the bakery.\n\nSarah` });
await receive({ from: inside('David'), subject: 'Slides for Thursday', at: ago(0, 3), label: 'Work', important: true, cc: [inside('Mei')],
  text: `Morning,\n\nThe draft for Thursday is attached. Slides 6 to 9 still need your numbers from the pilot. Everything else is final unless you object.\n\nMei is joining from Osaka, so could we keep it to forty minutes?\n\nDavid`,
  files: [['pilot-results.csv', 'text/csv', 'week,signups,active\n1,42,31\n2,57,44\n3,81,63\n4,96,80\n'], ['thursday-draft.txt', 'text/plain', 'Draft outline\n'.repeat(400)]] });
await receive({ from: { name: 'Northline Rail', address: 'tickets@northline.example' }, subject: 'Your booking: Leeds to Edinburgh, 12 January', at: ago(0, 6), label: 'Travel',
  text: `Your tickets are booked.\n\nSunday 12 January\nLeeds 09:14, Edinburgh Waverley 12:27\nCoach C, seat 41, by the window\n\nReference NLR-7K2Q9\n\nShow this message or your reference at the barrier. You can change the time of travel up to two hours before you leave.`, files: [['ticket-NLR-7K2Q9.txt', 'text/plain', 'NLR-7K2Q9 Coach C Seat 41\n']] });
await receive({ from: { name: 'The Slow Kitchen', address: 'letters@slowkitchen.example' }, subject: 'Things to do with a glut of tomatoes', at: ago(0, 9), html: newsletter });
await receive({ from: { name: 'Harbour Dental', address: 'reception@harbourdental.example' }, subject: 'Your check-up on Tuesday at 10:20', at: ago(1, 1), text: `Hello Abraham,\n\nThis is a reminder of your check-up on Tuesday at 10:20 with Dr Imani Osei.\n\nIf you need another time, call us before noon on Monday.` });
await receive({ from: { name: 'Fold & Press', address: 'orders@foldandpress.example' }, subject: 'Receipt for order 20418', at: ago(1, 4), read: true, text: `Thank you for your order.\n\nTwo linen shirts, collected in store: 118.00\nHem alteration: 12.00\n\nTotal paid: 130.00\n\nKeep this receipt for returns within 30 days.` });
await receive({ from: inside('Mei'), subject: 'Notes from the Osaka visit', at: ago(1, 7), label: 'Work', read: true, text: `Hi Abraham,\n\nShort version: they liked the pilot and want to see it running with a second team before they commit.\n\nThree things they asked for:\n1. A weekly summary they can forward\n2. Somewhere to see who changed what\n3. An honest list of what doesn't work yet\n\nI said yes to all three. Sorry.\n\nMei` });
await receive({ from: { name: 'City Library', address: 'loans@citylibrary.example' }, subject: 'Two books are due on Friday', at: ago(3, 2), read: true, text: `These loans are due on Friday:\n\nThe Living Mountain, Nan Shepherd\nInvisible Cities, Italo Calvino\n\nNobody is waiting for either, so you can renew both online.` });
await receive({ from: { name: 'Ruth Johnson', address: 'ruth.johnson@example.org' }, subject: 'Photographs of your grandfather', at: ago(4, 3), star: true, read: true, label: 'Family', text: `Dear Abraham,\n\nI found the box we talked about. There are eleven photographs, and one is him outside the post office in 1961 with the bicycle he always claimed he never fell off.\n\nI'll have them copied before I send anything. Tell me which address is best.\n\nLove,\nAunt Ruth` });
await receive({ from: { name: 'Kestrel Energy', address: 'billing@kestrel.example' }, subject: 'Your November statement is ready', at: ago(6), read: true, label: 'Receipts', text: `Your statement for November is ready.\n\nUsed: 212 kWh\nAmount: 61.40, taken by direct debit on the 28th\n\nThat is 9% less than last November.` });
await receive({ from: { name: 'Open Hours Studio', address: 'hello@openhours.example' }, subject: 'Pottery on Wednesdays: one place left', at: ago(7), read: true, text: `Hello,\n\nA place has come up in the Wednesday evening group, 18:30 to 20:30, starting in January. You were first on the list.\n\nReply by Sunday and it's yours.` });
await receive({ from: inside('Kwame'), subject: 'Contract, final version', at: ago(9), read: true, label: 'Work', archive: true, text: `Abraham,\n\nThe final version is attached with both changes we agreed. Sign whenever suits you this week.\n\nKwame`, files: [['agreement-final.txt', 'text/plain', 'Agreement\n'.repeat(900)]] });
await receive({ from: { name: 'Meridian Hotels', address: 'stay@meridian.example' }, subject: 'Receipt for your stay in Lisbon', at: ago(21), read: true, archive: true, text: 'Three nights, breakfast included.\n\nTotal paid: 342.00' });
await receive({ from: { name: 'Prize Office', address: 'winner@claims-desk.example' }, subject: 'CONGRATULATIONS YOU HAVE WON!!!', at: ago(1, 9), text: `You have been selected. Claim your prize now by wire transfer. 100% guaranteed, no risk. Act now!` });
await receive({ from: { name: 'Account Desk', address: 'alert@secure-notice.example' }, subject: 'Your account will be suspended', at: ago(4), html: `<p>Your account will be suspended. Verify your account immediately at <a href="https://login.secure-notice.example/x">www.yourbank.example.com</a>.</p><p>Act now.</p>` });

await wrote({ name: 'Ruth Johnson', address: 'ruth.johnson@example.org' }, 'Re: Photographs of your grandfather', `Dear Aunt Ruth,\n\nHe told me he fell off it twice.\n\nPlease send them to the flat. I'll be home all next week.\n\nLove,\nAbraham`, ago(3, 20), { status: 'held' });
await wrote(inside('Mei'), 'Re: Notes from the Osaka visit', `Three yeses is about right. I'll take the summary, you take the honest list.\n\nAbraham`, ago(1, 5));
await wrote({ name: 'Open Hours Studio', address: 'hello@openhours.example' }, 'Re: Pottery on Wednesdays: one place left', `Yes please! I'll take it.\n\nIs there anything I should bring to the first`, ago(0, 12), { folder: 'drafts' });

// A little history for the control panel.
const names = Object.keys(users);
for (let day = 13; day >= 0; day--) {
  for (let i = 0; i < 6 + ((day * 7) % 11); i++) {
    const outside = i % 6 === 5, bounced = i % 11 === 10;
    await db.query('insert into deliveries (user_id, message_id, recipient, route, status, detail, created_at, updated_at) select $1, id, $2, $3, $4, $5, $6, $6 from messages where user_id = $1 limit 1',
      [users[names[(i + day) % names.length]!]!.id, outside ? 'contact@example.org' : bounced ? addressOf('nobody.here') : addressOf(names[(i + 3) % names.length]!.toLowerCase()), outside ? 'external' : 'internal',
        outside ? 'held' : bounced ? 'bounced' : 'delivered', outside ? 'Not sent. Tomex is not connected to other mail providers yet.' : bounced ? 'There is no Tomex mailbox at that address.' : '', ago(day, i / 3)]);
  }
}
await db.query('delete from deliveries where created_at > now()');
await db.query(`insert into abuse_reports (reporter_id, sender, subject, reason, note, excerpt) values
  ($1, 'winner@claims-desk.example', 'CONGRATULATIONS YOU HAVE WON!!!', 'spam', '', null),
  ($1, 'alert@secure-notice.example', 'Your account will be suspended', 'phishing', 'The link goes somewhere other than what it says.', 'Your account will be suspended. Verify your account immediately at www.yourbank.example.com.'),
  ($2, $3, 'Quick question', 'harassment', 'Keeps writing after I asked them to stop.', null)`, [abraham.id, users.Sarah!.id, addressOf('tomas')]);
const refused: [string, string, string, string, number][] = [
  ['tickets@northline.example', 'abraham', 'delivered', '', 0], ['letters@slowkitchen.example', 'abraham', 'delivered', '', 0], ['winner@claims-desk.example', 'abraham', 'spam', '', 1],
  ['no-reply@mail.anthropic.com', 'david', 'delivered', '', 1], ['no-reply@mail.anthropic.com', 'mei', 'delivered', '', 2], ['alert@secure-notice.example', 'abraham', 'spam', '', 4],
  ['someone@example.net', 'unknown', 'rejected', 'No such mailbox', 2], ['billing@old-supplier.example', 'kwame', 'rejected', 'This mailbox is deactivated', 1], ['spoof@bank.example', 'sarah', 'rejected', 'The sender’s own policy (DMARC) says to refuse it', 3],
  ['news@slowlink.example', 'elena', 'deferred', 'Too many connections, asked to try again', 5],
];
for (const [sender, name, outcome, detail, day] of refused)
  await db.query('insert into inbound_log (sender, recipient, outcome, detail, mailbox_id, created_at, last_at) values ($1,$2,$3,$4,(select id from users where username = $5),$6,$6)', [sender, addressOf(name), outcome, detail, name, ago(day, 2)]);

// Company records: what each mailbox is for, one that changed hands, and one in every state.
if (!config.publicService) {
  const purposes = { Abraham: 'Claude account for the product lead', David: 'Claude account for the pilot team', Sarah: 'Supplier correspondence', Amara: 'Running Tomex', Tomas: 'Claude account for field research', Mei: 'Claude account for the Osaka office', Kwame: 'Contracts until the end of the pilot', Elena: 'Claude account for data analysis', Noor: 'Claude account for customer support' };
  for (const [name, purpose] of Object.entries(purposes))
    await db.query(`update mailbox_assignments set purpose = $2, assigned_by = $4, holder_contact = $3, assigned_at = (select created_at from users where id = $1) where mailbox_id = $1`, [users[name]!.id, purpose, `${name.toLowerCase()}@staff.example`, addressOf('amara')]);
  await db.query(`update mailbox_assignments set assigned_at = $2 where mailbox_id = $1`, [users.Mei!.id, ago(60)]);
  await db.query(`insert into mailbox_assignments (mailbox_id, holder_name, holder_contact, purpose, assigned_at, assigned_by, ended_at, ended_by, end_reason) values ($1,'Ines Duarte','ines@staff.example','Claude account for the Osaka office',$2,$4,$3,$4,'Ines moved to another team')`, [users.Mei!.id, ago(270), ago(60), addressOf('amara')]);
  const log = (days: number, action: string, target: string, detail: string) => db.query('insert into audit_log (actor_id, actor_name, action, target, detail, created_at) values ($1,$2,$3,$4,$5,$6)', [users.Amara!.id, addressOf('amara'), action, target, detail, ago(days)]);
  await log(60, 'Reassigned mailbox', addressOf('mei'), 'From Ines Duarte to Mei Tanaka (mei@staff.example). Reason: Ines moved to another team');
  for (const [name, status, reason, days] of [['Kwame', 'deactivated', 'Contract ended', 40], ['Elena', 'suspended', 'On leave until February', 2]] as const) {
    await db.query('update users set status = $2, status_reason = $3, status_changed_at = $4 where id = $1', [users[name]!.id, status, reason, ago(days)]);
    await log(days, status === 'suspended' ? 'Suspended mailbox' : 'Deactivated mailbox', addressOf(name.toLowerCase()), reason);
  }
  await db.query(`update users set totp_secret_enc = null, totp_enabled_at = null where username = 'noor'`);
  const shell = { id: null, name: addressOf('amara') };
  await createMailbox(ctx, shell, { username: 'joseph.lane', holderName: 'Joseph Lane', holderContact: 'joseph@staff.example', purpose: 'Claude account for the design team' });
  const old = await createMailbox(ctx, shell, { username: 'launch', holderName: 'Ines Duarte', holderContact: 'ines@staff.example', purpose: 'Launch planning, finished in spring' });
  await db.query(`update users set status = 'archived', setup_pending = null, status_reason = 'Kept for records', status_changed_at = $2 where id = $1`, [old.id, ago(120)]);
}
await db.query(`update users u set last_received_at = (select max(date) from messages where user_id = u.id and folder in ('inbox','archive','spam')), last_sent_at = (select max(created_at) from deliveries where user_id = u.id and status = 'delivered')`);

console.log(`Sample accounts are ready. Password for all of them: ${password}${config.publicService ? '' : `
Two-step sign-in key for all of them, to add to an authenticator app: ${twoStepKey}`}
  abraham   a full mailbox
  david     a new mailbox
  amara     owner, can open /admin`);
await db.close();

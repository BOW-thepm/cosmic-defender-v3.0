/** Run from the server's own shell. This is how the first owner is made, since nobody can sign up. */
import { parseArgs } from 'node:util';
import { openDatabase } from './db/index.ts';
import { addressOf, isEmail, usernameKey } from './lib/address.ts';
import { openStore } from './lib/storage.ts';
import { audit, createMailbox } from './services/mailboxes.ts';

const ROLES = ['member', 'support', 'operator', 'owner'];
const { positionals, values } = parseArgs({ allowPositionals: true, options: { holder: { type: 'string' }, contact: { type: 'string' }, purpose: { type: 'string' }, role: { type: 'string' } } });
const shell = { id: null, name: 'Server shell' };
const usage = () => {
  console.error(`Usage:
  npm run admin -- create <username> --holder "Full Name" --contact <their email> --purpose "What it is for" [--role owner]
  npm run admin -- <username> [owner|operator|support|member]`);
  process.exit(1);
};

const db = await openDatabase();
if (positionals[0] === 'create') {
  const { holder = '', contact = '', purpose = '', role = 'owner' } = values;
  if (!positionals[1] || holder.length < 3 || !isEmail(contact) || purpose.length < 3 || !ROLES.includes(role)) usage();
  const made = await createMailbox({ db, blobs: openStore() }, shell, { username: positionals[1]!, holderName: holder, holderContact: contact, purpose, role })
    .catch(async (err) => { console.error(err.message); await db.close(); process.exit(1); });
  console.log(`${made.address} is ready, as ${role}. ${made.handoff.via === 'email' ? `A setup link is on its way to ${contact}.` : `Give this link to its holder. It works once, for 72 hours:\n${made.handoff.link}`}`);
} else {
  const [username, role = 'owner'] = positionals;
  if (!username || !ROLES.includes(role)) usage();
  const rows = await db.query(`update users set role = $2 where username_key = $1 and status = 'active' returning username`, [usernameKey(username!.split('@')[0]!), role]);
  if (rows.length) await audit(db, shell, 'Changed role', addressOf(rows[0]!.username), `to ${role}`);
  console.log(rows.length ? `${rows[0]!.username} is now ${role}.` : `No active mailbox named ${username}.`);
}
await db.close();

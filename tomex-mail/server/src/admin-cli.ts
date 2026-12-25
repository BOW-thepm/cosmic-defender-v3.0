/**
 * Run from the server's own shell. This is how the first owner is made, since nobody can sign up, and the last way back in
 * when every owner has lost access. Everything it does is written to the activity log, and the remaining owners are told.
 */
import { parseArgs } from 'node:util';
import type { Role } from './context.ts';
import { openDatabase } from './db/index.ts';
import { isEmail, usernameKey } from './lib/address.ts';
import { openStore } from './lib/storage.ts';
import { changeRole, createMailbox, lockChanges, ownerGaps, ownerReadiness } from './services/mailboxes.ts';

const ROLES = ['member', 'support', 'operator', 'owner'];
const { positionals, values } = parseArgs({ allowPositionals: true, options: { holder: { type: 'string' }, contact: { type: 'string' }, purpose: { type: 'string' }, role: { type: 'string' } } });
const shell = { id: null, name: 'Server shell' };
const usage = () => {
  console.error(`Usage:
  npm run admin -- create <username> --holder "Full Name" --contact <their email> --purpose "What it is for" [--role owner]
  npm run admin -- <username> <owner|operator|support|member>
  npm run admin -- owners`);
  process.exit(1);
};

const db = await openDatabase();
if (positionals[0] === 'create') {
  const { holder = '', contact = '', purpose = '', role = 'owner' } = values;
  if (!positionals[1] || holder.length < 3 || !isEmail(contact) || purpose.length < 3 || !ROLES.includes(role)) usage();
  const made = await createMailbox({ db, blobs: openStore() }, shell, { username: positionals[1]!, holderName: holder, holderContact: contact, purpose, role })
    .catch(async (err) => { console.error(err.message); await db.close(); process.exit(1); });
  console.log(`${made.address} is ready, as ${role}. ${made.handoff.via === 'email' ? `A setup link is on its way to ${contact}.` : `Give this link to its holder. Don't paste it into a ticket or a log. It works once, and expires in ${made.handoff.hours} hours:\n${made.handoff.link}`}`);
} else if (positionals[0] === 'owners') {
  const { owners, ready, needed } = await ownerReadiness(db);
  for (const o of owners) console.log(`${o.address}: ${o.gaps.length ? o.gaps.join(', ') : 'ready'}`);
  console.log(`${ready} of the ${needed} owners you need are ready.`);
} else {
  const [username, role] = positionals;
  if (!username || !role || !ROLES.includes(role)) usage();
  try {
    console.log(await db.tx(async (q) => {
      await lockChanges(q);
      const [u] = await q.query('select * from users where username_key = $1 for update', [usernameKey(username!.split('@')[0]!)]);
      if (!u) return `No mailbox named ${username}.`;
      await changeRole(q, shell, u, role as Role);
      const gaps = role === 'owner' ? await ownerGaps(q, u) : [];
      return `${u.username} is now ${role}.${gaps.length ? ` Still to put right: ${gaps.join(', ')}.` : ''}`;
    }));
  } catch (err) { console.error((err as Error).message); process.exitCode = 1; }
}
await db.close();

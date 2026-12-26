/**
 * "npm run personal -- delete <address>": deletes a mailbox and all its mail at the provider, for good. Only for one that has
 * already been removed in Tomex, and only after the address has been typed again. Nothing on the website can do this.
 */
import { createInterface } from 'node:readline/promises';
import { openDatabase } from './db/index.ts';
import { canMake, deleteMailbox, HostingError } from './lib/hosting.ts';

const address = (process.argv[3] ?? '').trim().toLowerCase();
const stop = (why: string): never => { console.error(`${why}\nNothing was deleted.`); process.exit(1); };
if (!/^[^\s@]+@[^\s@]+$/.test(address)) stop('Name the whole address: npm run personal -- delete name@example.com');
if (!canMake()) stop('MAIL_API_USER and MAIL_API_TOKEN aren’t both set in the file .env.');
const db = await openDatabase();
const [row] = await db.query(`select state, exists (select 1 from mailboxes m where m.address = a.address) as here from addresses a where address = $1`, [address]);
if (!row || row.state !== 'live') stop(row?.state === 'deleted' ? `${address} was deleted before.` : `Tomex has no mailbox called ${address}.`);
if (row!.here) stop(`${address} is still open in Tomex. Remove it first under Account, then Mailboxes. The address an account signs in with can’t be removed.`);
const ask = createInterface({ input: process.stdin, output: process.stdout });
const typed = await ask.question(`This deletes ${address} and every message in it. It can’t be undone, and nobody can use the address in Tomex again.\nType the address to go on: `);
ask.close();
if (typed.trim().toLowerCase() !== address) stop('That isn’t the same address.');
try {
  if (!await deleteMailbox(address)) { console.error(`The provider still has ${address}. Wait a minute and run this again.`); process.exit(1); }
} catch (err) { console.error(`The provider didn’t do it (${(err as HostingError).code}). Run this again, or delete it on the provider’s website.`); process.exit(1); }
await db.query(`update addresses set state = 'deleted', secret_enc = null where address = $1`, [address]);
console.log(`${address} is deleted.`);
process.exit(0);

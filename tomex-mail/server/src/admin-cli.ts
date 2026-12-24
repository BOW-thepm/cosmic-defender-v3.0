/** Grants a staff role from the server's own shell, which is how the first owner is made. */
import { openDatabase } from './db/index.ts';
import { usernameKey } from './lib/address.ts';

const [username, role = 'owner'] = process.argv.slice(2);
if (!username || !['member', 'support', 'operator', 'owner'].includes(role)) {
  console.error('Usage: npm run admin -- <username> [owner|operator|support|member]');
  process.exit(1);
}
const db = await openDatabase();
const rows = await db.query('update users set role = $2 where username_key = $1 returning username', [usernameKey(username.split('@')[0]!), role]);
if (rows.length) await db.query('insert into audit_log (actor_name, action, target, detail) values ($1,$2,$3,$4)', ['Server shell', 'Changed role', rows[0]!.username, role]);
console.log(rows.length ? `${rows[0]!.username} is now ${role}.` : `No account named ${username}.`);
await db.close();

/**
 * Runs Tomex on this computer, for this computer only, with its mailboxes at the provider. Its data stays in .data/<domain>.
 *   npm run personal              starts it, and prints an invitation link while there is no account
 *   npm run personal -- invite    starts it, and prints a link for one more person
 *   npm run personal -- check     looks at the settings, and changes nothing
 *   npm run personal -- dns       lists the DNS records the provider wants, and changes nothing
 *   npm run personal -- delete <address>   deletes a mailbox you removed in Tomex, for good. Stop Tomex first
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..'), ask = process.argv[2] ?? '';
if (!['', 'invite', 'check', 'dns', 'delete'].includes(ask)) { console.error('Use "npm run personal", or add "-- invite", "-- check", "-- dns" or "-- delete <address>".'); process.exit(1); }
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
process.env.TOMEX_MODE = 'personal';
process.env.HOST = '127.0.0.1'; // nothing else on the network can open it
// Addresses are permanent, so each domain has its own data. A trial on one never mixes with the real thing on another.
process.env.DATA_DIR ??= join(root, '.data', (process.env.MAIL_DOMAIN || 'tomexmail.com').toLowerCase().replace(/[^a-z0-9.-]/g, ''));
if (ask === 'check' || ask === 'dns') await import('../server/src/check.ts');
if (ask === 'delete') await import('../server/src/delete-mailbox.ts');
if (!existsSync(join(root, 'web/dist/index.html'))) {
  const built = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (built.status) process.exit(built.status ?? 1);
}
const { db } = await import('../server/src/main.ts');
const { invite, withdrawUnused, INVITE_DAYS } = await import('../server/src/services/invitations.ts');
const first = !(await db.query('select 1 from owner limit 1')).length;
console.log(`\nTomex is ready. Open http://localhost:${process.env.PORT ?? 4000}`);
if (!process.env.MAIL_API_TOKEN || !process.env.MAIL_API_USER) console.log('\nNobody can sign up yet: put MAIL_API_USER= and MAIL_API_TOKEN= in the file .env, then start Tomex again.');
else if (first || ask === 'invite') {
  if (first) await withdrawUnused(db);
  console.log(`\n${first ? 'Create your account with this link' : 'A link for one new account'}. It works once, for ${INVITE_DAYS} days:\n${await invite(db)}`);
}
console.log('\nTo stop it, press Ctrl and C here.\n');

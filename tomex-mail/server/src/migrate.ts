/** Applies pending migrations, then the permissions of the limited logins. Run it before starting a new version. */
import { config } from './config.ts';
import { migrate, openDatabase } from './db/index.ts';

const db = await openDatabase({ url: process.env.MIGRATE_DATABASE_URL ?? config.databaseUrl, migrate: true });
const { limitedLogins } = await migrate(db);
console.log((await db.query('select name from migrations order by name')).map((r) => r.name).join('\n'));
console.log(limitedLogins.length ? `Permissions set for ${limitedLogins.join(', ')}.` : 'None of tomex_web, tomex_mail and tomex_ops exist, so no permissions were set.');
await db.close();

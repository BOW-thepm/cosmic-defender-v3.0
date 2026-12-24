/** Applies pending migrations, then the permissions of the two limited logins. Run it before starting a new version. */
import { config } from './config.ts';
import { migrate, openDatabase } from './db/index.ts';

const db = await openDatabase({ url: process.env.MIGRATE_DATABASE_URL ?? config.databaseUrl, migrate: true });
const { limitedLogins } = await migrate(db);
console.log((await db.query('select name from migrations order by name')).map((r) => r.name).join('\n'));
console.log(limitedLogins ? 'Permissions set for tomex_web and tomex_mail.' : 'Logins tomex_web and tomex_mail do not exist, so no permissions were set.');
await db.close();

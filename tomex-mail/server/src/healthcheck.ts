/** Container health: this machine's process has written a valid note recently, which needs the database and a live event loop. */
import { hostname } from 'node:os';
import { config } from './config.ts';
import { openDatabase } from './db/index.ts';
import { STALE_SECONDS } from './services/status.ts';

const db = await openDatabase();
const roles = config.processes.filter((p) => p !== 'api');
const rows = await db.query(`select 1 from service_status where instance = any($1::text[]) and seen_at > now() - make_interval(secs => $2)`, [roles.map((r) => `${hostname()}/${r}`), STALE_SECONDS]);
await db.close();
process.exit(rows.length === roles.length ? 0 : 1);

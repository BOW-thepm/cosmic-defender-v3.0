/** Run on the mail host: tries accepted mail that was set aside again. */
import { openDatabase } from './db/index.ts';

const db = await openDatabase();
const rows = await db.query(`update inbound_queue set status = 'queued', attempts = 0, next_attempt_at = now() where status = 'failed' returning id`);
console.log(`${rows.length} queued again.`);
await db.close();

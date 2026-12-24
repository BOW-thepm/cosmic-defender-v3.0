import type { Database, Queryable, Row } from './db/index.ts';
import type { BlobStore } from './lib/storage.ts';

export interface Ctx { db: Database; blobs: BlobStore }
export interface Client { ip: string; userAgent: string }
/** A signed-in person: the users row joined with their plan. */
export interface Viewer extends Row {
  id: string; username: string; role: Role; plan_id: string; session_id: string;
}
export type Role = 'member' | 'support' | 'operator' | 'owner';

export async function setting<T>(q: Queryable, key: string): Promise<T> {
  const [row] = await q.query('select value from settings where key = $1', [key]);
  return row!.value as T;
}

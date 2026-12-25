import type { Database, Queryable, Row } from './db/index.ts';
import type { BlobStore } from './lib/storage.ts';

export interface Ctx { db: Database; blobs: BlobStore }
export interface Client { ip: string; userAgent: string }
/** A signed-in account: the users row joined with its limits. Everyone has the same standing. There are no staff accounts. */
export interface Viewer extends Row { id: string; username: string; session_id: string }

export async function setting<T>(q: Queryable, key: string): Promise<T> {
  const [row] = await q.query('select value from settings where key = $1', [key]);
  return row!.value as T;
}

export interface FlowLimits { outside: number; connections: number; messages: number; mailbox_network: number; mailbox: number; mailbox_mb: number }
const FLOW: FlowLimits = { outside: 1000, connections: 300, messages: 1000, mailbox_network: 100, mailbox: 500, mailbox_mb: 500 };
export const flowLimits = async (q: Queryable): Promise<FlowLimits> => ({ ...FLOW, ...await setting<Partial<FlowLimits>>(q, 'flow_limits') });

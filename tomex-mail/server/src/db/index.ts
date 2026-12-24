import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.ts';

export type Row = Record<string, any>;
export interface Queryable {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Database extends Queryable {
  kind: 'postgres' | 'embedded';
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

async function connectPostgres(url: string): Promise<Database> {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, Number); // bigint: every value here fits a double
  const pool = new pg.Pool({ connectionString: url, max: config.databasePool, idleTimeoutMillis: 5000 });
  pool.on('error', (err) => console.error('postgres pool error', err.message));
  const wrap = (c: { query: (t: string, p?: any[]) => Promise<{ rows: any[] }> }): Queryable => ({
    query: async (text, params) => (await c.query(text, params as any[])).rows,
  });
  return {
    kind: 'postgres',
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn(wrap(client));
        await client.query('commit');
        return result;
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** PostgreSQL compiled to WASM, in-process. For development, tests and demos: one process only. */
async function connectEmbedded(dir?: string): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir ? { dataDir: dir } : {});
  const wrap = (c: { query: (t: string, p?: any[]) => Promise<{ rows: any[] }> }): Queryable => ({
    query: async (text, params) => (await c.query(text, params as any[])).rows,
  });
  return {
    kind: 'embedded',
    ...wrap(lite),
    tx: (fn) => lite.transaction((t) => fn(wrap(t as any))) as Promise<any>,
    close: () => lite.close(),
  };
}

async function migrate(db: Database) {
  // Several copies can start at once; the first one applies each step and the rest wait, then see it done.
  const lock = (q: Queryable) => q.query('select pg_advisory_xact_lock(7236401)');
  await db.tx(async (q) => { await lock(q); await q.query('create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())'); });
  const dir = join(import.meta.dirname, 'migrations');
  const applied = new Set((await db.query('select name from migrations')).map((r) => r.name));
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (applied.has(name)) continue;
    await db.tx(async (q) => {
      await lock(q);
      if ((await q.query('select 1 from migrations where name = $1', [name])).length) return;
      for (const statement of splitSql(readFileSync(join(dir, name), 'utf8'))) await q.query(statement);
      await q.query('insert into migrations (name) values ($1)', [name]);
    });
  }
}

/** Splits on semicolons outside $$ bodies; both drivers prepare one statement at a time. */
function splitSql(sql: string): string[] {
  const parts = sql.replace(/--.*$/gm, '').split('$$');
  const out: string[] = [];
  let current = '';
  parts.forEach((part, i) => {
    if (i % 2) {
      current += `$$${part}$$`;
      return;
    }
    const pieces = part.split(';');
    pieces.forEach((piece, j) => {
      current += piece;
      if (j < pieces.length - 1) {
        if (current.trim()) out.push(current);
        current = '';
      }
    });
  });
  if (current.trim()) out.push(current);
  return out;
}

export async function openDatabase(opts: { memory?: boolean; url?: string } = {}): Promise<Database> {
  const url = opts.url ?? (opts.memory ? undefined : config.databaseUrl);
  if (!url && !opts.memory && config.production) throw new Error('DATABASE_URL is required in production.');
  const db = url ? await connectPostgres(url) : await connectEmbedded(opts.memory ? undefined : join(config.dataDir, 'pg'));
  await migrate(db);
  return db;
}

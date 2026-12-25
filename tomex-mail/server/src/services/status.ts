/**
 * How the two halves see each other. The mail host writes a signed note every few seconds; the web app reads it.
 * They never open a connection to one another, and a note without a valid signature is ignored.
 */
import { createPublicKey } from 'node:crypto';
import { hostname } from 'node:os';
import { config } from '../config.ts';
import type { Queryable } from '../db/index.ts';
import { certificateExpires } from '../lib/certificate.ts';
import { recentFaults } from '../lib/log.ts';
import { scannerVersion } from '../lib/clamav.ts';
import { signInternal, verifyInternal } from '../lib/crypto.ts';

export const BEAT_SECONDS = 15, STALE_SECONDS = 90;
export type Role = 'worker' | 'smtp';

/** The database keeps an object's keys in an order of its own. */
const sorted = (o: object) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));
const seal = (role: string, instance: string, info: { at: number; [k: string]: unknown }) =>
  `${role}\n${instance}\n${JSON.stringify(sorted(info).filter(([k]) => k !== 'sig').map(([k, v]) => [k, v && typeof v === 'object' ? sorted(v) : v]))}`;

async function describe(role: Role) {
  const { outbound, inbound } = config;
  if (role === 'smtp') return { mailHost: config.mailHost, port: inbound.port!, tls: Boolean(inbound.tlsCertFile && inbound.tlsKeyFile), tlsExpires: certificateExpires(), faults: recentFaults() };
  let scanner = 'none';
  if (config.clamd) scanner = await scannerVersion().catch(() => 'down');
  return {
    faults: recentFaults(), outbound: Boolean(outbound.smtpUrl), dkimSelector: outbound.dkimSelector, scanner,
    dkimPublic: outbound.dkimKey ? createPublicKey(outbound.dkimKey).export({ type: 'spki', format: 'der' }).toString('base64') : null,
  };
}

export async function beat(q: Queryable, role: Role) {
  const instance = `${hostname()}/${role}`;
  const [clock] = await q.query('select extract(epoch from clock_timestamp())::float8 as now');
  const info: any = { at: Math.floor(clock!.now), ...(await describe(role)) };
  info.sig = signInternal(seal(role, instance, info));
  await q.query(
    `insert into service_status (instance, role, info) values ($1,$2,$3::jsonb)
     on conflict (instance) do update set info = excluded.info, seen_at = now()`, [instance, role, JSON.stringify(info)]);
}

export interface MailStatus {
  worker: 'up' | 'down' | 'never'; smtp: 'up' | 'down' | 'never';
  /** Unix seconds of the last valid note from either process. */
  lastSeen: number | null;
  outbound: boolean; inbound: boolean; inboundTls: boolean; mailHosts: string[];
  /** When the incoming server's certificate ends, in unix seconds. */
  tlsExpires: number | null;
  /** How often each part failed in the last ten minutes, over all running processes. */
  faults: Record<string, number>;
  scanner: string; dkimSelector: string; dkimPublic: string | null;
}

/** Settings are the last ones reported, even when the mail host has gone quiet; "worker" and "smtp" say whether it has. */
export async function mailStatus(q: Queryable): Promise<MailStatus> {
  const rows = (await q.query(`select instance, role, info, extract(epoch from now())::float8 as now from service_status`))
    .filter((r) => verifyInternal(seal(r.role, r.instance, r.info), r.info.sig))
    .sort((a, b) => b.info.at - a.info.at);
  const of = (role: Role) => rows.filter((r) => r.role === role);
  const fresh = (r: any) => r.now - r.info.at < STALE_SECONDS;
  const state = (role: Role) => (!of(role).length ? 'never' : of(role).some(fresh) ? 'up' : 'down');
  const faults: Record<string, number> = {};
  for (const r of rows.filter(fresh)) for (const [part, n] of Object.entries(r.info.faults ?? {})) faults[part] = (faults[part] ?? 0) + Number(n);
  const worker = of('worker')[0]?.info, smtp = of('smtp')[0]?.info;
  return {
    worker: state('worker'), smtp: state('smtp'), lastSeen: rows[0]?.info.at ?? null,
    outbound: worker?.outbound ?? false, inbound: Boolean(smtp?.port), inboundTls: Boolean(smtp?.tls), mailHosts: [...new Set(of('smtp').map((r) => r.info.mailHost as string))],
    tlsExpires: smtp?.tlsExpires ?? null, faults, scanner: worker?.scanner ?? 'none', dkimSelector: worker?.dkimSelector ?? config.outbound.dkimSelector, dkimPublic: worker?.dkimPublic ?? null,
  };
}

/** What a person needs to know before relying on mail that leaves Tomex. */
export const sending = (s: MailStatus): 'on' | 'delayed' | 'off' => (!s.outbound ? 'off' : s.worker === 'up' ? 'on' : 'delayed');

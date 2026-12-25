/** One line of JSON for each thing worth knowing, so a log service can search and count them. Never holds an address, a subject or a link. */
import { hostname } from 'node:os';
import { config } from '../config.ts';
import { brief } from './errors.ts';

type Fields = Record<string, string | number | boolean | null | undefined>;
export function log(level: 'info' | 'warn' | 'error', event: string, fields: Fields = {}) {
  console[level](JSON.stringify({ time: new Date().toISOString(), level, event, service: config.processes.join('+'), host: hostname(), ...fields }));
}

export type Component = 'api' | 'storage' | 'database' | 'relay' | 'scanner' | 'spam_filter' | 'spool' | 'inbound' | 'worker' | 'alerts' | 'imap';
const recent = new Map<Component, number[]>();
const WINDOW = 10 * 60_000;

/** Something Tomex depends on went wrong. It is logged, and counted so that the health check can raise an alert when it keeps happening. */
export function fault(component: Component, err: unknown, fields: Fields = {}) {
  log('error', `${component}_failed`, { ...fields, error: brief(err) });
  const times = (recent.get(component) ?? []).filter((t) => t > Date.now() - WINDOW).slice(-999);
  recent.set(component, [...times, Date.now()]);
}
/** How often each part failed in the last ten minutes, in this process. Travels with the process's signed status note. */
export const recentFaults = (): Record<string, number> => Object.fromEntries([...recent].map(([c, t]) => [c, t.filter((x) => x > Date.now() - WINDOW).length]).filter(([, n]) => n));
export const clearFaults = () => recent.clear();

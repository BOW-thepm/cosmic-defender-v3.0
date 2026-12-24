const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const full = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const month = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const dateOnly = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
export const daysAgo = (iso: string) => Math.round((midnight(new Date()) - midnight(new Date(iso))) / 86_400_000);

export function shortDate(iso: string) {
  const d = new Date(iso), n = daysAgo(iso);
  if (n === 0) return time.format(d);
  return d.getFullYear() === new Date().getFullYear() || n < 180 ? day.format(d) : `${day.format(d)} ${d.getFullYear()}`;
}
export const fullDate = (iso: string) => full.format(new Date(iso));
export const longDate = (iso: string) => dateOnly.format(new Date(iso));
export function dayGroup(iso: string) {
  const n = daysAgo(iso);
  if (n < 0) return 'Scheduled';
  if (n === 0) return 'Today';
  if (n === 1) return 'Yesterday';
  if (n < 7) return 'This week';
  if (n < 14) return 'Last week';
  return month.format(new Date(iso));
}
export function bytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < 3);
  return `${n >= 10 || Number.isInteger(n) ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}
export const who = (p: { name: string; address: string }) => p.name || p.address;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const isEmail = (v: string) => /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/i.test(v);

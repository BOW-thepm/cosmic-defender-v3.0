// Origin allowlist for the relay's WebSocket endpoints. Entries are exact origins, or
// patterns where `*` stands for ONE hyphen-free token of letters and digits (the form of a
// Vercel per-deployment hash). A `*` never spans a hyphen, so another Vercel team whose
// slug merely ends in the same words cannot match.
export function originAllowed(origin, list) {
  if (!origin) return false;
  return String(list || '').split(',').map(s => s.trim()).filter(Boolean).some(p => {
    if (p === origin) return true;
    if (!p.includes('*')) return false;
    const re = new RegExp('^' + p.split('*').map(x => x.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('[a-z0-9]+') + '$');
    return re.test(origin);
  });
}

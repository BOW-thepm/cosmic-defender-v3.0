// Persistence — byte-for-byte compatible with the original build.
// Everything lives in one JSON object under localStorage key `cd_v3`; existing
// player data (scores, medals, unlock progress) is read as-is and never reset.
export const STORAGE_KEY = 'cd_v3';

function read(store) {
  try { return JSON.parse(store.getItem(STORAGE_KEY) || '{}') || {}; } catch { return {}; }
}

export function createStorage(store) {
  return {
    get(k, d) {
      try { const s = read(store); return s[k] !== undefined ? s[k] : d; } catch { return d; }
    },
    set(k, v) {
      try { const s = read(store); s[k] = v; store.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* storage full or blocked */ }
    },
  };
}

const memoryStore = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

export const LS = createStorage(typeof localStorage !== 'undefined' ? localStorage : memoryStore());

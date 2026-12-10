// Device identity and the list of paired devices (docs/PHASE2_1_PLAN.md §5.1).
// Stored in IndexedDB database `cd-net`, separate from game progress (`cd_v3`), which
// this module never reads or writes. The identity private key is a non-extractable
// CryptoKey: the browser stores it, it can sign, and no script can read it out.
import { generateSigningKey, b64url, fingerprintOf, deviceIdOf } from './crypto.js';

const DB = 'cd-net', STORE = 'kv';
export const FLAG_KEY = 'cd_net';   // localStorage: "1" once this device has paired, so the
                                   // game only loads networking code when it is needed

function idbStore() {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = (mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), q = fn(t.objectStore(STORE));
    t.oncomplete = () => res(q && q.result);
    t.onerror = t.onabort = () => rej(t.error);
  }));
  return {
    get: k => tx('readonly', s => s.get(k)),
    set: (k, v) => tx('readwrite', s => s.put(v, k)),
    del: k => tx('readwrite', s => s.delete(k)),
  };
}

/** In-memory store with the same interface, for tests and for browsers without IndexedDB. */
export function memoryStore() {
  const m = new Map();
  return { get: async k => m.get(k), set: async (k, v) => { m.set(k, v); }, del: async k => { m.delete(k); } };
}

export function defaultStore() {
  try { if (typeof indexedDB !== 'undefined') return idbStore(); } catch { /* private mode etc. */ }
  return memoryStore();
}

export class Identity {
  constructor(store = defaultStore()) { this.store = store; this.key = null; }

  /** Load this device's identity key, creating it on first use. */
  async load() {
    if (this.key) return this.key;
    let k = await this.store.get('identity');
    if (!k || !k.privateKey || !k.pub) {
      const g = await generateSigningKey();
      k = { privateKey: g.privateKey, publicKey: g.publicKey, pub: g.pub, created: new Date().toISOString() };
      await this.store.set('identity', k);
    }
    this.key = { privateKey: k.privateKey, pub: new Uint8Array(k.pub), pubB64: b64url(new Uint8Array(k.pub)) };
    this.key.fingerprint = await fingerprintOf(this.key.pub);
    this.key.deviceId = await deviceIdOf(this.key.pub);
    return this.key;
  }

  async pairings() { return (await this.store.get('pairings')) || []; }

  /** Save or replace a pairing (record from pairingProtocol.makeRecord plus local fields). */
  async savePairing(p) {
    const list = (await this.pairings()).filter(x => x.pairingId !== p.pairingId);
    list.push({ ...p, lastUsed: p.lastUsed || null });
    await this.store.set('pairings', list);
    try { localStorage.setItem(FLAG_KEY, '1'); } catch { /* no storage */ }
    return list;
  }

  async touchPairing(pairingId, when = new Date().toISOString()) {
    const list = await this.pairings();
    const p = list.find(x => x.pairingId === pairingId);
    if (p) { p.lastUsed = when; await this.store.set('pairings', list); }
    return p || null;
  }

  async removePairing(pairingId) {
    const list = (await this.pairings()).filter(x => x.pairingId !== pairingId);
    await this.store.set('pairings', list);
    if (!list.length) { try { localStorage.removeItem(FLAG_KEY); } catch { /* no storage */ } }
    return list;
  }
}

/** True if this device has paired before (cheap check before loading networking code). */
export function hasPaired() { try { return localStorage.getItem(FLAG_KEY) === '1'; } catch { return false; } }

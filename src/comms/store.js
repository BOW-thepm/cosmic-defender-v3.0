// Offline store for communications audio (Phase 2.3c-5). Its own Cache Storage bucket,
// `cd-comms-<library>-<version>`, separate from the app shell cache (`cd-shell-*`), which the
// service worker manages and never touches this one. A file is stored only after its byte count
// and SHA-256 match the manifest: partial or damaged downloads are never kept. When a new library
// version is in use, older buckets of the same library are deleted.
const PREFIX = 'cd-comms-';

export function createStore(library, version) {
  const name = `${PREFIX}${library}-${version}`;
  const ok = typeof caches !== 'undefined';
  let cache = null;
  const open = async () => cache || (cache = await caches.open(name));

  return {
    name,
    available: ok,
    async get(url) {
      if (!ok) return null;
      try { const r = await (await open()).match(url); return r ? await r.arrayBuffer() : null; } catch { return null; }
    },
    async put(url, buf, mime) {
      if (!ok) return false;
      try { await (await open()).put(url, new Response(buf.slice(0), { headers: { 'content-type': mime } })); return true; } catch { return false; }
    },
    async prune() {
      if (!ok) return;
      try { for (const k of await caches.keys()) if (k.startsWith(`${PREFIX}${library}-`) && k !== name) await caches.delete(k); } catch { /* best effort */ }
    },
  };
}

/** SHA-256 of a buffer as hex, or null where Web Crypto is unavailable (insecure origin). */
export async function sha256(buf) {
  try {
    if (!globalThis.crypto || !crypto.subtle) return null;
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    return Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

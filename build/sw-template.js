// Cosmic Defender offline cache (Phase 2.0, D6). Generated at build time from
// build/sw-template.js: __VERSION__ and __PRECACHE__ are filled in by
// build/swPlugin.js.
//
// Rules:
//  * Only the build's own files (the precache list) are ever stored. Nothing is
//    cached at runtime, so API calls, pairing credentials and live session
//    data can never end up in the cache.
//  * A version is installed into its own cache, all files or nothing
//    (cache.addAll). A failed download leaves the working version in charge.
//  * A new version waits. It takes over only when the page asks at startup
//    (no mission running) or when every game tab has closed; never mid-mission.
//  * If the cache has been evicted, requests go to the network and the cache
//    is rebuilt in the background.
const VERSION = '__VERSION__';
const PREFIX = 'cd-shell-';
const CACHE = PREFIX + VERSION;
const PRECACHE = __PRECACHE__;
const SHELL = '/index.html';
const PAGES = ['/controller.html'];

async function precache() {
  const cache = await caches.open(CACHE);
  try {
    await cache.addAll(PRECACHE.map(u => new Request(u, { cache: 'reload' })));
  } catch (err) {
    await caches.delete(CACHE); // never leave a half-filled version behind
    throw err;
  }
}

self.addEventListener('install', event => { event.waitUntil(precache()); });

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Keep only this version's cache. The page that triggered the switch
    // reloads at startup, so no running page still needs the old files.
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  const d = event.data || {};
  if (d.type === 'SKIP_WAITING') self.skipWaiting();
  else if (d.type === 'VERSION' && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
});

let repairing = null;
function repair() {
  if (!repairing) repairing = precache().catch(() => {}).finally(() => { repairing = null; });
  return repairing;
}

async function fromCache(request, key) {
  const cache = await caches.open(CACHE);
  // ignoreVary: the cache holds only the build's own static files, and some hosts
  // send `Vary: Origin`, which would make module-script requests miss.
  const hit = await cache.match(key || request, { ignoreVary: true });
  if (hit) return hit;
  // Evicted or incomplete: use the network, rebuild the cache in the background.
  repair();
  return fetch(request);
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // fonts etc.: browser default
  if (req.mode === 'navigate') {
    // App shell: the cached page of the installed version (query and hash are ignored, never stored).
    // The phone controller is its own page; every other navigation gets the game.
    const page = PAGES.includes(url.pathname) ? url.pathname : SHELL;
    event.respondWith(fromCache(req, page).catch(() => fetch(req)));
    return;
  }
  if (PRECACHE.includes(url.pathname)) event.respondWith(fromCache(req).catch(() => fetch(req)));
  // Anything else (future API, pairing, relay): straight to the network, never cached.
});

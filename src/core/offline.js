// Offline start (Phase 2.0, D6): registers the service worker built by
// build/swPlugin.js and applies updates only at startup.
//
// A new version downloaded in the background waits. The next time the game
// starts (this page has no mission running yet) it is switched in and the page
// reloads once, so every file comes from the same version. A running mission
// is never interrupted, and if the download fails the current version stays.
import { G } from './state.js';

const RELOAD_FLAG = 'cd-sw-reloaded';

export function initOffline() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const startupWindow = performance.now() < 15000;
      if (reg.waiting && !G.running && startupWindow && !sessionStorage.getItem(RELOAD_FLAG)) applyNow(reg.waiting);
      else sessionStorage.removeItem(RELOAD_FLAG);
      // Updates found later wait for the next start.
    } catch { /* offline cache unavailable: the game works online as before */ }
  });
}

function applyNow(worker) {
  sessionStorage.setItem(RELOAD_FLAG, '1');
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!G.running) location.reload(); }, { once: true });
  worker.postMessage({ type: 'SKIP_WAITING' });
}

/** Ask the browser to keep the cache and saves when storage is short (mobile). Called after a mission, never at boot. */
let asked = false;
export async function requestPersistence() {
  if (asked) return; asked = true;
  try {
    const s = navigator.storage;
    if (s && s.persist && !(await s.persisted())) await s.persist();
  } catch { /* not supported: eviction is handled by the network fallback */ }
}

// Phase 2.0 offline cache (D6) tests. Serves a copy of dist/ on 127.0.0.1:4179 so the
// service worker file can be swapped to simulate new and broken releases.
//   T26a  starts and plays offline after one online visit
//   T26b  only the build's own files are cached (no API, pairing or session URLs, no query strings)
//   T26c  an update found during a mission waits; the mission continues; it is applied at the next start
//   T26d  a failed update (missing file) leaves the working version in charge, still offline-capable
//   T26e  evicted cache: the game still loads from the network and the cache rebuilds itself
// Usage: imported by qa.mjs, or `node tests/e2e/offline.mjs` (needs a built dist/).
import { cpSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 4179;
const URL = `http://127.0.0.1:${PORT}/`;

const swVersion = page => page.evaluate(() => new Promise(res => {
  const c = navigator.serviceWorker.controller; if (!c) return res(null);
  const ch = new MessageChannel(); ch.port1.onmessage = e => res(e.data.version); c.postMessage({ type: 'VERSION' }, [ch.port2]);
  setTimeout(() => res('timeout'), 3000);
}));
const cacheState = page => page.evaluate(async () => {
  const out = {};
  for (const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname + new URL(r.url).search);
  return out;
});
const waitControlled = page => page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
const gameBoots = page => page.waitForFunction(() => window.__CD__ && window.__CD__.G.scene && !document.getElementById('splash').classList.contains('off'), null, { timeout: 15000 }).then(() => true, () => false);

export async function runOffline({ browser, log = console.log, prep = async () => {} }) {
  const rows = [], detail = {};
  const site = path.join(ROOT, 'tests/e2e/artifacts/offline-site');
  rmSync(site, { recursive: true, force: true }); mkdirSync(site, { recursive: true });
  cpSync(path.join(ROOT, 'dist'), site, { recursive: true });
  const swPath = path.join(site, 'sw.js'), swOriginal = readFileSync(swPath, 'utf8');
  const version = /const VERSION = "([^"]+)"/.exec(swOriginal)[1];
  const precache = JSON.parse(/const PRECACHE = (\[[^\]]*\]);/.exec(swOriginal)[1]);
  const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: site, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const add = (id, name, ok, d) => { rows.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail: d }); log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name} — ${d}`); };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  try {
    const page = await ctx.newPage(); await prep(page);
    page.on('pageerror', e => errors.push(e.message));
    // ── T26a: one online visit, then offline ──
    await page.goto(URL); await gameBoots(page); await waitControlled(page);
    await page.waitForFunction(n => caches.keys().then(async ks => { for (const k of ks) if ((await (await caches.open(k)).keys()).length >= n) return true; return false; }), precache.length, { timeout: 15000 });
    const v1 = await swVersion(page);
    await ctx.setOffline(true);
    await page.reload(); const bootOffline = await gameBoots(page);
    const playOffline = bootOffline && await page.evaluate(() => { const Q = window.__CD__; Q.setSel(0); Q.startGame(); Q.runTicks(300, { mx: .3, my: 0, sx: 0, sy: 0, fire: true, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 }); const ok = Q.G.running && Q.G.tick === 300 && Q.G.bullets.length > 0; Q.quitGame(); return ok; });
    detail.a = { version, controlledBy: v1, bootOffline, playOffline };
    add('T26a', 'Offline: starts and plays offline after one online visit', v1 === version && bootOffline && playOffline, JSON.stringify(detail.a));

    // ── T26b: nothing outside the build is cached ──
    await ctx.setOffline(false);
    await page.goto(URL + '?pair=PAIRING-CODE-123#key=SECRET'); await gameBoots(page);
    await page.evaluate(async () => {
      for (const u of ['/api/session?token=SECRET', '/relay/connect?pair=PAIRING', '/pair/claim?code=1234']) { try { await fetch(u); } catch {} }
      try { await fetch('/api/session', { method: 'POST', body: '{"snapshot":1}' }); } catch {}
    });
    const cs = await cacheState(page);
    const stored = Object.values(cs).flat();
    const outside = stored.filter(u => !precache.includes(u));
    detail.b = { caches: Object.keys(cs), stored: stored.length, outside, lsKeys: await page.evaluate(() => Object.keys(localStorage)) };
    add('T26b', 'Offline: only the build is cached (no API, pairing or session data)', Object.keys(cs).length === 1 && Object.keys(cs)[0] === 'cd-shell-' + version && outside.length === 0 && stored.length === precache.length,
      `1 cache, ${stored.length}/${precache.length} build files, outside: ${outside.length ? outside.join(',') : 'none'}`);

    // ── T26c: update during a mission ──
    const v2 = version + 'b';
    writeFileSync(swPath, swOriginal.replace(`const VERSION = "${version}"`, `const VERSION = "${v2}"`));
    await page.evaluate(() => { window.__marker = 'mission-page'; const Q = window.__CD__; Q.setSel(0); Q.startGame(); });
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
    await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then(r => !!r.waiting), null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const during = await page.evaluate(async () => ({ marker: window.__marker, running: window.__CD__.G.running, tick: window.__CD__.G.tick, waiting: !!(await navigator.serviceWorker.getRegistration()).waiting }));
    const ctlDuring = await swVersion(page);
    // A second tab starting the game now applies the update (the mission tab is not touched).
    const p2 = await ctx.newPage(); await prep(p2);
    p2.on('pageerror', e => errors.push(e.message));
    await p2.goto(URL); await gameBoots(p2);
    await p2.waitForFunction(v => new Promise(res => { const c = navigator.serviceWorker.controller; if (!c) return res(false); const ch = new MessageChannel(); ch.port1.onmessage = e => res(e.data.version === v); c.postMessage({ type: 'VERSION' }, [ch.port2]); setTimeout(() => res(false), 1000); }), v2, { timeout: 20000, polling: 500 }).catch(() => {});
    await gameBoots(p2);
    const ctlNew = await swVersion(p2);
    const after = await page.evaluate(() => ({ marker: window.__marker, running: window.__CD__.G.running, tick: window.__CD__.G.tick }));
    const cachesAfter = Object.keys(await cacheState(p2));
    detail.c = { during, ctlDuring, ctlNewStart: ctlNew, missionPageAfter: after, cachesAfter };
    add('T26c', 'Offline: update waits during a mission, applies at the next start',
      during.waiting && ctlDuring === version && during.running && ctlNew === v2 && after.marker === 'mission-page' && after.running && cachesAfter.length === 1 && cachesAfter[0] === 'cd-shell-' + v2,
      JSON.stringify(detail.c));
    await page.evaluate(() => window.__CD__.quitGame());
    await p2.close();

    // ── T26d: failed update keeps the working version ──
    const v3 = version + 'c';
    writeFileSync(swPath, swOriginal.replace(`const VERSION = "${version}"`, `const VERSION = "${v3}"`).replace('const PRECACHE = [', 'const PRECACHE = ["/assets/missing-file.js",'));
    await page.goto(URL); await gameBoots(page);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => {}));
    await page.waitForTimeout(3000);
    const reg = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { waiting: !!r.waiting, installing: !!r.installing }; });
    const ctlD = await swVersion(page), cachesD = Object.keys(await cacheState(page));
    await ctx.setOffline(true); await page.reload(); const offlineD = await gameBoots(page); await ctx.setOffline(false);
    detail.d = { reg, controller: ctlD, caches: cachesD, offlineStillWorks: offlineD };
    add('T26d', 'Offline: a failed update leaves the working version in charge', !reg.waiting && ctlD === v2 && cachesD.length === 1 && cachesD[0] === 'cd-shell-' + v2 && offlineD, JSON.stringify(detail.d));

    // ── T26e: storage evicted ──
    writeFileSync(swPath, swOriginal.replace(`const VERSION = "${version}"`, `const VERSION = "${v2}"`)); // the live release again
    await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); });
    await page.reload(); const bootEvicted = await gameBoots(page);
    const rebuilt = await page.waitForFunction(n => caches.keys().then(async ks => { for (const k of ks) if ((await (await caches.open(k)).keys()).length >= n) return true; return false; }), precache.length, { timeout: 15000 }).then(() => true, () => false);
    await ctx.setOffline(true); await page.reload(); const offlineE = await gameBoots(page); await ctx.setOffline(false);
    detail.e = { bootAfterEviction: bootEvicted, cacheRebuilt: rebuilt, offlineAgain: offlineE };
    add('T26e', 'Offline: evicted cache falls back to the network and rebuilds', bootEvicted && rebuilt && offlineE, JSON.stringify(detail.e));
  } catch (e) {
    add('T26x', 'Offline tests', false, 'exception: ' + String(e).slice(0, 300));
  } finally {
    await ctx.close(); srv.kill();
  }
  const errs = errors.filter(m => !/fonts\.g|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(m));
  add('T26f', 'Offline: no page errors', errs.length === 0, errs.slice(0, 3).join(' | ') || '0 errors');
  return { rows, detail };
}

if (process.argv[1] && process.argv[1].endsWith('offline.mjs')) {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const prep = async p => { await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' })); };
  try { const { rows, detail } = await runOffline({ browser, prep }); console.log(JSON.stringify(detail, null, 1)); console.log(rows.filter(r => r.status === 'PASS').length + '/' + rows.length + ' pass'); }
  finally { await browser.close(); }
}

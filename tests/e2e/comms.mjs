// Phase 2.3c-5 Stage B: Command communications (K1–K12). A local preview-style build (VITE_SORTIE=1)
// and Chromium. Voice clips are Stage B tone placeholders.
//   node tests/e2e/comms.mjs          (env COMMS_ONLY=K2,K9 to run some groups)
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PILOT } from './lib-pilot.mjs';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const { LINE } = await import('../../src/data/comms/harrow.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tests/e2e/artifacts/comms');
mkdirSync(OUT, { recursive: true });
const PORT = 4198, BASE = `http://127.0.0.1:${PORT}`, DIST = path.join(ROOT, 'dist-comms');
const ONLY = (process.env.COMMS_ONLY || '').split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.includes(id);
const results = [], metrics = {};
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function up(url) { try { return (await fetch(url)).ok; } catch { return false; } }
async function until(fn, ms = 10000, step = 50) { const t0 = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); } }

const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js');
let server = null;
async function buildAndServe() {
  execSync(`"${process.execPath}" "${vite}" build --outDir ${DIST} --emptyOutDir --logLevel warn`, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SORTIE: '1', VERCEL_ENV: '' } });
  if (await up(BASE + '/')) throw new Error(`port ${PORT} is already serving something`);
  server = spawn(process.execPath, [vite, 'preview', '--outDir', DIST, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore', detached: true });
  if (!(await until(() => up(BASE + '/'), 20000, 200))) throw new Error('preview did not start');
}

const VIEWS = {
  desktop: { viewport: { width: 1280, height: 720 } },
  landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
  portrait: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
const SHIP_IDS = ['viper', 'titan', 'phantom', 'nova', 'wraith', 'zeus', 'seraph']; // index order of data/ships.js
let browser;
const errors = [];

/** Open the Sortie. opts: view, query, settings (cd_v3 settings), route (comms request handler), quiet (no autoplay). */
async function open({ view = 'desktop', query = '', settings = null, route = null, quiet = false } = {}) {
  const ctx = await browser.newContext(VIEWS[view]);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  if (settings) await ctx.addInitScript(s => localStorage.setItem('cd_v3', JSON.stringify({ settings: s })), settings);
  if (route) await ctx.route(/\/comms\//, route);
  // Browser-blocked audio: every AudioContext stays suspended (what a browser does without a user gesture).
  if (quiet) await ctx.addInitScript(() => { const A = window.AudioContext; window.AudioContext = class extends A { constructor(...a) { super(...a); this.suspend(); } resume() { return Promise.resolve(); } }; });
  const page = await ctx.newPage();
  const net = [];
  page.on('request', r => { const u = new URL(r.url()); if (/\/comms\/|comms-/.test(u.pathname)) net.push({ path: u.pathname, t: Date.now() }); });
  page.on('response', async r => { const u = new URL(r.url()); if (/\/comms\//.test(u.pathname)) { const e = net.find(n => n.path === u.pathname && n.status === undefined); if (e) { e.status = r.status(); try { e.bytes = (await r.body()).length; } catch { e.bytes = 0; } } } });
  page.on('pageerror', e => errors.push(`${view}${query}: ${e.message}`));
  await page.goto(`${BASE}/?sortie=1&seed=7&quality=low&cockpit=off${query}`);
  await page.waitForFunction(() => window.__CD__ && window.__CD__.sortie, null, { timeout: 30000 });
  return { ctx, page, net };
}
const commsLoaded = page => page.waitForFunction(() => window.__CD__.sortie.comms().loaded, null, { timeout: 10000 }).then(() => true).catch(() => false);
const qa = page => page.evaluate(() => window.__CD__.sortie.comms());
const launch = (page, mission = 'shield', ship = 0) => page.evaluate(({ mission, ship }) => { const C = window.__CD__; C.sortie.launch(7, ship, undefined, mission); C.sortie.hold(true); }, { mission, ship });
/** Run ticks with a pilot ('idle' or 'ace'), rendering a frame every `every` ticks (comms runs on rendered frames). */
const fly = (page, { ticks = 600, pilot = 'idle', every = 6, until = null, realtime = false } = {}) => page.evaluate(async ({ ticks, pilot, every, until, PILOT, realtime }) => {
  const C = window.__CD__, G = C.G;
  const idle = () => ({ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
  const p = pilot === 'ace' ? (window.__ace || (window.__ace = eval(PILOT))) : idle;
  const frame = () => new Promise(r => requestAnimationFrame(r));
  const stop = until ? new Function('C', 'G', 'op', 'return ' + until) : null;
  let n = 0;
  while (n < ticks && G.running && !(stop && stop(C, G, G.sortie.op))) {
    C.step(p()); n++;
    if (n % every === 0) { await frame(); if (realtime) await new Promise(r => setTimeout(r, every * 1000 / 60)); }
  }
  await frame(); await frame();
  return { n, tick: G.tick, t: G.sortie.op ? G.sortie.op.t : 0 };
}, { ticks, pilot, every, until, PILOT, realtime });
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

// ── K1 loading: nothing before LAUNCH, the manifest and the mission's essential clips after ──
async function K1() {
  // No mission chosen (the arena briefing): nothing to fetch.
  const a = await open();
  await commsLoaded(a.page); await sleep(1500);
  const arenaReq = a.net.filter(n => /\/comms\//.test(n.path)).length;
  await a.ctx.close();
  // Shield chosen in the briefing: the manifest and its essential clips arrive while the briefing is up.
  const t0 = Date.now();
  const { ctx, page, net } = await open({ query: '&mission=shield' });
  const loaded = await commsLoaded(page);
  await sleep(1500);
  const chunk = net.find(n => /\/assets\/comms-/.test(n.path));
  const before = net.filter(n => /\/comms\//.test(n.path)).length;
  const firstThree = ['manifest.json', 'cs.viper.', 'shield.deploy.'].every(k => net.some(n => n.path.includes(k)));
  const beforeBytes = net.filter(n => /\/comms\//.test(n.path)).reduce((s, n) => s + (n.bytes || 0), 0);
  const tl = Date.now();
  await launch(page);
  await fly(page, { ticks: 6, every: 3 });
  const first = await until(() => qa(page).then(q => q.caption ? q : null), 4000, 20);
  const tFirst = Date.now() - tl;
  await until(() => qa(page).then(q => q.last && q.last.voice !== 'pending' ? q : null), 3000, 20);
  await sleep(1500); // essential prefetch, then the idle-time background fetch
  const q = await qa(page);
  const files = net.filter(n => /\/comms\//.test(n.path));
  const manifest = files.find(f => /manifest\.json$/.test(f.path));
  const bytes = files.reduce((a, f) => a + (f.bytes || 0), 0);
  metrics.loading = { commsChunkRequestedAfterMs: chunk ? chunk.t - t0 : null, arenaBriefingRequests: arenaReq, briefingRequests: before, briefingBytes: beforeBytes, waitMs: q.last && q.last.waitMs, launchToCaptionMs: tFirst, files: files.map(f => [f.path.split('/').pop(), f.status, f.bytes]), totalBytes: bytes, voice: q.last && q.last.voice, audio: q.audio };
  await shot(page, 'k1-deploy-desktop');
  await ctx.close();
  record('K1', 'Loading: the comms module arrives on its own after boot; with no mission chosen nothing is fetched; with a mission chosen its essential clips arrive during the briefing, the rest after LAUNCH; the deployment goes out with its voice',
    loaded && !!chunk && arenaReq === 0 && firstThree && q.last && q.last.voice === 'placeholder' && !!manifest && manifest.status === 200 && first && /^Viper, /.test(first.caption) && tFirst < 1500 && files.every(f => f.status === 200) && /^(opus|aac)$/.test(q.audio.format),
    JSON.stringify({ chunkAfterMs: metrics.loading.commsChunkRequestedAfterMs, arenaReq, briefing: before, briefingBytes: beforeBytes, waitMs: q.last && q.last.waitMs, launchToCaptionMs: tFirst, files: files.length, bytes, format: q.audio.format, voice: q.last && q.last.voice }));
}

// ── K2 the seven callsigns: each ship's own callsign clip, in the deployment line and the caption ──
async function K2() {
  const rows = [];
  for (let i = 0; i < SHIP_IDS.length; i++) { // as a player would: the ship comes from the hangar, then the Shield briefing
    const id = SHIP_IDS[i], name = id[0].toUpperCase() + id.slice(1);
    const { ctx, page, net } = await open({ query: `&ship=${id}&mission=shield` });
    await commsLoaded(page); await sleep(800);
    await launch(page, 'shield', i);
    await fly(page, { ticks: 6, every: 3 });
    const q = await until(() => qa(page).then(q => q.last && q.last.id === 'shield.deploy' && q.last.voice !== 'pending' ? q : null), 4000, 20);
    rows.push({ id, parts: q && q.last.parts, caption: q && q.caption.slice(0, 32), voice: q && q.last.voice,
      fetched: net.some(n => new RegExp(`/cs\\.${id}\\.[0-9a-f]{8}\\.(webm|m4a)$`).test(n.path) && n.status === 200), ok: !!q && q.last.parts[0] === 'cs.' + id && q.caption.startsWith(name + ', ') && q.last.voice === 'placeholder' });
    if (i === 1) await shot(page, 'k2-titan-deploy');
    await ctx.close();
  }
  record('K2', 'Seven callsigns: Viper, Titan, Phantom, Nova, Wraith, Zeus and Seraph each address the pilot with their own audio clip, played and captioned',
    rows.length === 7 && rows.every(r => r.ok && r.fetched), JSON.stringify(rows.map(r => `${r.id}:${r.parts && r.parts[0]}:${r.voice}:${r.fetched}`)));
}

// ── K3 caption placement at three sizes: in view, clear of the reticle, objective panel and instruments ──
async function K3() {
  const rows = {};
  for (const view of Object.keys(VIEWS)) {
    const { ctx, page } = await open({ view });
    await commsLoaded(page);
    await launch(page); await fly(page, { ticks: 6, every: 3 });
    await until(() => qa(page).then(q => q.caption || null), 4000, 20); await sleep(400);
    rows[view] = await page.evaluate(() => {
      const R = e => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { x: b.left, y: b.top, w: b.width, h: b.height } : null; };
      const hit = (a, b) => a && b && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      const c = R(document.querySelector('.sx-comms')), hud = window.__CD__.sortie.hud(), rp = hud.reticle;
      const ret = rp ? { x: rp.x - 40, y: rp.y - 40, w: 80, h: 80 } : null;
      const others = ['.sx-op', '.sx-dash', '.sx-score', '.sx-wave', '#tc-stick', '#tc-fire', '#tc-sec', '#tc-spc'].map(s => [s, R(document.querySelector(s))]).filter(([, r]) => r);
      const label = hud.marker && hud.marker.box;
      return { box: c && { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h) }, inside: !!c && c.x >= 0 && c.y >= 0 && c.x + c.w <= innerWidth && c.y + c.h <= innerHeight,
        reticle: hit(c, ret), overlaps: others.filter(([, r]) => hit(c, r)).map(([s]) => s), label: !!label && hit(c, label), kicker: document.querySelector('.sx-comms-k').textContent };
    });
    await shot(page, `k3-caption-${view}`);
    await ctx.close();
  }
  record('K3', 'Caption: COMMAND over the line, wholly in view and clear of the reticle, objective panel, instruments, score, objective label and touch controls at desktop, landscape and portrait sizes',
    Object.values(rows).every(r => r.inside && !r.reticle && !r.overlaps.length && !r.label && r.kicker === 'COMMAND'), JSON.stringify(rows));
}

// ── K4 the urgent warning: grouped refinery damage, the right sector, no repeats ──
async function K4() {
  const { ctx, page } = await open();
  await commsLoaded(page);
  await launch(page);
  const strikes = await page.evaluate(() => { window.__strikes = []; return true; });
  // Idle Shield: the raids reach the refinery. Fly 75 s of mission time, rendering often.
  let warnShot = false;
  for (let k = 0; k < 25; k++) {
    await fly(page, { ticks: 180, every: 6 });
    const q = await qa(page);
    if (!warnShot && q.last && /^shield\.sector\./.test(q.last.id) && q.caption) { await shot(page, 'k4-warning-desktop'); warnShot = true; }
  }
  const q = await qa(page);
  const played = q.log.filter(e => e.what === 'played');
  const warns = played.filter(e => /^shield\.sector\./.test(e.id));
  const gaps = warns.slice(1).map((w, i) => +(w.t - warns[i].t).toFixed(1));
  const integrity = await page.evaluate(() => { const op = window.__CD__.sortie.mission(); return Math.round(op.integrity / op.maxIntegrity * 100); });
  await ctx.close();
  metrics.warning = { played: played.map(e => `${e.t}s ${e.id}`), skipped: q.log.filter(e => e.what === 'skipped').length, integrity };
  record('K4', 'Urgent warning: refinery damage is reported only once damage has really happened, names a sector the raids attack, and repeats no sooner than every 30 s (many strikes, few reports)',
    warns.length >= 1 && gaps.every(g => g >= 30) && warns.every(w => /shield\.sector\.[ACDEF]$/.test(w.id)) && warnShot,
    JSON.stringify({ reports: warns.map(w => `${w.t}s ${w.id}`), gaps, integrity }));
}

// ── K5 completion: Shield success (scripted pilot) and failure (idle) lines; nothing is said after ──
async function K5() {
  const out = {};
  for (const [kind, pilot] of [['success', 'ace'], ['failed', 'idle']]) {
    const { ctx, page } = await open();
    await commsLoaded(page);
    await launch(page);
    await fly(page, { ticks: 60 * 400, pilot, every: 12, until: 'op.result' });
    const q = await until(() => qa(page).then(q => q.last && /^shield\.(success|fail)/.test(q.last.id) && q.last.voice !== 'pending' ? q : null), 4000, 20);
    await sleep(300); await shot(page, `k5-${kind}-desktop`);
    const op = await page.evaluate(() => { const o = window.__CD__.sortie.mission(); return { result: o.result, integrity: Math.round(o.integrity / o.maxIntegrity * 100) }; });
    await fly(page, { ticks: 120, every: 6 });
    const q2 = await qa(page);
    out[kind] = { op, line: q && q.last.id, voice: q && q.last.voice, caption: q && q.caption.slice(0, 48), after: q2.log.filter(e => e.what === 'played' && q && e.wall > q.last.at + 5).map(e => e.id), ended: q2.state.ended };
    await ctx.close();
  }
  const s = out.success, f = out.failed;
  const expect = s.op.integrity >= 60 ? 'shield.success.high' : 'shield.success.low';
  record('K5', 'Completion: the Shield result line matches the real outcome (success line chosen by refinery integrity; failure on a crippled refinery), is captioned and voiced, and nothing is said after it',
    s.op.result === 'success' && s.line === expect && f.op.result === 'failed' && f.line === 'shield.fail' && s.ended && f.ended && !s.after.length && !f.after.length && s.voice === 'placeholder', JSON.stringify(out));
}

// ── K6 priority in the running game: the urgent warning interrupts the deployment transmission ──
async function K6() {
  const { ctx, page } = await open();
  await commsLoaded(page);
  await launch(page);
  // Real time for the deployment (about 12 s on air), mission time fast-forwarded until refinery damage arrives.
  await fly(page, { ticks: 6, every: 3 });
  await fly(page, { ticks: 60 * 60, every: 90, until: 'op.integrity < op.maxIntegrity * .9' });
  await fly(page, { ticks: 60 * 4, every: 6 });
  const q = await qa(page);
  await ctx.close();
  const order = q.log.filter(e => ['played', 'interrupted', 'queued', 'dropped', 'replaced', 'done'].includes(e.what)).map(e => `${e.what}:${e.id}${e.why ? '(' + e.why + ')' : ''}`);
  const iDeploy = order.indexOf('played:shield.deploy'), iWarn = order.findIndex(x => /^played:shield\.sector/.test(x));
  const interrupted = order.some(x => /^interrupted:shield\.deploy\(urgent shield\.sector/.test(x));
  // Either the deployment was still on air when the warning came (then it must have been cut off), or it had already finished.
  const iDone = order.indexOf('done:shield.deploy');
  const deployStillOn = !(iDone >= 0 && iDone < iWarn);
  record('K6', 'Priority: a refinery warning that arrives while the deployment is on air cuts it off (urgent beats routine); nothing waits behind it in a backlog',
    iDeploy >= 0 && iWarn > iDeploy && (deployStillOn ? interrupted : true) && !q.state.pending, JSON.stringify({ order, deployStillOn: !!deployStillOn }));
}

// ── K7 switched off: voice off, subtitles off, both off, and ?comms=off ──
async function K7() {
  const run = async (opts, label) => {
    const { ctx, page, net } = await open(opts);
    const loaded = opts.query === '&comms=off' ? (await sleep(1500), (await qa(page)).loaded) : await commsLoaded(page);
    await launch(page); await fly(page, { ticks: 6, every: 3 }); await sleep(900);
    const q = await qa(page);
    const r = { label, loaded, caption: !!(q.caption), el: await page.evaluate(() => !!document.querySelector('.sx-comms')), audioReq: net.filter(n => /\/comms\//.test(n.path)).length, last: q.last && { id: q.last.id, voice: q.last.voice } };
    await ctx.close(); return r;
  };
  const voiceOff = await run({ settings: { commsVoice: 'off' } }, 'voice off');
  const subsOff = await run({ settings: { commsSubs: 'off' } }, 'subtitles off');
  const both = await run({ settings: { commsVoice: 'off', commsSubs: 'off' } }, 'both off');
  const gone = await run({ query: '&comms=off' }, '?comms=off');
  record('K7', 'Disable: voice off keeps the caption and fetches no audio; subtitles off keeps the voice without a caption; both off says nothing; ?comms=off never loads the module',
    voiceOff.caption && voiceOff.audioReq === 0 && voiceOff.last.voice === 'off'
    && !subsOff.caption && subsOff.audioReq > 0 && subsOff.last.voice === 'placeholder'
    && !both.caption && both.audioReq === 0 && !both.last
    && !gone.loaded && !gone.el && gone.audioReq === 0,
    JSON.stringify([voiceOff, subsOff, both, gone]));
}

// ── K8 unavailable: missing files, damaged files, blocked audio; captions carry on, the game plays ──
async function K8() {
  const run = async (opts, label) => {
    const { ctx, page } = await open(opts);
    await commsLoaded(page);
    await launch(page); await fly(page, { ticks: 6, every: 3 });
    const q = await until(() => qa(page).then(q => q.last && q.last.voice !== 'pending' ? q : null), 4000, 20);
    const after = await fly(page, { ticks: 600, every: 12 });
    const cache = await page.evaluate(async () => { const out = {}; for (const k of await caches.keys()) if (k.startsWith('cd-comms-')) out[k] = (await (await caches.open(k)).keys()).length; return out; });
    const r = { label, caption: q && q.caption.slice(0, 24), voice: q && q.last.voice, played: after.n, cache, status: await page.evaluate(() => window.__CD__.sortie.comms().loaded) };
    await ctx.close(); return r;
  };
  const missing = await run({ route: r => r.fulfill({ status: 404, body: '' }) }, 'manifest and clips 404');
  const corrupt = await run({ route: async r => { if (/manifest\.json$/.test(r.request().url())) return r.continue(); r.fulfill({ status: 200, body: Buffer.alloc(1200, 7), contentType: 'audio/webm' }); } }, 'damaged clips');
  const clips404 = await run({ route: r => (/manifest\.json$/.test(r.request().url()) ? r.continue() : r.fulfill({ status: 404, body: '' })) }, 'clips 404');
  const blocked = await run({ quiet: true }, 'audio blocked (no user gesture)');
  const ok = [missing, corrupt, clips404, blocked].every(r => r.caption && /^none/.test(r.voice) && r.played === 600 && r.status);
  record('K8', 'Graceful failure: with the manifest missing, damaged clips, missing clips or browser-blocked audio the caption still shows, the voice is skipped, the mission runs on, and no damaged file is cached',
    ok && Object.values(corrupt.cache).every(n => n === 0), JSON.stringify([missing, corrupt, clips404, blocked]));
}

// ── K9 determinism: the same seed and inputs give the same mission with comms on, off, disabled or broken ──
async function K9() {
  const modes = [['on', {}], ['voice+subs off', { settings: { commsVoice: 'off', commsSubs: 'off' } }], ['?comms=off', { query: '&comms=off' }],
    ['files 404', { route: r => r.fulfill({ status: 404, body: '' }) }], ['damaged', { route: async r => (/manifest\.json$/.test(r.request().url()) ? r.continue() : r.fulfill({ status: 200, body: Buffer.alloc(900, 3) })) }]];
  const rows = [];
  for (const [label, opts] of modes) {
    const { ctx, page } = await open(opts);
    if (label !== '?comms=off') await commsLoaded(page); else await sleep(1000);
    await launch(page);
    await fly(page, { ticks: 1800, pilot: 'ace', every: 6 });
    const h1 = await page.evaluate(() => window.__CD__.sortie.hash());
    await fly(page, { ticks: 1800, pilot: 'ace', every: 6 });
    const h2 = await page.evaluate(() => window.__CD__.sortie.hash());
    const st = await page.evaluate(() => { const G = window.__CD__.G, o = G.sortie.op; return { tick: G.tick, score: G.score, integ: +o.integrity.toFixed(3), wave: o.wave }; });
    const lines = (await qa(page)).log ? (await qa(page)).log.filter(e => e.what === 'played').length : 0;
    rows.push({ label, h1, h2, ...st, lines });
    await ctx.close();
  }
  const same = rows.every(r => r.h1 === rows[0].h1 && r.h2 === rows[0].h2 && r.score === rows[0].score && r.integ === rows[0].integ);
  record('K9', 'Determinism: the same seed and inputs reach identical simulation hashes at ticks 1800 and 3600 with communications on, off, disabled, missing or damaged',
    same && rows[0].lines > 0, JSON.stringify(rows));
}

// ── K10 offline: verified clips go to their own cache; offline they play from it; a missing one falls back to captions ──
async function K10() {
  const { ctx, page } = await open();
  await commsLoaded(page);
  await launch(page); await fly(page, { ticks: 6, every: 3 });
  await until(() => qa(page).then(q => q.audio.inMemory.length >= 8 ? q : null), 8000, 100);
  await sleep(2500); // background fetch of the rest of the mission
  const cached = await page.evaluate(async () => { const out = {}; for (const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname.split('/').pop()); return out; });
  const q1 = await qa(page);
  await ctx.setOffline(true);
  // Same page, offline: a new mission with another ship, and the clips in memory dropped, so they must come from the offline store.
  await page.evaluate(() => { const C = window.__CD__; C.sortie.launch(7, 0, undefined, 'shield'); C.sortie.hold(true); C.sortie.commsQA('qaRelease'); });
  await fly(page, { ticks: 6, every: 3 });
  const q2 = await until(() => qa(page).then(q => q.last && q.last.id === 'shield.deploy' && q.last.voice !== 'pending' ? q : null), 5000, 20);
  const miss = await page.evaluate(() => window.__CD__.sortie.commsQA('qaLoad', 'cs.zeus').catch(() => -1)); // never downloaded: unavailable offline
  const q3 = await qa(page);
  await ctx.close();
  const shell = Object.keys(cached).filter(k => k.startsWith('cd-shell-'));
  const comms = Object.entries(cached).filter(([k]) => k.startsWith('cd-comms-harrow-'));
  metrics.offline = { caches: Object.fromEntries(Object.entries(cached).map(([k, v]) => [k, v.length])), offlineVoice: q2 && q2.last.voice, fromCache: q3.audio.cache, missOffline: miss };
  record('K10', 'Offline: downloaded clips are verified into their own cd-comms-harrow-<version> cache (the shell cache is separate); offline the next mission\'s lines play from it, and a clip never downloaded is skipped',
    comms.length === 1 && comms[0][1].length >= 8 && q2 && q2.last.voice === 'placeholder' && q3.audio.cache > 0 && miss === 0 && q1.audio.netBytes > 0,
    JSON.stringify({ ...metrics.offline, shellCaches: shell.length }));
}

// ── K11 music ducking ──
async function K11() {
  const { ctx, page } = await open();
  await commsLoaded(page);
  await launch(page);
  const base = await page.evaluate(() => window.__CD__.sortie.music());
  await fly(page, { ticks: 6, every: 3 });
  const during = await until(() => page.evaluate(() => { const m = window.__CD__.sortie.music(); return m.ducked && m.level < m.base * .75 ? m : null; }), 3000, 10);
  await sleep(2500);
  const after = await page.evaluate(() => window.__CD__.sortie.music());
  await ctx.close();
  const ratio = during ? +(during.level / during.base).toFixed(2) : null;
  record('K11', 'Music ducking: the music drops to about two thirds while the Captain transmits and comes back smoothly afterwards',
    !!during && ratio >= .6 && ratio <= .75 && !after.ducked && Math.abs(after.level - after.base) < .02, JSON.stringify({ base, during, ratio, after }));
}

// ── K12 pause and restore ──
async function K12() {
  const { ctx, page } = await open();
  await commsLoaded(page);
  await launch(page); await fly(page, { ticks: 6, every: 3 });
  await until(() => qa(page).then(q => q.caption || null), 3000, 20);
  const snap = await page.evaluate(() => JSON.stringify(window.__CD__.snapshot ? window.__CD__.snapshot() : null));
  await page.evaluate(() => window.__CD__.sortie.pause());
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await sleep(400);
  const paused = await qa(page);
  await page.evaluate(() => window.__CD__.sortie.resume());
  await fly(page, { ticks: 60 * 20, every: 6 });
  const mid = await page.evaluate(() => (window.__CD__.snapshot ? JSON.stringify(window.__CD__.snapshot()) : null));
  let restored = null;
  if (mid) {
    const at = await page.evaluate(s => { const t = performance.now(); window.__CD__.sortie.restore(s); return t; }, mid);
    await fly(page, { ticks: 30, every: 6 });
    restored = await qa(page);
    restored.log = restored.log.filter(e => e.wall >= at);
  }
  await ctx.close();
  const deploysAfterRestore = restored ? restored.log.filter(e => e.id === 'shield.deploy' && e.what === 'played').length : -1;
  record('K12', 'Pause and restore: pausing stops the transmission and hides the caption; after a restore mid-mission the deployment is not announced again',
    !paused.caption && !paused.state.current && !paused.state.pending && !!snap && deploysAfterRestore === 0,
    JSON.stringify({ paused: { caption: paused.caption, state: paused.state }, restoredLog: restored && restored.log.map(e => e.what + ':' + e.id) }));
}

// ── Stage C ──
// K13: each mission flown to its end by the scripted pilot (success) and by an idle pilot (failure),
// in real time so transmissions take their real length. The played history is checked line by line
// against the facts the trigger recorded from the simulation, and for repeats, chatter and callsigns.
const RT = process.env.COMMS_FAST ? false : true;
const SHIP_NAMES = SHIP_IDS.map(id => id[0].toUpperCase() + id.slice(1));
const CATEGORY = id => (/\.deploy$/.test(id) ? 'deploy' : /^(shield\.sector|convoy\.damage|intercept\.bombers)/.test(id) ? 'warning'
  : /^(shield|convoy)\.critical$|^intercept\.imminent$/.test(id) ? 'imminent' : LINE[id] && LINE[id].end ? 'completion' : null);
// What the facts recorded with a line must show for its words to be true.
const FACT = {
  'shield.contact': f => f.alive > 0, 'shield.wave.2': f => f.alive > 0, 'shield.wave.3': f => f.alive > 0, 'shield.wave.4': f => f.alive > 0 && f.wave === 4,
  'shield.clean': f => f.unchanged === true, 'shield.critical': f => f.integrity <= 25 && f.integrity > 0,
  'shield.success.high': f => f.integrity >= 60, 'shield.success.low': f => f.integrity < 60, 'shield.fail': f => f.integrity === 0,
  'convoy.ambush.1': f => f.alive > 0 && f.ambush === 1, 'convoy.ambush.2': f => f.alive > 0, 'convoy.ambush.3': f => f.alive > 0, 'convoy.ambush.4': f => f.alive > 0 && f.ambush === f.of,
  'convoy.slowed': f => f.hull < 50, 'convoy.critical': f => f.hull <= 20 && f.hull > 0, 'convoy.half': f => f.route >= .5 && f.route < .62, 'convoy.buoy': f => f.route >= .92,
  'convoy.clear': f => f.ambush < f.of, 'convoy.success.high': f => f.hull >= 60 && f.arrived, 'convoy.success.low': f => f.hull < 60 && f.arrived, 'convoy.fail': f => f.hull === 0,
  'intercept.closing': f => f.error <= 28, 'intercept.ident.1': f => f.bombers > 0, 'intercept.ident.2': f => f.bombers > 0, 'intercept.imminent': f => f.distance > 0 && f.distance <= 25,
  'intercept.fail': f => /perimeter/i.test(f.reason), 'hull.critical': f => f.hull <= 25, 'shields.down': f => f.shield === 0 && f.hull > 25, 'ship.destroyed': f => f.hp <= 0,
};
const captured = {};
async function missionRun(mission, pilot, ship, view = 'desktop') {
  const { ctx, page } = await open({ view, query: `&mission=${mission}&ship=${SHIP_IDS[ship]}` });
  await commsLoaded(page); await sleep(800);
  await launch(page, mission, ship);
  let lastId = null;
  for (let k = 0; k < 700; k++) {
    const r = await fly(page, { ticks: 60, pilot, every: 6, realtime: RT });
    const q = await qa(page);
    if (q.last && q.caption && q.last.id !== lastId) {
      lastId = q.last.id;
      const cat = CATEGORY(q.last.id), name = `kc-${mission}-${cat}-${view}`;
      if (cat && !captured[name]) { captured[name] = q.last.id; await shot(page, name); }
    }
    if (!r.n) break;
  }
  // Let the end line go out, then keep rendering: nothing may follow it.
  await until(() => qa(page).then(q => q.last && LINE[q.last.id] && LINE[q.last.id].end && q.last.voice !== 'pending' ? q : null), 5000, 50);
  const qEnd = await qa(page);
  if (qEnd.last && qEnd.caption) { const cat = CATEGORY(qEnd.last.id), name = `kc-${mission}-${cat}-${view}`; if (cat && !captured[name]) { captured[name] = qEnd.last.id; await shot(page, name); } }
  for (let i = 0; i < 10; i++) { await fly(page, { ticks: 0 }); await sleep(150); }
  const q = await qa(page);
  const op = await page.evaluate(() => { const G = window.__CD__.G, o = G.sortie.op; return { result: o.result, reason: o.reason, t: +o.t.toFixed(1), hp: G.hp,
    integrity: o.maxIntegrity ? Math.round(o.integrity / o.maxIntegrity * 100) : null, hull: o.tanker ? Math.round(o.tanker.hull / o.tanker.maxHull * 100) : null }; });
  await ctx.close();
  return { mission, pilot, ship: SHIP_IDS[ship], op, history: q.history, log: q.log };
}
function verify(run) {
  const bad = [], H = run.history, name = SHIP_NAMES[SHIP_IDS.indexOf(run.ship)];
  const endAt = H.findIndex(e => LINE[e.id] && LINE[e.id].end);
  if (endAt < 0) bad.push('no end line'); else if (endAt !== H.length - 1) bad.push('lines after the end: ' + H.slice(endAt + 1).map(e => e.id));
  const end = endAt >= 0 ? H[endAt].id : null, o = run.op, M = run.mission;
  const lost = /destroyed/i.test(o.reason || '') && o.hp <= 0;
  const want = lost ? 'ship.destroyed'
    : M === 'shield' ? (o.result === 'success' ? (o.integrity >= 60 ? 'shield.success.high' : 'shield.success.low') : 'shield.fail')
    : M === 'convoy' ? (o.result === 'success' ? (o.hull >= 60 ? 'convoy.success.high' : 'convoy.success.low') : 'convoy.fail')
    : (o.result === 'success' ? 'intercept.success' : 'intercept.fail');
  if (end !== want) bad.push(`end line ${end}, expected ${want}`);
  const seen = {}, lastAt = {};
  const starts = [];
  for (const e of H) {
    const L = LINE[e.id];
    if (!L) { bad.push('unknown ' + e.id); continue; }
    if (L.mission !== '*' && L.mission !== M) bad.push(`${e.id} in ${M}`);
    if (FACT[e.id] && !(e.facts && FACT[e.id](e.facts))) bad.push(`${e.id} facts ${JSON.stringify(e.facts)}`);
    if (L.once && seen[e.id]) bad.push('repeated ' + e.id);
    for (const k of [e.id, L.group]) if (k && L.cooldown && lastAt[k] !== undefined && e.t - lastAt[k] < L.cooldown - .01) bad.push(`${e.id} ${+(e.t - lastAt[k]).toFixed(1)} s after the last`);
    seen[e.id] = 1; lastAt[e.id] = e.t; if (L.group) lastAt[L.group] = e.t;
    for (const n of SHIP_NAMES) if (n !== name && e.text.includes(n)) bad.push(`${e.id} names ${n}`);
    if (L.p >= 4) { starts.push(e.t); const win = starts.filter(t => e.t - t < 20); if (win.length > 3) bad.push(`chatter at ${e.t}`); }
  }
  return bad;
}
async function K13() {
  const runs = [];
  for (const [mission, pilot, ship] of [['shield', 'ace', 0], ['shield', 'idle', 3], ['convoy', 'ace', 1], ['convoy', 'idle', 4], ['intercept', 'ace', 2], ['intercept', 'idle', 5]]) {
    const run = await missionRun(mission, pilot, ship);
    run.bad = verify(run);
    runs.push(run);
  }
  const coverage = [...new Set(runs.flatMap(r => r.history.map(e => e.id)))].sort();
  metrics.missions = runs.map(r => ({ mission: r.mission, pilot: r.pilot, ship: r.ship, op: r.op, lines: r.history.map(e => `${e.t}s ${e.k}`),
    dropped: r.log.filter(e => e.what === 'dropped').map(e => `${e.id}:${e.why}`), bad: r.bad }));
  metrics.coverage = { played: coverage, never: Object.keys(LINE).filter(id => !coverage.includes(id)), captures: captured };
  record('K13', 'Full missions: Shield, Convoy and Intercept flown to success and to failure; every line played after its real event with the state behind its words, no repeats inside cooldowns, at most 3 non-urgent lines per 20 s, the right end line and nothing after it, only the flying ship\'s callsign',
    runs.every(r => !r.bad.length), JSON.stringify(runs.map(r => ({ m: r.mission, pilot: r.pilot, result: r.op.result, n: r.history.length, end: r.history.at(-1) && r.history.at(-1).id, bad: r.bad }))));
}

// K14: determinism in Convoy and Intercept (Shield is K9): same seed and inputs, comms on / off / failing.
async function K14() {
  const modes = [['on', {}], ['voice+subs off', { settings: { commsVoice: 'off', commsSubs: 'off' } }], ['?comms=off', { query: '&comms=off' }], ['files 404', { route: r => r.fulfill({ status: 404, body: '' }) }]];
  const rows = [];
  for (const mission of ['convoy', 'intercept']) {
    for (const [label, opts] of modes) {
      const { ctx, page } = await open(opts);
      if (label !== '?comms=off') await commsLoaded(page); else await sleep(1000);
      await launch(page, mission);
      await fly(page, { ticks: 1800, pilot: 'ace', every: 6 });
      const h1 = await page.evaluate(() => window.__CD__.sortie.hash());
      await fly(page, { ticks: 1800, pilot: 'ace', every: 6 });
      const h2 = await page.evaluate(() => window.__CD__.sortie.hash());
      const q = await qa(page);
      rows.push({ mission, label, h1, h2, tick: await page.evaluate(() => window.__CD__.G.tick), lines: q.history ? q.history.length : 0 });
      await ctx.close();
    }
  }
  const same = ['convoy', 'intercept'].every(m => { const r = rows.filter(x => x.mission === m); return r.every(x => x.h1 === r[0].h1 && x.h2 === r[0].h2); });
  record('K14', 'Determinism in Convoy and Intercept: identical simulation hashes at ticks 1800 and 3600 with communications on, disabled, not loaded or failing',
    same && rows.filter(r => r.label === 'on').every(r => r.lines > 0), JSON.stringify(rows));
}

// K15: restore into a fresh page (a reload resuming the mission): nothing already announced is said again.
async function K15() {
  const rows = [];
  for (const [mission, cond] of [['shield', 'op.wave >= 2 && op.phase === "active"'], ['convoy', 'op.ambush >= 2'], ['intercept', 'op.groups[0].ident']]) {
    const a = await open({ query: `&mission=${mission}` });
    await commsLoaded(a.page); await sleep(500);
    await launch(a.page, mission);
    await fly(a.page, { ticks: 60 * 400, pilot: 'ace', every: 6, until: cond });
    await fly(a.page, { ticks: 120, pilot: 'ace', every: 6, realtime: true });
    const snap = await a.page.evaluate(() => JSON.stringify(window.__CD__.snapshot()));
    const before = (await qa(a.page)).history.map(e => e.id);
    await a.ctx.close();
    const b = await open({ query: `&mission=${mission}` });
    await commsLoaded(b.page); await sleep(500);
    await b.page.evaluate(s => { window.__CD__.sortie.restore(s); window.__CD__.sortie.hold(true); }, snap);
    await fly(b.page, { ticks: 60 * 25, pilot: 'ace', every: 6, realtime: true });
    const after = (await qa(b.page)).history.map(e => e.id);
    await b.ctx.close();
    const repeated = after.filter(id => before.includes(id) && (LINE[id].once || /\.(deploy|undock|contact|ambush|wave|ident)/.test(id)));
    rows.push({ mission, before, after, repeated });
  }
  record('K15', 'Restore: resuming a mission in a fresh page announces nothing that was already announced (deployment, waves, ambushes, contacts, identifications, one-off warnings); new events are still reported',
    rows.every(r => !r.repeated.length && r.before.length > 0), JSON.stringify(rows));
}

try {
  await buildAndServe();
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  // Measured sizes of the clip library.
  const man = JSON.parse(readFileSync(path.join(ROOT, 'public/comms/harrow/manifest.json'), 'utf8'));
  const sum = f => Object.values(man.clips).reduce((a, c) => a + c[f].bytes, 0);
  metrics.library = { clips: Object.keys(man.clips).length, opusBytes: sum('opus'), aacBytes: sum('aac'), manifestBytes: readFileSync(path.join(ROOT, 'public/comms/harrow/manifest.json')).length,
    inShellPrecache: /\/comms\//.test(readFileSync(path.join(DIST, 'sw.js'), 'utf8')) };
  for (const [id, fn] of [['K1', K1], ['K2', K2], ['K3', K3], ['K4', K4], ['K5', K5], ['K6', K6], ['K7', K7], ['K8', K8], ['K9', K9], ['K10', K10], ['K11', K11], ['K12', K12], ['K13', K13], ['K14', K14], ['K15', K15]]) {
    if (!want(id)) continue;
    try { await fn(); } catch (e) { record(id, 'threw', false, String(e && e.stack || e).slice(0, 600)); }
  }
  record('K0', 'No page errors in any communications page', errors.length === 0, errors.slice(0, 5).join(' | '));
} finally {
  if (browser) await browser.close();
  if (server) { try { process.kill(-server.pid); } catch { /* gone */ } }
  writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, metrics }, null, 1));
  const pass = results.filter(r => r.status === 'PASS').length;
  console.log(`\nComms: ${pass}/${results.length} passed`);
  void readdirSync;
}

// 2.2a: in the real page, a Sortie snapshot is refused and the running Classic mission is untouched;
// a Classic snapshot still restores and G.sortie stays null.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
// Run against a dev server: npx vite --port 5199, then node docs/phase2_2/restore-guard-probe.mjs
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('http://localhost:5199/?quality=low'); await p.waitForFunction(() => window.__CD__);
const r = await p.evaluate(() => {
  const C = window.__CD__, G = C.G;
  C.seedNextRun(5); C.startGame(); C.hold(true); C.runTicks(600);
  const before = C.stateHash(C.snapshot()), snap = C.snapshot();
  const sortie = { ...JSON.parse(JSON.stringify(snap)), v: 2, mode: 'sortie', sortie: { v: 1, flight: { heading: 0, vx: 0, vz: 0 }, rngSpawn: { s: 1 } } };
  let refused = null; try { C.restore(sortie); } catch (e) { refused = e.message; }
  const after = C.stateHash(C.snapshot());
  C.runTicks(300); const mid = JSON.stringify(C.snapshot());
  C.restore(JSON.parse(JSON.stringify(snap)));
  const restored = C.stateHash(C.snapshot()) === before;
  return { refused, untouched: before === after, sortieNull: G.sortie === null, classicRestore: restored, v: snap.v, keys: Object.keys(snap).includes('sortie'), midLen: mid.length };
});
console.log(JSON.stringify(r), 'pageErrors:', errs.length);
await b.close();

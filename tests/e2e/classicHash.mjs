// Classic-mode determinism guard (Phase 2.2a).
//
// Plays seeded Classic missions with scripted input (movement, held and tapped
// fire, EMP, heavy bolt, level-up picks) in the real game page and records the
// SessionState hash at fixed checkpoints. The hashes are compared with the
// baseline captured before Phase 2.2 work began, so any change to Classic's
// rules, order of updates or random draws fails this test.
//
//   node tests/e2e/classicHash.mjs           compare with tests/e2e/baselines/classic-hashes.json
//   node tests/e2e/classicHash.mjs --write   (re)capture the baseline (only on an approved Classic change)
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = join(root, 'tests/e2e/baselines/classic-hashes.json');
const PORT = 5198, URL = `http://localhost:${PORT}/?quality=low`;
const write = process.argv.includes('--write');

const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
const until = Date.now() + 30000;
while (Date.now() < until) { try { if ((await fetch(URL)).ok) break; } catch { /* starting */ } await new Promise(r => setTimeout(r, 300)); }

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const results = {};
let failed = 0;
try {
  for (const [view, w, h, mobile] of [['desktop', 1280, 800, false], ['phone', 390, 844, true]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()); // same layout on every run
    await page.goto(URL); await page.waitForFunction(() => window.__CD__);
    for (const ship of [0, 3]) for (const seed of [11, 4242, 90001]) {
      const key = `${view}/ship${ship}/seed${seed}`;
      results[key] = await page.evaluate(({ ship, seed }) => {
        const C = window.__CD__, G = C.G;
        C.setSel(ship); C.seedNextRun(seed); C.startGame(); C.hold(true);
        // Scripted input: a pure function of the tick index.
        const inp = t => ({
          mx: Math.sin(t / 37), my: Math.cos(t / 53) * .8, sx: 0, sy: 0,
          fire: (t % 240) < 150, taps: t % 23 === 0 ? 1 : 0,
          spc: t % 900 === 450 ? 1 : 0, sec: t % 300 === 120 ? 1 : 0, dx: 0, dy: 0,
        });
        const marks = [], at = [300, 900, 1800, 3600, 7200, 10800, 14400, 18000, 21600];
        let t = 0;
        while (t < 21600 && !G.over) {
          if (G.lvlUp) C.applyUpgrade(C.UPGRADES[G.lvlChoices[0]]);
          const ran = C.runTicks(1, inp(t));
          if (!ran && !G.lvlUp) break;
          if (ran) { t++; if (at.includes(t)) marks.push([t, C.stateHash(C.snapshot(), ['runId']), G.wave, G.kills, G.score]); }
        }
        const end = [t, C.stateHash(C.snapshot(), ['runId']), G.wave, G.kills, G.score, G.over, G.bossKills];
        C.hold(false); C.quitGame();
        return { marks, end };
      }, { ship, seed });
    }
    await page.close();
  }
} finally {
  await browser.close(); server.kill();
}

if (write) {
  mkdirSync(dirname(BASE), { recursive: true });
  writeFileSync(BASE, JSON.stringify(results, null, 1) + '\n');
  console.log('Baseline written:', Object.keys(results).length, 'missions');
} else {
  const base = JSON.parse(readFileSync(BASE, 'utf8'));
  for (const k of Object.keys(base)) {
    const same = JSON.stringify(base[k]) === JSON.stringify(results[k]);
    if (!same) failed++;
    console.log(`${same ? 'PASS' : 'FAIL'}  ${k}  end ${JSON.stringify(results[k] && results[k].end)}`);
  }
  console.log(`\nT38 Classic determinism: ${Object.keys(base).length - failed}/${Object.keys(base).length} missions identical to the pre-2.2 baseline`);
  process.exitCode = failed ? 1 : 0;
}

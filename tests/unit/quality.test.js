// Visual quality tiers and the adaptive-resolution governor (render/quality.js),
// and the render palette mapping (render/theme.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectTier, createGovernor, tierSettings, qualityForced, MIN_DPR } from '../../src/render/quality.js';
import { tone, PU_TONE, LIVERY, ENEMY_LIVERY } from '../../src/render/theme.js';
import { SHIPS } from '../../src/data/ships.js';
import { ET } from '../../src/data/enemies.js';
import { PUS } from '../../src/data/powerups.js';

const env = ({ coarse = false, cores = 8, mem = 8, saveData = false, search = '' } = {}) => ({
  matchMedia: q => ({ matches: q.includes('coarse') ? coarse : false }),
  navigator: { hardwareConcurrency: cores, deviceMemory: mem, connection: { saveData } },
  location: { search },
});

test('tier: desktop high, capable phone medium, weak or data-saving devices low', () => {
  assert.equal(detectTier(env()), 'high');
  assert.equal(detectTier(env({ coarse: true, cores: 8, mem: 6 })), 'medium');
  assert.equal(detectTier(env({ coarse: true, cores: 4, mem: 4 })), 'low');
  assert.equal(detectTier(env({ saveData: true })), 'low');
  assert.equal(detectTier(env({ cores: 2 })), 'low');
  assert.equal(detectTier(env({ search: '?quality=low' })), 'low');
});

test('tiers only reduce what is drawn', () => {
  const [h, m, l] = ['high', 'medium', 'low'].map(tierSettings);
  for (const k of ['maxDpr', 'stars', 'dust', 'fx', 'nebula']) { assert.ok(h[k] >= m[k] && m[k] >= l[k], k); }
  assert.ok(l.maxDpr >= 1 && l.fx > 0);
});

test('governor steps resolution down under sustained load and back up with headroom', () => {
  const g = createGovernor({ max: 2 });
  let changed = 0;
  for (let i = 0; i < 200 && !changed; i++) changed = g.frame(40);   // ~25 fps
  assert.equal(changed, 1.75);
  for (let i = 0; i < 2000; i++) g.frame(40);
  assert.equal(g.dpr, 1, 'never below 1');
  let up = 0;
  for (let i = 0; i < 2000 && !up; i++) up = g.frame(8);
  assert.equal(up, 1.25);
  assert.equal(createGovernor({ max: 2 }).frame(5000), 0, 'a stall (tab switch) is ignored');
});

test('on a slow 1x screen the governor may go below 1, but never below the floor', () => {
  const g = createGovernor({ max: 1, min: MIN_DPR });
  for (let i = 0; i < 4000; i++) g.frame(60);
  assert.equal(g.dpr, MIN_DPR);
  assert.ok(MIN_DPR >= .5 && MIN_DPR < 1);
});

test('a forced quality tier is recognised (resolution then stays fixed)', () => {
  assert.equal(qualityForced({ location: { search: '?quality=high' } }), true);
  assert.equal(qualityForced({ location: { search: '?quality=ultra' } }), false);
  assert.equal(qualityForced({ location: { search: '' } }), false);
});

test('every gameplay colour maps into the palette and every craft has a livery', () => {
  for (const s of SHIPS) assert.ok(LIVERY[s.id], s.id);
  assert.equal(ENEMY_LIVERY.length, ET.length);
  for (const t of ET) assert.notEqual(tone(t.col), t.col, t.col);
  for (const p of PUS) assert.ok(PU_TONE[p.type], p.type);
  assert.equal(tone('#00F5FF'), '#9fe6ff');
  assert.equal(tone('#123456'), '#123456');
});

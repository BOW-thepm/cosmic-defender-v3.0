// Phase 2.3b: Sortie cockpit layout choice and the seven cockpit specs (pure data and logic, no DOM).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoMode, pickMode, controlZones } from '../../src/sortie/cockpit3d/layout.js';
import { COCKPITS, LIMITS, REQUIRED_VALUES } from '../../src/sortie/cockpit3d/specs.js';
import { SHIPS } from '../../src/data/ships.js';

test('cockpit layout: desktop full, short or touch landscape minimal, portrait helmet', () => {
  assert.equal(autoMode({ w: 1280, h: 720, touch: false }), 'full');
  assert.equal(autoMode({ w: 1100, h: 480, touch: false }), 'minimal');
  assert.equal(autoMode({ w: 844, h: 390, touch: true }), 'minimal');
  assert.equal(autoMode({ w: 1180, h: 820, touch: true }), 'minimal');
  assert.equal(autoMode({ w: 390, h: 844, touch: true }), 'helmet');
  assert.equal(autoMode({ w: 820, h: 1180, touch: true }), 'helmet');
});

test('cockpit layout: overrides win, except that touch screens never get the full dashboard', () => {
  assert.equal(pickMode({ w: 1280, h: 720, touch: false, override: 'helmet' }), 'helmet');
  assert.equal(pickMode({ w: 390, h: 844, touch: true, override: 'minimal' }), 'minimal');
  assert.equal(pickMode({ w: 844, h: 390, touch: true, override: 'full' }), 'minimal');
  assert.equal(pickMode({ w: 1280, h: 720, touch: false, override: 'nonsense' }), 'full');
});

test('cockpit layout: auto steps down from full to minimal on a device held at the lowest resolution', () => {
  assert.equal(pickMode({ w: 1280, h: 720, touch: false, lowPower: true }), 'minimal');
  assert.equal(pickMode({ w: 1280, h: 720, touch: false, override: 'full', lowPower: true }), 'full');
});

test('cockpit layout: no keep-out zones without touch controls; stick and button zones with them', () => {
  assert.deepEqual(controlZones(1280, 720, false, null), []);
  const z = controlZones(844, 390, true, null);
  assert.equal(z.length, 2);
  assert.ok(z[0].r <= 844 * .42 + 1 && z[0].t >= 390 * .55 - 1);
  assert.ok(z[1].l < 844 && z[1].r === 844);
});

test('cockpit specs: one per ship, inside the approved limits', () => {
  for (const s of SHIPS) assert.ok(COCKPITS[s.id], 'missing cockpit for ' + s.id);
  for (const [id, c] of Object.entries(COCKPITS)) {
    assert.ok(c.dash <= LIMITS.DASH, id + ' dash');
    assert.ok(c.bow <= LIMITS.BOW, id + ' bow');
    for (const st of c.struts) assert.ok(st.x >= LIMITS.STRUT_FULL, id + ' strut in the outer fifth');
    assert.equal(c.pages.length, 3);
  }
  assert.equal(REQUIRED_VALUES.length, 8);
});

test('cockpit specs: the seven identities differ (palette, struts, bow and pages)', () => {
  const keys = Object.values(COCKPITS).map(c => JSON.stringify([c.trim, c.struts, c.bowStyle, c.pages]));
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(COCKPITS.zeus.pages.slice(1), ['mission', 'fleet']);
});

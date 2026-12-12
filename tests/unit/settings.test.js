import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitiseSettings, DEFAULTS } from '../../src/core/settings.js';

test('settings: defaults for a save without settings', () => {
  assert.deepEqual(sanitiseSettings(null), { ...DEFAULTS });
  assert.deepEqual(sanitiseSettings(undefined), { ...DEFAULTS });
});

test('settings: invalid values fall back, sensitivity is clamped and rounded', () => {
  assert.deepEqual(sanitiseSettings({ touchUI: 'maybe', controls: 'tilt', sens: 'x' }), { ...DEFAULTS });
  assert.equal(sanitiseSettings({ sens: 9 }).sens, 2);
  assert.equal(sanitiseSettings({ sens: 0.1 }).sens, 0.5);
  assert.equal(sanitiseSettings({ sens: '1.26' }).sens, 1.3);
  assert.deepEqual(sanitiseSettings({ touchUI: 'on', controls: 'drag', sens: 1.5 }), { touchUI: 'on', controls: 'drag', sens: 1.5 });
});

test('settings: the Sortie cockpit layout override is optional and validated (Phase 2.3b)', () => {
  assert.equal('cockpitDetail' in sanitiseSettings(null), false);
  assert.equal(sanitiseSettings({ cockpitDetail: 'full' }).cockpitDetail, 'full');
  assert.equal(sanitiseSettings({ cockpitDetail: 'helmet' }).cockpitDetail, 'helmet');
  assert.equal('cockpitDetail' in sanitiseSettings({ cockpitDetail: 'auto' }), false);
  assert.equal('cockpitDetail' in sanitiseSettings({ cockpitDetail: 'huge' }), false);
});

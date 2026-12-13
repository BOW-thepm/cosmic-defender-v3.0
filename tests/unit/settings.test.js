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

test('settings: communications are optional and validated (Phase 2.3c-5)', async () => {
  const { COMMS_DEFAULTS } = await import('../../src/core/settings.js');
  const s0 = sanitiseSettings(null);
  for (const k of ['commsVoice', 'commsSubs', 'commsFx', 'commsVol']) assert.equal(k in s0, false);
  assert.deepEqual(COMMS_DEFAULTS, { commsVoice: 'on', commsSubs: 'on', commsFx: 'on', commsVol: 0.8 });
  const s = sanitiseSettings({ commsVoice: 'off', commsSubs: 'off', commsFx: 'off', commsVol: '0.33' });
  assert.deepEqual([s.commsVoice, s.commsSubs, s.commsFx, s.commsVol], ['off', 'off', 'off', 0.3]);
  assert.equal('commsVoice' in sanitiseSettings({ commsVoice: 'on' }), false); // the default is not stored
  assert.equal('commsVoice' in sanitiseSettings({ commsVoice: 'loud' }), false);
  assert.equal(sanitiseSettings({ commsVol: 7 }).commsVol, 1);
  assert.equal(sanitiseSettings({ commsVol: -1 }).commsVol, 0);
  assert.equal('commsVol' in sanitiseSettings({ commsVol: 'x' }), false);
});

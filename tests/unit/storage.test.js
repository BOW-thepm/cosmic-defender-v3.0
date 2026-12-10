import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage, STORAGE_KEY } from '../../src/core/storage.js';

const fakeStore = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), raw: m }; };

test('uses the original cd_v3 key and reads existing saves untouched', () => {
  assert.equal(STORAGE_KEY, 'cd_v3');
  const legacy = { hiScore: 9000, achs: ['firstblood'], totalKills: 750, bestWave: 11, scores: [{ score: 9000, wave: 11 }] };
  const store = fakeStore({ cd_v3: JSON.stringify(legacy) });
  const LS = createStorage(store);
  assert.equal(LS.get('hiScore', 0), 9000);
  assert.deepEqual(LS.get('achs', []), ['firstblood']);
  assert.equal(LS.get('missing', 'dflt'), 'dflt');
  LS.set('gamesPlayed', 3);
  const after = JSON.parse(store.raw.get('cd_v3'));
  assert.deepEqual({ ...after, gamesPlayed: undefined }, { ...legacy, gamesPlayed: undefined }, 'other fields preserved');
  assert.equal(after.gamesPlayed, 3);
});

test('corrupt or missing data falls back to defaults without throwing', () => {
  const LS = createStorage(fakeStore({ cd_v3: '{not json' }));
  assert.equal(LS.get('hiScore', 0), 0);
  const empty = createStorage(fakeStore());
  assert.deepEqual(empty.get('scores', []), []);
});

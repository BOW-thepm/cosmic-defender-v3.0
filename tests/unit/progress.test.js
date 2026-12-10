import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RANKS, rankFor } from '../../src/data/ranks.js';
import { pilotSummary, unlockedBy, msToLocalMidnight } from '../../src/data/progress.js';
import { SHIPS } from '../../src/data/ships.js';
import { ACHS } from '../../src/data/achievements.js';

test('rank comes from lifetime kills, with progress to the next rank', () => {
  const r0 = rankFor(0);
  assert.equal(r0.name, 'CADET'); assert.equal(r0.next.name, 'ENSIGN'); assert.equal(r0.toNext, 50); assert.equal(r0.pct, 0);
  const r = rankFor(612);
  assert.equal(r.name, 'CAPTAIN'); assert.equal(r.next.name, 'COMMODORE'); assert.equal(r.toNext, 388);
  assert.ok(Math.abs(r.pct - 112 / 500) < 1e-9);
  const top = rankFor(1e6);
  assert.equal(top.idx, RANKS.length - 1); assert.equal(top.next, null); assert.equal(top.pct, 1);
  assert.equal(rankFor(undefined).name, 'CADET');
});

test('ship unlocks follow the Hangar rule (kills when the requirement is >= 100, otherwise best wave)', () => {
  const by = id => SHIPS.find(s => s.id === id);
  assert.ok(unlockedBy(by('viper'), 0, 0));
  assert.ok(!unlockedBy(by('nova'), 9999, 4)); assert.ok(unlockedBy(by('nova'), 0, 5));
  assert.ok(!unlockedBy(by('wraith'), 499, 99)); assert.ok(unlockedBy(by('wraith'), 500, 0));
});

test('pilot summary of a fresh save', () => {
  const p = pilotSummary({});
  assert.equal(p.hiScore, 0); assert.equal(p.kills, 0); assert.equal(p.medals, 0);
  assert.equal(p.medalsTotal, ACHS.length);
  assert.equal(p.ships, 3); assert.equal(p.shipsTotal, SHIPS.length);
  assert.equal(p.nextUnlock.name, 'NOVA PRIME');
  assert.deepEqual([p.nextUnlock.byKills, p.nextUnlock.have, p.nextUnlock.need], [false, 0, 5]);
});

test('pilot summary picks the locked ship closest to unlocking and ignores unknown medal ids', () => {
  const p = pilotSummary({ totalKills: 612, bestWave: 7, hiScore: 48210, achs: [ACHS[0].id, ACHS[1].id, 'not-a-medal'] });
  assert.equal(p.ships, 5);                     // + nova (wave 5) and wraith (500 kills)
  assert.equal(p.nextUnlock.name, 'ZEUS COMMAND'); // wave 7/10 = 70% beats seraph 612/1000 = 61%
  assert.equal(p.medals, 2);
  const all = pilotSummary({ totalKills: 1000, bestWave: 10 });
  assert.equal(all.ships, SHIPS.length); assert.equal(all.nextUnlock, null);
});

test('daily reset countdown runs to local midnight', () => {
  const now = new Date(2026, 11, 10, 22, 30, 0);
  assert.equal(msToLocalMidnight(now), 90 * 60 * 1000);
});

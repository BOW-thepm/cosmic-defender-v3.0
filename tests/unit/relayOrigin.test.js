import { test } from 'node:test';
import assert from 'node:assert/strict';
import { originAllowed } from '../../relay/src/origin.js';

const STAGING = 'https://cosmic-defender-v3-0-*-bow-projects.vercel.app,https://cosmic-defender-v3-0-git-feature-cosmic-def-e5b7a4-bow-projects.vercel.app';

test('relay origins: staging previews allowed, everything else refused', () => {
  const ok = o => originAllowed(o, STAGING);
  assert.equal(ok('https://cosmic-defender-v3-0-2puksbkc1-bow-projects.vercel.app'), true);           // per-deployment preview
  assert.equal(ok('https://cosmic-defender-v3-0-git-feature-cosmic-def-e5b7a4-bow-projects.vercel.app'), true); // branch preview
  assert.equal(ok('https://cosmic-defender-v3-0.vercel.app'), false);                                  // production
  assert.equal(ok('https://cosmic-defender-v3-0-abc-evil-bow-projects.vercel.app'), false);           // other team ending in -bow-projects
  assert.equal(ok('https://cosmic-defender-v3-0--bow-projects.vercel.app'), false);                   // empty token
  assert.equal(ok('http://cosmic-defender-v3-0-2puksbkc1-bow-projects.vercel.app'), false);           // not https
  assert.equal(ok('https://cosmic-defender-v3-0-2puksbkc1-bow-projects.vercel.app.evil.com'), false);
  assert.equal(ok('https://evil.com'), false);
  assert.equal(ok('null'), false);
  assert.equal(ok(''), false);
  assert.equal(ok(undefined), false);
});

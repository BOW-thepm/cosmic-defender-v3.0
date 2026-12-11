// Smoke test against a DEPLOYED relay (staging). Light on the free plan: about 10 sockets
// and a few dozen messages per run. Never run it against production.
//   RELAY_URL=https://cosmic-relay-staging.<subdomain>.workers.dev NODE_USE_ENV_PROXY=1 node --test test/staging.smoke.mjs
// (NODE_USE_ENV_PROXY only where HTTPS goes through a proxy.)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cfg, all, client, pairThroughRelay, join } from './client.js';

if (!process.env.RELAY_URL) throw new Error('Set RELAY_URL to the staging relay address');
const URL_ = process.env.RELAY_URL.replace(/\/$/, '');
assert.ok(!/\/\/cosmic-relay\./.test(URL_), 'refusing to run against the production relay');
cfg.base = URL_.replace(/^http/, 'ws');
cfg.testIp = false;                       // staging ignores X-Test-IP anyway
const BRANCH = 'https://cosmic-defender-v3-0-git-feature-cosmic-def-e5b7a4-bow-projects.vercel.app';
const DEPLOY = 'https://cosmic-defender-v3-0-2puksbkc1-bow-projects.vercel.app';
cfg.origin = BRANCH;
after(() => { for (const c of all) c.end(); });

const id = ch => ch.repeat(43);

test('staging: health and plain HTTP refusals', async () => {
  assert.equal(await (await fetch(`${URL_}/v1/health`)).text(), 'ok');
  assert.equal((await fetch(`${URL_}/v1/nope`)).status, 404);
  assert.equal((await fetch(`${URL_}/v1/offer/${id('A')}`)).status, 426);
});

test('staging: only this branch\'s Vercel previews may open the relay', async () => {
  const opens = async origin => {
    const c = client(`/v1/pair/${id('Q')}`, { origin });
    const r = await c.wait(x => x.closed || x.msgs.find(m => m.t === 'challenge'), 8000);
    c.end();
    return r && r.t === 'challenge' ? 'open' : c.status || 'closed';
  };
  const results = {};
  for (const [name, o] of Object.entries({
    branchPreview: BRANCH, deploymentPreview: DEPLOY,
    production: 'https://cosmic-defender-v3-0.vercel.app',
    otherTeamLookalike: 'https://cosmic-defender-v3-0-abc-evil-bow-projects.vercel.app',
    plainHttp: DEPLOY.replace('https:', 'http:'),
    localhost: 'http://127.0.0.1:4173', evil: 'https://evil.example', none: '',
  })) results[name] = await opens(o);
  console.log('origins', JSON.stringify(results));
  assert.equal(results.branchPreview, 'open');
  assert.equal(results.deploymentPreview, 'open');
  for (const k of ['production', 'otherTeamLookalike', 'plainHttp', 'localhost', 'evil', 'none']) assert.equal(results[k], 403, k);
});

test('staging: pairing, remembered join, signalling, frames, STUN config, revocation', async () => {
  const t0 = Date.now();
  const r = await pairThroughRelay();
  const pairMs = Date.now() - t0;
  const d = await join(r.pairingId, r.desk, 'desktop'); await d.next('ready', 8000);
  const p = await join(r.pairingId, r.phone, 'phone'); await p.next('ready', 8000);
  await d.next('peer', 8000);
  const s0 = Date.now();
  d.send({ t: 'signal', body: { kind: 'offer', x: 1 } });
  assert.deepEqual((await p.next('signal', 8000)).body, { kind: 'offer', x: 1 });
  const signalMs = Date.now() - s0;
  const f0 = Date.now();
  p.send(Uint8Array.of(0x31, 1, 0, 0, 0, 9, 9, 9));
  await d.wait(x => x.bins.length === 1, 8000);
  const frameMs = Date.now() - f0;
  d.send({ t: 'ice' });
  const ice = (await d.next('ice', 8000)).iceServers;
  assert.deepEqual(ice, [{ urls: 'stun:stun.cloudflare.com:3478' }]);
  // Phone reconnects (as after backgrounding): the new socket replaces the old one, and the
  // old socket closing late must not tell the desktop the phone is gone.
  const r0 = Date.now();
  const p2 = await join(r.pairingId, r.phone, 'phone'); await p2.next('ready', 8000);
  assert.equal((await p.closedWith(8000)).code, 4000, 'old phone socket replaced');
  const peer2 = await d.next('peer', 8000);
  assert.ok(peer2.present && peer2.joinNonce === p2.joinNonce, 'desktop told about the new phone connection');
  p.end();                                             // the old socket's last gasp, after the new join
  await new Promise(res => setTimeout(res, 1500));
  assert.ok(!d.msgs.some(m => m.t === 'peer' && m.present === false), 'old socket reported the phone as gone');
  d.send({ t: 'signal', body: { kind: 'offer', x: 2 } });
  assert.deepEqual((await p2.next('signal', 8000)).body, { kind: 'offer', x: 2 }, 'replacement connection still signals');
  const rejoinMs = Date.now() - r0 - 1500;
  const v0 = Date.now();
  d.send({ t: 'revoke' });
  await Promise.all([p2.next('revoked', 8000), d.next('revoked', 8000)]);
  const revokeMs = Date.now() - v0;
  const again = await join(r.pairingId, r.phone, 'phone');
  assert.equal((await again.next('error', 8000)).code, 'revoked');
  console.log('timings', JSON.stringify({ pairMs, signalMs, frameMs, rejoinMs, revokeMs }));
});

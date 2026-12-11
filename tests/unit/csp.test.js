// The build's CSP must allow the WebSocket form of the relay URL (an https: source
// does not match wss:), and the client must connect with the WebSocket scheme.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cspPolicy } from '../../build/cspPlugin.js';
import { wsUrl } from '../../src/net/relayClient.js';

const connect = p => p.split('; ').find(d => d.startsWith('connect-src'));

test('https relay URL allows https and wss for that host only', () => {
  assert.equal(connect(cspPolicy('https://relay.example.workers.dev')), "connect-src 'self' https://relay.example.workers.dev wss://relay.example.workers.dev");
});
test('a wss relay URL gives the same policy', () => {
  assert.equal(connect(cspPolicy('wss://relay.example.workers.dev/')), "connect-src 'self' https://relay.example.workers.dev wss://relay.example.workers.dev");
});
test('local ws relay keeps its port', () => {
  assert.equal(connect(cspPolicy('ws://127.0.0.1:8787')), "connect-src 'self' http://127.0.0.1:8787 ws://127.0.0.1:8787");
});
test('no relay: only self', () => {
  assert.equal(connect(cspPolicy('')), "connect-src 'self'");
  assert.equal(connect(cspPolicy('not a url')), "connect-src 'self'");
});
test('client converts http(s) relay URLs to ws(s)', () => {
  assert.equal(wsUrl('https://r.example.dev'), 'wss://r.example.dev');
  assert.equal(wsUrl('http://127.0.0.1:8787'), 'ws://127.0.0.1:8787');
  assert.equal(wsUrl('wss://r.example.dev'), 'wss://r.example.dev');
  assert.equal(wsUrl('ws://127.0.0.1:8787'), 'ws://127.0.0.1:8787');
});

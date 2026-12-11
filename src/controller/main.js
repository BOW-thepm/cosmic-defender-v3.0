// Phone controller page (docs/PHASE2_1_PLAN.md §7). No simulation and no three.js:
// it reads the Phase 1 touch controls, sends input protocol 2 packets over the current
// link, and shows the read-only status the desktop mirrors back.
import '../styles/main.css';
import './controller.css';
import { TouchControlsSource } from '../input/sources/touchControls.js';
import { encodeInput, BTN, SEQ_LIMIT } from '../input/remoteProtocol.js';
import { settings } from '../core/settings.js';
import { Identity } from '../net/identity.js';
import { PhonePairing } from '../net/pairing.js';
import { PairSession } from '../net/link.js';
import { decodeStatus, ST } from '../net/linkFrames.js';
import { relayAvailable, RelayError } from '../net/relayClient.js';
import { fromB64url } from '../net/crypto.js';
import { normaliseTypedCode, platformFromUA, describeDevice } from '../net/pairingProtocol.js';
import { diag, onRtt, onLinkDown, onLinkUp, logEvent, autoNetwork, summary, report, setNetwork, reset as resetDiag, setOpen as setTesting, pageVisible, sampleNote } from './diag.js';

const $ = id => document.getElementById(id);
const LATCH_MS = 100;           // taps are held this long so the desktop never misses one
const RELAY_STICK_MS = 50;      // relay fallback: stick at most 20 a second
const RELAY_KEEPALIVE_MS = 250; // relay fallback: keep-alive
const DIRECT_IDLE_MS = 100;     // direct: 10 a second when idle, every tick (60 a second) when touched

const identity = new Identity();
let key = null, session = null, link = null, pairing = null, flow = null;
let seq = 0, lastSent = { x: 0, y: 0, b: 0, at: 0, stickAt: 0 };
const latch = { [BTN.FIRE]: 0, [BTN.ABILITY]: 0, [BTN.SECONDARY]: 0, [BTN.PAUSE]: 0 };
const sentAt = new Map();       // seq → send time (latency measurements)
let lastStatus = null, lease = true, wakeLock = null;

const PHONE_NAME = (() => { const p = platformFromUA(); return p.split(' · ')[0]; })();

// ── Touch controls (the Phase 1 module) ──
const pad = new TouchControlsSource({ root: $('touch-ui'), getSettings: () => ({ ...settings, controls: 'stick' }) });
pad.slot = 0;
pad.manager = {
  tap() { latch[BTN.FIRE] = performance.now() + LATCH_MS; buzz(12); },
  press(_slot, kind) {
    const bit = kind === 'special' ? BTN.ABILITY : kind === 'secondary' ? BTN.SECONDARY : kind === 'pause' ? BTN.PAUSE : 0;
    if (bit) latch[bit] = performance.now() + LATCH_MS;
    if (bit === BTN.SECONDARY) buzz(25);
  },
  drag() {},
};
pad.attach();

function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch { /* unsupported */ } }

function currentInput() {
  const p = { moveX: 0, moveY: 0, fireHeld: false };
  pad.contribute(p);
  const t = performance.now();
  let b = p.fireHeld ? BTN.FIRE : 0;
  for (const bit of [BTN.FIRE, BTN.ABILITY, BTN.SECONDARY, BTN.PAUSE]) if (latch[bit] > t) b |= bit;
  const q = v => Math.max(-127, Math.min(127, Math.round(v * 127)));
  return { x: q(p.moveX), y: q(p.moveY), b, touched: pad.stickId !== null || pad.held.size > 0 || b !== 0 };
}

function sendLoop() {
  if (!link || link.closed || (link.path !== 'direct' && link.path !== 'relay')) return;
  const t = performance.now();
  const s = currentInput();
  let due;
  if (link.path === 'direct') due = s.touched || s.b !== lastSent.b || t - lastSent.at >= DIRECT_IDLE_MS;
  else {
    const stickChanged = s.x !== lastSent.x || s.y !== lastSent.y;
    due = s.b !== lastSent.b || (stickChanged && t - lastSent.stickAt >= RELAY_STICK_MS) || t - lastSent.at >= RELAY_KEEPALIVE_MS;
  }
  if (!due) return;
  if (seq + 1 >= SEQ_LIMIT) { session && session.endLink('seq-exhausted'); return; }
  seq++;
  const pkt = encodeInput({ seq, x: s.x / 127, y: s.y / 127, buttons: s.b });
  if (link.sendInput(pkt)) {
    sentAt.set(seq, performance.timeOrigin + t);
    if (sentAt.size > 4000) sentAt.delete(sentAt.keys().next().value);
    if (s.x !== lastSent.x || s.y !== lastSent.y) lastSent.stickAt = t;
    lastSent = { ...lastSent, x: s.x, y: s.y, b: s.b, at: t };
  }
}
setInterval(sendLoop, 1000 / 60);

// ── Status bar ──
const STATE_TEXT = {
  idle: 'Not connected', connecting: 'Connecting…', reconnecting: 'Reconnecting…', waiting: 'Waiting for computer…',
  linking: 'Linking…', connected: 'Connected', revoked: 'Unpaired',
};
function setBar(state, extra = '') {
  $('c-state').textContent = (STATE_TEXT[state] || state) + extra;
  document.body.dataset.conn = state;
}

let lastRtt = null;
const pathText = () => link ? ' · ' + (link.path === 'relay' ? 'via relay' : 'direct') : '';
// Round trip next to the state, outside the live region (it changes every 2 s).
const showRtt = () => { $('c-rtt').textContent = link && lastRtt != null ? Math.round(lastRtt) + ' ms' : ''; };

// Round trips: every 2 s on the direct path (free); twice a second on any path while a
// connection test runs. On the relay path pings are sent only during a test (they count as relay messages).
let pingTick = 0;
setInterval(() => {
  if (!link || link.closed) return;
  pingTick++;
  if (diag.open || (link.path === 'direct' && pingTick % 4 === 0)) link.ping();
}, 500);

function showStatus(st) {
  lastStatus = st;
  $('c-hp').style.width = st.hp + '%';
  $('c-en').style.width = st.energy + '%';
  $('c-wave').textContent = st.state === ST.MENU ? 'MENU' : 'WAVE ' + st.wave;
  const hint = !lease ? 'In use by another phone' : st.state === ST.PAUSED ? 'PAUSED — tap ⏸ to resume' : st.state === ST.MENU ? 'Start a mission on your computer' : st.state === ST.OVER ? 'Mission over' : 'Left thumb: steer · Right: FIRE, EMP, BOLT';
  $('c-hint').textContent = hint;
  document.body.dataset.phase = ['', 'playing', 'paused', 'menu', 'over'][st.state] || '';
}

async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not allowed */ }
}
// Leaving the page (another app, home screen, tab switch): release every control and end
// the link at once, so the computer pauses immediately instead of being steered by a phone
// nobody is looking at (Android keeps hidden pages running; Safari freezes them, which would
// otherwise only be noticed by a timeout). Coming back rejoins the relay straight away.
function goneAway() {
  pad.release();
  for (const bit of Object.keys(latch)) latch[bit] = 0;
  if (link && !link.closed) { sendLoop(); link.close('hidden'); }
}
function cameBack() {
  if (link && !link.closed) keepAwake(true);
  if (session) session.kick();
}
document.addEventListener('visibilitychange', () => {
  logEvent(document.hidden ? 'page-hidden' : 'page-visible');
  pageVisible(!document.hidden);
  if (document.hidden) goneAway(); else cameBack();
});
addEventListener('pageshow', e => { if (e.persisted) { logEvent('page-restored'); cameBack(); } });

// ── Panels ──
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'cls') el.className = v;
    else el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

function panel(title, ...content) {
  $('c-ttl').textContent = title;
  $('c-body').replaceChildren(...content.flat());
  document.body.classList.add('c-panel-on');
  const f = $('c-body').querySelector('input, button'); if (f) f.focus();
}
function hidePanel() { document.body.classList.remove('c-panel-on'); }

const btn = (label, fn, cls = 'btn') => h('button', { cls, on: { click: fn } }, label);

function deviceBlock(d, label) {
  return h('div', { cls: 'c-dev' },
    h('div', { cls: 'c-dev-l' }, label),
    h('div', { cls: 'c-dev-n', 'data-test': 'peer-name' }, d.name),
    h('div', { cls: 'c-dev-p' }, d.platform),
    h('div', { cls: 'c-dev-f' }, 'Key ', h('b', { 'data-test': 'peer-fp' }, d.fingerprint)));
}

function viewEnterCode(note) {
  const inp = h('input', { id: 'c-code', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '13', placeholder: 'ABCDE-FGHJK', 'aria-label': 'Pairing code' });
  const err = h('div', { cls: 'c-err', role: 'alert' }, note || '');
  const go = () => {
    const c = normaliseTypedCode(inp.value);
    if (!c) { err.textContent = 'That code is not complete. It has 10 letters and numbers.'; return; }
    startPairing(c);
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  panel('LINK TO COMPUTER',
    h('p', {}, 'On your computer open Settings → PHONE CONTROLLER → LINK PHONE, then scan the QR code with this phone\'s camera.'),
    h('p', {}, 'Can\'t scan? Choose "Use a typed code" on the computer and enter it here:'),
    inp, err, btn('LINK', go));
}

function viewMessage(title, text, actions = []) { panel(title, h('p', { 'data-test': 'msg' }, text), h('div', { cls: 'c-acts' }, actions)); }

// ── Pairing ──
const ERRORS = {
  'no-offer': 'This code was not found. Check it, or make a new one on your computer.',
  used: 'This code has already been used. Make a new one on your computer.',
  expired: 'This code has expired. Make a new one on your computer.',
  burned: 'This code can no longer be used. Make a new one on your computer.',
  cancelled: 'Linking was cancelled.',
  busy: 'Another phone is linking with this code right now.',
  'rate-limited': 'Too many attempts. Wait a few minutes and try again.',
  'desktop-gone': 'The computer closed the linking screen. Make a new code there.',
  'bad-computer': 'The computer could not be verified. Make a new code and try again.',
  'bad-record': 'Linking could not be completed safely. Try again.',
  'handshake-failed': 'The computer could not verify this phone. Try a new code.',
  timeout: 'The connection service did not answer. Check your connection.',
  unavailable: 'The phone controller is not available in this build.',
  version: 'This controller page is out of date. Reload it to update.',
};
const errText = code => ERRORS[code] || 'Linking failed. Try again with a new code.';

async function startPairing(code) {
  if (flow) flow.cancel();
  panel('LINKING…', h('p', {}, 'Contacting your computer…'));
  const f = flow = new PhonePairing({
    identity: key, store: identity, name: PHONE_NAME, platform: platformFromUA(),
    onEvent: (type, d) => {
      if (f !== flow) return;
      if (type === 'verify') {
        panel('CHECK THE NUMBER',
          h('p', {}, 'Does your computer show this number?'),
          h('div', { cls: 'c-sas', 'data-test': 'sas' }, d.sas),
          deviceBlock(d.desktop, 'COMPUTER'),
          h('div', { cls: 'c-acts' }, btn('✓ IT MATCHES', () => { f.confirm(); panel('CONFIRM ON YOUR COMPUTER', h('p', {}, 'Now press LINK PHONE on your computer.'), h('div', { cls: 'c-sas' }, d.sas)); }, 'btn bgr'),
            btn('✕ CANCEL', () => { f.cancel(); viewEnterCode('Linking cancelled.'); }, 'btn br')));
      } else if (type === 'paired') { flow = null; useP(d); }
      else if (type === 'ended') { flow = null; viewMessage('NOT LINKED', errText(d), [btn('ENTER A CODE', () => viewEnterCode())]); }
    },
  });
  try { await f.start(code); }
  catch (e) { if (f === flow) { flow = null; viewMessage('NOT LINKED', errText(e instanceof RelayError ? e.code : 'failed'), [btn('ENTER A CODE', () => viewEnterCode())]); } }
}

// ── Connected session ──
function useP(p) {
  pairing = p;
  $('c-peer').textContent = p.peer ? p.peer.name : '';
  hidePanel();
  if (session) session.stop();
  session = new PairSession({
    role: 'phone', identity: key, pairing: p,
    onEvent: (type, d) => {
      if (type === 'state') { if (d !== 'connected') logEvent('state', d); setBar(d, d === 'connected' && link ? pathText() : ''); if (d !== 'connected') keepAwake(false); }
      else if (type === 'link') {
        link = d; seq = 0; lastSent = { x: 0, y: 0, b: 0, at: 0, stickAt: 0 }; lastRtt = null; showRtt();
        setBar('connected', pathText());
        keepAwake(true);
        identity.touchPairing(p.pairingId);
        onLinkUp(d.path);
      } else if (type === 'path') { lastRtt = null; setBar('connected', pathText()); onLinkUp('relay (switched)'); }
      else if (type === 'rtt') { onRtt(d); lastRtt = d.ms; showRtt(); }
      else if (type === 'down') { if (link === d.link) link = null; lastRtt = null; showRtt(); onLinkDown(d.why); }
      else if (type === 'status') { const st = decodeStatus(d); if (st) showStatus(st); }
      else if (type === 'control') {
        if (d.t === 'lease') { lease = !!d.holder; document.body.classList.toggle('c-nolease', !lease); if (lastStatus) showStatus(lastStatus); }
      } else if (type === 'revoked') onRevoked();
      else if (type === 'refused' && d === 'version') viewMessage('UPDATE NEEDED', ERRORS.version, [btn('RELOAD', () => location.reload())]);
    },
  }).start();
}

async function onRevoked() {
  if (pairing) await identity.removePairing(pairing.pairingId);
  pairing = null; link = null; session = null;
  setBar('revoked');
  viewMessage('UNPAIRED', 'This phone is no longer linked to that computer.', [btn('LINK AGAIN', () => viewEnterCode())]);
}

async function unpair() {
  if (!pairing) return;
  const p = pairing; pairing = null;
  await identity.removePairing(p.pairingId);   // local first: immediate
  if (session) session.revoke();
  session = null; link = null;
  setBar('idle');
  viewMessage('UNPAIRED', 'This phone is no longer linked to that computer.', [btn('LINK A COMPUTER', () => viewEnterCode())]);
}

$('c-menu-b').addEventListener('click', async () => {
  if (!pairing) { viewEnterCode(); return; }
  const d = await describeDevice(pairing.peer || pairing.desktop);
  panel('PAIRED COMPUTER', deviceBlock(d, 'COMPUTER'),
    h('p', { cls: 'c-small' }, 'Paired ' + new Date(pairing.created).toLocaleDateString() + (pairing.lastUsed ? ' · last used ' + new Date(pairing.lastUsed).toLocaleDateString() : '')),
    h('p', { cls: 'c-small' }, 'This phone: key ' + key.fingerprint),
    h('div', { cls: 'c-acts' }, btn('✓ CLOSE', hidePanel), btn('RECONNECT', () => { hidePanel(); session && session.kick(); }, 'btn bm'), btn('UNPAIR', unpair, 'btn br')),
    h('div', { cls: 'c-acts' }, btn('CONNECTION TEST', viewTest, 'btn bm')));
});

// ── Connection test (staging, Phase 2.1f) ──
let testTimer = null;
function viewTest() {
  const out = h('div', { cls: 'c-test', 'data-test': 'test-out' });
  const forced = sessionStorage.getItem('cd_netpath') === 'relay';
  const draw = async () => {
    if (!document.body.classList.contains('c-panel-on')) { clearInterval(testTimer); testTimer = null; return; }
    const route = link ? await link.route() : 'not connected';
    const rows = summary().map(g => `${g.group}: n ${g.n}, round trip median ${g.rttMedian} ms, p95 ${g.rttP95} ms, max ${g.rttMax} ms; computer frame ${g.frameMedian ?? '–'} ms; input→screen ≈ ${g.inputToScreenEst ?? '–'} ms`);
    const rec = diag.recoveries.slice(-6).map(r => `${r.cause} → back in ${(r.ms / 1000).toFixed(1)} s (${r.path}, ${r.net})`);
    out.replaceChildren(
      h('p', {}, `Test ${diag.open ? 'RUNNING' : 'NOT STARTED'} · network: ${diag.network}${autoNetwork() === 'unknown' ? '' : ' (' + autoNetwork() + ')'}`),
      h('p', {}, `Path: ${route}${forced ? ' · relay forced' : ''}`),
      h('pre', {}, rows.join('\n') || sampleNote(link ? link.path : null)),
      h('p', { cls: 'c-small' }, rec.length ? 'Recoveries:\n' + rec.join('\n') : 'No drops yet.'));
  };
  const copy = async () => {
    const text = JSON.stringify(report({ path: link ? await link.route() : 'none', relayForced: forced, connected: !!(link && !link.closed) }), null, 1);
    try { await navigator.clipboard.writeText(text); copied.textContent = 'Copied. Paste it into the chat.'; }
    catch { const ta = h('textarea', { cls: 'c-copy', readonly: '' }); ta.value = text; copied.replaceChildren('Copy this text:', ta); ta.select(); }
  };
  const copied = h('p', { cls: 'c-small', role: 'status' });
  const start = net => { setNetwork(net); setTesting(true); logEvent('test-start'); viewTest(); };
  panel('CONNECTION TEST', out,
    // Starting needs the network named: Safari cannot report it, and results are grouped by it.
    diag.open
      ? h('div', { cls: 'c-acts' }, btn('NOW ON WI-FI', () => { setNetwork('wifi'); draw(); }, 'btn bm'), btn('NOW ON MOBILE DATA', () => { setNetwork('mobile'); draw(); }, 'btn bm'))
      : h('div', { cls: 'c-acts' }, btn('START · WI-FI', () => start('wifi'), 'btn bgr'), btn('START · MOBILE DATA', () => start('mobile'), 'btn bgr')),
    h('div', { cls: 'c-acts' }, diag.open ? btn('STOP TEST', () => { setTesting(false); logEvent('test-stop'); viewTest(); }, 'btn bgr') : null,
      btn(forced ? 'USE DIRECT PATH' : 'FORCE RELAY PATH', () => { if (forced) sessionStorage.removeItem('cd_netpath'); else sessionStorage.setItem('cd_netpath', 'relay'); logEvent('path-choice', forced ? 'direct' : 'relay'); location.reload(); }, 'btn bm')),
    h('div', { cls: 'c-acts' }, btn('COPY RESULTS', copy, 'btn bm'), btn('RESET', () => { resetDiag(); draw(); }, 'btn br'), btn('✓ CLOSE', hidePanel)),
    copied);
  clearInterval(testTimer); testTimer = setInterval(draw, 1000); draw();
}

// ── Boot ──
async function boot() {
  setBar('idle');
  const hash = new URLSearchParams(location.hash.slice(1));
  const qr = hash.get('p');
  if (qr) history.replaceState(null, '', location.pathname + location.search);   // the code never stays in the address bar
  if (!relayAvailable()) { viewMessage('UNAVAILABLE', ERRORS.unavailable); return; }
  if (!navigator.onLine) { viewMessage('NO CONNECTION', 'This phone is offline. Connect to the internet to use it as a controller.', [btn('TRY AGAIN', () => location.reload())]); return; }
  key = await identity.load();
  window.__CTL__ = { key: () => key, session: () => session, link: () => link, sentAt, seq: () => seq, lastStatus: () => lastStatus, pad, latch, unpair, identity };
  if (qr) {
    let code = null; try { code = fromB64url(qr); } catch { /* bad */ }
    if (code && code.length === 16) return startPairing(code);
    return viewEnterCode('That QR code is not valid.');
  }
  const list = await identity.pairings();
  const mine = list.filter(p => p.role === 'phone').sort((a, b) => String(b.lastUsed || b.created).localeCompare(String(a.lastUsed || a.created)));
  if (mine.length) { useP(mine[0]); if (diag.open) viewTest(); return; }
  viewEnterCode();
}
addEventListener('online', () => { logEvent('online', autoNetwork()); if (session) session.kick(); });
addEventListener('offline', () => logEvent('offline'));
if (navigator.connection) navigator.connection.addEventListener('change', () => logEvent('network-change', autoNetwork()));
// Closing or leaving the page ends the link at once (the computer pauses without waiting for a timeout).
addEventListener('pagehide', () => { if (link && !link.closed) link.close('bye'); });
// Installs the offline cache, so the page opens (and says "No connection") without a network.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();

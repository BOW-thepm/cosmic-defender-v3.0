// Desktop "PHONE CONTROLLER" panel (docs/PHASE2_1_PLAN.md §8.1): paired devices,
// LINK PHONE (QR / typed code, countdown), check-number confirmation, UNPAIR.
// Lazily loaded together with the rest of the network code.
import qrcode from 'qrcode-generator';
import { G } from '../core/state.js';
import * as D from './desktopController.js';
import { DesktopPairing } from './pairing.js';
import { describeDevice } from './pairingProtocol.js';
import { RelayError } from './relayClient.js';

const $ = id => document.getElementById(id);
let flow = null, timer = null, lastFocus = null;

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
const btn = (label, fn, cls = 'btn bsm', extra = {}) => h('button', { cls, on: { click: fn }, ...extra }, label);

function view(title, ...content) {
  $('ph-ttl').textContent = title;
  $('ph-body').replaceChildren(...content.flat());
  const f = $('ph-body').querySelector('button'); if (f) f.focus();
}

function deviceBlock(d, label, extra) {
  return h('div', { cls: 'ph-dev' },
    h('div', { cls: 'ph-dev-l' }, label),
    h('div', { cls: 'ph-dev-n', 'data-test': 'peer-name' }, d.name),
    h('div', { cls: 'ph-dev-p' }, d.platform),
    h('div', { cls: 'ph-dev-f' }, 'Key ', h('b', { 'data-test': 'peer-fp' }, d.fingerprint)),
    extra || null);
}

const fmtDate = s => (s ? new Date(s).toLocaleDateString() : '—');

export async function open() {
  lastFocus = document.activeElement;
  $('phone-ov').classList.remove('off');
  G.settingsOpen = true;
  if (!D.available()) {
    view('PHONE CONTROLLER', h('p', { 'data-test': 'unavailable' }, 'The phone controller is not available in this build. Keyboard, mouse and gamepad work as normal.'), btn('✓ CLOSE', close, 'btn'));
    return;
  }
  if (!navigator.onLine) {
    view('PHONE CONTROLLER', h('p', { 'data-test': 'unavailable' }, 'Phone controller unavailable offline. Keyboard, mouse and gamepad work as normal.'), btn('✓ CLOSE', close, 'btn'));
    return;
  }
  await D.init();
  list();
}

export function close() {
  if (flow) { flow.cancel(); flow = null; }
  clearInterval(timer);
  $('phone-ov').classList.add('off');
  G.settingsOpen = !$('settings-ov').classList.contains('off');
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

async function list() {
  const ps = await D.pairings();
  const rows = await Promise.all(ps.map(async p => {
    const d = await describeDevice(p.phone);
    return h('div', { cls: 'ph-row', 'data-pairing': p.pairingId },
      deviceBlock(d, 'PAIRED PHONE', h('div', { cls: 'ph-meta' },
        `Paired ${fmtDate(p.created)} · last used ${fmtDate(p.lastUsed)} · `, h('span', { cls: 'ph-st', 'data-test': 'state' }, D.sessionState(p.pairingId)))),
      btn('UNPAIR', () => confirmUnpair(p, d), 'btn br bsm', { 'data-test': 'unpair' }));
  }));
  view('PHONE CONTROLLER',
    h('p', { cls: 'ph-note' }, 'Use your phone as a gamepad. This computer runs the game; the phone only sends controls.'),
    rows.length ? rows : h('p', { cls: 'ph-empty' }, 'No phone linked yet.'),
    h('div', { cls: 'ph-acts' }, btn('📱 LINK PHONE', () => startLink(false), 'btn', { id: 'ph-link' }), btn('✓ DONE', close, 'btn bm')),
    h('p', { cls: 'ph-small' }, `This computer: ${D.deviceName()} · key ${D.key.fingerprint}`));
}

function confirmUnpair(p, d) {
  view('UNPAIR PHONE?', deviceBlock(d, 'PHONE'),
    h('p', {}, 'It will stop controlling this game at once and will need a new QR code to link again.'),
    h('div', { cls: 'ph-acts' }, btn('UNPAIR', async () => { await D.unpair(p.pairingId); list(); }, 'btn br', { 'data-test': 'confirm-unpair' }), btn('KEEP', list, 'btn')));
}

function drawQR(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), quiet = 4, scale = 6, size = (n + quiet * 2) * scale;
  const c = h('canvas', { id: 'ph-qr', width: size, height: size, role: 'img', 'aria-label': 'QR code to link your phone' });
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) g.fillRect((col + quiet) * scale, (r + quiet) * scale, scale, scale);
  c.dataset.text = text;
  return c;
}

async function startLink(typed) {
  if (flow) flow.cancel();
  clearInterval(timer);
  view('LINK PHONE', h('p', {}, 'Preparing…'));
  const f = flow = new DesktopPairing({
    identity: D.key, store: D.identity, name: D.deviceName(), platform: D.devicePlatform(),
    onEvent: (type, d) => { if (f === flow) onFlow(f, type, d); },
  });
  let info;
  try { info = await f.start({ typed }); }
  catch (e) {
    if (f !== flow) return;
    flow = null;
    const code = e instanceof RelayError ? e.code : 'failed';
    view('LINK PHONE', h('p', { 'data-test': 'error' }, code === 'rate-limited' ? 'Too many linking attempts. Wait a few minutes and try again.' : 'The connection service could not be reached. Check your connection and try again.'),
      h('div', { cls: 'ph-acts' }, btn('TRY AGAIN', () => startLink(typed), 'btn'), btn('BACK', list, 'btn bm')));
    return;
  }
  f.info = info;
  showCode(f);
}

function showCode(f) {
  const info = f.info;
  const count = h('div', { cls: 'ph-count', 'data-test': 'countdown' });
  const tickDown = () => {
    const s = Math.max(0, Math.ceil((info.expires - Date.now()) / 1000));
    count.textContent = `Code expires in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  tickDown(); clearInterval(timer); timer = setInterval(tickDown, 1000);
  view('LINK PHONE',
    info.qrText
      ? [h('p', {}, 'Scan this code with your phone\'s camera.'), h('div', { cls: 'ph-qr' }, drawQR(info.qrText))]
      : [h('p', {}, 'On your phone, open the controller page and enter:'), h('div', { cls: 'ph-typed', 'data-test': 'typed' }, info.typed),
        h('p', { cls: 'ph-small' }, `${location.origin}/controller.html`)],
    count,
    h('p', { cls: 'ph-small', id: 'ph-flow' }, 'Waiting for your phone…'),
    h('div', { cls: 'ph-acts' },
      info.qrText ? btn('USE A TYPED CODE', () => startLink(true), 'btn bm bsm') : btn('SHOW QR CODE', () => startLink(false), 'btn bm bsm'),
      btn('✕ CANCEL', () => { f.cancel(); flow = null; clearInterval(timer); list(); }, 'btn br bsm')));
}

function onFlow(f, type, d) {
  if (type === 'claimed') { const el = $('ph-flow'); if (el) el.textContent = 'Phone found — checking…'; }
  else if (type === 'verify') {
    view('LINK THIS PHONE?',
      deviceBlock(d.phone, 'PHONE'),
      h('p', {}, 'Check that your phone shows the same number:'),
      h('div', { cls: 'ph-sas', 'data-test': 'sas' }, d.sas),
      h('p', { cls: 'ph-small', id: 'ph-flow' }, 'Waiting for you to confirm on the phone too.'),
      h('div', { cls: 'ph-acts' },
        btn('✓ LINK PHONE', e => { e.target.disabled = true; f.confirm(); const el = $('ph-flow'); if (el) el.textContent = f.phoneConfirmed ? 'Linking…' : 'Now tap IT MATCHES on the phone.'; }, 'btn bgr', { 'data-test': 'confirm' }),
        btn('✕ CANCEL', () => { f.cancel(); flow = null; clearInterval(timer); list(); }, 'btn br')));
  } else if (type === 'phone-confirmed') { const el = $('ph-flow'); if (el) el.textContent = f.deskConfirmed ? 'Linking…' : 'The phone confirmed. Press LINK PHONE if the numbers match.'; }
  else if (type === 'phone-left' || type === 'rejected') { showCode(f); const el = $('ph-flow'); if (el) el.textContent = type === 'rejected' ? 'A phone failed the security check and was refused.' : 'The phone left. Waiting for your phone…'; }
  else if (type === 'paired') {
    flow = null; clearInterval(timer);
    D.connect(d);
    view('PHONE LINKED', deviceBlock(d.peer, 'PHONE'), h('p', {}, 'Your phone is now a controller for this game.'), btn('✓ DONE', list, 'btn bgr'));
  } else if (type === 'ended') {
    flow = null; clearInterval(timer);
    const msg = { expired: 'The code expired before a phone was linked.', burned: 'Too many failed attempts: this code was cancelled for safety.', cancelled: 'Linking cancelled.' }[d] || 'Linking stopped.';
    view('LINK PHONE', h('p', { 'data-test': 'ended' }, msg), h('div', { cls: 'ph-acts' }, btn('NEW CODE', () => startLink(false), 'btn'), btn('BACK', list, 'btn bm')));
  }
}

/** Keep the list live while it is open. */
D.onChange(() => {
  if ($('phone-ov').classList.contains('off') || flow) return;
  document.querySelectorAll('#phone-ov .ph-row').forEach(r => {
    const st = r.querySelector('.ph-st'); if (st) st.textContent = D.sessionState(r.dataset.pairing);
  });
});

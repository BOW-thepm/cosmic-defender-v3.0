// Always-loaded entry for the phone controller. Tiny on purpose: the network code
// (crypto, relay, WebRTC, QR) is a separate chunk, loaded only when the player opens
// PHONE CONTROLLER, or after the menu is shown when a phone was paired before.
// Without it the game is exactly the standalone game (docs/PHASE2_1_PLAN.md §9).
import { G } from '../core/state.js';

const RELAY = (import.meta.env && import.meta.env.VITE_RELAY_URL) || '';
const $ = id => document.getElementById(id);
const paired = () => { try { return localStorage.getItem('cd_net') === '1'; } catch { return false; } };
let ctl = null;

const loadPanel = () => import('../net/phonePanel.js');
const loadCtl = () => ctl || (ctl = import('../net/desktopController.js'));

export function openPhone() { loadPanel().then(m => m.open()).catch(() => setRow('Unavailable right now')); }
export function closePhone() { loadPanel().then(m => m.close()); }
export function continueWithoutPhone() { loadCtl().then(m => m.continueWithoutPhone()); }

function setRow(text) { const el = $('set-phone-s'); if (el && el.textContent !== text) el.textContent = text; }

const LABEL = { none: 'No phone linked', connected: 'Phone connected', reconnecting: 'Phone reconnecting…', waiting: 'Phone linked · not connected' };

function render(m) {
  const st = m ? m.state() : paired() ? 'waiting' : 'none';
  const chip = $('hb-phone');
  if (chip) {
    chip.hidden = st === 'none';
    chip.dataset.state = st;
    chip.title = LABEL[st];
    chip.setAttribute('aria-label', LABEL[st]);
  }
  if (!RELAY) setRow('Not available in this build');
  else if (!navigator.onLine) setRow('Unavailable offline');
  else setRow(LABEL[st]);
}

export function initPhone() {
  let mod = null;
  render(null);
  addEventListener('online', () => render(mod));
  addEventListener('offline', () => render(mod));
  const ov = $('phone-ov');
  if (ov) {
    ov.addEventListener('click', e => { if (e.target === ov) closePhone(); });
    ov.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closePhone(); } });
  }
  // The network chunk announces itself once loaded; from then on the chip follows it.
  document.addEventListener('cd-net-ready', () => loadCtl().then(m => { mod = m; m.onChange(() => render(m)); render(m); }), { once: true });
  // A remembered pairing reconnects in the background, after the menu is on screen.
  if (RELAY && paired()) {
    const start = () => loadCtl().then(m => m.init()).catch(() => {});
    if (G.running) start(); else setTimeout(start, 1200);
  }
}

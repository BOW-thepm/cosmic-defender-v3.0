// Transient overlay UI: toasts, kill feed, floating score, medal pop-up, damage flash.
import { tone } from '../render/theme.js';
import { G } from '../core/state.js';
import { $ } from '../core/utils.js';
import { playSFX } from '../audio/audio.js';

let toastT = null;
export function showToast(msg, dur = 1700) {
  const el = $('toast'); if (!el) return;
  el.textContent = msg; el.classList.remove('off');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.add('off'), dur);
}

export function killFeed(msg, col) {
  const feed = $('kfeed'); if (!feed) return;
  const el = document.createElement('div'); el.className = 'kfi'; el.style.color = tone(col); el.textContent = msg;
  feed.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .45s'; }, 1400);
  setTimeout(() => el.remove(), 1850);
  while (feed.children.length > 5) feed.removeChild(feed.firstChild);
}

export function floatScore(pts, pos3d) {
  const proj = pos3d.clone().project(G.camera);
  const x = (proj.x * .5 + .5) * innerWidth, y = (-.5 * proj.y + .5) * innerHeight;
  if (x < 0 || x > innerWidth || y < 0 || y > innerHeight) return;
  const el = document.createElement('div'); el.className = 'fscore';
  el.style.cssText = `left:${x}px;top:${y}px;color:${G.combo > 4 ? '#f0a94a' : '#9fe6ff'}`;
  el.textContent = '+' + pts + (G.combo >= 2 ? '(×' + G.combo + ')' : '');
  document.body.appendChild(el); setTimeout(() => el.remove(), 950);
}

export function popAch(a) {
  const ic = $('ap-ic'); if (ic) ic.textContent = a.ico;
  const nm = $('ap-nm'); if (nm) nm.textContent = a.name;
  const pop = $('ach-pop'); if (pop) { pop.classList.add('show'); setTimeout(() => pop.classList.remove('show'), 3200); }
  playSFX('achieve');
}

export function screenFlash() {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;inset:0;background:rgba(255,70,60,.16);z-index:999;pointer-events:none;transition:opacity .28s;';
  document.body.appendChild(d);
  setTimeout(() => { d.style.opacity = '0'; setTimeout(() => d.remove(), 280); }, 80);
}

export function fireRingPulse() {
  const xr = $('xring'); if (xr) { xr.classList.add('fire'); setTimeout(() => xr.classList.remove('fire'), 80); }
}

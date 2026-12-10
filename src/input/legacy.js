// Stage 2 input: the original event handlers, unchanged in behaviour.
// Replaced by the unified InputManager in a later commit.
import { G } from '../core/state.js';
import { toggleMusic } from '../audio/audio.js';
import { tryShoot } from '../game/weapons.js';
import { togglePause, toggleGuide } from '../game/lifecycle.js';

export const keys = {};
let sIval = null;

export function initInput() {
  document.addEventListener('keydown', e => {
    keys[e.key] = true;
    if (e.key === ' ') { e.preventDefault(); tryShoot(); }
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') togglePause();
    if (e.key === '?' || e.key === '/') toggleGuide();
    if (e.key === 'm' || e.key === 'M') toggleMusic();
  });
  document.addEventListener('keyup', e => { keys[e.key] = false; });
  document.addEventListener('mousemove', e => { G.mx = (e.clientX / innerWidth - .5) * 2; G.my = -(e.clientY / innerHeight - .5) * 2; });
  document.addEventListener('mousedown', e => { if (e.button !== 0) return; tryShoot(); clearInterval(sIval); sIval = setInterval(tryShoot, 55); });
  document.addEventListener('mouseup', () => clearInterval(sIval));
  const steer = e => { if (e.touches[0]) { G.mx = (e.touches[0].clientX / innerWidth - .5) * 2; G.my = -(e.touches[0].clientY / innerHeight - .5) * 2; } };
  document.addEventListener('touchstart', e => { tryShoot(); steer(e); }, { passive: true });
  document.addEventListener('touchmove', steer, { passive: true });
}

// Restore a mission from a snapshot into this page (Phase 2.0).
//
// Works from any screen and after any previous mission: the old mission's
// entities, timers, meshes and particles are dropped first, then the state is
// applied and the screens, HUD and overlays are rebuilt to match its UI phase.
import { G, ui } from '../core/state.js';
import { $ } from '../core/utils.js';
import { clearParticles } from '../render/fx.js';
import { measureSafeZones } from '../render/viewport.js';
import { present, clearPresentation } from '../render/present.js';
import { updateHUD, buildAmmo, resetHUD, hideRapidFire } from '../ui/hud.js';
import { applySnapshot } from '../sim/snapshot.js';
import { renderLvlUp, renderBossWarn } from './waves.js';
import { resetFrameTiming } from './loop.js';
import { stopShowcase } from '../ui/menuShowcase.js';

export function restore(snap) {
  const s = typeof snap === 'string' ? JSON.parse(snap) : snap;
  // Phase 2.2a: Sortie missions are not playable yet. Refuse before touching the current
  // mission, so the Classic loop can never run Sortie state.
  if (s && s.v === 2 && s.mode === 'sortie') throw new Error('restore: Sortie missions are not enabled in this build');
  // Drop everything from the previous mission (entities, timers, meshes, particles).
  G.enemies = []; G.bullets = []; G.powerups = []; G.timers = []; G.ship = null;
  clearParticles(); clearPresentation();
  applySnapshot(s);
  ui.si = G.sel;

  // Screens and HUD for the restored phase.
  stopShowcase();
  document.querySelectorAll('.screen').forEach(el => el.classList.add('off'));
  document.body.classList.remove('on-splash');
  const inGame = G.running && !G.over;
  $('hud').style.display = inGame ? 'block' : 'none';
  $('chint').style.display = inGame ? 'block' : 'none';
  document.body.classList.toggle('in-game', inGame);
  resetHUD(); hideRapidFire();
  $('pause-panel').classList.toggle('off', !(G.paused && !G.guideOpen && inGame));
  $('guide-ov').classList.toggle('off', !(G.guideOpen && inGame));
  const wann = $('wann'); if (wann) wann.classList.add('off'); // a previous mission's wave banner
  renderLvlUp(); renderBossWarn();
  updateHUD(); buildAmmo();
  measureSafeZones();
  resetFrameTiming();
  present(1, 0);
  return G.runId;
}

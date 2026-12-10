// Delegated click handling for [data-action] elements (replaces inline onclick).
import { toggleMusic } from '../audio/audio.js';
import * as life from '../game/lifecycle.js';
import { goTo, clearScores, loadLB, menuShipIndex } from './screens.js';
import { G, ui } from '../core/state.js';
import { openSettings, closeSettings } from './settingsPanel.js';
import { openPhone, continueWithoutPhone } from './phoneEntry.js';

const ACTIONS = {
  goTo: arg => goTo(arg),
  startGame: () => life.startGame(),
  startDaily: () => life.startDaily(),
  // Main-menu LAUNCH MISSION: fly the ship last chosen in the Hangar (Viper if it is locked or none was chosen).
  quickLaunch: () => { ui.si = G.sel = menuShipIndex(); life.startGame(); },
  restartGame: () => life.restartGame(),
  quitGame: () => life.quitGame(),
  quitConfirm: () => life.quitConfirm(),
  pauseGame: () => life.pauseGame(),
  resumeGame: () => life.resumeGame(),
  showGuide: () => life.showGuide(),
  hideGuide: () => life.hideGuide(),
  toggleMusic: () => toggleMusic(),
  openSettings: () => openSettings(),
  closeSettings: () => closeSettings(),
  openPhone: () => openPhone(),
  continueWithoutPhone: () => continueWithoutPhone(),
  clearRecords: () => { if (confirm('Clear all records?')) { clearScores(); loadLB(); } },
};

export function initActions(root = document) {
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = ACTIONS[el.dataset.action];
    if (fn) fn(el.dataset.arg);
  });
}

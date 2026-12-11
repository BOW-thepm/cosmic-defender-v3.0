// Read/drive hook used by the automated QA suite (tests/e2e/qa.mjs).
// It exposes existing functions only; it adds no gameplay behaviour.
import { G, ui } from '../core/state.js';
import { LS } from '../core/storage.js';
import { SHIPS } from '../data/ships.js';
import { ACHS } from '../data/achievements.js';
import { UPGRADES } from '../data/upgrades.js';
import { PUS } from '../data/powerups.js';
import { toggleMusic, getAudioContext } from '../audio/audio.js';
import * as life from '../game/lifecycle.js';
import { tryShoot } from '../game/weapons.js';
import { hitEnemy, spawnEnemy } from '../game/enemies.js';
import { collectPU } from '../game/powerups.js';
import { takeDmg } from '../game/player.js';
import { applyUpgrade } from '../game/waves.js';
import { goTo } from '../ui/screens.js';
import { input } from '../input/index.js';
import { poolStats } from '../render/entities.js';
import { fastForward, runTicks, step, stepper, loopControl } from '../game/loop.js';
import { clampStats } from '../game/player.js';
import { snapshot, stateHash, canonical, uiPhase } from '../sim/snapshot.js';
import { restore } from '../game/restore.js';
import { viewStats } from '../render/present.js';
import { measureSafeZones, safeZones } from '../render/viewport.js';
import { updateHUD } from '../ui/hud.js';
import { particleStats } from '../render/fx.js';

export function installQAHook(extra = {}) {
  window.__CD__ = {
    G, LS, SHIPS, ACHS, UPGRADES, PUS, goTo,
    startGame: life.startGame, pauseGame: life.pauseGame, resumeGame: life.resumeGame,
    quitGame: life.quitGame, restartGame: life.restartGame, showGuide: life.showGuide, hideGuide: life.hideGuide,
    tryShoot, toggleMusic, hitEnemy, spawnEnemy, collectPU, takeDmg, applyUpgrade,
    setSel: i => { ui.si = i; G.sel = i; },
    audio: getAudioContext, renderer: () => G.renderer, scene: () => G.scene,
    input, fastForward, runTicks, step, stepper,
    // Simulation time (the GameClock of Phase 1 is replaced by fixed ticks).
    clock: { get time() { return G.tick / 60; }, get ms() { return G.tick * 1000 / 60; } },
    // Phase 2.0 session core
    snapshot, restore, stateHash, canonical, uiPhase, viewStats, measureSafeZones, safeZones, updateHUD,
    posOf: o => o.pos, startDaily: life.startDaily, seedNextRun: v => { life.nextSeed.value = v >>> 0; },
    hold: on => { loopControl.hold = !!on; }, clampStats,
    pools: () => ({ entities: poolStats(), particles: particleStats() }),
    ...extra,
  };
}

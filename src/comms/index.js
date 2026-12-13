// Command communications (Phase 2.3c-5). Loaded on its own (dynamic import) after the Sortie
// starts, never on the game's critical path. Glues the rules engine, the triggers, the audio
// manager and the caption together; reads the simulation and settings, writes neither.
import { createController } from './controller.js';
import { createTriggers } from './triggers.js';
import { createAudioManager } from './audioManager.js';
import { createSubtitles } from './subtitles.js';
import { LIBRARY, LINES, linesFor, clipKeysOf } from '../data/comms/harrow.js';
import { SPEAKERS, callsignKey, callsignName } from '../data/comms/speakers.js';
import { SHIPS } from '../data/ships.js';

const WORDS_PER_S = 2.8, LINGER = 1200, MIN_SHOW = 2000;

/**
 * root: the cockpit element; read() → { G, op }; getCtx() → the game's AudioContext (or null);
 * duck(on): lower the music while the Captain speaks; settings: the live settings object.
 */
export function createComms({ root, read, getCtx, duck, settings, fetchFn }) {
  const cfg = {};
  const applySettings = s => {
    cfg.voice = s.commsVoice !== 'off'; cfg.subs = s.commsSubs !== 'off'; cfg.fx = s.commsFx !== 'off';
    cfg.vol = Number.isFinite(s.commsVol) ? s.commsVol : .8;
  };
  applySettings(settings);

  const voiceLog = [];
  const note = (id, what, why = '') => { voiceLog.push({ id, what, why }); if (voiceLog.length > 32) voiceLog.shift(); };
  const audio = createAudioManager({ getCtx, library: LIBRARY, duck, fetchFn, note });
  audio.setVolume(cfg.vol);
  const subs = createSubtitles(root);
  let last = null;

  const clock = () => { const op = read().op; return { t: op ? op.t : 0, wall: performance.now() }; };

  // One transmission: the caption at once, the voice when it is ready (if it is).
  function speak(tx) {
    const t0 = performance.now(), label = SPEAKERS[tx.line.speaker].label;
    const words = tx.text.split(/\s+/).length, textMs = Math.max(MIN_SHOW, words / WORDS_PER_S * 1000);
    const handle = { busyUntil: t0 + textMs, stop: () => { if (h) h.stop(); subs.hideAfter(250); } };
    let h = null;
    last = { id: tx.line.id, k: tx.variant, text: tx.text, parts: tx.parts, p: tx.p, voice: cfg.voice ? 'pending' : 'off', subtitle: cfg.subs, at: Math.round(t0) };
    const caption = (ms) => { if (cfg.subs && !stopped) { subs.show(label, tx.text); subs.hideAfter(ms + LINGER); } };
    let stopped = false;
    const stop0 = handle.stop; handle.stop = () => { stopped = true; stop0(); };
    if (!cfg.voice) { caption(textMs); return handle; }
    // With voice: the caption goes up when the voice starts (or when it is given up on), so the two stay together.
    const me = last;
    handle.busyUntil = t0 + 1500 + textMs; // until we know when the voice starts
    h = audio.play(tx.parts, { fx: cfg.fx });
    h.ready.then(r => {
      const now = performance.now();
      me.voice = r.ok ? (r.placeholder ? 'placeholder' : 'voice') : 'none: ' + r.why;
      me.dur = r.ok ? +r.dur.toFixed(3) : 0; me.waitMs = Math.round(now - t0);
      const ms = r.ok && !r.placeholder ? r.dur * 1000 + 150 : textMs; // a real recording sets the pace
      handle.busyUntil = now + ms;
      caption(ms);
    });
    return handle;
  }

  const ctrl = createController({ clock, speak, lines: LINES });
  const trig = createTriggers({ ctrl, read });
  const enabled = () => cfg.voice || cfg.subs;

  const shipVars = G => { const id = (SHIPS[G.sel] && SHIPS[G.sel].id) || 'viper'; return { cs: callsignKey(id), name: callsignName(id) }; };
  const keysFor = (mission, v, essential) => [...new Set(linesFor(mission).filter(l => !!l.essential === essential).flatMap(l => clipKeysOf(l, v)))];

  let bgT = 0;
  /** A mission starts: forget the last one, fetch what this one needs first, the rest when idle. */
  function begin() {
    ctrl.reset(); trig.reset(); subs.hide(); clearTimeout(bgT);
    const { G, op } = read();
    if (!op || !cfg.voice) { audio.release(); return; }
    const v = shipVars(G), first = keysFor(op.id, v, true), rest = keysFor(op.id, v, false);
    audio.release([...first, ...rest]);
    audio.init().then(ok => {
      if (!ok) return;
      audio.prefetch(first).then(() => {
        const idle = globalThis.requestIdleCallback || (fn => setTimeout(fn, 1500));
        bgT = idle(() => audio.prefetch(rest), { timeout: 4000 });
      });
    });
  }

  /** The briefing: fetch the chosen mission's essential clips now, so the deployment call is ready at LAUNCH. */
  function prepare() {
    const { G, op } = read();
    if (!op || !cfg.voice) return;
    const v = shipVars(G), first = keysFor(op.id, v, true);
    audio.init().then(ok => { if (ok) audio.prefetch(first); });
  }

  return {
    begin, prepare,
    onEvent(ev) { if (enabled()) trig.onEvent(ev); },
    frame() {
      if (!enabled()) return;
      const { G } = read();
      if (G.paused) { if (ctrl.busy || ctrl.state().pending) ctrl.clear('pause'); if (subs.visible()) subs.hide(); return; }
      trig.frame(); ctrl.tick();
    },
    reset() { ctrl.reset(); trig.reset(); subs.hide(); },
    restored() { ctrl.reset(); trig.restored(); subs.hide(); },
    settings(s) {
      applySettings(s); audio.setVolume(cfg.vol);
      if (!cfg.subs) subs.hide();
      if (!enabled()) ctrl.clear('disabled');
    },
    shutdown() { try { ctrl.clear('shutdown'); } catch { /* */ } subs.remove(); },
    // Test hooks: forget the clips held in memory (so the next use reads the offline store), load one clip.
    qaRelease() { audio.release([]); },
    qaLoad: key => audio.load(key).then(b => (b ? b.byteLength : 0)),
    qa: () => ({ loaded: true, cfg: { ...cfg }, state: ctrl.state(), log: ctrl.log(), history: ctrl.history(), last, caption: subs.text(), audio: audio.info(), voiceLog: voiceLog.slice() }),
  };
}

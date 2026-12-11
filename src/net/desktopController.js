// Desktop side of the phone controller (docs/PHASE2_1_PLAN.md §8). Lazily loaded.
//
// The desktop stays the only simulation authority: a phone's packets reach the game
// only through RemoteSource (→ InputManager → TickInput), and only from the link that
// currently holds the control lease. The phone gets a read-only status mirror.
import { G } from '../core/state.js';
import { input } from '../input/index.js';
import { pauseGame, resumeGame } from '../game/lifecycle.js';
import { Identity } from './identity.js';
import { PairSession } from './link.js';
import { encodeStatus, ST } from './linkFrames.js';
import { decodeInput } from '../input/remoteProtocol.js';
import { platformFromUA } from './pairingProtocol.js';
import { relayAvailable } from './relayClient.js';

const SILENCE_PAUSE_MS = 1500;
const STATUS_DIRECT_MS = 100, STATUS_RELAY_MS = 250;

export const identity = new Identity();
export let key = null;
const sessions = new Map();        // pairingId → PairSession
const listeners = new Set();
let holder = null;                 // { session, link, since }
let phoneInMission = false;        // a phone steered during this mission (auto-pause applies)
let dismissed = false;             // CONTINUE WITHOUT PHONE pressed: no auto-pause until a phone links again
let pausedByPhone = false;
const log = { recv: [], applied: [] };  // latency measurements (seq, time)

const remote = () => input.get('remote');
const desktopName = () => { const p = platformFromUA().split(' · ')[0]; return /phone|tablet|iPad/.test(p) ? p : p + ' computer'; };

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function changed() { for (const fn of listeners) try { fn(); } catch { /* UI */ } }

let initP = null;
export function init() { return initP || (initP = doInit()); }
async function doInit() {
  key = await identity.load();
  for (const p of await identity.pairings()) if (p.role === 'desktop') connect(p);
  setInterval(watch, 250);
  setInterval(() => mirror(false), STATUS_DIRECT_MS);
  requestAnimationFrame(frameMark);
  document.dispatchEvent(new Event('cd-net-ready'));
  window.__NET__ = { events, sessions, holder: () => holder, log, remote, identity, key: () => key, state, pausedByPhone: () => pausedByPhone };
  changed();
  return key;
}

export const available = relayAvailable;
export const deviceName = desktopName;
export const devicePlatform = () => platformFromUA();

export async function pairings() { return (await identity.pairings()).filter(p => p.role === 'desktop'); }

/** Overall state for the HUD chip and Settings row. */
export function state() {
  const list = [...sessions.values()];
  if (!list.length) return 'none';
  if (holder) return 'connected';
  if (list.some(s => s.state === 'connected')) return 'connected';
  if (list.some(s => s.state === 'linking' || s.state === 'connecting' || s.state === 'reconnecting')) return 'reconnecting';
  return 'waiting';
}

export function sessionState(pairingId) {
  const s = sessions.get(pairingId);
  if (!s) return 'idle';
  if (s.state === 'connected' && s.link) return holder && holder.session === s ? `connected · ${s.link.path === 'relay' ? 'via relay' : 'direct'}` : 'connected · not in control';
  return s.state;
}

export function connect(p) {
  if (sessions.has(p.pairingId)) return sessions.get(p.pairingId);
  const s = new PairSession({ role: 'desktop', identity: key, pairing: p, onEvent: (type, d) => onSession(s, type, d) });
  sessions.set(p.pairingId, s);
  s.start();
  return s;
}

const events = [];
function onSession(s, type, d) {
  if (type !== 'input' && type !== 'status') { events.push([Math.round(performance.now()), s.pairingId.slice(0, 6), type, type === 'down' ? d.why : typeof d === 'string' ? d : '']); if (events.length > 200) events.shift(); }
  if (type === 'link') {
    d.pongExtra = frameDelay;   // the phone's connection test adds this to its round trip
    identity.touchPairing(s.pairingId);
    if (!holder) grant(s, d);
    else d.sendControl({ t: 'lease', holder: false });
  } else if (type === 'down') {
    if (holder && holder.link === d.link) release();
  } else if (type === 'input') {
    // Only the lease holder's current link can steer.
    if (holder && holder.session === s && holder.link === s.link) {
      const r = remote();
      const t = performance.timeOrigin + performance.now();
      if (r && r.receive(d)) {
        const p = decodeInput(d);
        log.recv.push([p.seq, t]);
        if (log.recv.length > 4000) log.recv.splice(0, 1000);
        pending = pending || [p.seq, t];
      }
    }
  } else if (type === 'revoked') {
    forget(s.pairingId);
  }
  changed();
}

let pending = null;
/** Median time from receiving input to the next frame over the last 120 inputs (ms). */
function frameDelay() {
  const a = log.applied.slice(-120).map(r => r[2] - r[1]).sort((x, y) => x - y);
  return a.length ? Math.round(a[a.length >> 1] * 10) / 10 : null;
}
/** Time the received input enters the game: the first animation frame after it arrived. */
function frameMark() {
  if (pending) { log.applied.push([pending[0], pending[1], performance.timeOrigin + performance.now()]); if (log.applied.length > 4000) log.applied.splice(0, 1000); pending = null; }
  requestAnimationFrame(frameMark);
}

function grant(s, link) {
  holder = { session: s, link, since: performance.now() };
  const r = remote(); if (r) r.beginLink();
  link.sendControl({ t: 'lease', holder: true });
  dismissed = false;
  if (G.running) phoneInMission = true;
  mirror(true);
}

function release() {
  const r = remote(); if (r) r.endLink();
  holder = null;
  // Hand control to another connected phone, if any.
  for (const s of sessions.values()) if (s.link && s.link.path !== 'connecting' && !s.link.closed) { grant(s, s.link); break; }
}

function phase() {
  if (!G.running) return ST.MENU;
  if (G.over) return ST.OVER;
  if (G.paused || G.lvlUp || G.guideOpen) return ST.PAUSED;
  return ST.PLAYING;
}

let lastRelayMirror = 0;
function mirror(force) {
  const now = performance.now();
  const st = encodeStatus({
    state: phase(), hp: G.maxHp ? (G.hp / G.maxHp) * 100 : 0, energy: G.maxEnergy ? (G.energy / G.maxEnergy) * 100 : 0, wave: G.running ? G.wave : 0,
  });
  const relayDue = force || now - lastRelayMirror >= STATUS_RELAY_MS;
  if (relayDue) lastRelayMirror = now;
  for (const s of sessions.values()) {
    const l = s.link;
    if (!l || l.closed) continue;
    if (l.path === 'direct' || (l.path === 'relay' && relayDue)) l.sendStatus(st);
  }
}

/** Disconnect handling during a mission (§8.3): neutral at 0.5 s (RemoteSource), pause at 1.5 s. */
function watch() {
  if (!G.running) { phoneInMission = false; pausedByPhone = false; showLine(null); return; }
  if (holder) phoneInMission = true;
  if (pausedByPhone && !G.paused) pausedByPhone = false;          // resumed (either device)
  if (phoneInMission && !dismissed) {
    const live = !G.paused && !G.over && !G.lvlUp && !G.guideOpen && !G.settingsOpen;
    const now = performance.now(), r = remote();
    const silent = !holder || (now - holder.since > SILENCE_PAUSE_MS && (!r || r.quietFor(now) > SILENCE_PAUSE_MS));
    if (live && silent) { pauseGame(); pausedByPhone = true; }
  }
  // A reconnect never resumes play by itself: the player resumes from either device.
  showLine(pausedByPhone && G.paused ? (holder ? 'back' : 'lost') : null);
}

function showLine(kind) {
  const line = document.getElementById('p-phone'), b = document.getElementById('p-nophone');
  if (line) {
    line.classList.toggle('off', !kind);
    const t = kind === 'lost' ? '📱 Phone controller disconnected — reconnecting…' : kind === 'back' ? '📱 Phone controller reconnected — resume when ready' : '';
    if (line.textContent !== t) line.textContent = t;
  }
  if (b) b.classList.toggle('off', kind !== 'lost');
}

/** CONTINUE WITHOUT PHONE: resume with keyboard/mouse/gamepad; reconnection continues in the background. */
export function continueWithoutPhone() {
  dismissed = true; phoneInMission = false; pausedByPhone = false;
  showLine(null);
  resumeGame();
}

export async function forget(pairingId) {
  const s = sessions.get(pairingId);
  if (s && holder && holder.session === s) release();
  if (s) s.stop();
  sessions.delete(pairingId);
  await identity.removePairing(pairingId);
  changed();
}

/** UNPAIR: local revocation first (immediate), then the relay. */
export async function unpair(pairingId) {
  const s = sessions.get(pairingId);
  if (s && holder && holder.session === s) release();
  sessions.delete(pairingId);
  await identity.removePairing(pairingId);
  if (s) s.revoke();
  changed();
}

export function reconnectAll() { for (const s of sessions.values()) s.kick(); }

// Communications rules engine (Phase 2.3c-5). Pure logic: it decides what is said and when; it does
// not know about audio, the DOM or the simulation. One channel (one Captain transmission at a time)
// and at most one line waiting, so nothing builds up into a backlog of stale messages.
//
//   clock()  -> { t: mission time in s (cooldowns, expiry), wall: ms (how long a line takes) }
//   speak(tx) -> { stop(), busyUntil (wall ms) }   starts a transmission (voice and/or subtitle)
//
// Rules:
//  * Urgent lines (priority 1-3) cut off a less urgent line that is playing.
//  * Anything else waits in the single pending slot; a newer line of the same or higher priority
//    takes the slot, a lower one is dropped.
//  * A waiting line that has waited past its ttl is dropped, and every line's `valid()` is checked
//    against the live state right before it starts.
//  * End lines (mission over, ship lost) clear the channel; after one, nothing else is said.
//  * once / cooldown / group cooldown, all in mission time, so a pause does not run them down.
//  * (Stage C) A line of the same priority never cuts one off; a line with less than NO_CUT_MS left
//    finishes first. At most CHATTER_MAX non-urgent lines (priority 4-7) start in any CHATTER_S of
//    mission time: extra 5-7 lines are dropped, a priority 4 line waits (up to its ttl).
//  * Variants: chosen by the trigger (`vars.variant`, for lines picked from the mission state) or
//    drawn from a per-line shuffle bag that never repeats the last variant. The bag uses its own small
//    generator, never the simulation's random streams.
import { render } from '../data/comms/harrow/lines.js';

export const CHATTER_MAX = 3, CHATTER_S = 20, NO_CUT_MS = 600;

function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function createController({ clock, speak, lines, logSize = 64, seed = (Date.now() ^ 0x5bd1e995) >>> 0 }) {
  const byId = new Map(lines.map(l => [l.id, l]));
  let current = null, pending = null, ended = false;
  const said = new Map();   // line id or group -> mission time it was last said
  const once = new Set();
  const log = [], history = [];
  const recent = [];        // mission times at which non-urgent lines started (chatter cap)
  const rnd = mulberry(seed), bags = new Map(), lastVariant = new Map();

  const note = (line, what, why = '', extra = null) => {
    const c = clock();
    const e = { t: +c.t.toFixed(2), wall: Math.round(c.wall), id: line ? line.id : null, what, why, ...extra };
    log.push(e); if (log.length > logSize) log.shift();
    if (what === 'played') { history.push(e); if (history.length > 96) history.shift(); }
  };

  function chatterFull(t) {
    while (recent.length && t - recent[0] >= CHATTER_S) recent.shift();
    return recent.length >= CHATTER_MAX;
  }

  /** Next variant of a line: the trigger's choice, or the shuffle bag (no immediate repeat). */
  function variantOf(L, vars) {
    const n = L.variants.length;
    if (Number.isInteger(vars.variant)) return Math.min(n - 1, Math.max(0, vars.variant));
    if (n === 1) return 0;
    let bag = bags.get(L.id);
    if (!bag || !bag.length) bag = [...Array(n).keys()];
    const last = lastVariant.get(L.id);
    const choices = bag.filter(i => i !== last);
    const i = choices[Math.floor(rnd() * choices.length)];
    bags.set(L.id, bag.filter(x => x !== i)); lastVariant.set(L.id, i);
    return i;
  }

  function blocked(line, t) {
    if (once.has(line.id)) return 'once';
    for (const k of [line.id, line.group]) {
      if (!k) continue;
      const last = said.get(k), cd = line.cooldown || 0;
      if (last !== undefined && t - last < cd) return 'cooldown';
    }
    return '';
  }

  function start(item) {
    const c = clock(), L = item.line;
    if (item.valid && !item.valid()) { note(L, 'dropped', 'stale'); return false; }
    said.set(L.id, c.t); if (L.group) said.set(L.group, c.t);
    if (L.once) once.add(L.id);
    if (L.end) ended = true;
    if (L.p >= 4) recent.push(c.t);
    const vi = variantOf(L, item.vars), r = render(L.variants[vi], item.vars);
    const h = speak({ line: L, vars: item.vars, text: r.text, parts: r.parts, p: L.p, variant: L.variants[vi].k });
    current = { ...item, handle: h, startedT: c.t };
    note(L, 'played', '', { k: L.variants[vi].k, text: r.text, facts: item.vars.facts || null });
    return true;
  }

  function stopCurrent(why) {
    if (!current) return;
    try { current.handle && current.handle.stop(); } catch { /* audio already gone */ }
    note(current.line, 'interrupted', why);
    current = null;
  }

  /** Offer a line. vars: values for the text (callsign etc.); valid(): still true right now? */
  function offer(id, vars = {}, valid = null) {
    const line = byId.get(id); if (!line) return false;
    const c = clock();
    if (ended) { note(line, 'dropped', 'mission over'); return false; }
    const why = blocked(line, c.t);
    if (why) { note(line, 'skipped', why); return false; }
    const item = { line, vars, valid, at: c.t };
    if (line.end) { // the mission is over: nothing waiting matters any more
      if (pending) { note(pending.line, 'dropped', 'mission over'); pending = null; }
      stopCurrent('mission over');
      return start(item);
    }
    if (line.p >= 5 && chatterFull(c.t)) { note(line, 'dropped', 'chatter'); return false; }
    const waitTurn = line.p === 4 && chatterFull(c.t);
    if (!current && !waitTurn) return start(item);
    if (current && line.p <= 3 && line.p < current.line.p) {
      if (current.handle.busyUntil - c.wall >= NO_CUT_MS) { stopCurrent('urgent ' + line.id); return start(item); }
      // Nearly finished: let it end, then this line goes straight after.
    }
    if (!pending || line.p <= pending.line.p) {
      if (pending) note(pending.line, 'replaced', line.id);
      pending = item; note(line, 'queued');
      return true;
    }
    note(line, 'dropped', 'lower priority than waiting ' + pending.line.id);
    return false;
  }

  /** Once per rendered frame: finish the current line, then start or expire the waiting one. */
  function tick() {
    const c = clock();
    if (current && c.wall >= current.handle.busyUntil) { note(current.line, 'done'); current = null; }
    if (!current && pending) {
      const item = pending, p = item.line.p;
      if (c.t - item.at > item.line.ttl) { pending = null; note(item.line, 'dropped', 'expired'); return; }
      if (p >= 4 && chatterFull(c.t)) {
        if (p === 4) return;                    // a new-wave call waits for room (or its ttl)
        pending = null; note(item.line, 'dropped', 'chatter'); return;
      }
      pending = null;
      if (!ended) start(item);
    }
  }

  /** Pause, restore, new mission: stop talking and forget what was waiting (not what was said). */
  function clear(why = 'clear') {
    if (pending) { note(pending.line, 'dropped', why); pending = null; }
    stopCurrent(why);
  }

  /** New mission: everything starts again. */
  function reset() { clear('reset'); said.clear(); once.clear(); recent.length = 0; ended = false; }

  /** After a restore: a moment that has already passed must not be announced again. */
  const markSaid = id => { const l = byId.get(id); if (l) { once.add(id); said.set(id, clock().t); if (l.group) said.set(l.group, clock().t); } };
  const markEnded = () => { ended = true; };
  /** After a restore: a repeating warning that is still true starts its cooldown instead of being said again. */
  const markCooldown = id => { const l = byId.get(id); if (l) { said.set(id, clock().t); if (l.group) said.set(l.group, clock().t); } };

  /** Could this line be said now (not ended, not once-only already said, not on cooldown)? Lets triggers stay quiet. */
  const ready = id => { const l = byId.get(id); return !!l && !ended && !blocked(l, clock().t); };

  return {
    offer, tick, clear, reset, markSaid, markEnded, markCooldown, ready,
    get busy() { return !!current; },
    state: () => ({ current: current && current.line.id, pending: pending && pending.line.id, ended }),
    log: () => log.slice(),
    history: () => history.slice(),
  };
}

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
export function createController({ clock, speak, lines, logSize = 64 }) {
  const byId = new Map(lines.map(l => [l.id, l]));
  let current = null, pending = null, ended = false;
  const said = new Map();   // line id or group -> mission time it was last said
  const once = new Set();
  const log = [];

  const note = (line, what, why = '') => {
    const c = clock();
    log.push({ t: +c.t.toFixed(2), wall: Math.round(c.wall), id: line ? line.id : null, what, why });
    if (log.length > logSize) log.shift();
  };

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
    const h = speak({ line: L, vars: item.vars, text: L.text(item.vars), parts: L.parts(item.vars), p: L.p });
    current = { ...item, handle: h, startedT: c.t };
    note(L, 'played');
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
    if (!current) return start(item);
    if (line.p <= 3 && line.p < current.line.p) { stopCurrent('urgent ' + line.id); return start(item); }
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
    if (current && c.wall >= current.handle.busyUntil) current = null;
    if (!current && pending) {
      const item = pending; pending = null;
      if (c.t - item.at > item.line.ttl) note(item.line, 'dropped', 'expired');
      else if (!ended) start(item);
    }
  }

  /** Pause, restore, new mission: stop talking and forget what was waiting (not what was said). */
  function clear(why = 'clear') {
    if (pending) { note(pending.line, 'dropped', why); pending = null; }
    stopCurrent(why);
  }

  /** New mission: everything starts again. */
  function reset() { clear('reset'); said.clear(); once.clear(); ended = false; }

  /** After a restore: a moment that has already passed must not be announced again. */
  const markSaid = id => { const l = byId.get(id); if (l) { once.add(id); said.set(id, clock().t); if (l.group) said.set(l.group, clock().t); } };
  const markEnded = () => { ended = true; };

  /** Could this line be said now (not ended, not once-only already said, not on cooldown)? Lets triggers stay quiet. */
  const ready = id => { const l = byId.get(id); return !!l && !ended && !blocked(l, clock().t); };

  return {
    offer, tick, clear, reset, markSaid, markEnded, ready,
    get busy() { return !!current; },
    state: () => ({ current: current && current.line.id, pending: pending && pending.line.id, ended }),
    log: () => log.slice(),
  };
}

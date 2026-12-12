// Phase 2.3b: on-device frame timing for the Sortie cockpit (?sortie=1&perf=1, preview builds only).
//
// A small readout (frame rate, cockpit layout, quality tier, resolution) and a "60 s test" that records
// every animation-frame interval of LIVE FLIGHT only: the test can be armed at the briefing, it pauses
// while the game is paused or between missions, and it finishes after 60 s of flight. It then shows the
// median, 95th and 99th percentile frame times, the share of frames slower than 25 ms, the average frame
// rate, and the draw calls and triangles of the last frame.
// "Copy" puts the result on the clipboard as JSON. Pages served over plain http from another device
// (the local-network test) have no clipboard, so the JSON is also shown in a box to long-press and copy.
// Reproducible runs: ?seed=N fixes the mission seed and &autopilot=1 flies a scripted input pattern, so
// two runs that differ only in &cockpit=on|off|legacy simulate exactly the same mission. The result
// records the seed, the hits taken while recording and the state hash at a fixed tick ("check"): equal
// hashes prove the two runs had the same workload.
// Read only: it never touches the simulation, and nothing of it exists without ?perf=1.
import { G } from '../core/state.js';
import { quality } from '../render/quality.js';

const TEST_MS = 60000;

export function startPerfProbe(cockpitQA, flying = () => true, info = () => ({})) {
  const box = document.createElement('div');
  box.id = 'sx-perf';
  box.setAttribute('role', 'status');
  // Top left, under the score: clear of the stick (lower left), the FIRE / EMP / BOLT buttons (lower
  // right), the instruments (top centre / top right) and the reticle. While a test records it shrinks
  // to one line; the full panel shows only before and after a test.
  Object.assign(box.style, { position: 'fixed', left: 'calc(var(--sl, 0px) + 8px)', top: 'calc(var(--st, 0px) + 64px)', zIndex: 20, pointerEvents: 'auto',
    font: '600 10px/1.35 ui-monospace, Menlo, monospace', color: '#e6f1f7', background: 'rgba(6,11,18,.82)', border: '1px solid rgba(159,230,255,.35)',
    padding: '4px 6px', maxWidth: 'min(36vw, 260px)', textAlign: 'left' });
  box.innerHTML = '<div id="sx-perf-live">…</div><div id="sx-perf-res"></div>'
    + '<button id="sx-perf-run" style="font:inherit;margin-top:4px">RUN 60 s TEST</button> <button id="sx-perf-copy" style="font:inherit" disabled>COPY</button>';
  document.body.appendChild(box);
  const live = box.querySelector('#sx-perf-live'), res = box.querySelector('#sx-perf-res'), run = box.querySelector('#sx-perf-run'), copy = box.querySelector('#sx-perf-copy');
  const compact = on => { [live, run, copy].forEach(e => { e.style.display = on ? 'none' : ''; }); };
  // Keep clear of the instruments: beside them where there is room on the left (phone landscape,
  // desktop), otherwise just below them and the heading tape (portrait).
  function place() {
    const d = document.querySelector('.sx-dash'), r = d && d.getBoundingClientRect(), left = box.getBoundingClientRect().left;
    const visible = r && r.width > 4 && r.height > 4 && getComputedStyle(d).visibility !== 'hidden';
    if (visible && r.left - left < 150 && r.top < innerHeight * .4) { box.style.top = `${Math.round(r.bottom + 52)}px`; box.style.maxWidth = 'min(36vw, 260px)'; }
    else { box.style.top = 'calc(var(--st, 0px) + 64px)'; box.style.maxWidth = visible && r.left > left ? `${Math.round(Math.min(260, r.left - left - 10))}px` : 'min(36vw, 260px)'; }
  }
  addEventListener('resize', place);
  let last = 0, acc = 0, n = 0, rec = null, recMs = 0, wasFlying = false, result = null, start = null;
  const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  const snap = () => ({ mode: cockpitQA.mode(), tier: quality().name, dpr: +G.renderer.getPixelRatio().toFixed(2) });
  function frame(now) {
    requestAnimationFrame(frame);
    const fly = flying();
    if (last) {
      const dt = now - last; acc += dt; n++;
      // Only intervals wholly inside live flight count: none across a pause, a menu or a page in the background.
      if (rec && fly && wasFlying && dt < 1000) { rec.push(dt); recMs += dt; }
      if (acc >= 1000) {
        const s = snap(); place();
        live.textContent = `${(n * 1000 / acc).toFixed(1)} fps · ${s.mode} · ${s.tier} · dpr ${s.dpr} · ${innerWidth}×${innerHeight}`;
        acc = 0; n = 0;
        if (rec) res.textContent = fly ? `REC ${Math.floor(recMs / 1000)}/60 s · ${s.mode}` : `armed ${Math.floor(recMs / 1000)}/60 s: counts only while flying`;
      }
      if (rec && recMs >= TEST_MS) finish();
    }
    last = now; wasFlying = fly;
  }
  function finish() {
    const a = rec.slice().sort((x, y) => x - y), r = G.renderer.info.render, end = snap(), q = new URLSearchParams(location.search), inf = info();
    result = { seed: inf.seed, seedStart: start.seed, seedFixed: !!inf.seedFixed, autopilot: !!inf.autopilot, ship: start.ship,
      hits: (inf.hits || 0) - (start.hits || 0), missions: (inf.launches || 0) - (start.launches || 0) + 1, check: inf.check || null,
      frames: a.length, flightSec: +(recMs / 1000).toFixed(1),
      p50: +pct(a, .5).toFixed(2), p95: +pct(a, .95).toFixed(2), p99: +pct(a, .99).toFixed(2),
      slowPct: +(a.filter(x => x > 25).length / a.length * 100).toFixed(2), avgFps: +(a.length / (recMs / 1000)).toFixed(1),
      cockpitParam: q.get('cockpit') || 'auto', orientation: innerWidth > innerHeight ? 'landscape' : 'portrait',
      mode: end.mode, tierStart: start.tier, tier: end.tier, dprStart: start.dpr, dpr: end.dpr, w: innerWidth, h: innerHeight,
      calls: r.calls, tris: r.triangles, secure: isSecureContext, ua: navigator.userAgent, cockpit: cockpitQA.info(), displays: cockpitQA.stats() };
    rec = null; run.disabled = false; copy.disabled = false; compact(false);
    res.textContent = `RESULT ${result.orientation} · ${result.mode} · seed ${result.seed} · ${result.hits} hits · ${result.avgFps} fps avg · p50 ${result.p50} · p95 ${result.p95} · p99 ${result.p99} ms · ${result.slowPct}% > 25 ms · ${result.tierStart}→${result.tier}`;
    const old = box.querySelector('#sx-perf-json'); if (old) old.remove();
    if (!navigator.clipboard) showJson();
  }
  function showJson() {
    if (box.querySelector('#sx-perf-json')) return;
    const t = document.createElement('textarea');
    t.id = 'sx-perf-json'; t.readOnly = true; t.rows = 4; t.value = JSON.stringify(result);
    t.setAttribute('aria-label', 'Test result as JSON: select all and copy');
    Object.assign(t.style, { display: 'block', width: '100%', marginTop: '4px', font: '9px/1.2 ui-monospace, Menlo, monospace', color: '#e6f1f7', background: '#060b12', border: '1px solid rgba(159,230,255,.35)' });
    box.appendChild(t); t.focus(); t.select();
  }
  run.onclick = () => {
    rec = []; recMs = 0; start = { ...snap(), ...info() }; run.disabled = true; copy.disabled = true; copy.textContent = 'COPY'; compact(true);
    const old = box.querySelector('#sx-perf-json'); if (old) old.remove();
    res.textContent = flying() ? 'REC 0/60 s' : 'armed 0/60 s: counts only while flying';
  };
  copy.onclick = () => {
    if (!result) return;
    if (navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(result)).then(() => { copy.textContent = 'COPIED'; }, showJson);
    else showJson();
  };
  place(); requestAnimationFrame(frame);
  return { result: () => result };
}

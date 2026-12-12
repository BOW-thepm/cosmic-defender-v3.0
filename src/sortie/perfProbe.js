// Phase 2.3b: on-device frame timing for the Sortie cockpit (?sortie=1&perf=1, preview builds only).
//
// A small readout (frame rate, cockpit layout, resolution) and a "60 s test" that records every
// animation-frame interval while you fly, then shows the median, 95th and 99th percentile frame times,
// the share of frames slower than 1.5 × 16.7 ms, the average frame rate, and the draw calls and
// triangles of the last frame. "Copy" puts the result on the clipboard as JSON for the report.
// Read only: it never touches the simulation, and nothing of it exists without ?perf=1.
import { G } from '../core/state.js';
import { quality } from '../render/quality.js';

export function startPerfProbe(cockpitQA) {
  const box = document.createElement('div');
  box.id = 'sx-perf';
  box.setAttribute('role', 'status');
  Object.assign(box.style, { position: 'fixed', left: 'calc(var(--sl, 0px) + 8px)', top: '50%', transform: 'translateY(-50%)', zIndex: 20, pointerEvents: 'auto',
    font: '600 11px/1.35 ui-monospace, Menlo, monospace', color: '#e6f1f7', background: 'rgba(6,11,18,.82)', border: '1px solid rgba(159,230,255,.35)', padding: '6px 8px', maxWidth: '46vw' });
  box.innerHTML = '<div id="sx-perf-live">…</div><div id="sx-perf-res"></div><button id="sx-perf-run" style="font:inherit;margin-top:4px">RUN 60 s TEST</button> <button id="sx-perf-copy" style="font:inherit" disabled>COPY</button>';
  document.body.appendChild(box);
  const live = box.querySelector('#sx-perf-live'), res = box.querySelector('#sx-perf-res'), run = box.querySelector('#sx-perf-run'), copy = box.querySelector('#sx-perf-copy');
  let last = 0, acc = 0, n = 0, rec = null, t0 = 0, result = null;
  const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  function frame(now) {
    requestAnimationFrame(frame);
    if (last) {
      const dt = now - last; acc += dt; n++;
      if (rec && dt < 1000) rec.push(dt);
      if (acc >= 1000) {
        const r = G.renderer;
        live.textContent = `${(n * 1000 / acc).toFixed(1)} fps · ${cockpitQA.mode()} · ${quality().name} · dpr ${r.getPixelRatio().toFixed(2)} · ${innerWidth}×${innerHeight}`;
        acc = 0; n = 0;
      }
      if (rec && now - t0 >= 60000) finish();
    }
    last = now;
  }
  function finish() {
    const a = rec.slice().sort((x, y) => x - y), r = G.renderer.info.render;
    result = { frames: a.length, p50: +pct(a, .5).toFixed(2), p95: +pct(a, .95).toFixed(2), p99: +pct(a, .99).toFixed(2),
      slowPct: +(a.filter(x => x > 25).length / a.length * 100).toFixed(2), avgFps: +(a.length / (rec.reduce((s, x) => s + x, 0) / 1000)).toFixed(1),
      calls: r.calls, tris: r.triangles, mode: cockpitQA.mode(), tier: quality().name, dpr: G.renderer.getPixelRatio(), w: innerWidth, h: innerHeight,
      ua: navigator.userAgent, cockpit: cockpitQA.info(), displays: cockpitQA.stats() };
    rec = null; run.disabled = false; copy.disabled = false;
    res.textContent = `60 s: ${result.avgFps} fps avg · p50 ${result.p50} ms · p95 ${result.p95} ms · p99 ${result.p99} ms · ${result.slowPct}% > 25 ms`;
  }
  run.onclick = () => { rec = []; t0 = performance.now(); run.disabled = true; copy.disabled = true; res.textContent = 'recording 60 s — fly normally…'; };
  copy.onclick = () => { if (result && navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(result)).then(() => { copy.textContent = 'COPIED'; }, () => { res.textContent += ' (copy blocked: ' + JSON.stringify(result) + ')'; }); };
  requestAnimationFrame(frame);
  return { result: () => result };
}

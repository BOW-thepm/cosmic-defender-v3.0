// Connection test for real-device staging runs (Phase 2.1f). Opened from the phone's
// menu. Measures round trips on the current path (direct or relay), logs link drops and
// recoveries, page backgrounding and network changes, and lets the tester copy the
// results as JSON. Nothing here touches the game; results hold no keys or pairing ids.

const KEY = 'cd_diag';
const now = () => Date.now();
const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || null; } catch { return null; } };

export const diag = load() || { started: now(), network: 'unlabelled', samples: [], events: [], recoveries: [], open: false };
let downAt = null, downWhy = '';

function save() {
  if (diag.samples.length > 3000) diag.samples.splice(0, diag.samples.length - 3000);
  if (diag.events.length > 300) diag.events.splice(0, diag.events.length - 300);
  try { sessionStorage.setItem(KEY, JSON.stringify(diag)); } catch { /* full or private mode */ }
}

/** What the browser says about the network; Safari (iPhone) says nothing, so it is 'unknown' there. */
export function autoNetwork() {
  const c = navigator.connection;
  return c ? [c.type, c.effectiveType].filter(Boolean).join('/') || 'unknown' : 'unknown';
}

export function logEvent(type, detail = '') {
  diag.events.push({ t: now() - diag.started, type, detail: String(detail).slice(0, 80), net: diag.network, auto: autoNetwork() });
  save();
}

export function onRtt({ ms, path, f }) {
  diag.samples.push({ t: now() - diag.started, ms: Math.round(ms * 10) / 10, path, f, net: diag.network });
  save();
}

export function onLinkDown(why) { downAt = performance.now(); downWhy = why || 'down'; logEvent('link-down', why); }

/**
 * A recovery after the page was in the background is timed from the moment the player came
 * back, not from when the link ended: time spent in another app is not reconnection time.
 */
export function pageVisible(on) {
  if (on && downAt != null) { downAt = performance.now(); downWhy = 'background'; }
}

/** Why there are no round trips yet (shown in place of the results). */
export function sampleNote(path) {
  if (!path || path === 'closed') return 'No round trips: not connected.';
  if (!diag.open && path === 'relay') return 'Not measuring: press START (the relay path is measured only while a test runs).';
  if (!diag.open) return 'Not started: press START · WI-FI or START · MOBILE DATA.';
  return 'Measuring… (first results within a second)';
}
export function onLinkUp(path) {
  logEvent('link-up', path);
  if (downAt != null) { diag.recoveries.push({ cause: downWhy, ms: Math.round(performance.now() - downAt), path, net: diag.network }); downAt = null; save(); }
}

const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null;
export function summary() {
  const groups = {};
  for (const s of diag.samples) {
    const k = `${s.path} · ${s.net}`;
    (groups[k] = groups[k] || { rtt: [], f: [] }).rtt.push(s.ms);
    if (Number.isFinite(s.f)) groups[k].f.push(s.f);
  }
  return Object.entries(groups).map(([k, g]) => {
    const r = g.rtt.slice().sort((x, y) => x - y), f = g.f.slice().sort((x, y) => x - y);
    const med = pct(r, 0.5), fm = pct(f, 0.5);
    return { group: k, n: r.length, rttMedian: med, rttP95: pct(r, 0.95), rttMax: r[r.length - 1],
      frameMedian: fm, inputToScreenEst: med != null ? Math.round((med / 2 + (fm || 0)) * 10) / 10 : null };
  });
}

export function report(extra = {}) {
  const notes = [];
  if (!diag.open) notes.push('test not running: the relay path is only measured while a test runs');
  if (diag.network === 'unlabelled') notes.push('network not chosen (START · WI-FI or START · MOBILE DATA)');
  if (autoNetwork() === 'unknown') notes.push('this browser does not report the network type; the label is the tester\'s choice');
  return { kind: 'cosmic-defender-phone-test', version: 2, when: new Date().toISOString(), ua: navigator.userAgent, ...extra,
    testRunning: !!diag.open, network: diag.network, autoNetwork: autoNetwork(),
    summary: summary(), recoveries: diag.recoveries, events: diag.events, samples: diag.samples.length, notes };
}

export function setNetwork(label) { diag.network = label; logEvent('network-label', label); }
export function reset() { Object.assign(diag, { started: now(), samples: [], events: [], recoveries: [] }); save(); }
export function setOpen(on) { diag.open = on; save(); }

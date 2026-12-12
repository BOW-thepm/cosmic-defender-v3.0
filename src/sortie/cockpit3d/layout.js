// Phase 2.3b: which cockpit layout a screen gets, and where the cockpit may not draw.
//
//   full     desktop and laptop: canopy, struts, side sills and a dashboard (≤ 18%) whose three
//            displays replace the DOM gauges (the DOM gauges stay as a visually hidden mirror);
//   minimal  phones in landscape and short windows: canopy bow, outer struts only, and a glare-shield
//            lip (≤ 7%) between the stick and the buttons; the DOM instruments stay at the top;
//   helmet   portrait screens: a thin bow and edge struts, no dashboard.
// Touch screens never get the full layout: its dashboard would sit under the stick and buttons.
// "auto" can be overridden with the cockpitDetail setting (or ?cockpit= for testing), and auto
// steps down from full to minimal when the resolution governor has been at its floor for 10 s.

export const MODES = ['full', 'minimal', 'helmet'];

export function autoMode({ w, h, touch }) {
  if (h > w) return 'helmet';
  if (touch || h < 500) return 'minimal';
  return 'full';
}

/** The layout to use: an explicit choice (setting or URL) wins, except that touch screens never get the full dashboard. */
export function pickMode({ w, h, touch, override = 'auto', lowPower = false }) {
  let m = MODES.includes(override) ? override : autoMode({ w, h, touch });
  if (override === 'auto' && m === 'full' && lowPower) m = 'minimal';
  if (m === 'full' && touch) m = 'minimal';
  return m;
}

/**
 * Screen areas (CSS pixels) the cockpit geometry must stay clear of on touch screens: the floating stick's
 * lower-left quarter and the FIRE / EMP / BOLT cluster. Measured from the DOM when the controls are shown,
 * otherwise taken from the stylesheet's sizes (main.css .tc-*), so the layout is the same before launch.
 */
export function controlZones(w, h, touch, doc = globalThis.document) {
  if (!touch) return [];
  const zones = [{ l: 0, t: h * .55, r: w * .42, b: h }];
  const css = doc ? getComputedStyle(doc.documentElement) : null;
  const px = v => (css ? parseFloat(css.getPropertyValue(v)) || 0 : 0);
  const sr = px('--sr'), sbm = px('--sbm');
  zones.push({ l: w - sr - 230, t: h - sbm - 210, r: w, b: h });
  if (doc) for (const id of ['tc-fire', 'tc-spc', 'tc-sec']) {
    const e = doc.getElementById(id), r = e && e.getBoundingClientRect();
    if (r && r.width && r.height) zones.push({ l: r.left - 6, t: r.top - 6, r: r.right + 6, b: r.bottom + 6 });
  }
  return zones;
}

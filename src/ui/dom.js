// Tiny write-if-changed helpers so per-frame UI updates touch the DOM only
// when a visible value actually changes.
const cache = new WeakMap();
function slot(el) { let c = cache.get(el); if (!c) { c = {}; cache.set(el, c); } return c; }

export function setText(el, v) {
  if (!el) return; const c = slot(el); v = String(v);
  if (c.text !== v) { c.text = v; el.textContent = v; }
}

export function setStyle(el, prop, v) {
  if (!el) return; const c = slot(el), k = 's:' + prop;
  if (c[k] !== v) { c[k] = v; el.style[prop] = v; }
}

export function setClass(el, v) {
  if (!el) return; const c = slot(el);
  if (c.cls !== v) { c.cls = v; el.className = v; }
}

export function setVar(el, name, v) {
  if (!el) return; const c = slot(el), k = 'v:' + name;
  if (c[k] !== v) { c[k] = v; el.style.setProperty(name, v); }
}

export function toggleClass(el, name, on) {
  if (!el) return; const c = slot(el), k = 'c:' + name;
  if (c[k] !== on) { c[k] = on; el.classList.toggle(name, on); }
}

/** Percentage string with 0.1% resolution (finer changes are invisible). */
export const pct = f => (Math.round(f * 1000) / 10) + '%';

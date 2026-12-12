// Player settings, stored inside the existing `cd_v3` save as an optional
// `settings` field (older saves simply have none and get the defaults).
import { LS } from './storage.js';

export const DEFAULTS = Object.freeze({
  touchUI: 'auto',     // 'auto' (touch devices) | 'on' | 'off'
  controls: 'stick',   // 'stick' = virtual joystick | 'drag' = drag-to-steer
  sens: 1,             // movement sensitivity 0.5–2
});

const SENS_MIN = 0.5, SENS_MAX = 2;

function sanitise(s) {
  const out = { ...DEFAULTS };
  if (s && ['auto', 'on', 'off'].includes(s.touchUI)) out.touchUI = s.touchUI;
  if (s && ['stick', 'drag'].includes(s.controls)) out.controls = s.controls;
  const n = s ? Number(s.sens) : NaN;
  if (Number.isFinite(n)) out.sens = Math.round(Math.max(SENS_MIN, Math.min(SENS_MAX, n)) * 10) / 10;
  // Phase 2.3b: Sortie cockpit layout override. Optional: absent means 'auto', so saves and the
  // defaults are unchanged for anyone who never picks one.
  if (s && ['full', 'minimal', 'helmet'].includes(s.cockpitDetail)) out.cockpitDetail = s.cockpitDetail;
  return out;
}

export const settings = sanitise(LS.get('settings', null));
const listeners = new Set();

export function setSetting(key, value) {
  Object.assign(settings, sanitise({ ...settings, [key]: value }));
  LS.set('settings', { ...settings });
  for (const fn of listeners) fn(settings);
}

export function onSettings(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export { sanitise as sanitiseSettings, SENS_MIN, SENS_MAX };

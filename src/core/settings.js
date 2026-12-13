// Player settings, stored inside the existing `cd_v3` save as an optional
// `settings` field (older saves simply have none and get the defaults).
import { LS } from './storage.js';

export const DEFAULTS = Object.freeze({
  touchUI: 'auto',     // 'auto' (touch devices) | 'on' | 'off'
  controls: 'stick',   // 'stick' = virtual joystick | 'drag' = drag-to-steer
  sens: 1,             // movement sensitivity 0.5–2
});

const SENS_MIN = 0.5, SENS_MAX = 2;

// Communications (voice on, subtitles on, radio effect on, volume 80 %) unless the player changes them.
export const COMMS_DEFAULTS = Object.freeze({ commsVoice: 'on', commsSubs: 'on', commsFx: 'on', commsVol: 0.8 });
/** A setting's value, with the communications defaults filled in. */
export const getSetting = k => (settings[k] !== undefined ? settings[k] : COMMS_DEFAULTS[k]);

function sanitise(s) {
  const out = { ...DEFAULTS };
  if (s && ['auto', 'on', 'off'].includes(s.touchUI)) out.touchUI = s.touchUI;
  if (s && ['stick', 'drag'].includes(s.controls)) out.controls = s.controls;
  const n = s ? Number(s.sens) : NaN;
  if (Number.isFinite(n)) out.sens = Math.round(Math.max(SENS_MIN, Math.min(SENS_MAX, n)) * 10) / 10;
  // Phase 2.3b: Sortie cockpit layout override. Optional: absent means 'auto', so saves and the
  // defaults are unchanged for anyone who never picks one.
  if (s && ['full', 'minimal', 'helmet'].includes(s.cockpitDetail)) out.cockpitDetail = s.cockpitDetail;
  // Phase 2.3c-5: communications. Optional like the above: absent means the default in COMMS_DEFAULTS,
  // so existing saves and the defaults are unchanged for anyone who never touches them.
  for (const k of ['commsVoice', 'commsSubs', 'commsFx']) if (s && ['on', 'off'].includes(s[k]) && s[k] !== COMMS_DEFAULTS[k]) out[k] = s[k];
  const v = s ? Number(s.commsVol) : NaN;
  if (s && s.commsVol !== undefined && s.commsVol !== null && Number.isFinite(v)) {
    const r = Math.round(Math.max(0, Math.min(1, v)) * 10) / 10;
    if (r !== COMMS_DEFAULTS.commsVol) out.commsVol = r;
  }
  return out;
}

export const settings = sanitise(LS.get('settings', null));
const listeners = new Set();

export function setSetting(key, value) {
  const next = sanitise({ ...settings, [key]: value });
  for (const k of Object.keys(settings)) if (!(k in next)) delete settings[k]; // back to a default: drop the optional key
  Object.assign(settings, next);
  LS.set('settings', { ...settings });
  for (const fn of listeners) fn(settings);
}

export function onSettings(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export { sanitise as sanitiseSettings, SENS_MIN, SENS_MAX };

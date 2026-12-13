// Settings overlay: touch controls on/off, joystick vs drag-to-steer, sensitivity.
import { G } from '../core/state.js';
import { $ } from '../core/utils.js';
import { settings, setSetting, onSettings, getSetting } from '../core/settings.js';

let lastFocus = null;

function render() {
  document.querySelectorAll('#settings-ov .seg-b').forEach(b => {
    const on = String(getSetting(b.dataset.set)) === b.dataset.val;
    b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  const r = $('set-sens'); if (r && document.activeElement !== r) r.value = settings.sens;
  const v = $('set-sens-v'); if (v) v.textContent = settings.sens.toFixed(1) + '×';
  const cv = $('set-comms-vol'); if (cv && document.activeElement !== cv) cv.value = getSetting('commsVol');
  const cvv = $('set-comms-vol-v'); if (cvv) cvv.textContent = Math.round(getSetting('commsVol') * 100) + '%';
}

export function openSettings() {
  lastFocus = document.activeElement;
  render();
  $('settings-ov').classList.remove('off');
  G.settingsOpen = true;
  const first = document.querySelector('#settings-ov .seg-b.on') || document.querySelector('#settings-ov .seg-b');
  if (first) first.focus();
}

export function closeSettings() {
  $('settings-ov').classList.add('off');
  G.settingsOpen = false;
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

export function initSettingsPanel() {
  const ov = $('settings-ov'); if (!ov) return;
  ov.addEventListener('click', e => {
    const b = e.target.closest('.seg-b');
    if (b) setSetting(b.dataset.set, b.dataset.val);
    else if (e.target === ov) closeSettings();
  });
  const r = $('set-sens');
  if (r) r.addEventListener('input', () => setSetting('sens', r.value));
  const cv = $('set-comms-vol');
  if (cv) cv.addEventListener('input', () => setSetting('commsVol', cv.value));
  ov.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeSettings(); } });
  onSettings(render);
  render();
}

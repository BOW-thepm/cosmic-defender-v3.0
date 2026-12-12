// Cosmic Defender — entry point.
import './styles/main.css';
import './styles/menu.css';
import './styles/phone.css';
import { initThree } from './render/scene.js';
import { initEntityLights } from './render/entities.js';
import { frame } from './game/loop.js';
import { initInput } from './input/index.js';
import { togglePause, toggleGuide, initAutoPause } from './game/lifecycle.js';
import { toggleMusic } from './audio/audio.js';
import { initActions } from './ui/actions.js';
import { initSettingsPanel } from './ui/settingsPanel.js';
import { refreshSplash } from './ui/screens.js';
import { installQAHook } from './debug/qaHook.js';
import { initOffline } from './core/offline.js';
import { initPhone } from './ui/phoneEntry.js';
import { prewarm } from './render/present.js';

initThree(frame);
initEntityLights();
initActions();
initSettingsPanel();
initInput({ onPause: togglePause, onGuide: toggleGuide, onMusic: toggleMusic });
initAutoPause();
refreshSplash();
installQAHook();
initOffline();
initPhone();

// Compile every mission shader as part of start-up, before the menu takes input,
// so the first mission starts without a pause and no shader compiles mid-fight.
prewarm();

// Phase 2.2b: the hidden Sortie prototype, opened with ?sortie=1. __SORTIE__ is a build-time
// constant (vite.config.js): true on the dev server and in preview builds, false in production
// builds, where this branch and every Sortie module are left out of the bundle.
if (typeof __SORTIE__ !== 'undefined' && __SORTIE__ && new URLSearchParams(location.search).get('sortie') === '1') {
  import('./sortie/boot.js').then(m => m.bootSortie());
  // Phase 2.3b: hide the Classic menu screens at once (same task, before the first paint), not when the
  // Sortie chunk has loaded, so the splash never shows or fades out behind the Sortie briefing
  // (main.css: body.sortie-boot .screen).
  document.body.classList.add('sortie-boot');
}

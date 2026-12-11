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

// Compile mission shaders while the player is still on the main menu, so the first
// mission starts without a pause (a mission that starts sooner warms up itself).
// (A plain timer: the animated menu leaves requestIdleCallback almost no idle time.)
setTimeout(prewarm, 1200);

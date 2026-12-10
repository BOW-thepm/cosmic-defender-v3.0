// Cosmic Defender — entry point.
import './styles/main.css';
import { initThree } from './render/scene.js';
import { initEntityLights } from './render/entities.js';
import { frame } from './game/loop.js';
import { initInput } from './input/legacy.js';
import { initActions } from './ui/actions.js';
import { refreshSplash } from './ui/screens.js';
import { installQAHook } from './debug/qaHook.js';

initThree(frame);
initEntityLights();
initActions();
initInput();
refreshSplash();
installQAHook();

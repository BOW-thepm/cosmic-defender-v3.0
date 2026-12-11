// Visual identity: "Cinematic Galactic Warfare".
//
// One place for the render palette and the liveries of every craft. Gameplay
// data (src/data/*) keeps its original colour values, because they are part of
// the simulation records and snapshots; the render layer maps them here to the
// disciplined palette instead: deep-space navy, gunmetal, tactical teal, ice
// cyan, restrained amber and enemy red.
import * as THREE from 'three';

export const PALETTE = {
  void: 0x03070f, navy: 0x07101e, navy2: 0x0c1a2e,
  gunmetal: 0x3a4450, gunmetalDark: 0x1b222b, steel: 0x8b98a6, bone: 0xc9d2da,
  teal: 0x2fbfae, ice: 0x9fe6ff, amber: 0xf0a94a, red: 0xe8483f, ember: 0xff7a3c, white: 0xeaf4fb,
};

// Legacy neon values used by the simulation and gameplay data → palette tones.
const TONE = {
  // player and abilities
  '#00f5ff': '#9fe6ff', '#00ffff': '#9fe6ff',
  // ship explosion on game over
  '#ff8800': '#f0a94a',
  // enemies (drone, fighter, bomber, boss)
  '#ff4400': '#ff6a3d', '#ff00aa': '#e8483f', '#ffaa00': '#f08f3c', '#ff0000': '#ff3b30',
  // power-ups (shield, rapid, nova, repair, score)
  '#4488ff': '#6fbcff', '#ff4488': '#d9c2ff', '#00ff88': '#4fd6a6', '#ffd700': '#ffe08a',
};
/** Map a gameplay colour to its palette tone (unknown colours pass through). */
export const tone = col => TONE[String(col).toLowerCase()] || col;

// Power-up tones keyed by type, so the rapid-fire amber and the score gold stay distinct.
export const PU_TONE = { SHIELD: '#6fbcff', RAPID: '#ff9a3c', NOVA: '#d9c2ff', REPAIR: '#4fd6a6', SCORE: '#ffe08a' };

// Ship liveries: hull plates, secondary plates, trim, accent (stripes and lights), engine plasma.
export const LIVERY = {
  viper:   { hull: '#7d8a97', hull2: '#4a5562', trim: '#262e38', accent: '#9fe6ff', engine: '#8fdcff' },
  titan:   { hull: '#5d6670', hull2: '#3b434d', trim: '#20262e', accent: '#2fbfae', engine: '#7fe6d8' },
  phantom: { hull: '#2b3139', hull2: '#1d2229', trim: '#121519', accent: '#f0a94a', engine: '#ffc27a' },
  nova:    { hull: '#8a8f96', hull2: '#5a5f66', trim: '#2a2e34', accent: '#f08f3c', engine: '#ffb36b' },
  wraith:  { hull: '#3a3f4a', hull2: '#272b34', trim: '#16181e', accent: '#a99cf0', engine: '#c3b8ff' },
  zeus:    { hull: '#9aa3ab', hull2: '#5f6973', trim: '#2b333b', accent: '#4fd6a6', engine: '#8ff0d0' },
  seraph:  { hull: '#c3cbd3', hull2: '#7e8893', trim: '#38404a', accent: '#ffd9a0', engine: '#bfe9ff' },
};

// Enemy craft by archetype index (drone, fighter, bomber) and the boss.
export const ENEMY_LIVERY = [
  { hull: '#4a4d55', hull2: '#2a2c32', accent: '#ff6a3d' },
  { hull: '#4b4a52', hull2: '#2b2930', accent: '#ff4a3f' },
  { hull: '#55565c', hull2: '#303136', accent: '#ff8a3c' },
];
export const BOSS_LIVERY = { hull: '#505258', hull2: '#33343a', trim: '#18191d', accent: '#ff3b30' };

// ── Shared environment reflection ──
// A small procedural cube map: dark navy sky, a cool horizon band, a warm key
// "sun" on one side. Gives metal hulls believable reflections without any image
// files. CubeTextures are uploaded per renderer, so one object serves every view.
let envCube = null;
export function hangarEnvironment() {
  if (envCube) return envCube;
  const S = 64;
  const face = (top, mid, bot, sun) => {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, top); g.addColorStop(.52, mid); g.addColorStop(1, bot);
    x.fillStyle = g; x.fillRect(0, 0, S, S);
    if (sun) {
      const r = x.createRadialGradient(S * sun[0], S * sun[1], 0, S * sun[0], S * sun[1], S * sun[2]);
      r.addColorStop(0, sun[3]); r.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = r; x.fillRect(0, 0, S, S);
    }
    return c;
  };
  const side = sun => face('#0b1628', '#35506a', '#0a0e14', sun);
  envCube = new THREE.CubeTexture([
    side([.35, .42, .55, 'rgba(255,214,160,.95)']), // +x: key light (warm star)
    side([.7, .5, .4, 'rgba(120,220,230,.45)']),   // -x: teal bounce
    face('#3d5a78', '#2a4058', '#2a4058'),           // +y: sky
    face('#06080c', '#06080c', '#06080c'),           // -y: deep space below
    side(null),                                      // +z
    side([.5, .48, .5, 'rgba(160,200,255,.35)']),    // -z
  ]);
  envCube.needsUpdate = true;
  return envCube;
}

// ── Soft round sprite for stars, engine flares and sparks ──
let glowTex = null;
export function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.2, 'rgba(255,255,255,.75)');
  g.addColorStop(.5, 'rgba(255,255,255,.18)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

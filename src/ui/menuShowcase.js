// Main-menu ship showcase: the selected ship on a holographic pad with an idle
// animation (slow turn, hover, gentle banking, pulsing engines).
//
// It draws with the renderer shared with the Hangar viewer and runs its own
// animation loop only while the main menu is visible; the loop stops itself as
// soon as the menu is hidden (by navigation or by starting a run).
import * as THREE from 'three';
import { SHIPS } from '../data/ships.js';
import { createPreviewMesh } from '../render/meshes/ships.js';
import { getPreviewRenderer, previewPixelRatio } from '../render/previewRenderer.js';

let scene = null, cam = null, key = null, rim = null, raf = 0, t = 0, last = 0, onTick = null;
const meshes = [];
let cur = -1;
const reduced = () => matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

let pad = null;

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.45, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function build() {
  scene = new THREE.Scene();
  cam = new THREE.PerspectiveCamera(34, 1, .1, 100);
  cam.position.set(0, 2.5, 6.6); cam.lookAt(0, -.2, 0);
  scene.add(new THREE.AmbientLight(0x2a3a5a, 1.8));
  key = new THREE.DirectionalLight(0xffffff, 1.5); key.position.set(3, 5, 4); scene.add(key);
  rim = new THREE.PointLight(0x00f5ff, 3, 14); rim.position.set(-3, 1.2, -3); scene.add(rim);
  // Holographic launch pad under the ship: two rings and a soft glow, drawn additively.
  pad = new THREE.Group(); pad.position.y = -.62; pad.rotation.x = -Math.PI / 2;
  const add = (geo, opacity, map) => {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x00f5ff, transparent: true, opacity, map: map || null,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    pad.add(m); return m;
  };
  add(new THREE.CircleGeometry(1.9, 48), .32, glowTexture());
  add(new THREE.RingGeometry(1.78, 1.84, 96), .7);
  add(new THREE.RingGeometry(1.28, 1.3, 96, 1, 0, Math.PI * 1.6), .45);
  add(new THREE.RingGeometry(.9, .92, 64, 1, Math.PI, Math.PI * 1.2), .35);
  scene.add(pad);
}

/** Showcase copy of a ship: the same model as the Hangar, with less self-glow so the lighting shapes it. */
function showcaseMesh(idx) {
  const m = createPreviewMesh(idx);
  m.traverse(o => { if (o.material && o.material.emissive && o.material.emissiveIntensity > .3) o.material.emissiveIntensity = .2; });
  return m;
}

function visible() {
  const s = document.getElementById('splash');
  return s && !s.classList.contains('off') && !document.hidden;
}

/** Show ship `idx` in the showcase and start the idle animation. `tick` runs once a second. */
export function startShowcase(idx, tick) {
  const wrap = document.getElementById('cc-show-v'); if (!wrap) return;
  onTick = tick || null;
  if (!scene) build();
  const r = getPreviewRenderer();
  if (r.domElement.parentNode !== wrap) wrap.appendChild(r.domElement);
  resize();
  if (cur !== idx) {
    if (cur >= 0 && meshes[cur]) scene.remove(meshes[cur]);
    if (!meshes[idx]) meshes[idx] = showcaseMesh(idx);
    scene.add(meshes[idx]); cur = idx;
    const col = new THREE.Color(SHIPS[idx].col);
    rim.color.copy(col);
    pad.children.forEach(c => c.material.color.copy(col).lerp(new THREE.Color(0xffffff), .15));
  }
  if (!raf) { last = 0; raf = requestAnimationFrame(loop); }
}

export function stopShowcase() { if (raf) cancelAnimationFrame(raf); raf = 0; }

function resize() {
  const wrap = document.getElementById('cc-show-v'); if (!wrap) return;
  const w = Math.max(10, wrap.clientWidth), h = Math.max(10, wrap.clientHeight);
  const r = getPreviewRenderer();
  r.setPixelRatio(previewPixelRatio()); r.setSize(w, h, false);
  cam.aspect = w / h;
  // Keep the whole ship (about 2.8 units wide) in frame on tall, narrow showcases.
  // Keep the ship and its pad (about 4 units wide) in frame on tall, narrow showcases.
  cam.fov = cam.aspect < 1.3 ? THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(17)) * 1.3 / cam.aspect)) : 34;
  cam.updateProjectionMatrix();
}
addEventListener('resize', () => { if (raf) resize(); });

function loop(now) {
  if (!visible()) { raf = 0; return; }
  raf = requestAnimationFrame(loop);
  const dt = last ? Math.min(.05, (now - last) / 1000) : 0; last = now;
  const still = reduced();
  t += dt;
  const m = meshes[cur];
  if (m) {
    // Idle: a slow three-quarter turn back and forth, hover and a little banking.
    m.rotation.y = still ? .7 : .7 + Math.sin(t * .3) * .8;
    m.rotation.z = still ? 0 : Math.sin(t * .7) * .07;
    m.rotation.x = .12;
    m.position.y = still ? 0 : Math.sin(t * 1.1) * .09;
    const pulse = still ? 1 : .8 + Math.sin(t * 4.2) * .2;
    m.children.forEach(c => { if (c.isPointLight) c.intensity = .9 * pulse; });
    if (pad) { pad.children[2].rotation.z = still ? 0 : t * .25; pad.children[3].rotation.z = still ? 0 : -t * .4; pad.children[0].material.opacity = .26 + .06 * pulse; }
  }
  getPreviewRenderer().render(scene, cam);
  if (onTick && Math.floor(t) !== Math.floor(t - dt)) onTick();
}

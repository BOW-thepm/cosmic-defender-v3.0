// Main Three.js scene: renderer, camera, starfield, nebulae and arena grid.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { fitCamera, measureSafeZones } from './viewport.js';

let frameHook = null;

export function initThree(onFrame) {
  frameHook = onFrame;
  const cv = document.getElementById('gc');
  G.renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true });
  G.renderer.setSize(innerWidth, innerHeight); G.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  G.scene = new THREE.Scene(); G.scene.fog = new THREE.FogExp2(0x020810, .0095);
  G.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, .1, 700);
  G.camera.position.set(0, 5, 14); G.camera.lookAt(0, 0, 0);
  fitCamera(G.camera);
  G.clock = new THREE.Clock();
  G.scene.add(new THREE.AmbientLight(0x0f1e33, 2.5));
  const p1 = new THREE.PointLight(0x00f5ff, 3, 60); p1.position.set(0, 15, 0); G.scene.add(p1);
  const p2 = new THREE.PointLight(0xff00e5, 2, 45); p2.position.set(-15, 4, -9); G.scene.add(p2);
  buildStars(); buildNebulae(); buildArena();
  window.addEventListener('resize', () => {
    fitCamera(G.camera);
    G.renderer.setSize(innerWidth, innerHeight);
    requestAnimationFrame(() => measureSafeZones());
  });
  bgLoop();
}

function buildStars() {
  const n = 4000, p = new Float32Array(n * 3), c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    p[i * 3] = THREE.MathUtils.randFloatSpread(300); p[i * 3 + 1] = THREE.MathUtils.randFloatSpread(180); p[i * 3 + 2] = THREE.MathUtils.randFloat(-140, -5);
    const col = new THREE.Color().setHSL(.5 + Math.random() * .22, .65, .38 + Math.random() * .42);
    c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  G.bgStars = new THREE.Points(geo, new THREE.PointsMaterial({ size: .16, vertexColors: true, transparent: true, opacity: .85 }));
  G.scene.add(G.bgStars);
}

function buildNebulae() {
  [[.55, 9, 2, 4, -60], [.78, 17, -14, 7, -74], [.65, 12, 17, 2, -64], [.9, 8, -5, -2, -46]].forEach(([h, r, x, y, z]) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 7, 7),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(h, .9, .1), transparent: true, opacity: .07 }));
    m.position.set(x, y, z); G.nebulas.push(m); G.scene.add(m);
  });
}

function buildArena() {
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(110, 110, 32, 32),
    new THREE.MeshBasicMaterial({ color: 0x081a38, wireframe: true, transparent: true, opacity: .11 }));
  grid.rotation.x = -Math.PI / 2; grid.position.y = -5.5; G.scene.add(grid);
}

function bgLoop() {
  requestAnimationFrame(bgLoop);
  const t = G.clock.getElapsedTime();
  if (G.bgStars) G.bgStars.rotation.z = t * .002;
  G.nebulas.forEach((n, i) => { n.rotation.y = t * .006 * (i % 2 ? 1 : -1); });
  if (!(frameHook && frameHook())) G.renderer.render(G.scene, G.camera);
}

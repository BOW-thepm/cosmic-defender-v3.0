// Mission props in the world (Phase 2.3c-4b), presentation only.
//
// OPERATION CONVOY's tanker is a real simulation object (G.sortie.op.tanker: route position, heading,
// hull). This draws it on the flight plane with the same skimmer-tanker model and plated material the
// Harrow traffic uses: one extra mesh, one draw call, shown only while a convoy is flown.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { tankerGeo } from './world/harrowModel.js';
import { regionalHullMaterial } from './world/regional.js';
import { missionById } from '../data/missions.js';

let mesh = null, scene = null;
const prev = { x: 0, z: 0, h: 0, tick: -1, ok: false };
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const MODEL_LENGTH = 41; // the skimmer model, nose scoop to nozzles (tankerParts: x −19 … +22)

function build() {
  const M = missionById('convoy').tanker;
  const mat = regionalHullMaterial() || new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .42, roughness: .56 });
  mesh = new THREE.Mesh(tankerGeo(), mat);
  mesh.scale.setScalar(M.length / MODEL_LENGTH * 1.05);
  mesh.name = 'mission-tanker';
  mesh.visible = false;
  scene = G.scene; scene.add(mesh);
}

/** Before each tick (with present.capture): remember the tanker's pose for interpolation. */
export function captureMission() {
  const T = G.sortie && G.sortie.op && G.sortie.op.tanker;
  if (!T) { prev.ok = false; return; }
  prev.x = T.x; prev.z = T.z; prev.h = T.h; prev.tick = G.tick; prev.ok = true;
}

/** Each rendered frame. */
export function renderMission(alpha = 1) {
  const T = G.sortie && G.sortie.op && G.sortie.op.tanker;
  if (!T) { if (mesh) mesh.visible = false; return; }
  if (!mesh || scene !== G.scene) build();
  const interp = prev.ok && prev.tick === G.tick - 1 && alpha < 1;
  const x = interp ? prev.x + (T.x - prev.x) * alpha : T.x, z = interp ? prev.z + (T.z - prev.z) * alpha : T.z;
  const h = interp ? lerpAngle(prev.h, T.h, alpha) : T.h;
  mesh.visible = T.hull > 0;
  mesh.position.set(x, -1.2, z);
  mesh.rotation.set(0, Math.PI / 2 - h, 0); // model nose is +x; heading 0 = −z
}

export function clearMission() { prev.ok = false; if (mesh) mesh.visible = false; }

/** QA: the drawn tanker (null when none). */
export function missionViewInfo() {
  if (!mesh || !mesh.visible) return null;
  const g = mesh.geometry;
  return { x: +mesh.position.x.toFixed(2), z: +mesh.position.z.toFixed(2), triangles: (g.index ? g.index.count : g.attributes.position.count) / 3, sharedMaterial: mesh.material === regionalHullMaterial() };
}

// Shared GPU resources. Geometries and immutable materials are created once
// per key and reused by every pooled object for the lifetime of the page.
import * as THREE from 'three';

const geometries = new Map();
const materials = new Map();
const colors = new Map();

export function sharedGeometry(key, factory) {
  let g = geometries.get(key);
  if (!g) { g = factory(); geometries.set(key, g); }
  return g;
}

/** Only for materials that are never mutated per object. */
export function sharedMaterial(key, factory) {
  let m = materials.get(key);
  if (!m) { m = factory(); materials.set(key, m); }
  return m;
}

export function color(value) {
  let c = colors.get(value);
  if (!c) { c = new THREE.Color(value); colors.set(value, c); }
  return c;
}

export const resourceStats = () => ({ geometries: geometries.size, materials: materials.size });

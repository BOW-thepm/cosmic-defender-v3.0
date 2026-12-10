// Ship meshes for the game, the ship-select dossier viewer and list thumbnails.
// Geometry is unchanged from the original build.
import * as THREE from 'three';
import { SHIPS } from '../../data/ships.js';

export function createShipMesh(idx) {
  const s = SHIPS[idx], col = new THREE.Color(s.col), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.ConeGeometry(.52, 2.6, 8),
    new THREE.MeshPhongMaterial({ color: col, emissive: col, emissiveIntensity: .38, shininess: 95 }));
  body.rotation.x = Math.PI / 2; g.add(body);
  const wings = new THREE.Mesh(new THREE.BoxGeometry(3.1, .07, 1.08),
    new THREE.MeshPhongMaterial({ color: 0x122234, emissive: 0x040d1a }));
  wings.position.z = .2; g.add(wings);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(.06, .62, .92),
    new THREE.MeshPhongMaterial({ color: col, emissive: col, emissiveIntensity: .2 }));
  stab.position.set(0, .36, .42); g.add(stab);
  [-0.72, 0, .72].forEach(x => {
    const eg = new THREE.Mesh(new THREE.SphereGeometry(.21, 6, 6),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .88 }));
    eg.position.set(x, 0, .96); g.add(eg);
  });
  const ck = new THREE.Mesh(new THREE.SphereGeometry(.28, 8, 8),
    new THREE.MeshPhongMaterial({ color: 0x00eeee, emissive: 0x003333, transparent: true, opacity: .78, shininess: 230 }));
  ck.position.z = -.54; g.add(ck);
  const sl = new THREE.PointLight(col, 2.2, 8); g.add(sl);
  g.userData.glow = sl;
  return g;
}

export function createPreviewMesh(idx) {
  const s = SHIPS[idx], col = new THREE.Color(s.col), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.ConeGeometry(.44, 2.1, 8),
    new THREE.MeshPhongMaterial({ color: col, emissive: col, emissiveIntensity: .45, shininess: 130 }));
  body.rotation.x = Math.PI / 2; g.add(body);
  const wings = new THREE.Mesh(new THREE.BoxGeometry(2.7, .065, .95),
    new THREE.MeshPhongMaterial({ color: 0x0d1e30, emissive: 0x050e18, shininess: 40 }));
  wings.position.z = .16; g.add(wings);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(.058, .5, .72),
    new THREE.MeshPhongMaterial({ color: col, emissive: col, emissiveIntensity: .24 }));
  fin.position.set(0, .27, .32); g.add(fin);
  [-0.6, 0, .6].forEach(x => {
    const eg = new THREE.Mesh(new THREE.SphereGeometry(.16, 8, 8),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .92 }));
    eg.position.set(x, 0, .82); g.add(eg);
    const el = new THREE.PointLight(col, .9, 1.8); el.position.set(x, 0, .9); g.add(el);
  });
  const ck = new THREE.Mesh(new THREE.SphereGeometry(.21, 8, 8),
    new THREE.MeshPhongMaterial({ color: 0x00eeee, emissive: 0x003333, transparent: true, opacity: .78, shininess: 280 }));
  ck.position.z = -.44; g.add(ck);
  return g;
}

export function createThumbMesh(idx) {
  const s = SHIPS[idx], col = new THREE.Color(s.col), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.ConeGeometry(.3, 1.4, 7),
    new THREE.MeshPhongMaterial({ color: col, emissive: col, emissiveIntensity: .5, shininess: 120 }));
  body.rotation.x = Math.PI / 2; g.add(body);
  const wings = new THREE.Mesh(new THREE.BoxGeometry(1.8, .05, .6),
    new THREE.MeshPhongMaterial({ color: 0x0d1e30, emissive: 0x050e18 }));
  wings.position.z = .1; g.add(wings);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(.04, .32, .48),
    new THREE.MeshPhongMaterial({ color: col, emissive: col, emissiveIntensity: .28 }));
  fin.position.set(0, .18, .2); g.add(fin);
  [-0.38, 0, .38].forEach(x => {
    const eg = new THREE.Mesh(new THREE.SphereGeometry(.1, 6, 6),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .9 }));
    eg.position.set(x, 0, .55); g.add(eg);
  });
  const ck = new THREE.Mesh(new THREE.SphereGeometry(.14, 7, 7),
    new THREE.MeshPhongMaterial({ color: 0x00eeee, emissive: 0x003344, transparent: true, opacity: .75, shininess: 260 }));
  ck.position.z = -.3; g.add(ck);
  g.scale.setScalar(.85);
  return g;
}

/** Free GPU resources held by an object tree. */
export function disposeObject(root) {
  root.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
  });
}

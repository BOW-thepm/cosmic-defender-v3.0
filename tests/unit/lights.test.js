import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LightPool } from '../../src/render/lights.js';

const countLights = s => { let n = 0; s.traverse(o => { if (o.isPointLight) n++; }); return n; };

test('light count in the scene never changes', () => {
  const scene = new THREE.Scene(), lp = new LightPool(scene, 4);
  assert.equal(countLights(scene), 4);
  const c = new THREE.Color(0xff0000), v = new THREE.Vector3();
  for (let n = 0; n < 10; n++) {
    lp.begin(); for (let i = 0; i < n; i++) lp.request(v, c, 1, 5, i); lp.commit();
    assert.equal(countLights(scene), 4);
  }
});

test('unused lights are switched off and the highest priorities win', () => {
  const scene = new THREE.Scene(), lp = new LightPool(scene, 2);
  const c = new THREE.Color(0x00ff00);
  lp.begin();
  lp.request(new THREE.Vector3(1, 0, 0), c, 1, 5, 1);
  lp.request(new THREE.Vector3(2, 0, 0), c, 2, 5, 3);
  lp.request(new THREE.Vector3(3, 0, 0), c, 3, 5, 2);
  assert.equal(lp.commit(), 2);
  assert.deepEqual(lp.lights.map(l => l.position.x).sort(), [2, 3]);
  lp.begin(); lp.request(new THREE.Vector3(9, 0, 0), c, 7, 4, 0); lp.commit();
  assert.equal(lp.lights[0].intensity, 7);
  assert.equal(lp.lights[1].intensity, 0);
});

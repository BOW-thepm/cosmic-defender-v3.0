// One WebGL renderer shared by the Hangar dossier viewer and the main-menu ship
// showcase. The two are never on screen together, so sharing avoids a second
// long-lived WebGL context. Whoever shows it appends the canvas and sets the size.
import * as THREE from 'three';

let r = null;
export function getPreviewRenderer() {
  if (!r) {
    r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setClearColor(0x000000, 0);
    r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;';
  }
  return r;
}
export const previewPixelRatio = () => Math.min(devicePixelRatio, 2);

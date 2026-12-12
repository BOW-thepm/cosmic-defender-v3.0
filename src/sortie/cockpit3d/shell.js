// Phase 2.3b: the 3D cockpit shell builder.
//
// A spec (specs.js), a layout mode and the camera's field of view give one Group of at most
// three meshes: the frame (lit metal, vertex colours), the trim and lamps (unlit, vertex colours)
// and the displays (unlit, one canvas atlas). Every part is drawn in screen terms on a plane at
// depth D in front of the eye, extruded towards the eye, and scaled so that its BACK face projects
// exactly where it was drawn. The rest of the solid therefore always projects further from the
// centre than the outline: the outline alone decides what the cockpit can cover, which is what the
// keep-out rules (inner strut edges, bow and dash heights) are written against.
import * as THREE from 'three';
import { LIMITS } from './specs.js';

const D = 1;

/** Merge non-indexed geometries that share position, normal and colour attributes into one. */
function merge(list) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const total = list.reduce((n, g) => n + g.attributes[name].array.length, 0), arr = new Float32Array(total);
    let o = 0; for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  return out;
}
const DISPLAY_GAP = .035;

/**
 * Build the shell.
 * @param spec   a COCKPITS entry
 * @param opts   { mode, fov (vertical, degrees), aspect, w, h (CSS px), zones (controlZones), tier }
 * @returns { group, frameMat, trimMat, displayMat, lamps: { start, count }, displays: [{ page, x, y, w, h (CSS px), u0, v0, u1, v1 }], info }
 */
export function buildShell(spec, opts) {
  const { mode, fov, aspect, w: W, h: H, zones = [], tier = 'high' } = opts;
  const hh = Math.tan(THREE.MathUtils.degToRad(fov) / 2) * D, hw = hh * aspect;
  const X = fx => fx * hw;                      // fraction of half-width → units
  const Y = t => hh * (1 - 2 * t);              // fraction from the top → units
  const full = mode === 'full', minimal = mode === 'minimal', helmet = mode === 'helmet';
  const fine = tier === 'low' ? 9 : 17;         // samples along curved edges

  const parts = { frame: [], trim: [] };
  let lampStart = -1, lampCount = 0;
  const col = new THREE.Color();
  // A flat outline (points in units), extruded `depth` towards the eye from z = -D + lift.
  const add = (key, pts, depth, lift, colour) => {
    const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 1 });
    g.deleteAttribute('uv');
    const zb = -D + lift, k = -zb / D;          // the back face projects as drawn
    g.scale(k, k, 1); g.translate(0, 0, zb);
    col.set(colour);
    const n = g.attributes.position.count, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts[key].push(g);
    return n;
  };
  // Where a part's FRONT edge lands on screen (its back face projects as drawn): trim lines go there.
  const front = (pts, lift, depth) => { const f = (D - lift) / (D - lift - depth); return pts.map(([x, y]) => [x * f, y * f]); };
  const TRIM = .003;                              // trim and lamp thickness (depth)
  const trimCol = new THREE.Color(spec.trim).multiplyScalar(.8).getStyle();
  const frameHi = new THREE.Color(spec.frame).multiplyScalar(1.25).getStyle();

  // ── Canopy bow ──
  const bowScale = helmet ? .6 : 1;
  const plate = spec.bowStyle === 'plate' ? Math.min(.012, LIMITS.BOW - spec.bow) * bowScale : 0;
  const bowAt = fx => {
    const a = Math.abs(fx);
    const lift = spec.bowStyle === 'flat' ? (a > .85 ? (a - .85) / .25 * spec.bowLift : 0) : spec.bowLift * a * a;
    return Math.min(LIMITS.BOW - .006, Math.max(.012, (spec.bow - lift) * bowScale + (a < .22 ? plate : 0)));
  };
  const samples = spec.bowStyle === 'facet' ? 7 : spec.bowStyle === 'flat' ? 5 : fine;
  const xs = []; for (let i = 0; i < samples; i++) xs.push(-1.1 + 2.2 * i / (samples - 1));
  if (plate) xs.push(-.22, -.2199, .2199, .22); // square shoulders for the armour plate
  xs.sort((a, b) => a - b);
  const bowPts = xs.map(fx => [X(fx), Y(bowAt(fx))]);
  add('frame', [[X(-1.15), hh * 1.15], [X(1.15), hh * 1.15], ...bowPts.slice().reverse()], .05, 0, spec.frame);
  const tr = .0035;                               // trim line on the bow's front edge (fraction of the height)
  const bowEdge = front(bowPts, 0, .05);
  add('trim', [...bowEdge.map(([x, y]) => [x, y + .001]), ...bowEdge.slice().reverse().map(([x, y]) => [x, y - tr * 2 * hh])], TRIM, .0505, trimCol);

  // ── Dashboard (full) or glare-shield lip (minimal) ──
  const dashT = full ? Math.min(LIMITS.DASH, spec.dash) : minimal ? Math.min(LIMITS.LIP, .06) : 0;
  const hoodFrac = full ? spec.hoodH : 0;
  const sideT = dashT * (1 - hoodFrac);           // dash height outside the hood
  const displays = [];
  let lipL = -1.15, lipR = 1.15;
  if (minimal) {
    // Between the stick and the buttons on touch screens; full width elsewhere.
    for (const z of zones) {
      if (z.b < H * (1 - dashT) - 2) continue;
      const cl = (z.l / W) * 2 - 1, cr = (z.r / W) * 2 - 1;
      if (cr < 0) lipL = Math.max(lipL, cr + .03); else if (cl > 0) lipR = Math.min(lipR, cl - .03);
    }
    lipR = Math.min(lipR, -lipL); lipL = -lipR;  // centred under the reticle
  }
  if (dashT > 0 && lipR - lipL > .2) {
    const yS = Y(1 - sideT), yC = Y(1 - dashT), hood = full ? spec.hood : 0;
    const bot = -hh * 1.15, chamf = .035;
    const outline = full
      ? [[X(-1.15), bot], [X(1.15), bot], [X(1.15), yS - .01], [X(hood * 1.3), yS], [X(hood), yC], [X(-hood), yC], [X(-hood * 1.3), yS], [X(-1.15), yS - .01]]
      : [[X(lipL), bot], [X(lipR), bot], [X(lipR), Y(1 - dashT * .55)], [X(lipR - chamf), yC], [X(lipL + chamf), yC], [X(lipL), Y(1 - dashT * .55)]];
    add('frame', outline, .03, -.02, spec.dark);
    // Trim along the top edge.
    const edge = full
      ? [[X(-1.15), yS - .01], [X(-hood * 1.3), yS], [X(-hood), yC], [X(hood), yC], [X(hood * 1.3), yS], [X(1.15), yS - .01]]
      : [[X(lipL), Y(1 - dashT * .55)], [X(lipL + chamf), yC], [X(lipR - chamf), yC], [X(lipR), Y(1 - dashT * .55)]];
    const t2 = tr * 2 * hh, dashEdge = front(edge, -.02, .03), onDash = pts => front(pts, -.02, .03);
    add('trim', [...dashEdge.map(([x, y]) => [x, y + .0005]), ...dashEdge.slice().reverse().map(([x, y]) => [x, y - t2])], TRIM, .0105, trimCol);

    if (full) {
      // Three displays in the lower part of the dash, with bezels.
      const [lw, cw, rw] = spec.slots, dTop = sideT * .86, dBot = sideT * .12;
      const cx = [-(cw / 2 + DISPLAY_GAP + lw / 2), 0, cw / 2 + DISPLAY_GAP + rw / 2], ws = [lw, cw, rw];
      for (let i = 0; i < 3; i++) {
        const x0 = cx[i] - ws[i] / 2, x1 = cx[i] + ws[i] / 2, b = .012;
        add('frame', [[X(x0) - b, Y(1 - dBot) - b], [X(x1) + b, Y(1 - dBot) - b], [X(x1) + b, Y(1 - dTop) + b], [X(x0) - b, Y(1 - dTop) + b]], .008, .01, frameHi);
        displays.push({ page: spec.pages[i], fx0: x0, fx1: x1, t0: 1 - dTop, t1: 1 - dBot,
          x: (x0 + 1) / 2 * W, y: (1 - dTop) * H, w: (x1 - x0) / 2 * W, h: (dTop - dBot) * H });
      }
      // Ribs between the displays (Titan, Phantom).
      for (let k = 0; k < spec.ribs; k++) {
        const fx = (k % 2 ? 1 : -1) * (cw / 2 + DISPLAY_GAP / 2 + (k >> 1) * (lw + DISPLAY_GAP));
        add('trim', [[X(fx - .004), Y(1 - dBot * .5)], [X(fx + .004), Y(1 - dBot * .5)], [X(fx + .004), Y(1 - dTop - .006)], [X(fx - .004), Y(1 - dTop - .006)]], TRIM, .0105, trimCol);
      }
      // Annunciator lamps along the hood edge (their colour follows the ship's state).
      const n = spec.lamps;
      for (let k = 0; k < n; k++) {
        const fx = hood * (n > 1 ? -.8 + 1.6 * k / (n - 1) : 0), lw2 = Math.min(.028, hood * 1.2 / n);
        const before = parts.trim.reduce((s, g) => s + g.attributes.position.count, 0);
        const cnt = add('trim', onDash([[X(fx - lw2 / 2), yC - .006], [X(fx + lw2 / 2), yC - .006], [X(fx + lw2 / 2), yC - .006 - .012 * hh], [X(fx - lw2 / 2), yC - .006 - .012 * hh]]), .004, .0105, spec.accent);
        if (lampStart < 0) lampStart = before;
        lampCount += cnt;
      }
    }
  }

  // ── Struts and side sills ──
  const yTop = hh * 1.02;
  const yFloor = full ? Y(1 - sideT) : minimal && dashT ? -hh * 1.15 : -hh * 1.15;
  const sideBottom = (fxIn) => {
    // Clip at the top of any touch control the strut would pass over (CSS px → units).
    let tMin = 1.2;
    for (const z of zones) {
      const pxL = W / 2 * (1 + fxIn), pxR = W, pxL2 = 0, pxR2 = W / 2 * (1 - fxIn);
      if ((z.r > pxL && z.l < pxR) || (z.r > pxL2 && z.l < pxR2)) tMin = Math.min(tMin, (z.t - 6) / H);
    }
    return tMin < 1.2 ? Math.max(Y(tMin), yFloor) : yFloor;
  };
  const strutMin = minimal ? LIMITS.STRUT_MINIMAL : LIMITS.STRUT_FULL;
  let struts = spec.struts.filter(s => s.x >= strutMin);
  if (helmet) struts = [{ x: .955, w: .03, splay: .02 }];
  else if (!struts.length) struts = [{ x: Math.max(strutMin, .92), w: .03, splay: .04 }];
  let innermost = 1;
  for (const s of struts) {
    const x0 = Math.max(strutMin, s.x), yb = sideBottom(x0), span = (yTop - yb) / (2 * hh);
    const splay = s.splay * Math.min(1, span), w = s.w;
    innermost = Math.min(innermost, x0);
    for (const sg of [-1, 1]) {
      const p = [[x0, yTop], [x0 + w, yTop], [x0 + w + splay * 1.15, yb], [x0 + splay, yb]].map(([fx, y]) => [X(sg * fx), y]);
      add('frame', sg > 0 ? p : p.reverse(), .02, .005, spec.frame);
      const q = front([[x0, yTop], [x0 + .005, yTop], [x0 + splay + .005, yb], [x0 + splay, yb]].map(([fx, y]) => [X(sg * fx), y]), .005, .02);
      add('trim', sg > 0 ? q : q.reverse(), TRIM, .0255, trimCol);
    }
  }
  const sillX = helmet ? .985 : .98, sb = sideBottom(sillX);
  for (const sg of [-1, 1]) {
    const p = [[1.15, yTop], [sillX, yTop], [sillX + .01, sb], [1.15, sb]].map(([fx, y]) => [X(sg * fx), y]);
    add('frame', sg > 0 ? p.reverse() : p, .05, 0, spec.frame);
    for (let k = 0; k < (full ? spec.sillPlates : 0); k++) {
      const t0 = .3 + k * .16, t1 = t0 + .1;
      const pp = [[1.15, Y(t0)], [sillX + .006, Y(t0)], [sillX + .008, Y(t1)], [1.15, Y(t1)]].map(([fx, y]) => [X(sg * fx), y]);
      add('frame', sg > 0 ? pp.reverse() : pp, .056, .001, frameHi);
    }
  }

  // ── Merge by material ──
  const group = new THREE.Group(); group.name = 'cockpitShell';
  const frameMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const trimMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const frameGeo = merge(parts.frame), trimGeo = merge(parts.trim);
  parts.frame.concat(parts.trim).forEach(g => g.dispose());
  // Draw order, nearest first: displays (0), trim (1), frame (2). The frame then fails the depth test
  // wherever a display or trim strip covers it, so those pixels are shaded once, not twice: a fill-rate
  // saving on the large desktop dash. No pixel changes: every surface is opaque and depth-tested.
  const frameMesh = new THREE.Mesh(frameGeo, frameMat), trimMesh = new THREE.Mesh(trimGeo, trimMat);
  frameMesh.renderOrder = 2; trimMesh.renderOrder = 1;
  group.add(frameMesh, trimMesh);

  let displayMat = null;
  if (displays.length) {
    // One quad per display, slightly in front of the dash face, UVs into the atlas (filled in by displays.js).
    const pos = [], uv = [], zd = -D + .02, k = -zd / D;
    displays.forEach((d, i) => {
      const x0 = X(d.fx0) * k, x1 = X(d.fx1) * k, y0 = Y(d.t1) * k, y1 = Y(d.t0) * k;
      const v0 = 1 - (i + 1) / 3, v1 = 1 - i / 3;
      d.u0 = 0; d.u1 = 1; d.v0 = v0; d.v1 = v1;
      pos.push(x0, y0, zd, x1, y0, zd, x1, y1, zd, x0, y0, zd, x1, y1, zd, x0, y1, zd);
      uv.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    displayMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    const m = new THREE.Mesh(g, displayMat); m.renderOrder = 0; group.add(m);
  }
  group.traverse(o => { if (o.isMesh) o.frustumCulled = false; });

  let tris = 0;
  group.traverse(o => { if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
  const centreBow = bowAt(0);
  return {
    group, frameMat, trimMat, displayMat, displays,
    lamps: { start: lampStart, count: lampCount, geo: trimGeo },
    info: { mode, tris, meshes: group.children.length, bow: +centreBow.toFixed(4), dash: +dashT.toFixed(4), strutInner: +innermost.toFixed(3),
      lip: minimal && dashT ? { l: +lipL.toFixed(3), r: +lipR.toFixed(3) } : null },
  };
}

export function disposeShell(shell) {
  if (!shell) return;
  shell.group.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
  shell.frameMat.dispose(); shell.trimMat.dispose(); if (shell.displayMat) shell.displayMat.dispose();
}

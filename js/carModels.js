// Vehicle catalogue + builders. Designs live in carDesigns.js, the procedural builder in carBuilder.js.
import * as THREE from 'three';
import { xf } from './util.js';
import { TRAFFIC_DESIGNS } from './carDesigns.js';
import { trafficBuilt, DECAL, uvTo } from './carBuilder.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { glbTrafficGeos } from './glbCar.js';
export const TRAFFIC_GLB = 'assets/car_nova_lod.glb.js';
export { CARS, CLASSES, POLICE_DEF, carById, TRAFFIC_DESIGNS } from './carDesigns.js';
export { buildCar, carMaterials } from './carBuilder.js';

// ---------------- traffic (instanced, merged per material) ----------------
export const TRAFFIC_TYPES = {
  sport: { w: 2.0, l: 4.36, wt: 0.36, v: [12, 16] }, // real 3D model (reduced Nova GT), random paint per car
  sedan: { w: 1.86, l: 4.7, wt: 0.2, v: [11, 15] },
  suv: { w: 1.98, l: 4.9, wt: 0.15, v: [11, 14] },
  hatch: { w: 1.78, l: 4.1, wt: 0.07, v: [11, 15] },
  van: { w: 2.02, l: 5.3, wt: 0.06, v: [10, 13] },
  pickup: { w: 2.02, l: 5.5, wt: 0.05, v: [11, 14] },
  taxi: { w: 1.86, l: 4.7, wt: 0.05, v: [12, 16] },
  bus: { w: 2.55, l: 12, wt: 0.03, v: [9, 11] },
  patrol: { w: 1.95, l: 4.9, wt: 0.03, v: [11, 14] }
};
export const TRAFFIC_COLORS = ['#f2f2f2', '#c9ccd2', '#1d1f24', '#2b3f6b', '#5e7d8c', '#b8b09c', '#8c1d2a', '#e8e2d6', '#3d5a4a', '#6c6f76', '#a8c9e8', '#7a2e4a', '#d8d4cc'];
// Per-type style for the full-detail traffic models (lamp graphics, grille, rims, extras)
const TRAFFIC_ST = {
  sedan: { head: 'angular', tail: 'slimC', grille: 'full', rims: 'split10', exhaust: 'twin', belt: 'chrome' },
  suv: { head: 'slim', tail: 'twinbar', grille: 'slats', rims: 'six', exhaust: 'twin', extras: ['rails'], belt: 'chrome' },
  hatch: { head: 'swept', tail: 'quadsq', grille: 'mesh', rims: 'y5', exhaust: 'single', belt: 'black' },
  van: { head: 'boomerang', tail: 'square', grille: 'split', rims: 'six', exhaust: 'single', belt: 'black' },
  pickup: { head: 'twin', tail: 'square', grille: 'big', rims: 'six', exhaust: 'single', extras: ['bars'], belt: 'chrome' },
  taxi: { head: 'slim', tail: 'bar', grille: 'small', rims: 'five', exhaust: 'single', belt: 'chrome' },
  patrol: { head: 'quad', tail: 'slimbar', grille: 'mesh', rims: 'six', rimColor: '#1a1b1e', exhaust: 'twin', extras: ['pushbar'], belt: 'black' }
};
export const TRAFFIC_SLOTS = ['paint', 'glass', 'dark', 'gloss', 'tail', 'head', 'trim', 'plate', 'beacon'];
// keep exactly the attributes each instanced material needs, then merge
function slotMerge(list, k) {
  const keep = k === 'paint' || k === 'beacon' ? ['position', 'normal', 'color'] : k === 'plate' ? ['position', 'normal', 'uv'] : ['position', 'normal'];
  const arr = list.filter(Boolean).map(g => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const a of Object.keys(n.attributes)) if (!keep.includes(a)) n.deleteAttribute(a);
    if (!n.attributes.normal) n.computeVertexNormals();
    if (keep.includes('color') && !n.attributes.color) n.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 3).fill(1), 3));
    if (keep.includes('uv') && !n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
    return n;
  });
  return arr.length ? mergeGeometries(arr) : new THREE.BufferGeometry();
}
const tint = (g, r, gg, b) => { const n = g.index ? g.toNonIndexed() : g, c = new Float32Array(n.attributes.position.count * 3); for (let i = 0; i < c.length; i += 3) { c[i] = r; c[i + 1] = gg; c[i + 2] = b; } n.setAttribute('color', new THREE.BufferAttribute(c, 3)); return n; };
const bx = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => xf(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
const flip = g => { const n = g.index ? g.toNonIndexed() : g, p = n.attributes.position.array; for (let i = 0; i < p.length; i += 9) for (let c = 0; c < 3; c++) { const t = p[i + 3 + c]; p[i + 3 + c] = p[i + 6 + c]; p[i + 6 + c] = t; } n.deleteAttribute('normal'); n.computeVertexNormals(); return n; };
// a strip that follows the body side (design rows b0..b1, stations z0..z1), UVs mapped into a decal-atlas region
function sideStrip(D, z0, z1, b0, b1, side, region, off = 0.006, nz = 8) {
  const pos = [], uv = [], idx = [], nb = 2;
  for (let i = 0; i <= nz; i++) for (let j = 0; j <= nb; j++) {
    const z = z0 + (z1 - z0) * i / nz, b = b0 + (b1 - b0) * j / nb, [x, y] = D.pt(z, b);
    pos.push(side * (x + off), y, z); const u = side > 0 ? 1 - i / nz : i / nz; uv.push(region[0] + u * (region[2] - region[0]), region[1] + (j / nb) * (region[3] - region[1]));
  }
  for (let i = 0; i < nz; i++) for (let j = 0; j < nb; j++) { const a = i * (nb + 1) + j, b = a + 1, c = a + nb + 1, d = c + 1; if (side > 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const _cache = new Map();
// lod 'lo' = the same design at low resolution for distant cars (null where one model serves every distance)
export function trafficGeos(type, lod = 'hi') {
  if (type === 'sport') { const g = glbTrafficGeos(TRAFFIC_GLB, lod === 'lo'); if (g) return g; type = 'sedan'; }
  if (lod === 'lo' && type === 'bus') return null;
  const key = type + '|' + lod; if (_cache.has(key)) return _cache.get(key);
  const L = {}; for (const k of TRAFFIC_SLOTS) L[k] = [];
  if (type === 'bus') busGeos(L);
  else {
    const base = TRAFFIC_DESIGNS[type], spec = { ...base, st: { ...base.st, ...TRAFFIC_ST[type] } };
    const m = trafficBuilt({ ...spec, belt: TRAFFIC_ST[type].belt }, lod === 'lo'), D = m.design, c = D.c;
    for (const k in m.lists) L[k].push(...m.lists[k]);
    const roofZ = (c.rf + c.rr) / 2, rw = D.canRows(roofZ)[4][0];
    if (type === 'taxi') { // roof sign + checker band
      L.gloss.push(bx(0.5, 0.04, 0.16, 0, m.roofY + 0.02, roofZ - 0.1));
      L.plate.push(uvTo(bx(0.66, 0.2, 0.24, 0, m.roofY + 0.14, roofZ - 0.1), DECAL.taxi));
      for (const sd of [-1, 1]) L.plate.push(sideStrip(D, D.doorR - 0.3, D.doorF + 0.1, 4.5, 5.0, sd, DECAL.checker, 0.006, 12));
    }
    if (type === 'patrol') { // lightbar (red / blue, flashes) + door decals
      L.gloss.push(bx(1.24, 0.06, 0.3, 0, m.roofY + 0.03, roofZ), bx(0.06, 0.05, 0.22, -rw * 0.6, m.roofY + 0.0, roofZ), bx(0.06, 0.05, 0.22, rw * 0.6, m.roofY + 0.0, roofZ));
      L.beacon.push(tint(bx(0.52, 0.085, 0.24, -0.32, m.roofY + 0.1, roofZ), 3.2, 0.12, 0.16), tint(bx(0.52, 0.085, 0.24, 0.32, m.roofY + 0.1, roofZ), 0.18, 0.45, 3.4));
      L.head.push(bx(0.1, 0.05, 0.02, 0, m.roofY + 0.1, roofZ + 0.125));
      for (const sd of [-1, 1]) L.plate.push(sideStrip(D, D.doorR - 0.05, D.doorF - 0.05, 3.3, 5.3, sd, DECAL.police));
    }
    if (type === 'pickup') { // hard tonneau cover + bed rails + rear step
      const z0 = D.zR + 0.12, z1 = c.r - 0.08, zm = (z0 + z1) / 2, y = D.top(zm), hw = D.hw(zm) * 0.86;
      L.gloss.push(bx(hw * 2, 0.025, z1 - z0, 0, y + 0.012, zm));
      for (const sd of [-1, 1]) L.dark.push(bx(0.05, 0.04, z1 - z0, sd * (hw + 0.02), y + 0.02, zm));
      L.dark.push(bx(1.1, 0.05, 0.12, 0, D.bot(D.zR + 0.1) + 0.05, D.zR - 0.05));
      // the cab's back wall: a framed rear window
      const cr = D.canRows(c.r), yb = cr[0][1], yt = cr[6][1], wy = yb + (yt - yb) * 0.6, wh = (yt - yb) * 0.42, ww = cr[3][0] * 1.45;
      L.gloss.push(xf(new THREE.PlaneGeometry(ww + 0.09, wh + 0.08), 0, wy, c.r - 0.004, 0, Math.PI, 0));
      L.glass.push(xf(new THREE.PlaneGeometry(ww, wh), 0, wy, c.r - 0.008, 0, Math.PI, 0));
    }
    if (type === 'van') { // rear-door windows with black frames, centre seam, handle
      const zb = c.r - 0.006, yw = c.top - 0.48;
      for (const sd of [-1, 1]) { L.gloss.push(xf(new THREE.PlaneGeometry(0.7, 0.56), sd * 0.4, yw, zb - 0.002, 0, Math.PI, 0)); L.glass.push(xf(new THREE.PlaneGeometry(0.62, 0.48), sd * 0.4, yw, zb - 0.006, 0, Math.PI, 0)); }
      L.gloss.push(bx(0.02, c.top - 0.5, 0.02, 0, (c.top + 0.5) / 2, zb - 0.004)); L.trim.push(bx(0.14, 0.035, 0.03, 0.14, yw - 0.5, zb - 0.01));
      for (const sd of [-1, 1]) L.dark.push(bx(0.015, 0.025, (c.rr - D.zR) * 0.9, sd * (D.hw(0) + 0.004), D.pt(0, 7.2)[1], (c.rr + D.zR) / 2)); } // sliding-door rail
  }
  if (lod === 'lo') { L.dark.push(...L.gloss); L.gloss = []; if (type !== 'taxi' && type !== 'patrol') { L.trim.push(...L.plate); L.plate = []; } }   // fewer draw calls far away
  const out = {}; for (const k of TRAFFIC_SLOTS) out[k] = slotMerge(L[k], k);
  _cache.set(key, out); return out;
}

// ---------------- city bus: shell with real wheel arches, glazing, doors, destination display, rear engine grille ----------------
function busGeos(L) {
  const { w, l } = TRAFFIC_TYPES.bus, zr = -l / 2, zf = l / 2, axF = zf - 2.7, axR = zr + 3.1, wr = 0.5, y0 = 0.3, y1 = 3.05, bs = 0.1;
  // side profile (shape x = -z) with arch cut-outs, extruded across the width with bevelled (rounded) edges
  const sh = new THREE.Shape(), ar = 0.72, X = z => -z, e = bs, r0 = 0.32;
  sh.moveTo(X(zf - e - r0), y0 + e);
  for (const ax of [axF, axR]) { sh.lineTo(X(ax + ar), y0 + e); sh.lineTo(X(ax + ar), wr); sh.absarc(X(ax), wr, ar, Math.PI, 0, true); sh.lineTo(X(ax - ar), y0 + e); }
  sh.lineTo(X(zr + e + 0.14), y0 + e); sh.quadraticCurveTo(X(zr + e), y0 + e, X(zr + e), y0 + e + 0.14);
  sh.lineTo(X(zr + e), y1 - e - 0.26); sh.quadraticCurveTo(X(zr + e), y1 - e, X(zr + e + 0.26), y1 - e);
  sh.lineTo(X(zf - e - 0.42), y1 - e); sh.quadraticCurveTo(X(zf - e), y1 - e, X(zf - e), y1 - e - 0.42);
  sh.lineTo(X(zf - e), y0 + e + r0); sh.quadraticCurveTo(X(zf - e), y0 + e, X(zf - e - r0), y0 + e);
  const shell = new THREE.ExtrudeGeometry(sh, { depth: w - 2 * e, bevelEnabled: true, bevelThickness: e, bevelSize: e, bevelSegments: 3, curveSegments: 10 });
  shell.rotateY(Math.PI / 2); shell.translate(-(w - 2 * e) / 2, 0, 0); L.paint.push(shell);
  const hx = w / 2 + 0.004;
  // side glazing with black frames, livery band, rubbing strip
  const gz0 = axR - 1.6, gz1 = axF - 0.2;
  for (const sd of [-1, 1]) {
    L.glass.push(xf(new THREE.PlaneGeometry(gz1 - gz0, 1.2), sd * (hx + 0.006), 2.06, (gz0 + gz1) / 2, 0, sd * Math.PI / 2, 0));
    L.gloss.push(bx(0.02, 0.1, gz1 - gz0 + 0.1, sd * hx, 2.7, (gz0 + gz1) / 2), bx(0.02, 0.12, gz1 - gz0 + 0.1, sd * hx, 1.41, (gz0 + gz1) / 2));
    for (let z = gz0; z <= gz1 + 0.01; z += (gz1 - gz0) / 6) L.gloss.push(bx(0.03, 1.22, 0.09, sd * (hx + 0.008), 2.06, z));
    L.plate.push(xf(uvTo(new THREE.PlaneGeometry(l - 0.9, 0.16), DECAL.livery), sd * (hx + 0.002), 1.25, 0, 0, sd * Math.PI / 2, 0));
    L.dark.push(bx(0.03, 0.34, l - 0.5, sd * hx, y0 + 0.24, 0));
    L.trim.push(bx(0.025, 0.035, l - 0.6, sd * (hx + 0.012), 0.72, 0));
    // wheel-arch liners
    for (const ax of [axF, axR]) L.dark.push(flip(xf(new THREE.CylinderGeometry(ar - e - 0.01, ar - e - 0.01, w - 0.3, 16, 1, true, 0, Math.PI), 0, wr, ax, 0, 0, Math.PI / 2)));
    // rabbit-ear mirrors
    L.gloss.push(xf(new THREE.BoxGeometry(0.04, 0.04, 0.55), sd * (w / 2 + 0.18), 2.62, zf - 0.05, 0.5, sd * 0.5, 0), bx(0.1, 0.36, 0.08, sd * (w / 2 + 0.33), 2.35, zf + 0.12));
  }
  // kerb-side doors (the right side of the bus is -x): glass leaves with black frames and a centre seal
  for (const zc of [zf - 1.1, (axF + axR) / 2 + 0.4]) {
    L.gloss.push(bx(0.03, 2.3, 1.2, -hx - 0.006, y0 + 1.27, zc));
    L.glass.push(xf(new THREE.PlaneGeometry(0.5, 1.9), -hx - 0.024, y0 + 1.35, zc - 0.27, 0, -Math.PI / 2, 0), xf(new THREE.PlaneGeometry(0.5, 1.9), -hx - 0.024, y0 + 1.35, zc + 0.27, 0, -Math.PI / 2, 0));
    L.trim.push(bx(0.02, 1.7, 0.02, -hx - 0.03, y0 + 1.3, zc), bx(0.02, 0.02, 0.9, -hx - 0.03, y0 + 1.3, zc));
  }
  // front: wraparound windscreen, header with LED destination display, lamps, grille, bumper, wipers
  L.gloss.push(bx(w - 0.08, 0.36, 0.03, 0, 2.86, zf + 0.004), bx(w - 0.12, 1.9, 0.02, 0, 1.82, zf + 0.002));
  L.glass.push(xf(new THREE.PlaneGeometry(w - 0.22, 1.78), 0, 1.82, zf + 0.018));
  L.plate.push(xf(uvTo(new THREE.PlaneGeometry(w * 0.74, 0.22), DECAL.dest), 0, 2.87, zf + 0.022));
  for (const sd of [-1, 1]) {
    L.gloss.push(xf(new THREE.CircleGeometry(0.14, 18), sd * (w / 2 - 0.3), 0.72, zf + 0.012));
    L.head.push(xf(new THREE.CircleGeometry(0.1, 18), sd * (w / 2 - 0.3), 0.72, zf + 0.02), xf(new THREE.CircleGeometry(0.06, 14), sd * (w / 2 - 0.58), 0.72, zf + 0.02), bx(0.42, 0.03, 0.02, sd * (w / 2 - 0.42), 0.9, zf + 0.012));
    L.dark.push(xf(new THREE.BoxGeometry(0.03, 0.85, 0.02), sd * 0.5, 1.3, zf + 0.03, 0, 0, sd * 0.35));
  }
  L.gloss.push(bx(1.1, 0.22, 0.02, 0, 0.75, zf + 0.012));
  for (let i = 0; i < 4; i++) L.trim.push(bx(1.0, 0.016, 0.02, 0, 0.67 + i * 0.05, zf + 0.02));
  L.dark.push(bx(w - 0.06, 0.28, 0.14, 0, 0.42, zf + 0.02), bx(w - 0.06, 0.28, 0.14, 0, 0.42, zr - 0.02));
  // rear: upper window, route number, engine grille louvres, vertical lamp clusters, plate, high brake bar
  L.glass.push(xf(new THREE.PlaneGeometry(w - 0.5, 0.62), 0, 2.38, zr - 0.006, 0, Math.PI, 0));
  L.gloss.push(bx(w - 0.4, 0.74, 0.02, 0, 2.38, zr + 0.002));
  L.plate.push(xf(uvTo(new THREE.PlaneGeometry(0.5, 0.2), DECAL.busNo), 0, 2.86, zr - 0.012, 0, Math.PI, 0));
  L.tail.push(bx(0.6, 0.035, 0.02, 0, 2.98, zr - 0.012));
  L.gloss.push(bx(1.5, 0.78, 0.02, 0, 1.36, zr - 0.002));
  for (let i = 0; i < 8; i++) L.dark.push(bx(1.42, 0.035, 0.03, 0, 1.03 + i * 0.095, zr - 0.012));
  for (const sd of [-1, 1]) {
    L.gloss.push(bx(0.26, 1.1, 0.02, sd * (w / 2 - 0.2), 1.25, zr - 0.004));
    L.tail.push(bx(0.2, 0.3, 0.02, sd * (w / 2 - 0.2), 1.6, zr - 0.012), bx(0.2, 0.18, 0.02, sd * (w / 2 - 0.2), 1.02, zr - 0.012));
    L.gloss.push(bx(0.2, 0.14, 0.02, sd * (w / 2 - 0.2), 1.3, zr - 0.014));
    L.trim.push(bx(0.2, 0.1, 0.02, sd * (w / 2 - 0.2), 0.83, zr - 0.012));
  }
  L.plate.push(xf(uvTo(new THREE.PlaneGeometry(0.52, 0.13), DECAL.plate), 0, 0.68, zr - 0.012, 0, Math.PI, 0));
  // roof: A/C pod, roof hatches, rounded roof cap
  L.paint.push(bx(w * 0.68, 0.26, 2.6, 0, y1 + 0.13, -1.2), bx(w * 0.6, 0.06, 2.4, 0, y1 + 0.29, -1.2));
  L.gloss.push(bx(0.7, 0.05, 0.7, 0, y1 + 0.03, 2.2), bx(0.7, 0.05, 0.7, 0, y1 + 0.03, -4.0));
  // wheels: tyre, steel wheel with stud ring, hub
  for (const z of [axF, axR]) for (const sd of [-1, 1]) {
    const x = sd * (w / 2 - 0.2);
    L.dark.push(xf(new THREE.CylinderGeometry(wr, wr, 0.32, 22), x, wr, z, 0, 0, Math.PI / 2));
    L.trim.push(xf(new THREE.CylinderGeometry(wr * 0.62, wr * 0.62, 0.02, 20), x + sd * 0.165, wr, z, 0, 0, Math.PI / 2));
    L.gloss.push(xf(new THREE.CylinderGeometry(wr * 0.3, wr * 0.3, 0.02, 14), x + sd * 0.172, wr, z, 0, 0, Math.PI / 2));
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; L.trim.push(xf(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 6), x + sd * 0.18, wr + Math.sin(a) * 0.12, z + Math.cos(a) * 0.12, 0, 0, Math.PI / 2)); }
  }
}

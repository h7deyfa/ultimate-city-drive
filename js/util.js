// Shared helpers: math, seeded random, canvas textures, geometry utilities.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = t => t * t * (3 - 2 * t);
export const sstep = (a, b, x) => smooth(clamp((x - a) / (b - a), 0, 1));
export const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
export const wrapAngle = a => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

// Deterministic RNG so the city is the same every visit (mulberry32).
export function makeRng(seed) {
  let s = seed >>> 0;
  const r = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (a, b) => a + r() * (b - a);
  r.int = (a, b) => Math.floor(a + r() * (b - a + 1));
  r.pick = arr => arr[Math.floor(r() * arr.length)];
  r.chance = p => r() < p;
  return r;
}
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = a => a[Math.floor(Math.random() * a.length)];

let maxAniso = 4;
export function setAniso(n) { maxAniso = n; }
export function canvasTex(w, h, draw, { srgb = true, repeat = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
export function xf(g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz);
  g.applyMatrix4(_m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz)));
  return g;
}
export function merge(list) {
  const arr = list.filter(Boolean).map(g => {
    let n = g.index ? g.toNonIndexed() : g;
    if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) n.deleteAttribute(k);
    return n;
  });
  if (!arr.length) return new THREE.BufferGeometry();
  return mergeGeometries(arr);
}
// Box whose top face is scaled (for tapered roofs, windshields).
export function taper(w, h, d, tx = 1, tz = 1, shiftZ = 0) {
  const g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * tx); p.setZ(i, p.getZ(i) * tz + shiftZ); }
  g.computeVertexNormals(); return g;
}
export function colorize(g, color) {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}

// Growable geometry buffer for building large merged static meshes quickly.
export class GeoBuf {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; }
  quad(a, b, c, d, nrm, uvs, col) { // a,b,c,d = [x,y,z] CCW seen from the normal side
    const P = this.p, N = this.n, U = this.uv, C = this.c;
    for (const v of [a, b, c, a, c, d]) P.push(v[0], v[1], v[2]);
    for (let i = 0; i < 6; i++) { N.push(nrm[0], nrm[1], nrm[2]); C.push(col.r, col.g, col.b); }
    const [u0, v0, u1, v1] = uvs;
    U.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }
  // Axis-aligned box walls (+ optional top) with world-scaled UVs.
  box(x0, z0, x1, z1, y0, y1, col, tw, th, uoff = 0, top = null, walls = true, voff = 0) {
    const h = y1 - y0, vy0 = y0 / th + voff, vy1 = y1 / th + voff;
    if (walls) {
      const w = x1 - x0, d = z1 - z0;
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [uoff, vy0, uoff + w / tw, vy1], col);
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [uoff, vy0, uoff + w / tw, vy1], col);
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [uoff, vy0, uoff + d / tw, vy1], col);
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [uoff, vy0, uoff + d / tw, vy1], col);
    }
    if (top) top.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], [x0 / 8, z0 / 8, x1 / 8, z1 / 8], col);
  }
  // Flat horizontal quad (y up) with UVs in metres / tile size.
  flat(x0, z0, x1, z1, y, col, tile = 8, rotUV = false) {
    const uvs = rotUV ? [z0 / tile, x0 / tile, z1 / tile, x1 / tile] : [x0 / tile, z0 / tile, x1 / tile, z1 / tile];
    if (!rotUV) this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], uvs, col);
    else { // u along z, v along x
      const P = this.p, N = this.n, U = this.uv, C = this.c;
      const pts = [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z1], [x1, y, z0], [x0, y, z0]];
      for (const v of pts) { P.push(v[0], v[1], v[2]); N.push(0, 1, 0); C.push(col.r, col.g, col.b); U.push(v[2] / tile, v[0] / tile); }
    }
  }
  addGeo(g, col, worldUV = 0) { // append an arbitrary (transformed) geometry
    const n = g.index ? g.toNonIndexed() : g, P = n.attributes.position, Nn = n.attributes.normal, U = n.attributes.uv;
    for (let i = 0; i < P.count; i++) {
      this.p.push(P.getX(i), P.getY(i), P.getZ(i)); this.n.push(Nn.getX(i), Nn.getY(i), Nn.getZ(i));
      if (worldUV) this.uv.push((P.getX(i) + P.getY(i) * 0.5) / worldUV, (P.getZ(i) + P.getY(i) * 0.5) / worldUV); else this.uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
      this.c.push(col.r, col.g, col.b);
    }
  }
  get empty() { return this.p.length === 0; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

export const fmt = n => Math.floor(n).toLocaleString('en-US');
export const fmtTime = s => { s = Math.max(0, s); const m = Math.floor(s / 60), r = s - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(2); };
export function store(key, val) { try { if (val === undefined) return JSON.parse(localStorage.getItem('ucd-' + key)); localStorage.setItem('ucd-' + key, JSON.stringify(val)); } catch (e) { return null; } }

// Headlight beam on the road, seen from above: two lamp lobes that merge into one wide fan, brightest a few metres out,
// fading softly to the sides and into the distance. Near end at v = 0, far end at v = 1 (linear values, for additive use).
let _beamTex = null;
export function beamTex() {
  if (_beamTex) return _beamTex;
  const W = 128, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  for (let y = 0; y < H; y++) {
    const v = 1 - (y + 0.5) / H, along = v < 0.3 ? 0.1 + 0.9 * smooth(v / 0.3) : Math.pow(1 - (v - 0.3) / 0.7, 1.5), wd = 0.14 + 0.86 * v, cc = 0.2 * (1 - Math.min(1, v / 0.4));
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W * 2 - 1, l = Math.max(Math.exp(-(((u - cc) / wd) ** 2) * 3.2), Math.exp(-(((u + cc) / wd) ** 2) * 3.2)) * (1 - smooth(clamp((Math.abs(u) - 0.8) / 0.2, 0, 1)));
      const k = clamp(along * l * smooth(Math.min(1, v / 0.05)), 0, 1) * 255, i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = k; d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  _beamTex = new THREE.CanvasTexture(c); _beamTex.wrapS = _beamTex.wrapT = THREE.ClampToEdgeWrapping;
  return _beamTex;
}

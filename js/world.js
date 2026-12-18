// World layout: road grid, district map, surface lookup, static collision grid and lane geometry.
import { clamp } from './util.js';

export const N = 12;            // blocks per side
export const P = 110;           // grid pitch (m)
export const RH = 8;            // road half width
export const SW = 4.5;          // sidewalk width
export const LANE = [2.0, 5.6]; // lane centre offsets from road centre line (inner, outer)
export const HALF = N * P / 2;  // 660
export const EDGE = HALF + RH;  // outer road edge
export const CURB = 0.15;
export const nx = i => -HALF + i * P;  // node coordinate along either axis

// Directions: 0:+x 1:+z 2:-x 3:-z
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
export const rightOf = k => [-DIRS[k][1], DIRS[k][0]];

// ---- district map ----
export const TUNNEL = { i: 3, j0: 1, j1: 2 };    // N-S road x=nx(3) between node rows 1 and 2
export const RIVER_ROW = 8;
const types = [];
for (let bi = 0; bi < N; bi++) {
  types[bi] = [];
  for (let bj = 0; bj < N; bj++) {
    let t = 'midtown';
    if (bj <= 1) t = 'residential';
    if (bi >= 4 && bi <= 7 && bj >= 3 && bj <= 6) t = 'downtown';
    if (bi === 10) t = 'deco';
    if (bi === 11) t = 'beach';
    if (bi <= 1 && bj >= 9) t = 'industrial';
    if (bj >= 10 && bi >= 2 && bi <= 4) t = 'suburb';
    if (bj === RIVER_ROW) t = 'water';
    types[bi][bj] = t;
  }
}
for (const [a, b] of [[2, 5], [8, 1], [6, 10], [9, 6]]) types[a][b] = 'park';
for (const [a, b] of [[6, 9], [3, 7], [9, 3], [1, 4]]) types[a][b] = 'parking';
types[2][1] = 'hill'; types[3][1] = 'hill';
export const blockType = (bi, bj) => (bi < 0 || bj < 0 || bi >= N || bj >= N) ? 'out' : types[bi][bj];

export const DISTRICT_NAMES = { downtown: 'Downtown', midtown: 'Midtown', residential: 'Northside', deco: 'Ocean Drive', beach: 'Solara Beach', industrial: 'Harbor District', suburb: 'Palm Heights', park: 'Palm Park', parking: 'Midtown', water: 'Solara River', hill: 'Hillside', out: 'City Limits' };
export function districtAt(x, z) {
  const bi = Math.floor((x + HALF) / P), bj = Math.floor((z + HALF) / P);
  if (bj >= 9 && bi >= 2 && bi <= 9 && blockType(bi, bj) === 'midtown') return 'South Bay';
  return DISTRICT_NAMES[blockType(clamp(bi, 0, N - 1), clamp(bj, 0, N - 1))];
}

// Distance to nearest road centre line along each axis.
export function roadInfo(x, z) {
  const fx = (x + HALF) / P, fz = (z + HALF) / P;
  const ix = Math.round(fx), iz = Math.round(fz);
  const dx = Math.abs(x - nx(clamp(ix, 0, N))), dz = Math.abs(z - nx(clamp(iz, 0, N)));
  return { dx, dz, ix: clamp(ix, 0, N), iz: clamp(iz, 0, N) };
}
export function onRoad(x, z) { const r = roadInfo(x, z); return (r.dx <= RH || r.dz <= RH) && Math.abs(x) <= EDGE && Math.abs(z) <= EDGE; }

// Surface under a point: ground height and grip.
const HW_ROAD = { h: 0, grip: 1, kind: 'road' };
export function surfaceAt(x, z) {
  if (x > 8000) return HW_ROAD;   // the highway region far east of the city is all asphalt
  if (onRoad(x, z)) return { h: 0, grip: 1, kind: 'road' };
  if (Math.abs(x) > EDGE || Math.abs(z) > EDGE) return { h: x > EDGE ? 0.1 : CURB, grip: x > EDGE ? 0.6 : 0.9, kind: x > EDGE ? 'sand' : 'walk' };
  const bi = Math.floor((x + HALF) / P), bj = Math.floor((z + HALF) / P);
  const t = blockType(bi, bj);
  const lx = x - nx(bi) - RH, lz = z - nx(bj) - RH, inner = P - 2 * RH;
  const inLot = lx > SW && lz > SW && lx < inner - SW && lz < inner - SW;
  if (t === 'park' && inLot) return { h: CURB, grip: 0.62, kind: 'grass' };
  if (t === 'beach' && inLot) return { h: CURB, grip: 0.5, kind: 'sand' };
  if (t === 'parking' && inLot) return { h: 0.05, grip: 1, kind: 'road' };
  return { h: CURB, grip: 0.92, kind: 'walk' };
}

// ---- static collision grid ----
const CELL = 22, GN = Math.ceil((HALF * 2 + 400) / CELL), GOFF = HALF + 200;
const grid = new Map();
const cellKey = (cx, cz) => cx * 1000 + cz;
export const colliders = [];
function insert(c, x0, z0, x1, z1) {
  const a = Math.floor((x0 + GOFF) / CELL), b = Math.floor((x1 + GOFF) / CELL), cA = Math.floor((z0 + GOFF) / CELL), cB = Math.floor((z1 + GOFF) / CELL);
  for (let i = a; i <= b; i++) for (let j = cA; j <= cB; j++) { const k = cellKey(i, j); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(c); }
}
export function addBox(x0, z0, x1, z1, h = 50) { const c = { box: true, x0, z0, x1, z1, h }; colliders.push(c); insert(c, x0, z0, x1, z1); return c; }
export function addCircle(x, z, r) { const c = { box: false, x, z, r }; colliders.push(c); insert(c, x - r, z - r, x + r, z + r); return c; }
let qid = 0;
export function query(x0, z0, x1, z1, out = []) {
  out.length = 0; qid++;
  const a = Math.floor((x0 + GOFF) / CELL), b = Math.floor((x1 + GOFF) / CELL), cA = Math.floor((z0 + GOFF) / CELL), cB = Math.floor((z1 + GOFF) / CELL);
  for (let i = a; i <= b; i++) for (let j = cA; j <= cB; j++) { const l = grid.get(cellKey(i, j)); if (l) for (const c of l) if (c._q !== qid) { c._q = qid; out.push(c); } }
  return out;
}
// Segment (2D) against static boxes; returns fraction t of first hit (1 if none).
const _qa = [];
export function raycast(ax, az, bx, bz, pad = 0.4, maxH = 0) {
  query(Math.min(ax, bx) - 2, Math.min(az, bz) - 2, Math.max(ax, bx) + 2, Math.max(az, bz) + 2, _qa);
  let best = 1; const dx = bx - ax, dz = bz - az;
  for (const c of _qa) {
    if (!c.box || (maxH && c.h < maxH)) continue;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, d, lo, hi] of [[ax, dx, c.x0 - pad, c.x1 + pad], [az, dz, c.z0 - pad, c.z1 + pad]]) {
      if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) { ok = false; break; } continue; }
      let ta = (lo - p) / d, tb = (hi - p) / d; if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) { ok = false; break; }
    }
    if (ok && t0 < best) best = t0;
  }
  return best;
}

// ---- lane geometry for traffic and navigation ----
export const nodePos = (i, j) => [nx(i), nx(j)];
export function validNode(i, j) { return i >= 0 && j >= 0 && i <= N && j <= N; }
export function nearestNode(x, z) { return [clamp(Math.round((x + HALF) / P), 0, N), clamp(Math.round((z + HALF) / P), 0, N)]; }
// Straight lane edge from node (i,j) heading k to the next node.
export function laneEdge(i, j, k, lane) {
  const [dx, dz] = DIRS[k], [rx, rz] = rightOf(k), off = LANE[lane];
  const ax = nx(i), az = nx(j), bx = nx(i + dx), bz = nx(j + dz);
  const p0 = [ax + dx * RH + rx * off, az + dz * RH + rz * off], p1 = [bx - dx * RH + rx * off, bz - dz * RH + rz * off];
  return { type: 'lane', i, j, k, lane, ni: i + dx, nj: j + dz, p0, p1, len: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) };
}
// Path through the intersection at node (i,j) from heading k to heading k2.
export function turnEdge(i, j, k, k2, lane) {
  const [dx, dz] = DIRS[k], [rx, rz] = rightOf(k), [ex, ez] = DIRS[k2], [sx, sz] = rightOf(k2);
  const off = LANE[lane], cx = nx(i), cz = nx(j);
  const p0 = [cx - dx * RH + rx * off, cz - dz * RH + rz * off];
  const p1 = [cx + ex * RH + sx * off, cz + ez * RH + sz * off];
  if (k === k2) return { type: 'turn', i, j, k, k2, lane, p0, p1, c: null, len: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) };
  const t = (p1[0] - p0[0]) * dx + (p1[1] - p0[1]) * dz;
  const c = [p0[0] + dx * t, p0[1] + dz * t];
  let len = 0, px = p0[0], pz = p0[1];
  for (let s = 1; s <= 10; s++) { const u = s / 10, a = (1 - u) * (1 - u), b = 2 * u * (1 - u), d = u * u; const qx = a * p0[0] + b * c[0] + d * p1[0], qz = a * p0[1] + b * c[1] + d * p1[1]; len += Math.hypot(qx - px, qz - pz); px = qx; pz = qz; }
  return { type: 'turn', i, j, k, k2, lane, p0, p1, c, len };
}
// Position + tangent on an edge at distance s.
export function edgePoint(e, s, out) {
  const u = clamp(s / e.len, 0, 1);
  if (!e.c) { out.x = e.p0[0] + (e.p1[0] - e.p0[0]) * u; out.z = e.p0[1] + (e.p1[1] - e.p0[1]) * u; out.tx = (e.p1[0] - e.p0[0]) / e.len; out.tz = (e.p1[1] - e.p0[1]) / e.len; return out; }
  const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), d = u * u;
  out.x = a * e.p0[0] + b * e.c[0] + d * e.p1[0]; out.z = a * e.p0[1] + b * e.c[1] + d * e.p1[1];
  let tx = 2 * (1 - u) * (e.c[0] - e.p0[0]) + 2 * u * (e.p1[0] - e.c[0]), tz = 2 * (1 - u) * (e.c[1] - e.p0[1]) + 2 * u * (e.p1[1] - e.c[1]);
  const l = Math.hypot(tx, tz) || 1; out.tx = tx / l; out.tz = tz / l; return out;
}
export function exitsFrom(i, j, k) { // allowed headings leaving node (i,j) when arriving with heading k
  const out = [];
  for (const k2 of [k, (k + 1) % 4, (k + 3) % 4]) { const [dx, dz] = DIRS[k2]; if (validNode(i + dx, j + dz)) out.push(k2); }
  return out;
}

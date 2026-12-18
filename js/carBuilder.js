// Procedural vehicle builder: sculpted bodies from creased superellipse-like sections, panel seams, surface-hugging lights,
// intakes and vents, detailed wheels and brakes, interiors, and (for inspection) engine, chassis and suspension split into parts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTex, xf } from './util.js';
import { buildGLBCar, glbLoaded } from './glbCar.js';
import { plateTexture } from './plate.js';
import { hasFace, faceTextures, faceGeometry } from './carFaces.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const lerp = (a, b, t) => a + (b - a) * t;
const hump = (z, a, w) => Math.exp(-(((z - a) / w) ** 2));

// Monotone cubic interpolation through [[x, y], ...] (no overshoot).
function pchip(pts) {
  const n = pts.length, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) { if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; } const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; } }
  return x => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
// Catmull-Rom along rows[lo..hi] at fractional row index p.
function chain(rows, p, lo, hi) {
  let i = Math.min(hi - 1, Math.max(lo, Math.floor(p))); const t = p - i;
  const p0 = rows[Math.max(lo, i - 1)], p1 = rows[i], p2 = rows[i + 1], p3 = rows[Math.min(hi, i + 2)], t2 = t * t, t3 = t2 * t;
  const f = k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
  return [f(0), f(1)];
}
// Fine row parameters: uniform subdivision + extra rows around seams; crease rows appear twice.
function rowParams(n, creases, sub, extras = []) {
  const chains = []; let lo = 0;
  for (const c of [...creases, n - 1]) { chains.push([lo, c]); lo = c; }
  const out = [];
  for (const [a, b] of chains) {
    const ps = new Set();
    for (let i = a; i < b; i++) for (let k = 0; k <= sub; k++) ps.add(+(i + k / (sub + 1)).toFixed(4));
    ps.add(b);
    for (const e of extras) if (e > a + 0.02 && e < b - 0.02) { ps.add(+e.toFixed(4)); ps.add(+(e - 0.045).toFixed(4)); ps.add(+(e + 0.045).toFixed(4)); }
    out.push({ a, b, ps: [...ps].sort((x, y) => x - y) });
  }
  return out;
}

// ---------------- design: profile functions for a car spec ----------------
export function makeDesign(def, sub = 2) {
  const s = def.s, c = s.cab, L = def.L, W = def.W, hw0 = W / 2, zF = L / 2, zR = -L / 2;
  // explicit profiles (z, value) measured from a real car's proportions take the place of the parametric curves
  const P = def.prof, asc = pts => pts.slice().sort((a, b) => a[0] - b[0]);
  const tp = [[zR, s.tail]];
  const push = (z, y) => { if (z > tp[tp.length - 1][0] + 0.08 && z < zF - 0.08) tp.push([z, y]); };
  push(zR + 0.24, s.deck); if (c.r > zR + 0.45) push(c.r, s.deck);
  push(c.f, s.hood); push(zF - 0.42, s.nose + (s.hood - s.nose) * 0.3); tp.push([zF, s.nose]);
  const top0 = pchip(P ? asc(P.top) : tp);
  const bot0 = pchip(P ? asc(P.bot) : [[zR, s.bot + s.rl], [zR + 0.5, s.bot], [zF - 0.55, s.bot], [zF, s.bot + s.fl]]);
  // round the nose and tail in side view (blunt SUVs / muscle cars keep a mostly flat face)
  const bF = s.kF >= 8, bR = s.kR >= 10, rnF = s.rnF ?? (bF ? 0.12 : 0.34), rnR = s.rnR ?? (bR ? 0.1 : 0.24), aF = bF ? 0.3 : 0.78, aR = bR ? 0.25 : 0.55;
  const rnd = z => { if (P) return 0; let t = 0, a = 0; if (z > zF - rnF) { t = (z - zF + rnF) / rnF; a = aF; } else if (z < zR + rnR) { t = (zR + rnR - z) / rnR; a = aR; } return (1 - Math.sqrt(Math.max(0, 1 - t * t))) * a; };
  const top = z => { const a = top0(z), b = bot0(z), r = rnd(z); return r ? a - (a - (b + (a - b) * 0.45)) * r : a; };
  const bot = z => { const a = top0(z), b = bot0(z), r = rnd(z); return r ? b + (a - b) * 0.45 * r * 0.45 : b; };
  const fmax = Math.max(s.flare, s.ffl), axM = (def.axF + def.axR) / 2;
  const plan = z => { const u = z / (L / 2), k = u > 0 ? s.kF : s.kR; return Math.pow(1 - Math.pow(Math.min(Math.abs(u) * 0.997, 0.9995), k), 1 / k); };
  const hwP = P ? pchip(asc(P.hw)) : null;
  const hw = hwP || (z => hw0 * plan(z) * (1 + s.flare * hump(z, def.axR, 0.6) + s.ffl * hump(z, def.axF, 0.55)) / (1 + fmax) * (1 - 0.022 * hump(z, axM, 0.7)));
  const shAt = P && P.sh ? pchip(asc(P.sh)) : () => s.shoulder;
  const R = def.wr + 0.06;
  const arch = z => { let y = -1; for (const a of [def.axF, def.axR]) { const d = z - a; if (Math.abs(d) < R) y = Math.max(y, def.wr + Math.sqrt(R * R - d * d) - 0.02); } return y; };
  const archF = z => Math.max(hump(z, def.axF, 0.5), hump(z, def.axR, 0.5));
  const sc = z => { if (!s.scallop) return 0; const [d, z0, z1] = s.scallop; return z <= z0 || z >= z1 ? 0 : d * Math.pow(Math.sin(Math.PI * (z - z0) / (z1 - z0)), 0.8); };
  const dip = z => s.dip * (0.35 + 0.65 * archF(z));
  // 12 base rows of the right half: bottom centre → rocker → side → shoulder crease (6) → top edge (8) → top centre (11)
  const baseRows = z => {
    const b0 = bot(z), t = Math.max(top(z), b0 + 0.12), w = hw(z), sY = b0 + (t - b0) * shAt(z), d = sc(z), tb = s.tumble, dp = Math.min(dip(z), (t - sY) * 0.6);
    const rows = [[0, b0], [w * 0.88, b0], [w * 0.975, b0 + 0.03], [w * 0.995 - d * 0.5, b0 + (sY - b0) * 0.28], [w - d, b0 + (sY - b0) * 0.62], [w, sY - 0.02], [w * 0.992, sY],
      [w * (1 - tb * 0.45), sY + (t - sY) * 0.5], [w * (1 - tb), t - (t - sY) * 0.06], [w * (1 - tb) * 0.68, t - dp * 0.6], [w * (1 - tb) * 0.34, t - dp], [0, t - dp]];
    const a = arch(z);
    if (a > b0) {
      const tE = Math.max(t, a + 0.1), k = (tE - a) / (t - b0), fl = 1 + 0.02 * archF(z);
      for (let i = 0; i <= 8; i++) { rows[i][1] = a + (rows[i][1] - b0) * k; if (i >= 2 && i <= 7) rows[i][0] *= fl; }
      for (let i = 9; i <= 11; i++) rows[i][1] = Math.min(rows[i][1], rows[8][1]);
    }
    return rows;
  };
  const pt = (z, b) => { const r = baseRows(z); return b <= 6 ? chain(r, b, 0, 6) : chain(r, b, 6, 11); };
  // canopy
  const cmid = (c.f + c.r) / 2, chl = (c.f - c.r) / 2, ck = c.box ? 12 : 2.6;
  const cplan = z => { const u = (z - cmid) / chl; return Math.pow(1 - Math.pow(Math.min(Math.abs(u) * 0.985, 0.999), ck), 1 / ck); };
  const PC = P && P.cab, cbase = PC && PC.base ? pchip(asc(PC.base)) : null, croof = PC && PC.roof ? pchip(asc(PC.roof)) : null;
  const ctop = PC && PC.top ? pchip(asc(PC.top)) : pchip([[c.r, top(c.r) + 0.01], [c.rr, c.top], [c.rf, c.top], [c.f, top(c.f) + 0.01]]);
  const canRows = z => {
    const e = baseRows(z)[8], yb = Math.min(top(z), e[1]) - 0.05, wb = Math.min(cbase ? cbase(z) : hw0 * c.b * cplan(z), e[0] - 0.01), wr = Math.min(croof ? croof(z) : hw0 * c.w * cplan(z), wb), ry = Math.max(ctop(z), yb + 0.02), h = ry - yb;
    return [[wb, yb], [wb * 0.995, yb + Math.min(0.05, h * 0.25)], [wb + (wr - wb) * 0.5 + (c.box ? 0 : 0.015), yb + h * 0.58], [wr, ry - Math.min(0.035, h * 0.15)], [wr * 0.86, ry - 0.002], [wr * 0.45, ry], [0, ry + 0.004]];
  };
  const cpt = (z, b) => { const r = canRows(z); return b <= 1 ? chain(r, b, 0, 1) : chain(r, b, 1, 6); };
  // seams and panel layout
  const bumperF = Math.min(zF - 0.2, def.axF + R + 0.05), bumperR = Math.max(zR + 0.2, def.axR - R - 0.05);
  const doorF = def.axF - R - 0.06, doors = (def.st && def.st.doors) || 2;
  // (a design can place the rear door's end and the B-pillar itself: c.dr, c.bp)
  const doorR = c.dr ?? (doors === 4 ? def.axR + R + 0.08 : Math.max(def.axR + R + 0.12, doorF - 1.25)), doorM = doors === 4 ? c.bp ?? (doorF + doorR) / 2 + 0.06 : null;
  return { def, s, c, L, W, hw0, zF, zR, top, bot, hw, arch, baseRows, pt, canRows, cpt, ctop, R, sub, bumperF, bumperR, doorF, doorR, doorM, doors };
}

// ---------------- generic two-sided lofted surface ----------------
// rowsAt(z) -> base rows; params -> fine row params; classify(zm, bm, side) -> [part, group].
function surface(D, { z0, z1, S, rowsAt, nBase, creases, sub, extras, classify, stationSeams = [], rowSeams = [], capGroup = [0, 0], capPart = ['body', 'body'], ends = true }) {
  const chains = rowParams(nBase, creases, sub, extras);
  const P = []; const bOf = []; const breakAfter = new Set();
  for (const ch of chains) { for (const p of ch.ps) { P.push([p, ch.a, ch.b]); bOf.push(p); } breakAfter.add(P.length - 1); }
  const Rn = P.length;
  // stations: uniform + seam pairs + denser ends
  const zs = new Set();
  for (let i = 0; i <= S; i++) zs.add(+(z0 + (z1 - z0) * i / S).toFixed(4));
  if (ends) for (const e of [0.004, 0.012, 0.025, 0.045, 0.07]) { zs.add(+(z0 + e).toFixed(4)); zs.add(+(z1 - e).toFixed(4)); }
  for (const sm of stationSeams) if (sm.z > z0 + 0.02 && sm.z < z1 - 0.02) { zs.add(+sm.z.toFixed(4)); zs.add(+(sm.z - 0.007).toFixed(4)); zs.add(+(sm.z + 0.007).toFixed(4)); }
  const Z = [...zs].sort((a, b) => a - b), Sn = Z.length;
  const rowsCache = Z.map(z => { const r = rowsAt(z); return P.map(([p, a, b]) => chain(r, p, a, b)); });
  const pos = [], col = [], uv = [], buckets = new Map();
  const seamAt = (z, b) => {
    for (const sm of stationSeams) if (Math.abs(z - sm.z) < 0.0006 && b >= sm.b0 && b <= sm.b1) return true;
    for (const sm of rowSeams) if (Math.abs(b - sm.b) < 0.0006 && z >= sm.z0 && z <= sm.z1) return true;
    return false;
  };
  const push = (key, ...ids) => { let a = buckets.get(key); if (!a) buckets.set(key, a = []); a.push(...ids); };
  for (const side of [1, -1]) {
    const off = pos.length / 3;
    for (let s = 0; s < Sn; s++) for (let r = 0; r < Rn; r++) {
      const [x, y] = rowsCache[s][r]; pos.push(x * side, y, Z[s]);
      const dk = seamAt(Z[s], bOf[r]) ? 0.18 : 1; col.push(dk, dk, dk); uv.push(Z[s] * 1.6, bOf[r] * 0.3);
    }
    for (let s = 0; s < Sn - 1; s++) for (let r = 0; r < Rn - 1; r++) {
      if (breakAfter.has(r)) continue;
      const a = off + s * Rn + r, b = a + 1, c = a + Rn, d = c + 1;
      const [part, g] = classify((Z[s] + Z[s + 1]) / 2, (bOf[r] + bOf[r + 1]) / 2, side);
      if (side > 0) push(part + '|' + g, a, b, c, b, d, c); else push(part + '|' + g, a, c, b, b, c, d);
    }
    // flat end caps
    for (const [s, dir, ci] of [[0, -1, 0], [Sn - 1, 1, 1]]) {
      const base = pos.length / 3; let my = 0;
      for (let r = 0; r < Rn; r++) { const [x, y] = rowsCache[s][r]; pos.push(x * side, y, Z[s]); col.push(1, 1, 1); uv.push(x, y); my += y; }
      pos.push(0, my / Rn, Z[s]); col.push(1, 1, 1); uv.push(0, my / Rn);
      const cI = base + Rn, key = capPart[ci] + '|' + capGroup[ci];
      for (let r = 0; r < Rn - 1; r++) { if (breakAfter.has(r)) continue; const p = base + r, q = p + 1; if ((dir > 0) === (side > 0)) push(key, cI, p, q); else push(key, cI, q, p); }
    }
  }
  const attrs = { position: new THREE.Float32BufferAttribute(pos, 3), color: new THREE.Float32BufferAttribute(col, 3), uv: new THREE.Float32BufferAttribute(uv, 2) };
  const full = new THREE.BufferGeometry(); for (const k in attrs) full.setAttribute(k, attrs[k]);
  const keys = [...buckets.keys()].sort();
  const all = []; for (const k of keys) for (const v of buckets.get(k)) all.push(v);
  full.setIndex(all); full.computeVertexNormals();
  // whole-surface geometry with material groups
  const byG = new Map(); for (const k of keys) { const g = +k.split('|')[1]; if (!byG.has(g)) byG.set(g, []); byG.get(g).push(...buckets.get(k)); }
  const geo = new THREE.BufferGeometry(); for (const k in attrs) geo.setAttribute(k, attrs[k]); geo.setAttribute('normal', full.attributes.normal);
  const idx = []; for (const [g, ids] of [...byG.entries()].sort((a, b) => a[0] - b[0])) { geo.addGroup(idx.length, ids.length, g); idx.push(...ids); }
  geo.setIndex(idx);
  // per-part geometries (exploded view) sharing the same vertex buffers
  const parts = () => {
    const out = new Map();
    for (const k of keys) { const [part, g] = k.split('|'); if (!out.has(part)) out.set(part, []); out.get(part).push([+g, buckets.get(k)]); }
    const res = {};
    for (const [part, list] of out) {
      const pg = new THREE.BufferGeometry(); for (const k in attrs) pg.setAttribute(k, attrs[k]); pg.setAttribute('normal', full.attributes.normal);
      const ix = []; for (const [g, ids] of list) { pg.addGroup(ix.length, ids.length, g); ix.push(...ids); } pg.setIndex(ix); res[part] = pg;
    }
    return res;
  };
  return { geo, parts, Z };
}

// ---------------- shared materials and textures ----------------
const M = {};
function mats() {
  if (M.ready) return M;
  const std = o => new THREE.MeshStandardMaterial(o), phys = o => new THREE.MeshPhysicalMaterial(o);
  M.carbonTex = canvasTex(64, 64, g => { for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const v = ((x + y) % 4 < 2) ? 34 : 22; g.fillStyle = `rgb(${v},${v},${v + 3})`; g.fillRect(x * 8, y * 8, 8, 8); g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(x * 8, y * 8, 8, 2); } });
  M.carbonTex.repeat.set(6, 6);
  M.carbon = phys({ color: 0xffffff, map: M.carbonTex, roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08 });
  M.black = std({ color: 0x0c0c0e, roughness: 0.55, metalness: 0.1 });
  M.gloss = phys({ color: 0x060608, roughness: 0.12, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
  M.gloss = phys({ color: 0x050506, roughness: 0.15, metalness: 0.3, clearcoat: 1 });
  M.meshTex = canvasTex(128, 128, g => {
    g.fillStyle = '#040405'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#2c2e33'; g.lineWidth = 2.2;
    for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) { const cx = x * 16 + (y % 2) * 8, cy = y * 14; g.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + Math.PI / 6; g.lineTo(cx + Math.cos(a) * 7, cy + Math.sin(a) * 7); } g.closePath(); g.stroke(); }
  });
  M.meshTex.repeat.set(5, 5);
  M.mesh = std({ map: M.meshTex, roughness: 0.45, metalness: 0.5 });
  M.louvreTex = canvasTex(64, 64, g => { g.fillStyle = '#060607'; g.fillRect(0, 0, 64, 64); for (let y = 0; y < 64; y += 8) { g.fillStyle = '#26282d'; g.fillRect(0, y, 64, 3); } });
  M.louvreTex.repeat.set(1, 8);
  M.louvre = std({ map: M.louvreTex, roughness: 0.4, metalness: 0.4 });
  M.chrome = std({ color: 0xe6e9ee, metalness: 1, roughness: 0.08 });
  M.darkChrome = std({ color: 0x55585e, metalness: 1, roughness: 0.18 });
  M.lens = phys({ color: 0x0a0d12, metalness: 0.6, roughness: 0.04, clearcoat: 1, envMapIntensity: 1.6 });
  M.led = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4f8ff, emissiveIntensity: 2.4 });
  M.amber = new THREE.MeshStandardMaterial({ color: 0x553300, emissive: 0xff9a10, emissiveIntensity: 0.6 });
  M.tire = std({ color: 0x1b1b1d, roughness: 0.86 });
  M.barrel = std({ color: 0x1e2024, metalness: 0.6, roughness: 0.45 });
  M.discTex = canvasTex(128, 128, g => { g.fillStyle = '#8a8d93'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#2c2d30'; g.beginPath(); g.arc(64, 64, 30, 0, 7); g.fill(); g.fillStyle = '#3a3b3f'; for (let r = 38; r < 60; r += 8) for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2 + r * 0.1; g.beginPath(); g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2.2, 0, 7); g.fill(); } g.strokeStyle = 'rgba(255,255,255,.12)'; for (let r = 34; r < 64; r += 3) { g.beginPath(); g.arc(64, 64, r, 0, 7); g.stroke(); } }, { repeat: false });
  M.disc = std({ map: M.discTex, metalness: 0.85, roughness: 0.32 });
  M.leather = std({ color: 0x1b1b1e, roughness: 0.62 });
  M.alcantara = std({ color: 0x232326, roughness: 0.95 });
  M.trimI = std({ color: 0x2a2b30, roughness: 0.4, metalness: 0.6 });
  M.engine = std({ color: 0x3a3c42, metalness: 0.75, roughness: 0.38 });
  M.alu = std({ color: 0xb9bdc4, metalness: 0.9, roughness: 0.25 });
  M.redCover = phys({ color: 0xb3121c, metalness: 0.4, roughness: 0.25, clearcoat: 1 });
  M.copper = std({ color: 0xc07a3a, metalness: 0.9, roughness: 0.3 });
  M.spring = std({ color: 0xd4301f, metalness: 0.4, roughness: 0.35 });
  M.battery = std({ color: 0x2a3542, metalness: 0.5, roughness: 0.4 });
  M.plateTex = plateTexture();   // the player's name (set at sign-in)
  M.plate = std({ map: M.plateTex, roughness: 0.4 });
  M.screenTex = canvasTex(256, 96, g => {
    g.fillStyle = '#020305'; g.fillRect(0, 0, 256, 96);
    for (const [cx, col] of [[64, '#29c4ff'], [192, '#ff3b5c']]) { g.strokeStyle = 'rgba(255,255,255,.15)'; g.lineWidth = 6; g.beginPath(); g.arc(cx, 52, 34, Math.PI * 0.8, Math.PI * 2.2); g.stroke(); g.strokeStyle = col; g.beginPath(); g.arc(cx, 52, 34, Math.PI * 0.8, Math.PI * 1.7); g.stroke(); }
    g.fillStyle = '#fff'; g.font = 'bold 22px Arial'; g.textAlign = 'center'; g.fillText('88', 64, 60); g.fillText('4', 192, 60); g.fillStyle = '#8fd6ff'; g.fillRect(110, 20, 36, 56);
  }, { repeat: false });
  M.screen = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: M.screenTex, emissiveIntensity: 1.3, roughness: 0.2 });
  M.navTex = canvasTex(128, 80, g => { g.fillStyle = '#0a1420'; g.fillRect(0, 0, 128, 80); g.strokeStyle = '#2f5b80'; g.lineWidth = 2; for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(i * 18, 0); g.lineTo(i * 18 - 20, 80); g.stroke(); g.beginPath(); g.moveTo(0, i * 12); g.lineTo(128, i * 12 + 6); g.stroke(); } g.strokeStyle = '#3ad1ff'; g.lineWidth = 4; g.beginPath(); g.moveTo(20, 70); g.lineTo(60, 40); g.lineTo(100, 30); g.stroke(); }, { repeat: false });
  M.nav = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: M.navTex, emissiveIntensity: 1.1 });
  M.policeTex = canvasTex(256, 64, g => { g.clearRect(0, 0, 256, 64); g.fillStyle = '#0d1a3a'; g.font = '900 44px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('POLICE', 128, 34); }, { repeat: false });
  M.policeDecal = new THREE.MeshStandardMaterial({ map: M.policeTex, transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
  M.glow = canvasTex(64, 64, g => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }, { repeat: false });
  for (const k in M) if (M[k] && M[k].isMaterial) M[k].userData.shared = true;
  M.ready = true; return M;
}
export { mats as carMaterials };

const _badges = new Map();
let _ledSeg = null;
function ledSeg() {   // thin dark gaps every ~1.6 cm (shape UVs are in metres)
  if (_ledSeg) return _ledSeg;
  _ledSeg = canvasTex(512, 4, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#4a4a4a'; for (let x = 0; x < w; x += 8) g.fillRect(x, 0, 1.5, h); });
  _ledSeg.userData = { shared: true }; return _ledSeg;
}
function badgeMat(word) {
  if (_badges.has(word)) return _badges.get(word);
  const t = canvasTex(512, 72, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'italic 800 58px "Chakra Petch", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if ('letterSpacing' in g) g.letterSpacing = '16px'; let sz = 58; while (g.measureText(word).width > w - 20 && sz > 24) { sz -= 4; g.font = `italic 800 ${sz}px "Chakra Petch", Arial, sans-serif`; }
    g.fillText(word, w / 2 + 8, h / 2 + 3);
  }, { repeat: false });
  const m = new THREE.MeshStandardMaterial({ map: t, color: 0xe6e9ee, metalness: 0.75, roughness: 0.22, emissive: 0x3a3e46, emissiveMap: t, transparent: true, alphaTest: 0.45, polygonOffset: true, polygonOffsetFactor: -2 }); // brushed silver that stays legible on gloss black, even in a dark garage
  m.userData.shared = true; _badges.set(word, m); return m;
}

// ---------------- small geometry helpers ----------------
function boxAt(w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) { return xf(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz); }
function cyl(r1, r2, h, seg, x, y, z, rx = 0, ry = 0, rz = 0, open = false) { return xf(new THREE.CylinderGeometry(r1, r2, h, seg, 1, open), x, y, z, rx, ry, rz); }
function tube(points, r, seg = 24, rs = 8) { return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), seg, r, rs, false); }
function rrect(cx, cy, w, h, r = 0.02) { const s = new THREE.Shape(), x = cx - w / 2, y = cy - h / 2; r = Math.min(r, w / 2, h / 2); s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s; }
function circ(cx, cy, r) { const s = new THREE.Shape(); s.absarc(cx, cy, r, 0, Math.PI * 2, false); return s; }
function poly(pts) { const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]); s.closePath(); return s; }
function tyreGeo(r, w, rr, seg = 36) {
  const h = w / 2, sh = Math.min(0.055, r * 0.15), pts = [new THREE.Vector2(rr, -h + 0.012), new THREE.Vector2(r - sh, -h)];
  for (let i = 1; i < 4; i++) { const a = i / 4 * Math.PI / 2; pts.push(new THREE.Vector2(r - sh + Math.sin(a) * sh, -h + sh - Math.cos(a) * sh)); }
  pts.push(new THREE.Vector2(r, -h + sh), new THREE.Vector2(r, h - sh));
  for (let i = 1; i < 4; i++) { const a = i / 4 * Math.PI / 2; pts.push(new THREE.Vector2(r - sh + Math.cos(a) * sh, h - sh + Math.sin(a) * sh)); }
  pts.push(new THREE.Vector2(r - sh, h), new THREE.Vector2(rr, h - 0.012));
  const g = new THREE.LatheGeometry(pts, seg); g.rotateZ(Math.PI / 2); return g;
}
// Rim face for a wheel on side `side` (+1 = local +x). Returns geometries keyed by material slot.
function rimGeos(style, rr, ww, side, lo = false, light = false) {
  const face = side * (ww / 2 - 0.03), G = { rim: [], dark: [] };
  const spoke = (ang, len, wdt, th, x0 = 0.06, tilt = 0.12, split = 0) => {
    const g = new THREE.BoxGeometry(th, len, wdt); g.translate(0, x0 + len / 2, 0);
    g.applyMatrix4(new THREE.Matrix4().makeRotationZ(-side * tilt)); // dish: outer end sits further out
    g.applyMatrix4(new THREE.Matrix4().makeRotationX(ang + split)); g.translate(face - side * 0.02, 0, 0); G.rim.push(g);
  };
  const L = rr * 0.86 - 0.06;
  if (style === 'y5') for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; spoke(a, L * 0.55, 0.055, 0.03); spoke(a, L * 0.52, 0.03, 0.025, 0.06 + L * 0.46, 0.12, 0.17); spoke(a, L * 0.52, 0.03, 0.025, 0.06 + L * 0.46, 0.12, -0.17); }
  else if (style === 'mesh') for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; spoke(a, L, 0.022, 0.022, 0.06, 0.1, 0.22); spoke(a, L, 0.022, 0.022, 0.06, 0.1, -0.22); }
  else if (style === 'split10') for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; spoke(a, L, 0.028, 0.03, 0.06, 0.12, 0.13); spoke(a, L, 0.028, 0.03, 0.06, 0.12, -0.13); }
  else if (style === 'turbine') for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2; const g = new THREE.BoxGeometry(0.02, L, 0.045); g.translate(0, 0.06 + L / 2, 0); g.applyMatrix4(new THREE.Matrix4().makeRotationY(side * 0.5)); g.applyMatrix4(new THREE.Matrix4().makeRotationX(a)); g.translate(face - side * 0.02, 0, 0); G.rim.push(g); }
  else if (style === 'six') for (let k = 0; k < 6; k++) spoke(k / 6 * Math.PI * 2, L, 0.06, 0.032, 0.06, 0.08);
  else if (style === 'center') { for (let k = 0; k < 10; k++) spoke(k / 10 * Math.PI * 2, L, 0.03, 0.03, 0.07, 0.14); G.rim.push(cyl(0.05, 0.05, 0.06, 6, face + side * 0.01, 0, 0, 0, 0, Math.PI / 2)); }
  else for (let k = 0; k < 5; k++) spoke(k / 5 * Math.PI * 2, L, 0.075, 0.034, 0.06, 0.1); // 'five'
  // lip, hub, lug nuts, centre cap
  if (lo) { G.rim.push(cyl(0.075, 0.085, 0.05, 8, face - side * 0.01, 0, 0, 0, 0, Math.PI / 2)); G.dark.push(cyl(0.032, 0.032, 0.02, 6, face + side * 0.02, 0, 0, 0, 0, Math.PI / 2)); return G; }
  G.rim.push(xf(new THREE.TorusGeometry(rr * 0.965, 0.014, light ? 4 : 6, light ? 24 : 40), face, 0, 0, 0, Math.PI / 2, 0));   // lip
  G.rim.push(cyl(0.075, 0.085, 0.05, 16, face - side * 0.01, 0, 0, 0, 0, Math.PI / 2));
  for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; G.dark.push(cyl(0.011, 0.011, 0.03, 6, face + side * 0.015, Math.sin(a) * 0.05, Math.cos(a) * 0.05, 0, 0, Math.PI / 2)); }
  G.dark.push(cyl(0.032, 0.032, 0.02, 14, face + side * 0.02, 0, 0, 0, 0, Math.PI / 2));
  return G;
}

// Merge every mesh tagged `bake` under `root` into one mesh per (part, material) to cut draw calls.
function bake(root) {
  const groups = new Map(), kill = [];
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  root.traverse(o => {
    if (!o.isMesh || !o.userData.bake) return;
    const key = (o.userData.part || 'body') + '|' + o.material.uuid;
    if (!groups.has(key)) groups.set(key, { mat: o.material, part: o.userData.part || 'body', geos: [], shadow: false });
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    // vertex-coloured materials (paint, accent) need a colour attribute, or WebGL reads black: parts in paint stay painted
    if (o.material.vertexColors) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const e = groups.get(key); e.geos.push(g); e.shadow = e.shadow || o.castShadow; kill.push(o);
  });
  for (const o of kill) { o.parent.remove(o); o.geometry.dispose(); }
  const out = [];
  for (const e of groups.values()) { const m = new THREE.Mesh(mergeGeometries(e.geos), e.mat); m.castShadow = e.shadow; m.userData.part = e.part; root.add(m); out.push(m); }
  return out;
}

// ---------------- the car ----------------
// opts: paint, rims, tint, caliper, underglow, finish  |  build: { inspect, lod: 'high'|'mid' }
export function buildCar(def, opts = {}, build = {}) {
  if (def.glb && !build.lite && build.lod !== 'mid' && glbLoaded(def.glb)) return buildGLBCar(def, opts, build);
  const lite = !!build.lite, traffic = !!build.traffic, lo = build.traffic === 'lo', IM = m => traffic ? null : lite ? mats().black : m;
  const S = mats(), st = { ...(def.st || {}), ...(opts.rimStyle ? { rims: opts.rimStyle } : {}), ...(opts.wing !== undefined ? { wing: opts.wing === 'none' ? null : opts.wing } : {}) }, ex = st.extras || [], inspect = !!build.inspect, mid = build.lod === 'mid';
  const D = makeDesign(def, mid || traffic ? 1 : 2), s = def.s, c = s.cab, { zF, zR, top, bot, hw, W, hw0 } = D;
  const sporty = def.group === 'super' || (st.rear === 'louvre');
  const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
  const paint = new THREE.MeshPhysicalMaterial({ color: opts.paint || def.paint, metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.25, vertexColors: true });
  const accent = new THREE.MeshPhysicalMaterial({ color: def.police ? 0xf2f2f2 : (def.accent || (ex.includes('stripes') ? '#f4f4f4' : '#111')), metalness: 0.4, roughness: 0.3, clearcoat: 1, vertexColors: true });
  const lower = (sporty || def.group === 'muscle') ? S.carbon : S.black;
  const roofMat = st.roof === 'black' ? S.gloss : (def.police ? accent : paint);
  const head = new THREE.MeshStandardMaterial({ color: st.headColor ? new THREE.Color(st.headColor).lerp(new THREE.Color(0xffffff), 0.5) : 0xdddddd, emissive: st.headColor || 0xf4f8ff, emissiveIntensity: 1.5 });
  const glowLine = st.glow ? new THREE.MeshBasicMaterial({ color: new THREE.Color(st.glow).multiplyScalar(2.2) }) : null;   // neon accent lines (always lit)
  const tail = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1428, emissiveIntensity: 1.6, emissiveMap: ledSeg() });   // fine LED segments
  const rev = new THREE.MeshStandardMaterial({ color: 0x777777, emissive: 0xffffff, emissiveIntensity: 0 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0c131c, metalness: 0.2, roughness: 0.02, transparent: true, opacity: opts.tint != null ? opts.tint : 0.8, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2.2, depthWrite: false });
  const rimMat = new THREE.MeshStandardMaterial({ color: opts.rims || st.rimColor || '#b8bec8', metalness: 0.85, roughness: 0.24 });
  const calMat = new THREE.MeshStandardMaterial({ color: opts.caliper || st.caliper || '#c8102e', roughness: 0.32, metalness: 0.3 });
  const ledColor = new THREE.Color(st.ambient || (def.group === 'super' ? '#ff3050' : def.group === 'jdm' ? '#3ad1ff' : '#b06bff'));
  const ambientLed = new THREE.MeshBasicMaterial({ color: ledColor.clone().multiplyScalar(1.6) });
  let part = 'body';
  const parts = new Map(); // name -> Group (inspect)
  const holder = name => { if (!inspect) return body; if (!parts.has(name)) { const g = new THREE.Group(); g.userData.part = name; body.add(g); parts.set(name, g); } return parts.get(name); };
  const add = (geo, mat, { shadow = false, bakeIt = true, p = part, parent = null } = {}) => { if (!mat) { geo.dispose(); return new THREE.Mesh(); } const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.userData.bake = bakeIt; m.userData.part = p; (parent || holder(p)).add(m); return m; };

  // ---- body shell ----
  const lowB = ex.includes('cladding') ? 4.1 : sporty ? 2.1 : 1.3, doorSeamB = [1.6, 8.05];
  const stationSeams = [{ z: D.bumperF, b0: 2.4, b1: 8.5 }, { z: D.bumperR, b0: 2.4, b1: 8.5 }, { z: D.doorF, b0: doorSeamB[0], b1: doorSeamB[1] }, { z: D.doorR, b0: doorSeamB[0], b1: doorSeamB[1] }];
  if (D.doorM) stationSeams.push({ z: D.doorM, b0: doorSeamB[0], b1: doorSeamB[1] });
  const rowSeams = [{ b: 8.5, z0: c.f + 0.03, z1: D.bumperF }];
  if (c.r - D.bumperR > 0.3) rowSeams.push({ b: 8.5, z0: D.bumperR, z1: c.r - 0.03 });
  const accentFn = (zm, bm) => {
    if (def.police) return bm > 2.4 && bm < 6 && zm < D.doorF + 0.05 && zm > (D.doorM ? D.doorR : D.doorR) - 0.05;
    if (ex.includes('stripes')) return bm > 10.3 && bm < 10.78;
    if (def.accent) return bm < 6 && bm >= lowB;
    return false;
  };
  const bodyPart = (zm, bm, side) => {
    if (!inspect) return 'body';
    if (zm > D.bumperF) return 'bumperF'; if (zm < D.bumperR) return 'bumperR';
    if (bm >= 8.5) return zm > c.f ? 'hood' : zm < c.r ? 'deck' : 'body';
    const sd = side > 0 ? 'L' : 'R';
    if (zm <= D.doorF && zm >= D.doorR) { if (bm < 1.6) return 'skirt' + sd; if (D.doorM) return (zm > D.doorM ? 'doorF' : 'doorB') + sd; return 'door' + sd; }
    if (bm < 1.2) return 'body';
    return (zm > D.doorF ? 'fenderF' : 'fenderR') + sd;
  };
  const bodyS = surface(D, {
    z0: zR, z1: zF, S: lo ? 22 : traffic ? 42 : mid ? 70 : 130, rowsAt: D.baseRows, nBase: 12, creases: [6], sub: lo ? 0 : mid || traffic ? 1 : 2, extras: [8.5],
    stationSeams: lo ? [] : stationSeams, rowSeams: lo ? [] : rowSeams, capGroup: [0, 0], capPart: inspect ? ['bumperR', 'bumperF'] : ['body', 'body'],
    classify: (zm, bm, side) => [bodyPart(zm, bm, side), bm < lowB ? 1 : accentFn(zm, bm) ? 2 : 0]
  });
  const bodyMats = [paint, lower, accent];
  let bodyMesh;
  if (inspect) { const pg = bodyS.parts(); for (const k in pg) { const m = new THREE.Mesh(pg[k], bodyMats); m.castShadow = true; holder(k).add(m); if (k === 'body') bodyMesh = m; } }
  else { bodyMesh = new THREE.Mesh(bodyS.geo, bodyMats); bodyMesh.castShadow = true; body.add(bodyMesh); }
  bodyMesh.name = 'paint';

  // ---- canopy ----
  const doors4 = D.doors === 4;
  const canClass = (zm, bm, side) => {
    const p = inspect ? 'canopy' : 'body';
    if (bm < 1) return [p, 2];
    if (zm > c.rf) return [p, bm > 2.55 && bm < 3.25 ? 1 : 0];
    if (traffic && c.box && c.f - c.rf > 0.6 && bm >= 1 && bm < 3 && zm < c.rf - 0.9) return [p, 1];   // cargo-van side panels
    if (c.wall && zm < c.rr - 0.02 && bm >= 1 && bm < 3.25) return [p, 1];   // a pickup cab's back corners
    if (zm >= c.rr - 0.02) {
      if (bm >= 3) return [p, 1];
      if (c.dp != null && zm < c.dp) return [p, 1];   // thick body-coloured D-pillar: side glass ends ahead of the roof's end
      if (doors4 && Math.abs(zm - D.doorM) < 0.045) return [p, 2];
      if (c.pillars && c.pillars.some(z => Math.abs(zm - z) < 0.05)) return [p, 2];   // more black pillars (between the rear door and quarter glass)
      if (c.box && (Math.abs(zm - (c.rr + 0.55)) < 0.05)) return [p, 2];
      return [p, 0];
    }
    if (traffic && !c.box && bm >= 1 && bm < 2.55 && zm < c.rr - 0.08) return [p, 1];   // body-coloured C-pillar
    if (st.rear === 'louvre') return [p, bm >= 2.9 ? 3 : zm > c.rr - 0.3 ? 0 : 1];
    if (bm > 2.55 && bm < 3.25 && zm > c.r + 0.12) return [p, 1];
    const qEnd = c.qw ?? (st.rear === 'fast' ? c.rr - 0.32 : null);   // where the rear side (quarter) glass ends; body colour behind it
    if (bm < 2.55 && qEnd != null && zm < qEnd) return [p, 1];
    return [p, 0];
  };
  const rearGlass = c.r - zR < 0.25;
  const canS = surface(D, { z0: c.r, z1: c.f, S: lo ? 12 : traffic ? 30 : mid ? 34 : 64, rowsAt: D.canRows, nBase: 7, creases: [1], sub: lo ? 0 : mid || traffic ? 1 : 2, classify: canClass, capGroup: [c.wall || (traffic && c.box && c.f - c.rf > 0.6) ? 1 : rearGlass ? 0 : 2, 2], capPart: inspect ? ['canopy', 'canopy'] : ['body', 'body'], ends: false });
  const canopy = new THREE.Mesh(canS.geo, [glass, roofMat, S.black, S.louvre]); canopy.castShadow = true; canopy.renderOrder = 2; holder(inspect ? 'canopy' : 'body').add(canopy);
  const hideInCockpit = [];
  let roofY = 0; for (let z = c.r; z <= c.f; z += 0.02) roofY = Math.max(roofY, D.ctop(z));
  const roofZ = (c.rf + c.rr) / 2;

  // ---- surface helpers (right half; mirror for the left) ----
  const sp = (z, b, side = 1) => { const [x, y] = D.pt(z, b); return V(x * side, y, z); };
  const sn = (z, b, side = 1) => {
    const p = sp(z, b), dz = z + 0.01 > zF ? -0.01 : 0.01, pz = sp(z + dz, b), pb = sp(z, b + (b + 0.03 > 11 ? -0.03 : 0.03));
    const n = new THREE.Vector3().crossVectors(pb.clone().sub(p).multiplyScalar(b + 0.03 > 11 ? -1 : 1), pz.clone().sub(p).multiplyScalar(dz > 0 ? 1 : -1)).normalize();
    if (n.lengthSq() < 0.5) n.set(1, 0, 0);
    n.x *= side; return n;
  };
  const ribbon = (path, width, mat, { off = 0.005, mirror = true, steps = 8, p = part, shadow = false } = {}) => {
    const pts = [];
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < steps; k++) { const t = k / steps; pts.push([lerp(path[i][0], path[i + 1][0], t), lerp(path[i][1], path[i + 1][1], t)]); }
    pts.push(path[path.length - 1]);
    for (const side of mirror ? [1, -1] : [1]) {
      const P = pts.map(([z, b]) => sp(z, b, side)), N = pts.map(([z, b]) => sn(z, b, side)), pos = [], nor = [], idx = [];
      for (let i = 0; i < P.length; i++) {
        const T = P[Math.min(P.length - 1, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize(), Wd = new THREE.Vector3().crossVectors(T, N[i]).normalize().multiplyScalar(width / 2);
        const q = P[i].clone().addScaledVector(N[i], off);
        pos.push(...q.clone().add(Wd).toArray(), ...q.clone().sub(Wd).toArray()); nor.push(...N[i].toArray(), ...N[i].toArray());
      }
      for (let i = 0; i < P.length - 1; i++) { const a = i * 2, b = a + 1, c2 = a + 2, d = a + 3; idx.push(a, b, c2, b, d, c2); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
      // make sure the front faces point outward
      const tn = new THREE.Vector3().crossVectors(V(pos[3] - pos[0], pos[4] - pos[1], pos[5] - pos[2]), V(pos[6] - pos[0], pos[7] - pos[1], pos[8] - pos[2]));
      if (tn.dot(N[0]) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); }
      add(g, mat, { p, shadow });
    }
  };
  const patch = (z0, z1, b0, b1, mat, { off = 0.004, mirror = true, nz = 6, nb = 4, skew = 0, p = part, uvs = 1 } = {}) => {
    for (const side of mirror ? [1, -1] : [1]) {
      const pos = [], nor = [], uv = [], idx = [];
      for (let i = 0; i <= nz; i++) for (let j = 0; j <= nb; j++) {
        const z = lerp(z0, z1, i / nz), b = lerp(b0, b1, j / nb) + skew * (i / nz), n = sn(z, b, side), q = sp(z, b, side).addScaledVector(n, off);
        pos.push(q.x, q.y, q.z); nor.push(n.x, n.y, n.z); uv.push(i / nz * uvs * (z1 - z0) * 4, j / nb * uvs * 0.6);
      }
      for (let i = 0; i < nz; i++) for (let j = 0; j < nb; j++) { const a = i * (nb + 1) + j, b = a + 1, c2 = a + nb + 1, d = c2 + 1; if (side > 0) idx.push(a, b, c2, b, d, c2); else idx.push(a, c2, b, b, c2, d); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
      add(g, mat, { p });
    }
  };
  // end caps: outline half-width at height y, and shapes placed on the cap plane (front: +z, rear: -z)
  const capRows = (end) => { const z = end > 0 ? bodyS.Z[bodyS.Z.length - 1] : bodyS.Z[0], r = D.baseRows(z), out = []; for (let p = 0; p <= 11; p += 0.1) out.push(p <= 6 ? (p === 6 ? r[6] : (() => chain(r, p, 0, 6))()) : chain(r, p, 6, 11)); return { z, out }; };
  const capF = capRows(1), capR = capRows(-1);
  const capInfo = cap => { let y0 = 1e9, y1 = -1e9; for (const [, y] of cap.out) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { y0, y1 }; };
  const capX = (cap, y) => { let best = 0; for (let i = 0; i < cap.out.length - 1; i++) { const [xa, ya] = cap.out[i], [xb, yb] = cap.out[i + 1]; if ((ya - y) * (yb - y) <= 0 && ya !== yb) best = Math.max(best, xa + (xb - xa) * (y - ya) / (yb - ya)); } return best; };
  const fI = capInfo(capF), rI = capInfo(capR);
  const onCap = (end, shape, depth, mat, { mirror = true, dz = 0, p = part, bevel = 0 } = {}) => {
    const cap = end > 0 ? capF : capR;
    for (const side of mirror ? [1, -1] : [1]) {
      const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: lo ? 5 : traffic ? 8 : 16 });
      if (side < 0) { g.scale(-1, 1, 1); const ix = g.index; if (ix) { const a = ix.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } } else { const pa = g.attributes.position; for (let i = 0; i < pa.count; i += 3) for (const at of Object.values(g.attributes)) { const n = at.itemSize; for (let k = 0; k < n; k++) { const t = at.array[(i + 1) * n + k]; at.array[(i + 1) * n + k] = at.array[(i + 2) * n + k]; at.array[(i + 2) * n + k] = t; } } } g.computeVertexNormals(); }
      if (end < 0) g.rotateY(Math.PI);
      g.translate(0, 0, cap.z + end * dz);
      add(g, mat, { p });
    }
  };
  const capPolyBelow = (cap, yCut, inset = 0.02) => { // closed outline of the cap below yCut (full width)
    const right = []; for (const [x, y] of cap.out) if (y <= yCut) right.push([Math.max(0, x - inset), y + (y < cap.out[0][1] + 0.01 ? inset : 0)]);
    right.push([Math.max(0, capX(cap, yCut) - inset), yCut]);
    const pts = [...right.map(([x, y]) => [x, y]), ...right.slice().reverse().map(([x, y]) => [-x, y])];
    return poly(pts);
  };

  // ---- front ----
  part = inspect ? 'bumperF' : 'body';
  const fH = fI.y1 - fI.y0, bluntF = s.kF >= 8, face = st.face && hasFace(st.face) && !traffic;
  // headlights (cars with a drawn fascia have theirs on it)
  if (face) { /* see the fascia below */ } else if (!bluntF) {
    const zl = zF - 0.03, hs = st.head;
    const ov = hs === 'oval' || hs === 'oval3', lensZ = hs === 'swept' ? [zF - 0.62, zl] : hs === 'oval3' ? [zF - 0.46, zl] : ov ? [zF - 0.38, zl] : [zF - 0.5, zl];
    if (hs === 'frog') {
      for (const side of [1, -1]) {
        const z = zF - 0.4, n = sn(z, 8.2, side), p = sp(z, 8.2, side), dir = n.clone().lerp(V(0, 0.1, 1), 0.65).normalize(), q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), dir);
        const grp = new THREE.Group(); grp.position.copy(p).addScaledVector(n, 0.02); grp.quaternion.copy(q);
        grp.add(new THREE.Mesh(xf(new THREE.CylinderGeometry(0.1, 0.105, 0.05, 24), 0, 0, 0, Math.PI / 2), S.lens));
        grp.add(new THREE.Mesh(xf(new THREE.TorusGeometry(0.085, 0.008, 6, 28), 0, 0, 0.027), head));
        for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + 0.6; grp.add(new THREE.Mesh(xf(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 10), Math.cos(a) * 0.04, Math.sin(a) * 0.04, 0.025, Math.PI / 2), S.led)); }
        grp.traverse(o => { if (o.isMesh) { o.userData.bake = true; o.userData.part = part; } });
        holder(part).add(grp);
      }
    } else if (hs === 'popup') {
      ribbon([[zF - 0.62, 8.2], [zF - 0.2, 8.2]], 0.006, S.black, { off: 0.003 });
      ribbon([[zF - 0.62, 7.4], [zF - 0.2, 7.4]], 0.006, S.black, { off: 0.003 });
      patch(zF - 0.14, zF - 0.04, 4.2, 5.0, head, { nz: 2, nb: 2 });
    } else {
      const b0 = ov ? 5.4 : hs === 'boomerang' ? 6.3 : 6.9, b1 = 8.15;
      patch(lensZ[0], lensZ[1], b0, b1, S.lens, { nz: 8, nb: 4, skew: hs === 'swept' ? -0.6 : 0 });
      const zb = lensZ[0] + 0.05, ze = lensZ[1] - 0.03;
      if (hs === 'y') { const m = [zF - 0.3, 7.95]; ribbon([[zb, 8.02], m, [ze, 7.92]], 0.016, head); ribbon([m, [zF - 0.18, 7.05]], 0.014, head); ribbon([m, [zF - 0.42, 7.15]], 0.014, head); }
      else if (hs === 'boomerang') ribbon([[zb, 8.02], [ze - 0.02, 7.9], [ze, 6.5]], 0.018, head);
      else if (hs === 'angular') { ribbon([[zb, 8.0], [ze, 7.85]], 0.016, head); ribbon([[ze - 0.08, 7.85], [ze - 0.02, 6.9]], 0.014, head); }
      else if (hs === 'oval3') ribbon([[zb, 7.75], [ze, 7.55]], 0.012, head);
      else ribbon([[zb, hs === 'oval' ? 7.2 : 8.0], [ze, hs === 'oval' ? 7.0 : 7.9]], 0.016, head);
      // projector / LED cells
      const cells = hs === 'quad' ? 4 : hs === 'oval' ? 2 : 3;
      for (const side of [1, -1]) for (let k = 0; k < cells; k++) {
        const z = lerp(lensZ[0] + 0.1, lensZ[1] - 0.08, (k + 0.5) / cells), b = ov ? (hs === 'oval3' ? 6.55 - k * 0.18 : 6.4) : (b0 + b1) / 2 - 0.1, n = sn(z, b, side), p = sp(z, b, side).addScaledVector(n, 0.006);
        const r = hs === 'quad' ? 0.028 : hs === 'oval3' ? 0.034 : 0.022;
        if (hs === 'oval3') { const bz = add(new THREE.CylinderGeometry(r + 0.012, r + 0.012, 0.008, 18), S.chrome); bz.position.copy(p).addScaledVector(n, -0.002); bz.quaternion.setFromUnitVectors(V(0, 1, 0), n); }
        const m = add(new THREE.CylinderGeometry(r, r, 0.012, hs === 'oval3' ? 18 : 14), ov || hs === 'quad' ? head : S.led);
        m.position.copy(p); m.quaternion.setFromUnitVectors(V(0, 1, 0), n);
      }
    }
    if (ex.includes('lightbar')) ribbon([[zF - 0.06, 7.95], [zF - 0.06, 11.0]], 0.014, head);
  } else {
    const yH = fI.y0 + fH * 0.66, cx = capX(capF, yH), hs = st.head, z = 0.012;
    if (hs === 'round') { const x = cx - 0.17; onCap(1, circ(x, yH, 0.115), 0.02, S.chrome); onCap(1, circ(x, yH, 0.1), 0.03, S.lens); onCap(1, (() => { const sh = circ(x, yH, 0.092); sh.holes.push(circ(x, yH, 0.082)); return sh; })(), 0.04, head); onCap(1, circ(x, yH, 0.035), 0.04, S.led); onCap(1, rrect(x, yH + 0.16, 0.12, 0.035, 0.012), 0.02, S.amber); }
    else if (hs === 'halo4') { for (const x of [cx - 0.14, cx - 0.33]) { onCap(1, circ(x, yH, 0.075), 0.015, S.lens); onCap(1, (() => { const sh = circ(x, yH, 0.07); sh.holes.push(circ(x, yH, 0.058)); return sh; })(), 0.025, head); onCap(1, circ(x, yH, 0.025), 0.025, S.led); } }
    else if (hs === 'twin') { const x = cx - 0.28; onCap(1, rrect(x, yH, 0.42, 0.14, 0.03), 0.02, S.lens); for (const dx of [-0.1, 0.08]) { onCap(1, circ(x + dx, yH, 0.042), 0.03, S.chrome); onCap(1, circ(x + dx, yH, 0.03), 0.035, S.led); } onCap(1, rrect(x + 0.16, yH - 0.045, 0.08, 0.025, 0.008), 0.03, S.amber); }
    else if (hs === 'fang') { const x = cx - 0.27; onCap(1, poly([[x - 0.22, yH + 0.02], [x + 0.2, yH + 0.07], [x + 0.22, yH - 0.03], [x - 0.18, yH - 0.06]]), 0.02, S.lens); onCap(1, poly([[x - 0.2, yH + 0.012], [x + 0.19, yH + 0.055], [x + 0.19, yH + 0.04], [x - 0.2, yH - 0.004]]), 0.03, head); for (let k = 0; k < 3; k++) onCap(1, rrect(x - 0.1 + k * 0.08, yH - 0.03, 0.012, 0.03, 0.004), 0.03, head); }
    else { const x = cx - 0.27; onCap(1, rrect(x, yH, 0.44, 0.085, 0.02), 0.02, S.lens); onCap(1, rrect(x, yH + 0.02, 0.38, 0.016, 0.006), 0.03, head); for (const dx of [-0.08, 0.06]) onCap(1, circ(x + dx, yH - 0.012, 0.022), 0.03, S.led); }
    void z;
  }
  // grille / intakes / splitter
  {
    const gs = face ? 'none' : st.grille, cx0 = capX(capF, fI.y0 + fH * 0.45), yG = fI.y0 + fH * (bluntF ? 0.42 : 0.4);
    if (gs === 'full') { const w = Math.max(0.3, capX(capF, yG + 0.05) - 0.04); onCap(1, rrect(0, yG + 0.09, w * 2, fH * 0.36, 0.03), 0.01, S.chrome, { mirror: false }); onCap(1, rrect(0, yG + 0.09, w * 2 - 0.04, fH * 0.32, 0.025), 0.015, S.mesh, { mirror: false }); }
    else if (gs === 'slats') { const w = Math.min(0.42, cx0 - 0.32); onCap(1, rrect(0, yG + 0.08, w * 2, fH * 0.34, 0.02), 0.015, S.black, { mirror: false }); for (let k = -4; k <= 4; k++) onCap(1, rrect(k * w / 4.6, yG + 0.08, 0.018, fH * 0.3, 0.006), 0.025, S.chrome, { mirror: false }); }
    else if (gs === 'big' || gs === 'horseshoe') {
      const w = Math.min(cx0 * 0.78, 0.46), h = fH * 0.5;
      if (gs === 'horseshoe') { const sh = new THREE.Shape(); sh.moveTo(-w * 0.7, yG + h * 0.55); sh.quadraticCurveTo(-w * 0.85, yG - h * 0.5, 0, yG - h * 0.55); sh.quadraticCurveTo(w * 0.85, yG - h * 0.5, w * 0.7, yG + h * 0.55); sh.closePath(); onCap(1, sh, 0.012, S.chrome, { mirror: false }); const s2 = new THREE.Shape(); s2.moveTo(-w * 0.62, yG + h * 0.5); s2.quadraticCurveTo(-w * 0.76, yG - h * 0.42, 0, yG - h * 0.47); s2.quadraticCurveTo(w * 0.76, yG - h * 0.42, w * 0.62, yG + h * 0.5); s2.closePath(); onCap(1, s2, 0.018, S.mesh, { mirror: false }); }
      else { onCap(1, poly([[-w, yG + h * 0.5], [w, yG + h * 0.5], [w * 0.86, yG - h * 0.5], [-w * 0.86, yG - h * 0.5]]), 0.012, S.darkChrome, { mirror: false }); onCap(1, poly([[-w + 0.03, yG + h * 0.45], [w - 0.03, yG + h * 0.45], [w * 0.86 - 0.03, yG - h * 0.45], [-w * 0.86 + 0.03, yG - h * 0.45]]), 0.018, S.mesh, { mirror: false }); }
    } else if (gs === 'hex') {
      // slim hexagonal upper grille + a huge trapezoid lower mouth, framed in gloss black
      const w = Math.min(cx0 * 0.95, 0.55), yU = fI.y0 + fH * 0.62, hU = fH * 0.2, yL = fI.y0 + fH * 0.25, hL = fH * 0.38;
      const hex = (cx, cy, hw2, hh, k) => poly([[-hw2 * k, cy + hh / 2], [hw2 * k, cy + hh / 2], [hw2, cy], [hw2 * k, cy - hh / 2], [-hw2 * k, cy - hh / 2], [-hw2, cy]].map(([x, y]) => [x + cx, y]));
      onCap(1, hex(0, yU, w * 0.62, hU, 0.82), 0.012, S.gloss, { mirror: false }); onCap(1, hex(0, yU, w * 0.62 - 0.025, hU - 0.025, 0.8), 0.018, S.mesh, { mirror: false });
      onCap(1, poly([[-w, yL + hL / 2], [w, yL + hL / 2], [w * 0.8, yL - hL / 2], [-w * 0.8, yL - hL / 2]]), 0.012, S.gloss, { mirror: false });
      onCap(1, poly([[-w + 0.03, yL + hL / 2 - 0.025], [w - 0.03, yL + hL / 2 - 0.025], [w * 0.8 - 0.03, yL - hL / 2 + 0.025], [-w * 0.8 + 0.03, yL - hL / 2 + 0.025]]), 0.018, S.mesh, { mirror: false });
      onCap(1, rrect(0, yL - hL * 0.12, w * 1.5, 0.025, 0.01), 0.022, paint, { mirror: false });   // body-colour blade across the mouth
    } else if (gs === 'arch') {
      // tall arch grille with a neon outline (rounded top, straight sides)
      const w = Math.min(cx0 * 0.8, 0.2), y0 = fI.y0 + fH * 0.16, y1 = fI.y0 + fH * 0.84;
      const arch = (ww, yb, yt) => { const sh = new THREE.Shape(); sh.moveTo(-ww, yb); sh.lineTo(-ww, yt - ww); sh.absarc(0, yt - ww, ww, Math.PI, 0, true); sh.lineTo(ww, yb); sh.closePath(); return sh; };
      onCap(1, arch(w, y0, y1), 0.014, glowLine || S.chrome, { mirror: false });
      onCap(1, arch(w - 0.02, y0 + 0.02, y1 - 0.02), 0.02, S.mesh, { mirror: false });
    } else if (gs === 'split' || gs === 'small') { const w = Math.min(cx0 * 0.7, 0.4); onCap(1, rrect(0, yG + fH * 0.16, w * 2, fH * 0.14, 0.02), 0.015, S.mesh, { mirror: false }); if (gs === 'split') onCap(1, rrect(0, yG - fH * 0.08, w * 2.2, fH * 0.2, 0.02), 0.015, S.mesh, { mirror: false }); }
    else if (gs === 'mesh') { const w = Math.min(cx0 * 0.85, 0.5); onCap(1, rrect(0, fI.y0 + fH * 0.32, w * 2, fH * 0.34, 0.03), 0.012, S.mesh, { mirror: false }); }
    // lower intake for blunt fronts, side intakes for sculpted fronts
    if (bluntF && !face) { const w = capX(capF, fI.y0 + 0.08) - 0.12; onCap(1, rrect(0, fI.y0 + fH * 0.16, w * 1.7, fH * 0.15, 0.02), 0.012, S.mesh, { mirror: false }); }
    else if (gs !== 'none') patch(zF - 0.32, zF - 0.035, 2.6, 5.4, S.mesh, { nz: 6, nb: 5, skew: -0.4 });
    if (gs === 'hex' && !bluntF) { ribbon([[zF - 0.3, 4.7], [zF - 0.18, 3.95], [zF - 0.06, 4.55]], 0.03, paint, { off: 0.008 }); ribbon([[zF - 0.18, 3.95], [zF - 0.2, 2.75]], 0.03, paint, { off: 0.008 }); }
    if (ex.includes('fogs') && !bluntF && !face) for (const side of [1, -1]) {   // round fog lamps low in the bumper corners
      const z = zF - 0.2, b = 3.3, n = sn(z, b, side), p = sp(z, b, side).addScaledVector(n, 0.008);
      const bz = add(new THREE.CylinderGeometry(0.05, 0.05, 0.01, 20), S.chrome); bz.position.copy(p); bz.quaternion.setFromUnitVectors(V(0, 1, 0), n);
      const m = add(new THREE.CylinderGeometry(0.04, 0.04, 0.016, 20), head); m.position.copy(p).addScaledVector(n, 0.002); m.quaternion.setFromUnitVectors(V(0, 1, 0), n);
    }
    if (face) {   // drawn fascia projected onto the nose (carFaces.js): lamps, grilles, intakes
      const FH = 1.3, t = faceTextures(st.face, W, FH);
      add(faceGeometry(bodyS.geo, zF - 0.75, W, FH), new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emissiveMap, emissive: 0xffffff, emissiveIntensity: 1.8, alphaTest: 0.5, roughness: 0.38, metalness: 0.25, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    }
    if (sporty || def.group === 'muscle') { const w = hw(zF - 0.15) * 1.86; add(boxAt(w, 0.022, 0.28, 0, bot(zF - 0.15) - 0.01, zF - 0.13), S.carbon, { shadow: true }); }
    if (ex.includes('pushbar')) { add(boxAt(0.9, 0.06, 0.06, 0, fI.y0 + 0.25, zF + 0.12), S.black); add(boxAt(0.9, 0.06, 0.06, 0, fI.y0 + 0.5, zF + 0.12), S.black); for (const x of [-0.35, 0.35]) add(boxAt(0.06, 0.4, 0.2, x, fI.y0 + 0.37, zF + 0.06), S.black); }
  }

  // ---- rear ----
  part = inspect ? 'bumperR' : 'body';
  const rH = rI.y1 - rI.y0, yT = rI.y0 + rH * (sporty ? 0.76 : 0.7), cxT = capX(capR, yT);
  if (st.rear === 'louvre' || sporty) onCap(-1, capPolyBelow(capR, yT - 0.05), 0.008, S.mesh, { mirror: false });
  else onCap(-1, rrect(0, rI.y0 + 0.08, capX(capR, rI.y0 + 0.08) * 1.8, 0.14, 0.03), 0.01, S.black, { mirror: false });
  // signature rear (every car): gloss-black light-bar housing with a full-width LED bar; each model keeps its own lamp graphic on top
  if (!def.police) {
    const bw = Math.max(0.4, capX(capR, yT) * 2 - 0.02);
    onCap(-1, rrect(0, yT, bw, 0.17, 0.04), 0.01, S.gloss, { mirror: false });
    onCap(-1, rrect(0, yT, bw - 0.1, 0.034, 0.012), 0.016, tail, { mirror: false });
  }
  const ts = st.tail;
  const T = (shape, d = 0.018) => onCap(-1, shape, d, tail);
  if (ts === 'y') { const x = cxT - 0.2; T(poly([[x - 0.16, yT + 0.02], [x + 0.17, yT + 0.02], [x + 0.17, yT - 0.005], [x - 0.16, yT - 0.005]])); T(poly([[x - 0.01, yT], [x + 0.02, yT], [x + 0.13, yT - 0.12], [x + 0.1, yT - 0.12]])); T(poly([[x - 0.02, yT], [x + 0.01, yT], [x - 0.11, yT - 0.12], [x - 0.14, yT - 0.12]])); }
  else if (ts === 'bar' || ts === 'fullwidth') { T(rrect(0, yT, cxT * 2 - 0.06, ts === 'fullwidth' ? 0.1 : 0.04, 0.02), 0.015); if (ts === 'fullwidth') onCap(-1, rrect(0, yT, cxT * 2 - 0.12, 0.06, 0.015), 0.02, S.lens, { mirror: false }); }
  else if (ts === 'twinbar') { const x = cxT - 0.22; T(rrect(x, yT + 0.03, 0.34, 0.022, 0.01)); T(rrect(x, yT - 0.02, 0.34, 0.022, 0.01)); }
  else if (ts === 'slimC' || ts === 'slimbar') { const x = cxT - 0.24; T(rrect(x, yT, 0.4, 0.03, 0.012)); if (ts === 'slimC') T(rrect(x + 0.18, yT - 0.05, 0.03, 0.12, 0.01)); else onCap(-1, rrect(0, yT, cxT * 2 - 0.5, 0.05, 0.01), 0.012, S.lens, { mirror: false }); }
  else if (ts === 'round4') { for (const dx of [0.14, 0.36]) { const x = cxT - dx; onCap(-1, circ(x, yT, 0.085), 0.012, S.chrome); T(circ(x, yT, 0.075), 0.02); onCap(-1, (() => { const sh = circ(x, yT, 0.05); sh.holes.push(circ(x, yT, 0.03)); return sh; })(), 0.025, S.led); } }
  else if (ts === 'roundbar' || ts === 'ovalbar') { const x = cxT - 0.2; T(ts === 'roundbar' ? circ(x, yT, 0.08) : rrect(x, yT, 0.3, 0.1, 0.05), 0.02); onCap(-1, rrect(0, yT, cxT * 2 - 0.5, 0.06, 0.02), 0.015, tail, { mirror: false }); }
  else if (ts === 'rings') { // big round lamps: chrome bezel, red lens, dark ring, inner LED ring, clear reverse centre
    for (const dx of [0.2]) { const x = cxT - dx;
      onCap(-1, circ(x, yT, 0.11), 0.012, S.chrome); T(circ(x, yT, 0.1), 0.02);
      onCap(-1, (() => { const sh = circ(x, yT, 0.066); sh.holes.push(circ(x, yT, 0.05)); return sh; })(), 0.024, S.gloss);
      onCap(-1, (() => { const sh = circ(x, yT, 0.046); sh.holes.push(circ(x, yT, 0.03)); return sh; })(), 0.026, tail);
      onCap(-1, circ(x, yT, 0.026), 0.026, rev); }
  }
  else if (ts === 'tri') { for (let k = 0; k < 3; k++) T(rrect(cxT - 0.12 - k * 0.075, yT - 0.01, 0.045, 0.16, 0.012), 0.02); }
  else if (ts === 'quadsq') { for (const dx of [0.12, 0.3]) T(poly([[cxT - dx - 0.07, yT + 0.05], [cxT - dx + 0.08, yT + 0.06], [cxT - dx + 0.07, yT - 0.05], [cxT - dx - 0.08, yT - 0.04]]), 0.02); }
  else { const x = cxT - 0.16; T(rrect(x, yT - 0.03, 0.24, c.box ? 0.3 : 0.16, 0.03), 0.02); onCap(-1, rrect(x, yT - 0.12, 0.2, 0.04, 0.01), 0.025, rev); }
  if (ts !== 'square') for (const side of [1, -1]) onCap(-1, rrect(side * cxT * 0.62, rI.y0 + 0.13, 0.12, 0.035, 0.01), 0.02, rev, { mirror: false });
  // plate, badge
  const plateY = sporty ? rI.y0 + rH * 0.42 : rI.y0 + rH * 0.45;
  { const g = new THREE.PlaneGeometry(0.52, 0.13); g.rotateY(Math.PI); g.translate(0, plateY, capR.z - 0.022); add(g, S.plate); onCap(-1, rrect(0, plateY, 0.56, 0.16, 0.012), 0.012, S.black, { mirror: false }); }
  if (!def.police && !traffic) { // chrome model lettering set into the gloss band, above the LED bar (clear of the plate on every body)
    const word = (def.name || '').split(' ')[0].toUpperCase();
    const g = new THREE.PlaneGeometry(0.32, 0.045); g.rotateY(Math.PI); g.translate(0, yT + 0.062, capR.z - 0.026); add(g, badgeMat(word));
  }
  // diffuser + exhausts
  const dY = rI.y0 - 0.04;
  if (sporty || def.group === 'muscle' || def.group === 'jdm') { add(boxAt(capX(capR, rI.y0 + 0.06) * 1.7, 0.1, 0.45, 0, dY, zR + 0.22), S.carbon, { shadow: true }); for (let i = -3; i <= 3; i++) add(boxAt(0.014, 0.14, 0.42, i * 0.17, dY - 0.03, zR + 0.2), S.carbon); }
  const exhausts = [], es = st.exhaust || 'twin';
  if (!def.ev && es !== 'none') {
    const r = es === 'hex' ? 0.085 : es === 'quadC' || es === 'quad' ? 0.052 : 0.06, xs = { hex: [0], quadC: [-0.27, -0.09, 0.09, 0.27], twinC: [-0.11, 0.11], twin: [-0.55, 0.55], quad: [-0.62, -0.46, 0.46, 0.62], single: [-0.5], side: [] }[es] || [-0.5, 0.5];
    const ey = es === 'hex' ? Math.min(yT - 0.16, plateY - 0.08 - r - 0.012) : rI.y0 + 0.02; // centre exhaust sits under the name plate, never over it
    for (const x0 of xs) {
      const x = x0 * Math.min(1, cxT / 0.8), seg = es === 'hex' ? 6 : 20;
      add(cyl(r, r * 0.95, 0.24, seg, x, ey, zR + 0.06, Math.PI / 2, 0, 0), S.chrome);
      add(xf(new THREE.CircleGeometry(r * 0.8, seg), x, ey, zR - 0.061, 0, Math.PI, 0), S.black);
      exhausts.push(V(x, ey, zR - 0.08));
    }
    if (es === 'side') for (const side of [1, -1]) { const x = side * (hw(def.axR + 0.7) + 0.03); add(cyl(0.05, 0.05, 0.5, 14, x, bot(def.axR + 0.7) + 0.05, def.axR + 0.75, Math.PI / 2, 0, 0), S.chrome); exhausts.push(V(x, bot(def.axR + 0.7) + 0.05, def.axR + 0.48)); }
  }
  if (!def.police && !def.ev && ['twin', 'quad', 'single', 'side'].includes(es) && (sporty || def.group === 'jdm')) { onCap(-1, rrect(0, rI.y0 + 0.12, 0.11, 0.06, 0.012), 0.016, S.gloss, { mirror: false }); onCap(-1, rrect(0, rI.y0 + 0.12, 0.08, 0.035, 0.008), 0.022, tail, { mirror: false }); }   // centre rain light
  // parking sensors in the rear bumper, shark-fin antenna at the back of the roof
  if (!lo) for (const x0 of [-0.62, -0.38, 0.38, 0.62]) { const x = x0 * Math.min(1, cxT / 0.8), y = plateY - 0.03; onCap(-1, circ(x, y, 0.022), 0.005, S.gloss, { mirror: false }); onCap(-1, circ(x, y, 0.016), 0.008, S.darkChrome, { mirror: false }); }
  if (!lo && !c.box && !def.lightbar) {
    const fz = Math.max(c.rr + 0.1, c.r + 0.25), fy = D.ctop(fz), fin = new THREE.Shape();
    fin.moveTo(0.11, 0); fin.quadraticCurveTo(0.0, 0.012, -0.07, 0.068); fin.quadraticCurveTo(-0.1, 0.078, -0.1, 0.04); fin.lineTo(-0.1, 0); fin.closePath();
    const fg = new THREE.ExtrudeGeometry(fin, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 2, curveSegments: 6 });
    fg.translate(0, 0, -0.02); fg.rotateY(-Math.PI / 2); fg.translate(0, fy - 0.006, fz); add(fg, S.gloss, { p: inspect ? 'canopy' : 'body' });
  }
  // a car drawn with its own roof line (a falling roof): the high-mount light sits on the roof at the tail, not at the roof's peak
  const ownRoof = !!(def.prof && def.prof.cab && def.prof.cab.top);
  const brakeZ = sporty ? capR.z + 0.04 : c.r + 0.12, brakeY = sporty ? yT + 0.06 : ownRoof ? D.ctop(brakeZ) - 0.01 : roofY - 0.015;
  const brake = new THREE.Mesh(boxAt(sporty ? 0.45 : 0.5, 0.03, 0.03, 0, brakeY, brakeZ), tail); brake.userData.part = inspect ? (sporty ? 'bumperR' : 'canopy') : 'body'; holder(brake.userData.part).add(brake);

  // ---- side details ----
  part = 'body';
  // mirrors at the A-pillar base
  for (const side of [1, -1]) {
    const z = c.f - 0.22, cr = D.canRows(z), x = side * (cr[0][0] + 0.17), y = cr[0][1] + 0.12;
    const pp = inspect ? (side > 0 ? 'doorL' : 'doorR') : 'body', pf = inspect && D.doorM ? (side > 0 ? 'doorFL' : 'doorFR') : pp;
    add(xf(lo ? new THREE.SphereGeometry(1, 7, 5) : new THREE.SphereGeometry(1, 14, 10), x, y, z, 0, 0, 0, 0.12, 0.055, 0.075), paint, { p: pf, shadow: true });
    add(boxAt(0.2, 0.018, 0.035, x - side * 0.1, y - 0.03, z, 0, 0, side * 0.35), S.black, { p: pf });
    add(xf(new THREE.CircleGeometry(1, 14), x + side * 0.0, y, z - 0.072, 0, Math.PI, 0, 0.1, 0.045, 1), S.chrome, { p: pf });
  }
  // door handles
  if (!sporty) for (const side of [1, -1]) for (const dz of D.doorM ? [D.doorM + 0.22, D.doorR + 0.2] : [D.doorR + 0.22]) { const b = 6.3, n = sn(dz, b, side), p0 = sp(dz, b, side).addScaledVector(n, 0.012); const m = add(boxAt(0.16, 0.028, 0.03, 0, 0, 0), S.chrome, { p: inspect ? (side > 0 ? (D.doorM ? (dz > D.doorM ? 'doorFL' : 'doorBL') : 'doorL') : (D.doorM ? (dz > D.doorM ? 'doorFR' : 'doorBR') : 'doorR')) : 'body' }); m.position.copy(p0); m.rotation.y = Math.PI / 2; }
  else for (const side of [1, -1]) { const z = D.doorR + 0.15; ribbon([[z, 6.15], [z + 0.12, 6.2]], 0.02, S.black, { mirror: false, p: inspect ? (side > 0 ? 'doorL' : 'doorR') : 'body' }); void side; }
  // side intakes inside the scallop, C-line, vents
  if (s.scallop) { const [, z0, z1] = s.scallop; patch(z0 + (z1 - z0) * 0.25, z1 - (z1 - z0) * 0.1, 3.4, 5.4, S.mesh, { nz: 6, nb: 4, p: inspect ? 'fenderRL' : 'body', mirror: false }); patch(z0 + (z1 - z0) * 0.25, z1 - (z1 - z0) * 0.1, 3.4, 5.4, S.mesh, { nz: 6, nb: 4, p: inspect ? 'fenderRR' : 'body', mirror: true, off: 0.004 }); }
  if (ex.includes('cline')) { const za = D.doorF + 0.1, zb = def.axR + 0.55; ribbon([[za, 7.6], [lerp(za, zb, 0.6), 7.7], [zb, 7.2], [zb - 0.12, 5.0], [zb + 0.05, 3.0], [zb + 0.25, 2.4]], glowLine ? 0.026 : 0.035, glowLine || S.chrome); }
  if (ex.includes('vents')) { part = inspect ? 'hood' : 'body'; for (const k of [0, 1]) ribbon([[c.f + 0.25 + k * 0.08, 9.4], [c.f + 0.25 + k * 0.08, 10.3]], 0.035, S.black, { off: 0.003 }); }
  if (ex.includes('nostrils')) { part = inspect ? 'hood' : 'body'; patch(zF - 0.5, zF - 0.3, 9.4, 10.4, S.mesh, { nz: 3, nb: 3 }); }
  if (ex.includes('scoop')) { part = inspect ? 'hood' : 'body'; const z = (c.f + D.bumperF) / 2, y = top(z); add(xf(new THREE.BoxGeometry(0.62, 0.1, 0.8), 0, y + 0.03, z, 0.06), S.black, { shadow: true }); add(boxAt(0.5, 0.06, 0.02, 0, y + 0.05, z + 0.41), S.mesh); }
  if (ex.includes('roofscoop')) { part = inspect ? 'deck' : 'body'; add(xf(new THREE.BoxGeometry(0.34, 0.08, 0.7), 0, top(c.r - 0.2) + 0.03, c.r - 0.25, -0.05), S.black); }
  part = 'body';

  // ---- aero ----
  const wingPart = inspect ? 'deck' : 'body';
  if (st.wing === 'low' || st.wing === 'duck') {
    const z = capR.z + 0.12, y = top(z), w = capX(capR, y - 0.02) * 2 + 0.06;
    if (st.wing === 'duck') add(xf(new THREE.BoxGeometry(w, 0.05, 0.3), 0, y + 0.03, z + 0.02, -0.22), paint, { p: wingPart, shadow: true });
    else add(xf(new THREE.BoxGeometry(w, 0.025, 0.22), 0, y + 0.02, z, -0.15), S.carbon, { p: wingPart, shadow: true });
  } else if (st.wing === 'high' || st.wing === 'gt' || st.wing === 'trunk' || st.wing === 'hoop' || st.wing === 'bighoop') {
    const gt = st.wing === 'gt', big = st.wing === 'bighoop', hoop = st.wing === 'hoop' || big, wz = capR.z + (gt ? 0.18 : 0.26), baseY = top(wz + 0.05), wy = baseY + (gt ? 0.36 : st.wing === 'trunk' ? 0.18 : big ? 0.3 : hoop ? 0.12 : 0.26), ww = Math.min(W - 0.06, capX(capR, yT) * 2 + (gt ? 0.3 : big ? 0.2 : 0.12));
    const foil = new THREE.Shape(); foil.moveTo(-0.2, 0); foil.quadraticCurveTo(-0.05, 0.07, 0.22, 0.015); foil.lineTo(0.22, -0.006); foil.quadraticCurveTo(0, 0.004, -0.2, 0);
    const fg = new THREE.ExtrudeGeometry(foil, { depth: ww, bevelEnabled: false, curveSegments: 10 }); fg.translate(0, 0, -ww / 2); fg.rotateY(Math.PI / 2); fg.scale(1, 1, gt ? 1.35 : 1);
    if (big) fg.scale(1.15, 1.2, 1);
    add(xf(fg, 0, wy, wz, 0.1), hoop ? paint : S.carbon, { p: wingPart, shadow: true });
    for (const sx of [-1, 1]) {
      add(boxAt(0.018, gt ? 0.2 : 0.12, gt ? 0.55 : 0.4, sx * ww / 2, wy - 0.02, wz), S.carbon, { p: wingPart });
      if (hoop) add(xf(new THREE.BoxGeometry(0.05, wy - baseY + 0.04, big ? 0.22 : 0.16), sx * (ww / 2 - 0.08), (wy + baseY) / 2, wz + 0.02, big ? 0.12 : 0), paint, { p: wingPart });
      else if (gt) add(tube([V(sx * 0.32, baseY - 0.02, wz - 0.2), V(sx * 0.32, wy + 0.05, wz - 0.15), V(sx * 0.32, wy + 0.04, wz)], 0.022, 12, 6), S.carbon, { p: wingPart });
      else add(xf(new THREE.BoxGeometry(0.03, wy - baseY + 0.06, 0.09), sx * (ww / 2 - 0.25), (wy + baseY) / 2, wz + 0.02, 0.2), S.carbon, { p: wingPart });
    }
  } else if (st.wing === 'roof') {
    const z = c.r + 0.12, y = D.ctop(c.r + 0.15), w = D.canRows(c.r + 0.2)[3][0] * 2 + 0.06;
    add(xf(new THREE.BoxGeometry(w, 0.03, 0.26), 0, y + 0.02, z, 0.12), roofMat === S.gloss ? S.gloss : S.carbon, { p: inspect ? 'canopy' : 'body' });
  }
  if (ex.includes('rails')) for (const sx of [-1, 1]) add(boxAt(0.05, 0.05, (c.rf - c.rr) * 1.05, sx * D.canRows(roofZ)[3][0] * 0.8, roofY + 0.04, roofZ), S.black, { p: inspect ? 'canopy' : 'body' });
  if (ex.includes('spare')) { const y = (rI.y0 + rI.y1) / 2 + 0.05; add(cyl(0.38, 0.38, 0.24, 28, 0, y, zR - 0.13, Math.PI / 2), S.tire, { p: inspect ? 'bumperR' : 'body', shadow: true }); add(cyl(0.3, 0.3, 0.26, 28, 0, y, zR - 0.13, Math.PI / 2), paint, { p: inspect ? 'bumperR' : 'body' }); add(xf(new THREE.CircleGeometry(0.1, 20), 0, y, zR - 0.262, 0, Math.PI, 0), S.chrome, { p: inspect ? 'bumperR' : 'body' }); }
  if (ex.includes('bars')) for (const side of [1, -1]) add(boxAt(0.08, 0.04, D.doorF - D.doorR, side * (hw((D.doorF + D.doorR) / 2) + 0.05), bot(0) + 0.05, (D.doorF + D.doorR) / 2), S.darkChrome, { p: inspect ? (side > 0 ? 'skirtL' : 'skirtR') : 'body' });
  let lightbar = null;
  if (def.lightbar) {
    const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff1020).multiplyScalar(3) }), blue = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x1050ff).multiplyScalar(3) });
    const lp = inspect ? 'canopy' : 'body';
    add(boxAt(1.3, 0.07, 0.3, 0, roofY + 0.04, roofZ), S.black, { p: lp, shadow: true });
    const r = add(boxAt(0.55, 0.08, 0.25, -0.33, roofY + 0.1, roofZ), red, { p: lp, bakeIt: false }), b = add(boxAt(0.55, 0.08, 0.25, 0.33, roofY + 0.1, roofZ), blue, { p: lp, bakeIt: false });
    lightbar = { r, b, red, blue };
    part = inspect ? 'doorL' : 'body';
    for (const side of [1, -1]) { const z = (D.doorF + D.doorR) / 2, n = sn(z, 4.4, side), p = sp(z, 4.4, side).addScaledVector(n, 0.01); const g = new THREE.PlaneGeometry(0.9, 0.22); const m = add(g, S.policeDecal, { p: inspect ? (side > 0 ? (D.doorM ? 'doorFL' : 'doorL') : (D.doorM ? 'doorFR' : 'doorR')) : 'body' }); m.position.copy(p); m.rotation.y = side * Math.PI / 2; }
    part = 'body';
  }

  // ---- interior ----
  const ip = inspect ? 'interior' : 'body';
  const floorY = s.bot + 0.14, cr0 = D.canRows(c.f - 0.15), belt = cr0[0][1], seatZ = Math.max(lerp(c.rr, c.rf, 0.25) - 0.15, c.rf - 0.75), dx = Math.min(0.38, D.canRows(roofZ)[0][0] * 0.48);
  const dashZ = Math.min(c.f - 0.12, seatZ + 1.05), dashW = D.canRows(dashZ)[0][0] * 1.9;
  add(boxAt(dashW, Math.max(0.12, belt - floorY - 0.18), 0.34, 0, (belt + floorY + 0.18) / 2 + 0.02, dashZ + 0.05), IM(S.alcantara), { p: ip });
  add(boxAt(dashW, 0.05, 0.42, 0, belt + 0.01, dashZ + 0.02), IM(S.leather), { p: ip });
  add(boxAt(dashW * 0.96, 0.012, 0.02, 0, belt - 0.05, dashZ - 0.16), IM(ambientLed), { p: ip });
  add(xf(new THREE.PlaneGeometry(0.3, 0.11), dx, belt + 0.06, dashZ - 0.12, -0.35), IM(S.screen), { p: ip });
  add(xf(new THREE.PlaneGeometry(0.24, 0.15), 0, belt - 0.02, dashZ - 0.17, -0.5), IM(S.nav), { p: ip });
  // steering wheel
  { const swZ = dashZ - 0.3, swY = belt - 0.02; const ring = new THREE.TorusGeometry(0.17, 0.022, 8, 28, sporty ? Math.PI * 1.7 : Math.PI * 2); if (sporty) ring.rotateZ(-Math.PI * 0.35 - Math.PI / 2 + Math.PI * 0.15 + 1.0); add(xf(ring, dx, swY, swZ, -0.3), IM(S.leather), { p: ip });
    for (const a of [0, Math.PI * 0.8, -Math.PI * 0.8]) add(xf(new THREE.BoxGeometry(0.03, 0.15, 0.02), dx + Math.sin(a) * 0.08, swY - Math.cos(a) * 0.08 * Math.cos(0.3), swZ, -0.3, 0, a), IM(S.trimI), { p: ip });
    add(xf(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 16), dx, swY, swZ, Math.PI / 2 - 0.3), IM(S.trimI), { p: ip });
    add(xf(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 8), dx, swY - 0.04, swZ + 0.15, Math.PI / 2 - 0.3), IM(S.black), { p: ip }); }
  // centre console + gear selector
  add(boxAt(0.22, 0.22, dashZ - seatZ + 0.1, 0, floorY + 0.12, (dashZ + seatZ) / 2 - 0.05), IM(S.trimI), { p: ip });
  add(boxAt(0.18, 0.02, 0.5, 0, floorY + 0.24, seatZ + 0.35), IM(S.carbon), { p: ip });
  add(cyl(0.012, 0.016, 0.12, 8, 0, floorY + 0.3, seatZ + 0.45, 0.25), IM(S.alu), { p: ip });
  add(xf(new THREE.SphereGeometry(0.028, 12, 8), 0, floorY + 0.36, seatZ + 0.47), IM(S.leather), { p: ip });
  for (let k = 0; k < 4; k++) add(boxAt(0.025, 0.006, 0.015, -0.05 + k * 0.033, floorY + 0.251, seatZ + 0.6), IM(ambientLed), { p: ip });
  // seats
  const seatCol = st.seat ? new THREE.MeshStandardMaterial({ color: st.seat, roughness: 0.6 }) : (def.group === 'super' ? new THREE.MeshStandardMaterial({ color: def.paint, roughness: 0.6 }) : S.leather);
  for (const sx of [-1, 1]) {
    const x = sx * dx, sy = floorY + 0.08;
    add(boxAt(0.46, 0.11, 0.5, x, sy, seatZ + 0.08), IM(S.leather), { p: ip });
    add(xf(new THREE.BoxGeometry(0.44, 0.62, 0.1), x, sy + 0.34, seatZ - 0.2, -0.22), IM(S.leather), { p: ip });
    for (const bx of [-0.21, 0.21]) { add(boxAt(0.06, 0.13, 0.46, x + bx, sy + 0.06, seatZ + 0.08), IM(seatCol), { p: ip }); add(xf(new THREE.BoxGeometry(0.06, 0.48, 0.12), x + bx, sy + 0.3, seatZ - 0.17, -0.22), IM(seatCol), { p: ip }); }
    add(xf(new THREE.BoxGeometry(0.26, 0.17, 0.09), x, sy + 0.72, seatZ - 0.3, -0.22), IM(S.leather), { p: ip });
    // door card
    const dcx = sx * (D.canRows(seatZ + 0.4)[0][0] - 0.04);
    add(boxAt(0.04, Math.max(0.1, belt - floorY - 0.05), 1.0, dcx, (belt + floorY) / 2, seatZ + 0.45), IM(S.alcantara), { p: ip });
    add(boxAt(0.012, 0.012, 0.8, dcx - sx * 0.022, belt - 0.08, seatZ + 0.45), IM(ambientLed), { p: ip });
  }
  if (D.doors === 4 && c.rr < seatZ - 0.75) add(boxAt(dx * 2 + 0.4, 0.14, 0.5, 0, floorY + 0.1, seatZ - 0.85), IM(S.leather), { p: ip });
  add(boxAt(dashW * 0.95, 0.03, Math.max(0.5, dashZ - seatZ + 0.6), 0, floorY - 0.02, (dashZ + seatZ) / 2 - 0.2), IM(S.alcantara), { p: ip });
  const driverEye = V(dx, Math.min(Math.max(floorY + 0.84, (s.hood || 0) + 0.24), roofY - 0.13), seatZ - 0.08);   // tall-bonnet cars: sit high enough to see over it

  // ---- engine bay (visible under rear glass, and for inspection) ----
  const midEngine = def.group === 'super' && def.id !== 'strada' && def.id !== 'falke';
  if (inspect || (!lite && st.rear === 'glass' && midEngine && !def.ev)) {
    const eg = engineGeos(def, D, midEngine), ep = inspect ? 'engine' : 'body';
    // keep a front engine under the bonnet: squash it vertically if a low body line would cut through it
    if (!midEngine) { const bb = new THREE.Box3(); for (const [, g] of eg) { g.computeBoundingBox(); bb.union(g.boundingBox); }
      let hMin = 1e9; for (let z = Math.max(bb.min.z, zR + 0.05); z <= Math.min(bb.max.z, zF - 0.05); z += 0.05) hMin = Math.min(hMin, D.pt(z, 10)[1] - 0.05);
      const yb = s.bot + 0.06; if (hMin < bb.max.y && hMin > yb + 0.15) { const k = (hMin - yb) / (bb.max.y - yb); for (const [, g] of eg) { g.translate(0, -yb, 0); g.scale(1, k, 1); g.translate(0, yb, 0); } } }
    for (const [m, g] of eg) add(g, m === 'cover' ? S.redCover : m === 'alu' ? S.alu : m === 'copper' ? S.copper : m === 'battery' ? S.battery : m === 'carbon' ? S.carbon : S.engine, { p: ep });
  }
  if (inspect) {
    // chassis
    for (const [g, m] of chassisGeos(def, D, sporty)) add(g, m === 'carbon' ? S.carbon : S.engine, { p: 'chassis' });
  }

  // ---- wheels: pivot (steer) > spin (roll) ----
  const wheels = [], rr = def.wr * (def.group === 'super' ? 0.74 : def.group === 'suv' ? 0.7 : 0.68);
  const tireG = tyreGeo(def.wr, def.ww, rr * 0.98, lo ? 10 : traffic ? 22 : 36);
  const barrelG = xf(new THREE.CylinderGeometry(rr * 0.97, rr * 0.97, def.ww - 0.04, lo ? 10 : 28, 1, true), 0, 0, 0, 0, 0, Math.PI / 2);
  const discG = xf(new THREE.CircleGeometry(rr * 0.82, lo ? 8 : 28), 0, 0, 0, 0, Math.PI / 2, 0), discB = xf(new THREE.CircleGeometry(rr * 0.82, lo ? 8 : 28), 0, 0, 0, 0, -Math.PI / 2, 0);
  const innerG = s2 => xf(new THREE.CircleGeometry(rr * 0.96, 24), -s2 * 0.06, 0, 0, 0, s2 > 0 ? Math.PI / 2 : -Math.PI / 2, 0);
  const barrelInL = mergeGeometries([barrelG, innerG(1)].map(g => { const n = g.index ? g.toNonIndexed() : g; return n; })), barrelInR = mergeGeometries([barrelG, innerG(-1)].map(g => g.index ? g.toNonIndexed() : g));
  const discAt = (s2) => { const dx2 = s2 * (def.ww / 2 - 0.1); const a = discG.clone(), b = discB.clone(); if (s2 < 0) { a.rotateY(Math.PI); b.rotateY(Math.PI); } a.translate(dx2 + s2 * 0.012, 0, 0); b.translate(dx2 - s2 * 0.012, 0, 0); return mergeGeometries([a, b].map(g => g.index ? g.toNonIndexed() : g)); };
  const discBothL = discAt(1), discBothR = discAt(-1);
  const calShape = new THREE.Shape(); calShape.absarc(0, 0, rr * 0.84, Math.PI * 0.08, Math.PI * 0.42, false); calShape.absarc(0, 0, rr * 0.6, Math.PI * 0.42, Math.PI * 0.08, true); calShape.closePath();
  for (const [z, front] of [[def.axF, true], [def.axR, false]]) for (const side of [-1, 1]) {
    const wp = inspect ? 'wheel' + (front ? 'F' : 'R') + (side > 0 ? 'L' : 'R') : null;
    const pivot = new THREE.Group(); pivot.position.set(side * (W / 2 - def.ww / 2 - 0.03), def.wr, z);
    if (inspect) { const h = holder(wp); h.add(pivot); } else group.add(pivot);
    const spin = new THREE.Group(); pivot.add(spin);
    const t = new THREE.Mesh(tireG, S.tire); t.castShadow = true; spin.add(t);
    spin.add(new THREE.Mesh(side > 0 ? barrelInL : barrelInR, S.barrel));
    const rg = rimGeos(st.rims || 'five', rr, def.ww, side, lo, traffic);
    spin.add(new THREE.Mesh(mergeGeometries(rg.rim.map(g => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; })), rimMat));
    spin.add(new THREE.Mesh(mergeGeometries(rg.dark.map(g => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; })), S.darkChrome));

    const brakeG = new THREE.Group(); pivot.add(brakeG); if (inspect) { brakeG.userData.explode = side; brakeG.userData.part = 'brake'; }
    const dx2 = side * (def.ww / 2 - 0.1);
    brakeG.add(new THREE.Mesh(side > 0 ? discBothL : discBothR, S.disc));
    const cal = new THREE.Mesh(new THREE.ExtrudeGeometry(calShape, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2 }), calMat);
    cal.geometry.translate(0, 0, -0.035); cal.rotation.y = Math.PI / 2; cal.position.x = dx2; if (!front) cal.rotation.x = Math.PI; if (!traffic) brakeG.add(cal);
    wheels.push({ pivot, spin, front, side, z, x: pivot.position.x, brake: brakeG });
    if (inspect) { // suspension: coil-over + wishbones
      const sg = holder('susp' + (front ? 'F' : 'R') + (side > 0 ? 'L' : 'R')), x0 = pivot.position.x - side * (def.ww / 2 + 0.08), y0 = def.wr;
      const helix = []; for (let i = 0; i <= 60; i++) { const a = i / 60 * Math.PI * 2 * 6; helix.push(V(x0 - side * 0.12 + Math.cos(a) * 0.055, y0 + 0.05 + i / 60 * 0.32, z + Math.sin(a) * 0.055)); }
      sg.add(new THREE.Mesh(tube(helix, 0.011, 160, 6), S.spring));
      sg.add(new THREE.Mesh(cyl(0.022, 0.022, 0.42, 10, x0 - side * 0.12, y0 + 0.2, z), S.alu));
      for (const [yy, len] of [[y0 - 0.12, 0.42], [y0 + 0.16, 0.32]]) for (const dz of [-0.12, 0.12]) sg.add(new THREE.Mesh(tube([V(x0 + side * 0.06, yy, z), V(x0 - side * (len * 0.5), yy + 0.01, z + dz * 0.6), V(x0 - side * len, yy + 0.02, z + dz)], 0.014, 10, 6), S.engine));
      sg.add(new THREE.Mesh(boxAt(0.05, 0.34, 0.08, x0 + side * 0.07, y0, z), S.alu));
    }
  }
  // underglow + contact shadow
  const glowMat = new THREE.MeshBasicMaterial({ map: S.glow, color: opts.underglow || 0x000000, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: opts.underglow ? 0.9 : 0 });
  const ug = new THREE.Mesh(new THREE.PlaneGeometry(W + 1.6, def.L + 1.4), glowMat); ug.rotation.x = -Math.PI / 2; ug.position.y = 0.04; if (!traffic) group.add(ug);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.5, def.L + 0.5), new THREE.MeshBasicMaterial({ map: S.glow, color: 0x000000, transparent: true, opacity: 0.75, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.03; if (!traffic) group.add(blob);

  // merge static detail meshes to keep draw calls low
  if (inspect) for (const g of parts.values()) bake(g); else bake(body);
  group.traverse(o => { if (o.isMesh) o.receiveShadow = false; });

  // exploded-view layout
  const explode = [];
  if (inspect) {
    const O = { bumperF: [0, 0.15, 1.5], bumperR: [0, 0.15, -1.5], hood: [0, 1.15, 0.7], deck: [0, 1.2, -0.75], canopy: [0, 1.75, 0], body: [0, 0.6, 0], interior: [0, 1.0, 0.2], engine: [0, 1.25, midEngine ? -1.2 : 1.1], chassis: [0, -0.15, 0],
      doorL: [1.5, 0.35, 0.1], doorR: [-1.5, 0.35, 0.1], doorFL: [1.45, 0.35, 0.35], doorFR: [-1.45, 0.35, 0.35], doorBL: [1.45, 0.35, -0.45], doorBR: [-1.45, 0.35, -0.45],
      fenderFL: [1.0, 0.55, 0.9], fenderFR: [-1.0, 0.55, 0.9], fenderRL: [1.05, 0.55, -0.95], fenderRR: [-1.05, 0.55, -0.95], skirtL: [1.1, -0.05, 0], skirtR: [-1.1, -0.05, 0],
      wheelFL: [1.9, 0, 0.5], wheelFR: [-1.9, 0, 0.5], wheelRL: [1.9, 0, -0.5], wheelRR: [-1.9, 0, -0.5], suspFL: [0.75, 0.05, 0.35], suspFR: [-0.75, 0.05, 0.35], suspRL: [0.75, 0.05, -0.35], suspRR: [-0.75, 0.05, -0.35] };
    const ROT = { hood: [-0.55, 0, 0], deck: [0.45, 0, 0], doorL: [0, 0.35, 0], doorR: [0, -0.35, 0], doorFL: [0, 0.3, 0], doorFR: [0, -0.3, 0] };
    for (const [name, g] of parts) explode.push({ obj: g, name, off: V(...(O[name] || [0, 0.5, 0])), rot: ROT[name] ? new THREE.Euler(...ROT[name]) : null });
    for (const w of wheels) explode.push({ obj: w.brake, name: 'brake', off: V(w.side * 0.6, 0, 0), rot: null });
  }
  return {
    setCockpit(on) { for (const m of hideInCockpit) if (m) m.visible = !on; },
    def, design: D, group, body, bodyMesh, paint, accent, glass, rimMat, head, tail, rev, brake, wheels, lightbar, exhausts, driverEye, glowMat, calMat, ambientLed,
    front: zF, rear: zR, roofY, explode, parts,
    setPaint(c2) { paint.color.set(c2); }, setRims(c2) { rimMat.color.set(c2); }, setTint(t) { glass.opacity = t; },
    setUnderglow(c2) { if (c2) { glowMat.color.set(c2); glowMat.opacity = 0.9; } else glowMat.opacity = 0; },
    dispose() { const ms = new Set(); group.traverse(o => { if (o.isMesh || o.isSprite) { if (o.geometry) o.geometry.dispose(); for (const m of [].concat(o.material)) if (m && !m.userData.shared) ms.add(m); } }); for (const m of ms) m.dispose(); }
  };
}

// ---------------- engine / chassis geometry (lists of [materialKey, geometry]) ----------------
function engineGeos(def, D, mid) {
  const out = [], e = def.engine || {}, note = (e.note || '').toLowerCase(), s = def.s;
  const y0 = s.bot + 0.32, z0 = mid ? (def.axR + D.c.rr) / 2 - 0.05 : def.id === 'falke' ? def.axR - 0.42 : def.axF - 0.3;
  if (def.ev) {
    out.push(['battery', boxAt(def.W * 0.62, 0.1, (def.axF - def.axR) * 0.72, 0, s.bot + 0.12, (def.axF + def.axR) / 2)]);
    for (let i = -3; i <= 3; i++) out.push(['alu', boxAt(def.W * 0.6, 0.012, 0.02, 0, s.bot + 0.18, (def.axF + def.axR) / 2 + i * 0.3)]);
    for (const z of [def.axF, def.axR]) for (const sx of [-1, 1]) { out.push(['engine', cyl(0.12, 0.12, 0.26, 20, sx * 0.2, def.wr, z, 0, 0, Math.PI / 2)]); out.push(['copper', cyl(0.09, 0.09, 0.27, 20, sx * 0.2, def.wr, z, 0, 0, Math.PI / 2)]); }
    return out;
  }
  const cylN = note.includes('v12') ? 12 : note.includes('w16') ? 16 : note.includes('flat-6') ? 6 : note.includes('inline-6') ? 6 : note.includes('inline-4') ? 4 : note.includes('rotor') ? 2 : 8;
  const inline = note.includes('inline'), flat = note.includes('flat'), rotary = note.includes('rotor');
  const len = rotary ? 0.4 : Math.min(0.95, 0.12 * (inline ? cylN : cylN / 2) + 0.2), bw = inline ? 0.26 : 0.36;
  out.push(['engine', boxAt(bw, 0.3, len, 0, y0, z0)]);
  out.push(['engine', boxAt(bw * 0.8, 0.1, len * 0.9, 0, y0 - 0.2, z0)]); // sump
  const banks = rotary ? [] : inline ? [0] : flat ? [-1.35, 1.35] : [-0.55, 0.55];
  for (const a of banks) {
    const bx = Math.sin(a) * 0.17, by = y0 + Math.cos(a) * 0.17 + 0.05;
    out.push(['engine', xf(new THREE.BoxGeometry(0.2, 0.2, len * 0.95), bx, by, z0, 0, 0, -a)]);
    out.push(['cover', xf(new THREE.BoxGeometry(0.17, 0.07, len * 0.9), bx + Math.sin(a) * 0.12, by + Math.cos(a) * 0.12, z0, 0, 0, -a)]);
    const n = inline ? cylN : cylN / 2;
    for (let i = 0; i < n; i++) { const z = z0 - len * 0.42 + (i + 0.5) * len * 0.84 / n; out.push(['carbon', xf(new THREE.CylinderGeometry(0.018, 0.018, 0.08, 8), bx + Math.sin(a) * 0.17, by + Math.cos(a) * 0.17, z, 0, 0, -a)]); }
    // exhaust headers
    const sx = Math.sign(Math.sin(a)) || 1;
    for (let i = 0; i < Math.min(4, n); i++) { const z = z0 - len * 0.35 + i * len * 0.23; out.push(['copper', tube([V(sx * 0.2, y0 + 0.05, z), V(sx * 0.32, y0 - 0.05, z - 0.05), V(sx * 0.3, y0 - 0.2, z - 0.2), V(sx * 0.22, y0 - 0.24, z0 - len * 0.6)], 0.018, 14, 6)]); }
  }
  if (rotary) out.push(['alu', cyl(0.16, 0.16, 0.3, 24, 0, y0 + 0.05, z0, Math.PI / 2)]);
  out.push(['alu', boxAt(inline ? 0.16 : 0.22, 0.1, len * 0.8, 0, y0 + 0.3, z0)]); // intake plenum
  if ((e.turbo || 0) > 0.1) for (const sx of inline ? [1] : [-1, 1]) { out.push(['alu', xf(new THREE.TorusGeometry(0.07, 0.04, 10, 20), sx * 0.34, y0 + 0.05, z0 + len * 0.45, 0, Math.PI / 2, 0)]); out.push(['alu', cyl(0.045, 0.045, 0.12, 14, sx * 0.34, y0 + 0.05, z0 + len * 0.45, 0, 0, Math.PI / 2)]); }
  if (e.sc) out.push(['alu', boxAt(0.3, 0.14, len * 0.7, 0, y0 + 0.4, z0)]);
  out.push(['engine', cyl(0.06, 0.06, 0.04, 16, 0.1, y0 + 0.08, z0 + len / 2 + 0.03, Math.PI / 2)]);
  out.push(['engine', boxAt(0.3, 0.26, 0.4, 0, y0 - 0.05, z0 + (mid ? -1 : 1) * (len / 2 + 0.22))]); // gearbox
  return out;
}
function chassisGeos(def, D, sporty) {
  const out = [], y = def.s.bot + 0.06, zF = D.zF - 0.35, zR = D.zR + 0.35, len = zF - zR, x = def.W * 0.3;
  for (const sx of [-1, 1]) out.push([boxAt(0.08, 0.12, len, sx * x, y, (zF + zR) / 2), sporty ? 'carbon' : 'steel']);
  for (const z of [zF - 0.1, def.axF, (def.axF + def.axR) / 2, def.axR, zR + 0.1]) out.push([boxAt(x * 2, 0.07, 0.07, 0, y + 0.02, z), 'steel']);
  out.push([boxAt(x * 2 + 0.08, 0.02, (def.axF - def.axR) * 0.8, 0, y - 0.05, (def.axF + def.axR) / 2), sporty ? 'carbon' : 'steel']);
  if (sporty) for (const sx of [-1, 1]) out.push([tube([V(sx * x, y, def.axF - 0.6), V(sx * x * 0.9, y + 0.55, (def.axF + def.axR) / 2 + 0.3), V(sx * x, y, def.axR + 0.5)], 0.03, 20, 6), 'carbon']);
  return out;
}

// ---------------- traffic models (low resolution, merged per material) ----------------
export function trafficModel(spec) {
  const def = { ...spec, st: spec.st || {}, group: 'traffic' }, D = makeDesign(def, 0), s = def.s, c = s.cab;
  const bodyS = surface(D, { z0: D.zR, z1: D.zF, S: 28, rowsAt: D.baseRows, nBase: 12, creases: [6], sub: 0, extras: [], classify: (zm, bm) => ['body', bm < 1.3 ? 1 : 0] });
  const canS = surface(D, { z0: c.r, z1: c.f, S: 14, rowsAt: D.canRows, nBase: 7, creases: [1], sub: 0, classify: (zm, bm) => ['body', bm < 1 ? 1 : (zm >= c.rr - 0.02 && zm <= c.rf && bm >= 3) ? 2 : 0], capGroup: [c.r - D.zR < 0.25 ? 0 : 1, 1], ends: false });
  const split = (geo, g) => { const gr = geo.groups.filter(x => x.materialIndex === g); const idx = geo.index.array, out = []; for (const x of gr) for (let i = x.start; i < x.start + x.count; i++) out.push(idx[i]); const n = new THREE.BufferGeometry(); n.setAttribute('position', geo.attributes.position); n.setAttribute('normal', geo.attributes.normal); n.setIndex(out); return n.toNonIndexed(); };
  const clean = g => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k); return n; };
  const P = [split(bodyS.geo, 0), split(canS.geo, 2)], G = [split(canS.geo, 0)], Dk = [split(bodyS.geo, 1), split(canS.geo, 1)], Lt = [], H = [], X = [];
  const capZ = { f: D.zF, r: D.zR }, rows = D.baseRows(D.zR + 0.01), rowsF = D.baseRows(D.zF - 0.01);
  const yT = rows[6][1] - 0.04, xT = rows[6][0] * 0.95 - 0.16, yH = rowsF[6][1] - 0.06, xH = rowsF[6][0] * 0.9 - 0.18;
  const kind = def.kind || 'sedan', zr = capZ.r - 0.005, wR = rows[6][0];
  for (const sx of [-1, 1]) {
    // tail lamps: dark housing + lit lens + inner LED strip; vans get tall vertical lamps
    if (c.box) { Dk.push(boxAt(0.2, 0.5, 0.05, sx * (wR - 0.13), yT - 0.05, zr + 0.01)); Lt.push(boxAt(0.15, 0.44, 0.04, sx * (wR - 0.13), yT - 0.05, zr - 0.004)); }
    else {
      Dk.push(boxAt(0.5, 0.17, 0.05, sx * (xT - 0.04), yT, zr + 0.012));
      Lt.push(boxAt(0.46, 0.06, 0.04, sx * (xT - 0.04), yT + 0.035, zr - 0.004));
      Lt.push(boxAt(0.1, 0.13, 0.04, sx * (xT + 0.14), yT, zr - 0.004));
      X.push(boxAt(0.3, 0.035, 0.03, sx * (xT - 0.1), yT - 0.05, zr - 0.006));   // reverse lamp strip
    }
    // headlamps: housing + lens + DRL strip
    Dk.push(boxAt(0.4, 0.13, 0.05, sx * xH, yH, capZ.f - 0.002));
    H.push(boxAt(0.34, 0.035, 0.04, sx * xH, yH + 0.035, capZ.f + 0.006), boxAt(0.16, 0.07, 0.04, sx * (xH - 0.07), yH - 0.015, capZ.f + 0.004));
    // mirrors on the A-pillar
    const zm = c.f - 0.18, rm = D.baseRows(zm)[6];
    P.push(boxAt(0.17, 0.1, 0.07, sx * (rm[0] + 0.08), rm[1] + 0.16, zm, 0, sx * 0.25, 0)); Dk.push(boxAt(0.05, 0.03, 0.05, sx * (rm[0] + 0.015), rm[1] + 0.14, zm));
    // door handles (chrome) and black window trim line
    for (const z of def.st.doors === 4 ? [D.doorF - 0.35, D.doorR + 0.25] : [D.doorF - 0.4]) { const rr = D.baseRows(z)[6]; X.push(boxAt(0.02, 0.03, 0.16, sx * (rr[0] + 0.006), rr[1] - 0.06, z)); }
  }
  // connected light bar across the tailgate (SUVs and sedans), third brake light, chrome strip
  if (!c.box && kind !== 'hatch') Lt.push(boxAt((xT - 0.27) * 2, 0.022, 0.03, 0, yT + 0.035, zr - 0.006));
  if (!c.box) X.push(boxAt((xT - 0.1) * 1.5, 0.022, 0.03, 0, yT - 0.1, zr - 0.008));
  Lt.push(boxAt(c.box ? 0.5 : 0.36, 0.03, 0.03, 0, c.top - (c.box ? 0.08 : 0.05), Math.max(c.r, D.zR + 0.05) + (c.box ? -0.012 : 0.03)));
  // number plates (recess + plate) front and rear
  Dk.push(boxAt(0.56, 0.16, 0.04, 0, rows[1][1] + 0.34, zr + 0.004), boxAt(0.56, 0.16, 0.04, 0, rowsF[1][1] + 0.3, capZ.f - 0.004));
  X.push(boxAt(0.5, 0.11, 0.04, 0, rows[1][1] + 0.34, zr - 0.006), boxAt(0.5, 0.11, 0.04, 0, rowsF[1][1] + 0.3, capZ.f + 0.006));
  // rear bumper: black diffuser band, reflectors, twin exhaust tips; front: grille
  Dk.push(boxAt(rows[3][0] * 1.7, 0.16, 0.06, 0, rows[1][1] + 0.1, capZ.r - 0.01), boxAt(rowsF[3][0] * 1.5, 0.12, 0.06, 0, rowsF[1][1] + 0.12, capZ.f));
  for (const sx of [-1, 1]) Lt.push(boxAt(0.12, 0.03, 0.02, sx * (rows[3][0] * 0.78), rows[1][1] + 0.2, capZ.r - 0.04));
  for (const x of kind === 'suv' ? [-0.55, 0.55] : [-0.5]) X.push(xf(new THREE.CylinderGeometry(0.045, 0.045, 0.12, 10, 1, true), x, rows[1][1] + 0.06, capZ.r - 0.02, Math.PI / 2, 0, 0));
  Dk.push(boxAt(rowsF[5][0] * 1.0, 0.24, 0.05, 0, rowsF[4][1] - 0.02, capZ.f + 0.001));
  X.push(boxAt(rowsF[5][0] * 0.9, 0.035, 0.04, 0, rowsF[4][1] + 0.08, capZ.f + 0.006), boxAt(rowsF[5][0] * 0.9, 0.02, 0.04, 0, rowsF[4][1] - 0.04, capZ.f + 0.006));
  // roof rails for SUVs, rear spoiler lip for hatches
  if (kind === 'suv') for (const sx of [-1, 1]) Dk.push(boxAt(0.04, 0.05, c.rf - c.rr + 0.3, sx * (D.hw0 * c.w * 0.8), c.top + 0.03, (c.rf + c.rr) / 2));
  if (kind === 'hatch') Dk.push(boxAt(D.hw0 * c.w * 1.7, 0.04, 0.22, 0, c.top - 0.01, c.rr - 0.08, -0.12, 0, 0));
  // vans: split rear doors, handle, side moulding
  if (kind === 'van') { Dk.push(boxAt(0.02, c.top - s.bot - 0.4, 0.03, 0, (c.top + s.bot) / 2 + 0.1, zr - 0.006)); X.push(boxAt(0.12, 0.03, 0.03, 0.12, yT - 0.15, zr - 0.012)); for (const sx of [-1, 1]) Dk.push(boxAt(0.02, 0.08, (D.zF - D.zR) * 0.82, sx * (wR + 0.005), rows[3][1] + 0.06, (D.zF + D.zR) / 2)); }
  if (def.st.bed) Dk.push(boxAt(def.W * 0.84, 0.04, c.r - D.zR - 0.25, 0, s.deck - 0.08, (c.r + D.zR) / 2 - 0.05));
  for (const [z] of [[def.axF], [def.axR]]) for (const sx of [-1, 1]) {
    const x = sx * (def.W / 2 - def.ww / 2 - 0.05);
    Dk.push(xf(new THREE.CylinderGeometry(def.wr, def.wr, def.ww, 18), x, def.wr, z, 0, 0, Math.PI / 2));
    X.push(xf(new THREE.CylinderGeometry(def.wr * 0.66, def.wr * 0.66, 0.02, 16), x + sx * (def.ww / 2 - 0.005), def.wr, z, 0, 0, Math.PI / 2));
    Dk.push(xf(new THREE.CylinderGeometry(def.wr * 0.58, def.wr * 0.58, 0.02, 16), x + sx * (def.ww / 2 + 0.002), def.wr, z, 0, 0, Math.PI / 2));
    for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; X.push(xf(new THREE.BoxGeometry(0.035, def.wr * 1.1, 0.05), x + sx * (def.ww / 2 + 0.006), def.wr, z, a, 0, 0).rotateY(0)); }
    X.push(xf(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10), x + sx * (def.ww / 2 + 0.01), def.wr, z, 0, 0, Math.PI / 2));
  }
  const mg = list => mergeGeometries(list.map(clean));
  return { paint: mg(P), glass: mg(G), dark: mg(Dk), tail: mg(Lt), head: mg(H), trim: mg(X), roofY: c.top };
}

// ---------------- full-detail traffic: the same procedural car, baked into the highway's instanced material slots ----------------
// Decal atlas (UV regions, v = 1 at the top): generic plate, taxi sign, checker band, police door decal, bus destination display, bus livery.
export const DECAL = { plate: [0, 0.75, 0.5, 1], taxi: [0.5, 0.75, 1, 1], checker: [0, 0.625, 0.5, 0.75], police: [0, 0.5, 1, 0.625], dest: [0, 0.375, 1, 0.5], livery: [0, 0.25, 1, 0.375], busNo: [0.5, 0.625, 0.75, 0.75] };
let _decals = null;
export function trafficDecals() {
  if (_decals) return _decals;
  const W = 1024, H = 1024, R = (r, g, f) => { const [u0, v0, u1, v1] = r, x = u0 * W, y = (1 - v1) * H, w = (u1 - u0) * W, h = (v1 - v0) * H; g.save(); g.translate(x, y); f(g, w, h); g.restore(); };
  const dots = (g, txt, x, y, size, col) => { // LED-dot lettering for the destination display
    const c = document.createElement('canvas'); c.width = 512; c.height = 64; const t = c.getContext('2d'); t.fillStyle = '#fff'; t.font = `800 ${size}px Arial`; t.textBaseline = 'middle'; t.fillText(txt, 0, 34);
    const d = t.getImageData(0, 0, 512, 64).data; g.fillStyle = col;
    for (let yy = 0; yy < 64; yy += 4) for (let xx = 0; xx < 512; xx += 4) if (d[(yy * 512 + xx) * 4 + 3] > 120) { g.beginPath(); g.arc(x + xx + 2, y + yy + 2, 1.6, 0, 7); g.fill(); }
  };
  const draw = (emit) => canvasTex(W, H, g => {
    g.fillStyle = emit ? '#000' : '#202226'; g.fillRect(0, 0, W, H);
    R(DECAL.plate, g, (g, w, h) => { if (emit) { g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, w, h); return; } g.fillStyle = '#f3f3ef'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1b1c20'; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12); g.fillStyle = '#16181d'; g.font = '800 86px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('7KX 482', w / 2, h / 2 + 6); g.fillStyle = '#2a5bd7'; g.fillRect(14, 14, 30, h - 28); });
    R(DECAL.taxi, g, (g, w, h) => { g.fillStyle = emit ? '#6a5a20' : '#fff4c4'; g.fillRect(0, 0, w, h); g.fillStyle = emit ? '#000' : '#14161a'; g.font = '900 150px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('TAXI', w / 2, h / 2 + 10); });
    R(DECAL.checker, g, (g, w, h) => { if (emit) return; for (let y = 0; y < 2; y++) for (let x = 0; x < 16; x++) { g.fillStyle = (x + y) % 2 ? '#111215' : '#f4f2ea'; g.fillRect(x * w / 16, y * h / 2, w / 16 + 1, h / 2 + 1); } });
    R(DECAL.busNo, g, (g, w, h) => { g.fillStyle = '#050505'; g.fillRect(0, 0, w, h); dots(g, '42', 40, h / 2 - 34, 60, emit ? '#ffb020' : '#c08020'); });
    R(DECAL.police, g, (g, w, h) => { if (emit) return; g.fillStyle = '#f6f6f8'; g.fillRect(0, 0, w, h); g.fillStyle = '#12285e'; g.fillRect(0, h * 0.72, w, h * 0.16); g.fillStyle = '#2f6bff'; g.fillRect(0, h * 0.88, w, h * 0.06); g.font = '900 78px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#12285e'; g.fillText('HIGHWAY PATROL', w / 2, h * 0.38); });
    R(DECAL.dest, g, (g, w, h) => { g.fillStyle = '#040404'; g.fillRect(0, 0, w, h); dots(g, '42  BAYFRONT', 40, h / 2 - 34, 56, emit ? '#ffb020' : '#a06a18'); dots(g, 'EXPRESS', 600, h / 2 - 34, 56, emit ? '#ffb020' : '#a06a18'); });
    R(DECAL.livery, g, (g, w, h) => { if (emit) return; const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#6a2bd1'); gr.addColorStop(0.45, '#1a62c9'); gr.addColorStop(1, '#0d8f9a'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(0, h * 0.42, w, h * 0.08); });
  }, { repeat: false });
  _decals = { map: draw(false), emissiveMap: draw(true) };
  for (const t of [_decals.map, _decals.emissiveMap]) { t.anisotropy = 4; t.userData = { shared: true }; }
  return _decals;
}
// map a geometry's 0..1 UVs into an atlas region
export function uvTo(geo, r) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, r[0] + uv.getX(i) * (r[2] - r[0]), r[1] + uv.getY(i) * (r[3] - r[1])); return geo; }

export function trafficBuilt(spec, lo = false) {
  const S = mats();
  const def = { id: 'traffic', name: '', group: 'traffic', paint: '#ffffff', power: 100, mass: 1500, ...spec, st: { ...(spec.st || {}) } };
  const car = buildCar(def, {}, { traffic: lo ? 'lo' : true });
  const slot = new Map(), put = (k, ...ms) => { for (const m of ms) if (m) slot.set(m, k); };
  put('paint', car.paint, car.accent); put('glass', car.glass); put('head', car.head, S.led); put('tail', car.tail);
  put('trim', car.rev, S.chrome, S.alu, car.rimMat, S.darkChrome); put('plate', S.plate);
  put('gloss', S.gloss, S.lens, S.mesh, S.louvre, S.carbon, S.amber); put('dark', S.black, S.tire, S.barrel, S.disc, car.calMat, S.engine);
  const out = { paint: [], glass: [], dark: [], gloss: [], tail: [], head: [], trim: [], plate: [] };
  car.group.updateMatrixWorld(true);
  car.group.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    const ml = Array.isArray(o.material) ? o.material : [o.material], g = o.geometry, n = g.index ? g.index.count : g.attributes.position.count;
    const groups = Array.isArray(o.material) && g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }];
    for (const gr of groups) {
      const k = slot.get(ml[gr.materialIndex]); if (!k) continue;
      const keep = ['position', 'normal'].concat(k === 'paint' && g.attributes.color ? ['color'] : k === 'plate' ? ['uv'] : []);
      const sub = new THREE.BufferGeometry(), cnt = Math.min(gr.count, n - gr.start);
      for (const a of keep) {
        const src = g.attributes[a]; if (!src) continue; const it = src.itemSize, arr = new Float32Array(cnt * it);
        for (let i = 0; i < cnt; i++) { const vi = g.index ? g.index.array[gr.start + i] : gr.start + i; for (let c = 0; c < it; c++) arr[i * it + c] = src.array[vi * it + c]; }
        sub.setAttribute(a, new THREE.BufferAttribute(arr, it));
      }
      if (!sub.attributes.normal) sub.computeVertexNormals();
      sub.applyMatrix4(o.matrixWorld);
      if (k === 'paint' && !sub.attributes.color) sub.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cnt * 3).fill(1), 3));
      if (k === 'plate') uvTo(sub, DECAL.plate);
      out[k].push(sub);
    }
  });
  // window-line strip along the base of the side glass (chrome or black)
  const D = car.design, c = D.c;
  if (spec.belt) for (const sd of [-1, 1]) {
    const pos = [], idx = [], n = 28, z0 = c.box ? c.r + 0.12 : c.rr - 0.08, z1 = c.f - 0.05;
    for (let i = 0; i <= n; i++) { const z = z0 + (z1 - z0) * i / n, r = D.canRows(z)[1]; pos.push(sd * (r[0] + 0.009), r[1] - 0.013, z, sd * (r[0] + 0.009), r[1] + 0.013, z); }
    for (let i = 0; i < n; i++) { const a = i * 2, b = a + 1, e = a + 2, d = a + 3; if (sd > 0) idx.push(a, b, e, b, d, e); else idx.push(a, e, b, b, e, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    out[spec.belt === 'black' ? 'gloss' : 'trim'].push(g.toNonIndexed());
  }
  // trim along the top of the side windows (where the glass meets the roof)
  if (spec.belt && !c.box) for (const sd of [-1, 1]) {
    const pos = [], idx = [], n = 22, z0 = c.rr + 0.03, z1 = c.rf - 0.03;
    for (let i = 0; i <= n; i++) { const z = z0 + (z1 - z0) * i / n, a = D.cpt(z, 2.88), b = D.cpt(z, 3.0); pos.push(sd * (a[0] + 0.007), a[1], z, sd * (b[0] + 0.007), b[1], z); }
    for (let i = 0; i < n; i++) { const a = i * 2, b = a + 1, e = a + 2, d = a + 3; if (sd > 0) idx.push(a, b, e, b, d, e); else idx.push(a, e, b, b, e, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    out.gloss.push(g.toNonIndexed());
  }
  const res = { design: car.design, roofY: car.roofY, lists: out };
  car.dispose();
  return res;
}

// City generation: roads, blocks, buildings (merged per chunk/material), props (instanced), bridges, tunnel, water.
import * as THREE from 'three';
import { GeoBuf, makeRng, xf, merge, taper, colorize, canvasTex } from './util.js';
import { colliders, N, P, RH, SW, HALF, EDGE, CURB, nx, blockType, addBox, addCircle, DIRS, rightOf, validNode, TUNNEL, RIVER_ROW } from './world.js';
import { makeTextures } from './textures.js';
import { fogShader } from './look.js';

const R = makeRng(20261213);
const C = h => new THREE.Color(h);

export function buildCity(scene, quality) {
  const T = makeTextures(quality);
  const city = { T, mats: {}, signals: [], parking: [], lampPositions: [], beachWheel: null };
  const M = city.mats;
  const std = (o) => new THREE.MeshStandardMaterial(o);
  M.road = std({ map: T.road, roughness: 0.85, metalness: 0.0 });
  M.asphalt = std({ map: T.asphalt, roughness: 0.85 });
  M.walk = std({ map: T.walk, roughness: 0.9, vertexColors: true });
  M.plaza = std({ map: T.plaza, roughness: 0.75, vertexColors: true });
  M.grass = std({ map: T.grass, roughness: 0.95 });
  M.sand = std({ map: T.sand, roughness: 1 });
  M.curb = std({ map: T.curb, roughness: 0.9 });
  M.decal = std({ color: 0xeeeeea, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  M.roof = std({ map: T.roof, roughness: 0.95, vertexColors: true });
  M.trim = std({ roughness: 0.7, vertexColors: true });
  M.metal = std({ roughness: 0.4, metalness: 0.7, vertexColors: true });
  M.neon = new THREE.MeshBasicMaterial({ vertexColors: true });
  M.facades = {};
  for (const k of ['glass', 'office', 'resi', 'deco', 'ware', 'shop', 'hwglass', 'condo']) {
    const t = T[k], glass = k === 'glass' || k === 'hwglass' || k === 'condo';
    M.facades[k] = std({ map: t.map, emissiveMap: t.em, emissive: 0xffffff, emissiveIntensity: 0.1, vertexColors: true, roughness: glass ? 0.1 : 0.78, metalness: glass ? 0.85 : 0.02, envMapIntensity: glass ? 1.4 : 0.6, ...(t.nrm ? { normalMap: t.nrm, normalScale: new THREE.Vector2(1, 1) } : {}) });
    M.facades[k].userData.tw = t.tw; M.facades[k].userData.th = t.th;
    if (t.cols) patchFacade(M.facades[k], t.cols, t.rows, glass);
  }
  // advert atlas (2x2 cells, original made-up brands) and road-sign atlas
  T.ads = canvasTex(1024, 512, g => {
    const cell = (cx, cy, f) => { g.save(); g.translate(cx * 512, cy * 256); g.beginPath(); g.rect(0, 0, 512, 256); g.clip(); f(); g.restore(); };
    const txt = (t, x, y, sz, col, w = 900, al = 'center') => { g.fillStyle = col; g.font = `${w} ${sz}px Arial`; g.textAlign = al; g.textBaseline = 'middle'; g.fillText(t, x, y); };
    cell(0, 0, () => { const gr = g.createLinearGradient(0, 0, 512, 256); gr.addColorStop(0, '#ff3f7a'); gr.addColorStop(1, '#ffb347'); g.fillStyle = gr; g.fillRect(0, 0, 512, 256); g.fillStyle = 'rgba(255,255,255,.25)'; g.beginPath(); g.arc(400, 200, 110, 0, 7); g.fill(); txt('SUNSET FEST', 210, 100, 64, '#fff'); txt('SOLARA BAY · LIVE ON THE BEACH', 210, 170, 22, '#fff', 700); });
    cell(1, 0, () => { g.fillStyle = '#0d0820'; g.fillRect(0, 0, 512, 256); g.strokeStyle = '#ff4fd8'; g.lineWidth = 6; g.strokeRect(14, 14, 484, 228); txt('NEON NIGHTS', 256, 105, 66, '#7ff6ff'); txt('CLUB · ROOFTOP · OCEAN DRIVE', 256, 172, 22, '#ff9ff0', 700); });
    cell(0, 1, () => { g.fillStyle = '#0c3b2a'; g.fillRect(0, 0, 512, 256); g.fillStyle = '#b6ff3b'; g.beginPath(); g.moveTo(60, 40); g.lineTo(120, 40); g.lineTo(90, 120); g.lineTo(130, 120); g.lineTo(60, 220); g.lineTo(80, 140); g.lineTo(45, 140); g.fill(); txt('VOLTA', 300, 100, 80, '#b6ff3b'); txt('ENERGY THAT DRIVES', 300, 170, 24, '#fff', 700); });
    cell(1, 1, () => { g.fillStyle = '#0b0b0d'; g.fillRect(0, 0, 512, 256); const gr = g.createLinearGradient(0, 0, 512, 0); gr.addColorStop(0, '#c8a46a'); gr.addColorStop(1, '#f6e2b0'); txt('LUXURY AUTOS', 256, 100, 58, '#e8c98a'); g.fillStyle = gr; g.fillRect(120, 140, 272, 3); txt('DRIVE THE DREAM · SOUTH BAY', 256, 180, 22, '#ddd', 700); });
  }, { repeat: false });
  M.ads = std({ map: T.ads, emissiveMap: T.ads, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.5 });
  T.signs = canvasTex(1024, 256, g => {
    const signs = [['DOWNTOWN', '↑'], ['OCEAN DR', '→'], ['HARBOR', '←'], ['BEACH', '↗']];
    signs.forEach(([t, a], i) => { const x = i * 256; g.fillStyle = '#0d6b3a'; g.fillRect(x, 0, 256, 256); g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(x + 10, 10, 236, 236); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 120px Arial'; g.fillText(a, x + 128, 100); g.font = '700 38px Arial'; g.fillText(t, x + 128, 196); });
  }, { repeat: false });
  M.signs = std({ map: T.signs, emissiveMap: T.signs, emissive: 0xffffff, emissiveIntensity: 0.15, roughness: 0.4 });
  // neon sign atlas: top half 8 vertical blade signs, bottom half 8 horizontal facade signs (made-up names)
  T.nsign = canvasTex(1024, 1024, g => {
    const glow = (f, col, blur) => { g.save(); g.shadowColor = col; g.shadowBlur = blur; f(); g.shadowBlur = blur * 0.4; f(); g.restore(); };
    const blades = [['HOTEL', '#ff4fa3'], ['CLUB', '#45e8ff'], ['DINER', '#ffcf3f'], ['BAR', '#ff5a5a'], ['NEON', '#b26bff'], ['TACOS', '#59ff8a'], ['MOTEL', '#ff7a3d'], ['JAZZ', '#45e8ff']];
    blades.forEach(([t, col], i) => {
      const x = i * 128; g.fillStyle = '#0b0612'; g.fillRect(x, 0, 128, 512);
      glow(() => { g.strokeStyle = col; g.lineWidth = 5; g.strokeRect(x + 10, 10, 108, 492); }, col, 18);
      g.font = '900 64px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const step = Math.min(92, 440 / t.length), y0 = 256 - (t.length - 1) * step / 2;
      [...t].forEach((ch, k) => glow(() => { g.fillStyle = '#ffffff'; g.fillText(ch, x + 64, y0 + k * step); g.fillStyle = col; g.globalAlpha = 0.55; g.fillText(ch, x + 64, y0 + k * step); g.globalAlpha = 1; }, col, 22));
    });
    const wide = [['FLAMINGO', '#ff4fa3'], ['PACIFIC', '#45e8ff'], ['OCEAN CLUB', '#59ffd2'], ['CORAL', '#ff7a3d'], ['MIRAGE', '#b26bff'], ['PARADISE', '#ffcf3f'], ['PALMS', '#59ff8a'], ['SUNSET', '#ff5a7a']];
    wide.forEach(([t, col], i) => {
      const x = (i % 2) * 512, y = 512 + (i >> 1) * 128; g.fillStyle = '#0b0612'; g.fillRect(x, y, 512, 128);
      glow(() => { g.strokeStyle = col; g.lineWidth = 4; g.strokeRect(x + 8, y + 8, 496, 112); }, col, 14);
      g.font = 'italic 900 72px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      glow(() => { g.fillStyle = '#ffffff'; g.fillText(t, x + 256, y + 66, 470); g.fillStyle = col; g.globalAlpha = 0.5; g.fillText(t, x + 256, y + 66, 470); g.globalAlpha = 1; }, col, 24);
    });
  }, { repeat: false });
  M.nsign = new THREE.MeshBasicMaterial({ map: T.nsign, side: THREE.DoubleSide });
  M.water = std({ color: 0x1e5c70, roughness: 0.08, metalness: 0.6, normalMap: T.waterN, normalScale: new THREE.Vector2(0.35, 0.35) });
  T.waterN.repeat.set(40, 40);

  const bufs = {}; // key -> GeoBuf (chunked)
  const buf = (mat, chunk = 'all') => { const k = mat + '|' + chunk; return bufs[k] || (bufs[k] = new GeoBuf()); };
  const white = C('#ffffff');

  // ---------- ground ----------
  const groundGeo = new THREE.PlaneGeometry(4000, 4000, 64, 64); groundGeo.rotateX(-Math.PI / 2);
  T.ground = T.walk.clone(); T.ground.needsUpdate = true; T.ground.repeat.set(400, 400);
  const ground = new THREE.Mesh(groundGeo, std({ map: T.ground, color: 0xb8aea6, roughness: 1 }));
  ground.position.y = -0.3; ground.receiveShadow = true; scene.add(ground);

  // ---------- roads ----------
  const road = buf('road'), asph = buf('asphalt'), dec = buf('decal');
  const quadUV = (b, v, uv, n = [0, 1, 0]) => { // 4 verts, 4 uv pairs
    for (const i of [0, 1, 2, 0, 2, 3]) { b.p.push(...v[i]); b.n.push(...n); b.uv.push(...uv[i]); b.c.push(1, 1, 1); }
  };
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = nx(i), z = nx(j);
    asph.flat(x - RH, z - RH, x + RH, z + RH, 0, white, 16);
    if (j < N) { // N-S segment from node (i,j) to (i,j+1)
      const z0 = z + RH, z1 = nx(j + 1) - RH;
      quadUV(road, [[x - RH, 0, z1], [x + RH, 0, z1], [x + RH, 0, z0], [x - RH, 0, z0]], [[0, z1 / 16], [1, z1 / 16], [1, z0 / 16], [0, z0 / 16]]);
    }
    if (i < N) { // E-W segment
      const x0 = x + RH, x1 = nx(i + 1) - RH;
      quadUV(road, [[x0, 0, z + RH], [x1, 0, z + RH], [x1, 0, z - RH], [x0, 0, z - RH]], [[1, x0 / 16], [1, x1 / 16], [0, x1 / 16], [0, x0 / 16]]);
    }
    // crosswalks + stop lines on each approach
    for (let k = 0; k < 4; k++) {
      const [dx, dz] = DIRS[k];
      if (!validNode(i - dx, j - dz)) continue;
      const [rx, rz] = rightOf(k);
      // crosswalk band between RH+0.6 and RH+3.6 before the node, stripes across full width
      for (let s = -7; s <= 7; s += 1.4) {
        const cx = x - dx * (RH + 2.1) + rx * s, cz = z - dz * (RH + 2.1) + rz * s;
        const hw = dx ? 1.5 : 0.35, hd = dx ? 0.35 : 1.5;
        dec.flat(cx - hw, cz - hd, cx + hw, cz + hd, 0.012, white, 4);
      }
      // stop line across the right-hand lanes
      const sx = x - dx * (RH + 4.4) + rx * 3.8, sz = z - dz * (RH + 4.4) + rz * 3.8;
      const hw = dx ? 0.25 : 3.6, hd = dx ? 3.6 : 0.25;
      dec.flat(sx - hw, sz - hd, sx + hw, sz + hd, 0.012, white, 4);
    }
  }

  // ---------- blocks ----------
  const tints = {
    deco: ['#ffc7d9', '#bff0e3', '#fff0a8', '#d8c8ff', '#ffd2b0', '#c8ecff', '#ffffff'],
    resi: ['#f3e1cf', '#e8d6c4', '#f6efe6', '#dfe7ee', '#f0d9d2', '#e9e2c9'],
    office: ['#ffffff', '#eef0f2', '#e4e0da', '#d6dbe2', '#f4ebe1'],
    glass: ['#ffffff', '#d9ecff', '#cfe8e6', '#e8e0ff', '#ffe9d6'],
    ware: ['#d9d9d6', '#c9d3db', '#e5d5c0', '#c7d6c4']
  };
  const chunkOf = (bi, bj) => Math.floor(bi / 3) + '_' + Math.floor(bj / 3);
  const trimC = ['#d8d2cc', '#b9b3ae', '#9da3ab', '#e8e2dc'];

  const _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _bv = new THREE.Vector3(), _bz = new THREE.Vector3(0, 0, 1), _bs = new THREE.Vector3(1, 1, 1);
  function beam(b, ax, ay, az, bx, by, bz, t, col) { // thin box from A to B
    _bv.set(bx - ax, by - ay, bz - az); const len = _bv.length(); _bv.normalize(); _bq.setFromUnitVectors(_bz, _bv);
    const g = new THREE.BoxGeometry(t, t, len); g.applyMatrix4(_bm.compose(new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _bq, _bs)); b.addGeo(g, col);
  }
  // Round glass tower on a podium (landmark).
  function roundTower(ch, x0, z0, x1, z1, h, opts) {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, r = Math.min(x1 - x0, z1 - z0) / 2 - 1, mat = M.facades.glass, tw = mat.userData.tw, th = mat.userData.th;
    const tint = C(R.pick(['#ffffff', '#d9ecff', '#cfe8e6', '#e8e0ff'])), trim = buf('trim', ch), mt = buf('metal', ch), neon = buf('neon', ch);
    let y = CURB;
    buf('shop', ch).box(x0, z0, x1, z1, y, y + 5.6, C('#ffffff'), 96, 6, Math.floor(R() * 12) / 12);
    trim.box(x0 - 0.35, z0 - 0.35, x1 + 0.35, z1 + 0.35, y + 5.6, y + 6.6, C('#d8d2cc'), 1, 1, 0, trim); y += 6.6;
    const tiers = [[r, h * 0.62], [r * 0.86, h * 0.26], [r * 0.7, h * 0.12]];
    for (const [rr, hh] of tiers) {
      const g = new THREE.CylinderGeometry(rr, rr, hh, 36, 1, true), uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.round(2 * Math.PI * rr / tw * 2) / 2, (y + uv.getY(i) * hh) / th);
      buf('glass', ch).addGeo(xf(g, cx, y + hh / 2, cz), tint);
      y += hh;
      trim.addGeo(xf(new THREE.CylinderGeometry(rr + 0.5, rr + 0.5, 0.7, 36), cx, y, cz), C('#e2ddd6'));
      neon.addGeo(xf(new THREE.CylinderGeometry(rr + 0.55, rr + 0.55, 0.25, 36, 1, true), cx, y - 0.8, cz), C(R.pick(['#7fe8ff', '#ff6fb5', '#ffd27f'])));
    }
    buf('roof', ch).addGeo(xf(new THREE.CircleGeometry(r * 0.7, 24), cx, y + 0.36, cz, -Math.PI / 2), C('#ffffff'));
    mt.addGeo(xf(new THREE.CylinderGeometry(0.2, 0.9, 40, 8), cx, y + 20, cz), C('#d8dce2'));
    neon.addGeo(xf(new THREE.SphereGeometry(0.8, 8, 6), cx, y + 40.5, cz), C('#ff2030'));
    addBox(x0, z0, x1, z1, h);
  }
  // Diagonal-grid steel crown on top of a box tower.
  function diagrid(ch, bx0, bz0, bx1, bz1, y, H, col) {
    const mt = buf('metal', ch), ne = buf('neon', ch);
    for (const [ax, az, bx, bz] of [[bx0, bz0, bx1, bz0], [bx1, bz0, bx1, bz1], [bx1, bz1, bx0, bz1], [bx0, bz1, bx0, bz0]]) {
      const n = Math.max(2, Math.round(Math.hypot(bx - ax, bz - az) / 9));
      for (let i = 0; i < n; i++) {
        const u0 = i / n, u1 = (i + 1) / n, px = t => ax + (bx - ax) * t, pz = t => az + (bz - az) * t;
        beam(mt, px(u0), y, pz(u0), px(u1), y + H, pz(u1), 0.55, col);
        beam(mt, px(u1), y, pz(u1), px(u0), y + H, pz(u0), 0.55, col);
      }
      beam(ne, ax, y + H, az, bx, y + H, bz, 0.35, C('#bfe9ff'));
    }
  }
  function building(ch, x0, z0, x1, z1, h, kind, opts = {}) {
    if (opts.form === 'round') return roundTower(ch, x0, z0, x1, z1, h, opts);
    const tint = C(opts.tint || R.pick(tints[kind])), mat = M.facades[kind];
    const tw = mat.userData.tw, th = mat.userData.th, uoff = Math.floor(R() * 8) / 8;
    const roof = buf('roof', ch), trim = buf('trim', ch);
    let y = CURB;
    if (opts.shop) {
      buf('shop', ch).box(x0, z0, x1, z1, y, y + 5.6, C('#ffffff'), 96, 6, Math.floor(R() * 12) / 12);
      trim.box(x0 - 0.35, z0 - 0.35, x1 + 0.35, z1 + 0.35, y + 5.6, y + 6.1, C(R.pick(trimC)), 1, 1, 0, trim);
      y += 6.1;
    }
    // stacked sections with setbacks
    const secs = opts.sections || 1; let bx0 = x0, bz0 = z0, bx1 = x1, bz1 = z1;
    const total = h - (y - CURB);
    for (let s = 0; s < secs; s++) {
      const sh = s === secs - 1 ? CURB + h - y : total * (secs === 1 ? 1 : [0.55, 0.3, 0.15][s] || 0.2);
      buf(kind, ch).box(bx0, bz0, bx1, bz1, y, y + sh, tint, tw, th, uoff + s * 0.37, null, true, (Math.abs(Math.sin(x0 * 12.9898 + z0 * 78.233) * 43758.5453) % 1));
      if (opts.fins) { const fm = buf('metal', ch), fc = C('#c9ced6'), step = 4;
        for (let fx = bx0 + step; fx < bx1 - 1; fx += step) { fm.box(fx - 0.15, bz0 - 0.5, fx + 0.15, bz0, y, y + sh, fc, 1, 1); fm.box(fx - 0.15, bz1, fx + 0.15, bz1 + 0.5, y, y + sh, fc, 1, 1); }
        for (let fz = bz0 + step; fz < bz1 - 1; fz += step) { fm.box(bx0 - 0.5, fz - 0.15, bx0, fz + 0.15, y, y + sh, fc, 1, 1); fm.box(bx1, fz - 0.15, bx1 + 0.5, fz + 0.15, y, y + sh, fc, 1, 1); } }
      y += sh;
      // ledge between sections
      trim.box(bx0 - 0.3, bz0 - 0.3, bx1 + 0.3, bz1 + 0.3, y, y + 0.5, C(R.pick(trimC)), 1, 1, 0, s === secs - 1 ? null : trim);
      if (s < secs - 1) { const ins = Math.min((bx1 - bx0), (bz1 - bz0)) * R.range(0.1, 0.18); bx0 += ins; bz0 += ins; bx1 -= ins; bz1 -= ins; }
    }
    // roof + parapet
    roof.box(bx0, bz0, bx1, bz1, y, y + 0.01, C('#ffffff'), 8, 8, 0, roof, false);
    trim.box(bx0, bz0, bx1, bz1, y, y + 1.0, C(R.pick(trimC)), 1, 1, 0, null);
    trim.box(bx0 + 0.3, bz0 + 0.3, bx1 - 0.3, bz1 - 0.3, y, y + 1.0, C('#6d6669'), 1, 1, 0, null);
    // rooftop equipment
    const w = bx1 - bx0, d = bz1 - bz0, mt = buf('metal', ch);
    const units = Math.min(5, Math.floor(w * d / 120));
    for (let u = 0; u < units; u++) {
      const ux = bx0 + 2 + R() * (w - 6), uz = bz0 + 2 + R() * (d - 6), us = R.range(1.5, 3.5);
      mt.box(ux, uz, ux + us, uz + us * R.range(0.6, 1.4), y, y + R.range(1, 2.4), C('#b8bcc2'), 1, 1, 0, mt);
    }
    if (kind === 'resi' && R() < 0.5) { const g = xf(new THREE.CylinderGeometry(1.6, 1.6, 3, 10), bx0 + w * 0.7, y + 3.2, bz0 + d * 0.3); mt.addGeo(g, C('#8a6a50')); for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) mt.addGeo(xf(new THREE.BoxGeometry(0.2, 2, 0.2), bx0 + w * 0.7 + a * 1.1, y + 1, bz0 + d * 0.3 + b * 1.1), C('#555')); }
    if (opts.diagrid) { diagrid(ch, bx0, bz0, bx1, bz1, y, Math.min(30, h * 0.16), C('#dfe3ea')); addBox(x0, z0, x1, z1, h); return; }
    if (opts.board && w > 16 && d > 10) billboard(ch, (bx0 + bx1) / 2, opts.board > 0 ? bz1 - 3 : bz0 + 3, y, opts.board > 0 ? 0 : Math.PI, R.int(0, 3));
    // neon signage on the street-facing sides: blade signs at a corner, a facade sign over the shops, a neon line, corner light strips
    if ((kind !== 'ware' || opts.shop) && h > 18 && R() < 0.85) {
      const ns = buf('nsign', ch), ne2 = buf('neon', ch);
      const road = v => { const k = Math.round((v + HALF) / P); return Math.abs(v - (-HALF + k * P)); };
      const faces = [[0, road(z0)], [1, road(z1)], [2, road(x0)], [3, road(x1)]].sort((a, b) => a[1] - b[1]).filter((f, i) => i === 0 || (i === 1 && f[1] < 22 && R() < 0.7));
      for (const [face] of faces) {
        const alongX = face < 2, out = face % 2 ? 1 : -1, fpos = alongX ? (out < 0 ? z0 : z1) : (out < 0 ? x0 : x1);
        const lo = alongX ? x0 : z0, hi = alongX ? x1 : z1, at = (u, v) => alongX ? [u, v] : [v, u]; // (along, across) -> (x, z)
        const yb = CURB + (opts.shop ? 7.2 : 4), L = Math.min(12, h - 9), cell = R.int(0, 7), us = R() < 0.5 ? lo + 1.6 : hi - 1.6;
        const blade = new THREE.PlaneGeometry(2, L), uv = blade.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, (cell + uv.getX(i)) / 8, 0.5 + uv.getY(i) * 0.5);
        const [px, pz] = at(us, fpos + out * 1.2);
        for (const sd of [-1, 1]) { const [bx, bz] = at(us + sd * 0.075, fpos + out * 1.2); ns.addGeo(xf(blade.clone(), bx, yb + L / 2, bz, 0, alongX ? sd * Math.PI / 2 : (sd > 0 ? 0 : Math.PI), 0), white); }
        buf('metal', ch).addGeo(xf(alongX ? new THREE.BoxGeometry(0.12, L + 0.3, 2.3) : new THREE.BoxGeometry(2.3, L + 0.3, 0.12), px, yb + L / 2, pz), C('#18161c'));
        if (opts.shop) {
          const w = Math.min(14, (hi - lo) * 0.6), wc = R.int(0, 7), sg = new THREE.PlaneGeometry(w, w / 4), u2 = sg.attributes.uv;
          for (let i = 0; i < u2.count; i++) u2.setXY(i, ((wc % 2) + u2.getX(i)) / 2, (3 - (wc >> 1) + u2.getY(i)) / 8);
          const [sx, sz] = at((lo + hi) / 2 + (us < (lo + hi) / 2 ? 2 : -2), fpos + out * 0.14), ry = alongX ? (out < 0 ? Math.PI : 0) : (out < 0 ? -Math.PI / 2 : Math.PI / 2);
          ns.addGeo(xf(sg, sx, CURB + 6.4 + w / 8 + 0.4, sz, 0, ry, 0), white);
        }
      }
      if (opts.shop) { const nc = C(R.pick(['#ff4fa3', '#45e8ff', '#b26bff', '#ff7a3d', '#59ffd2'])); ne2.box(x0 - 0.42, z0 - 0.42, x1 + 0.42, z1 + 0.42, CURB + 5.35, CURB + 5.55, nc, 1, 1, 0, null); }
      if (R() < 0.4) { const nc = C(R.pick(['#ff4fa3', '#45e8ff', '#b26bff'])).multiplyScalar(0.45), yb = CURB + (opts.shop ? 7.2 : 4); for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) ne2.box(cx - 0.18, cz - 0.18, cx + 0.18, cz + 0.18, yb, CURB + h - 1.2, nc, 1, 1, 0, null); }
    }
    // tower crowns: lit bands + spire
    if (opts.crown) {
      const neon = buf('neon', ch), nc = C(R.pick(['#7fe8ff', '#ff6fb5', '#ffffff', '#ffd27f', '#b18cff']));
      neon.box(bx0 - 0.05, bz0 - 0.05, bx1 + 0.05, bz1 + 0.05, y - 1.6, y - 1.2, nc, 1, 1, 0, null);
      if (R() < 0.6) {
        const sw = w * 0.35, sd = d * 0.35, cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2;
        buf(kind, ch).box(cx - sw / 2, cz - sd / 2, cx + sw / 2, cz + sd / 2, y, y + 8, tint, tw, th, uoff, roof);
        mt.addGeo(xf(new THREE.CylinderGeometry(0.15, 0.5, 26, 6), cx, y + 21, cz), C('#cfd3da'));
        neon.addGeo(xf(new THREE.SphereGeometry(0.7, 8, 6), cx, y + 34.3, cz), C('#ff2030'));
      }
    }
    addBox(x0, z0, x1, z1, h);
  }

  // a 2x2 advert atlas cell mapped onto a plane
  function adGeo(w, h, cell) { const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv, cx = cell % 2, cy = cell >> 1; for (let i = 0; i < uv.count; i++) uv.setXY(i, (cx + uv.getX(i)) / 2, (1 - cy - 1 + uv.getY(i)) / 2 + (cy === 0 ? 0.5 : 0)); return g; }
  function billboard(ch, x, z, y, ry, cell) { // rooftop / roadside advert on two posts, lit at night
    const mt = buf('metal', ch), ad = buf('ads', ch), w = 14, h = 5.6;
    const c = Math.cos(ry), sn = Math.sin(ry);
    for (const o of [-w * 0.3, w * 0.3]) mt.addGeo(xf(new THREE.BoxGeometry(0.35, 4.2, 0.35), x + c * o, y + 2.1, z - sn * o), C('#55585e'));
    mt.addGeo(xf(new THREE.BoxGeometry(w + 0.5, h + 0.5, 0.4), x, y + 4.2 + h / 2, z, 0, ry, 0), C('#2b2d31'));
    ad.addGeo(xf(adGeo(w, h, cell), x + sn * 0.21, y + 4.2 + h / 2, z + c * 0.21, 0, ry, 0), white);
    ad.addGeo(xf(adGeo(w, h, (cell + 1) % 4), x - sn * 0.21, y + 4.2 + h / 2, z - c * 0.21, 0, ry + Math.PI, 0), white);
    mt.addGeo(xf(new THREE.BoxGeometry(w, 0.15, 0.9), x + sn * 0.6, y + 4.1, z + c * 0.6, 0, ry, 0), C('#3a3c40'));
  }
  // suburban street: detached houses facing the road, driveways with parked cars, lawns, fences, pools
  function suburb(ch, lx0, lz0, lx1, lz1) {
    const tr = buf('trim', ch), mt = buf('metal', ch), pl = buf('plaza', ch), wl = ['#f3e9dc', '#e8d8c4', '#dce6ea', '#f0dede', '#e6efe0', '#fafafa', '#d9cfc1', '#f6e7c8'], rfC = ['#a8462f', '#4a4f57', '#7a5a48', '#5d6670', '#b8613f'];
    const plots = 5, pw = (lx1 - lx0) / plots;
    for (const f of [-1, 1]) for (let p = 0; p < plots; p++) {
      const px0 = lx0 + p * pw, zS = f < 0 ? lz0 : lz1, yard = 7, dep = R.range(8.5, 10.5), w = R.range(8.5, Math.min(12, pw - 6.5)), floors = R() < 0.55 ? 2 : 1, hh = floors * 3.1 + 0.3;
      const hx0 = px0 + 1.2 + (p % 2 ? pw - w - 6.6 : 0), hx1 = hx0 + w, front = zS - f * yard, back = front - f * dep, z0 = Math.min(front, back), z1 = Math.max(front, back);
      const wc = C(R.pick(wl)), y0 = CURB;
      tr.box(hx0, z0, hx1, z1, y0, y0 + hh, wc, 1, 1, 0, null);
      tr.box(hx0 - 0.1, z0 - 0.1, hx1 + 0.1, z1 + 0.1, y0, y0 + 0.5, C('#b8ada2'), 1, 1);
      // gable roof along x
      const rh = R.range(1.8, 2.8), sh = new THREE.Shape(); sh.moveTo(-dep / 2 - 0.5, 0); sh.lineTo(dep / 2 + 0.5, 0); sh.lineTo(0, rh); sh.closePath();
      const rg = new THREE.ExtrudeGeometry(sh, { depth: w + 0.8, bevelEnabled: false }); rg.translate(0, 0, -(w + 0.8) / 2); rg.rotateY(Math.PI / 2);
      tr.addGeo(xf(rg, (hx0 + hx1) / 2, y0 + hh, (z0 + z1) / 2), C(R.pick(rfC)));
      // windows, door, garage
      const fz = front + f * 0.06, gl = C('#1d2a3a'), fr = C('#ffffff');
      for (let fl = 0; fl < floors; fl++) for (let wx = hx0 + 1.4; wx < hx1 - 1.2; wx += 2.6) {
        if (fl === 0 && Math.abs(wx - (hx0 + w * 0.5)) < 1.2) continue;
        mt.box(wx - 0.62, fz - 0.07, wx + 0.62, fz + 0.07, y0 + 1.0 + fl * 3.1, y0 + 2.3 + fl * 3.1, fr, 1, 1); mt.box(wx - 0.52, fz - 0.1, wx + 0.52, fz + 0.1, y0 + 1.1 + fl * 3.1, y0 + 2.2 + fl * 3.1, gl, 1, 1);
      }
      const dx = hx0 + w * 0.5; tr.box(dx - 0.55, fz - 0.08, dx + 0.55, fz + 0.08, y0, y0 + 2.2, C(R.pick(['#6b3b2a', '#22323f', '#7a1d24', '#2f4a35'])), 1, 1);
      tr.box(dx - 1.3, front, dx + 1.3, front + f * 1.6, y0, y0 + 0.25, C('#d8cfc6'), 1, 1, 0, tr);
      pl.flat(dx - 0.7, Math.min(front + f * 1.6, zS), dx + 0.7, Math.max(front + f * 1.6, zS), CURB + 0.02, C('#e2d6c8'), 6);
      const gx0 = p % 2 ? hx0 - 5.2 : hx1 + 0.2, gx1 = gx0 + 5, gz1 = front + f * 0.3, gz0 = gz1 - f * 6.5;
      tr.box(gx0, Math.min(gz0, gz1), gx1, Math.max(gz0, gz1), y0, y0 + 3, wc, 1, 1, 0, tr);
      tr.box(gx0 - 0.2, Math.min(gz0, gz1) - 0.2, gx1 + 0.2, Math.max(gz0, gz1) + 0.2, y0 + 3, y0 + 3.25, C('#8a8580'), 1, 1, 0, tr);
      mt.box(gx0 + 0.5, gz1 - 0.05 + f * 0.05, gx1 - 0.5, gz1 + 0.05 + f * 0.05, y0, y0 + 2.4, C('#dcdcdc'), 1, 1);
      for (let r = 0; r < 4; r++) mt.box(gx0 + 0.5, gz1 + f * 0.1 - 0.02, gx1 - 0.5, gz1 + f * 0.1 + 0.02, y0 + 0.5 + r * 0.55, y0 + 0.53 + r * 0.55, C('#b0b0b0'), 1, 1);
      pl.flat(gx0 + 0.2, Math.min(gz1, zS), gx1 - 0.2, Math.max(gz1, zS), CURB + 0.02, C('#cfc9c2'), 6);
      if (R() < 0.6) city.parking.push({ x: (gx0 + gx1) / 2, z: (gz1 + zS) / 2, h: f < 0 ? Math.PI : 0 });
      addBox(hx0, z0, hx1, z1, hh + rh); addBox(gx0, Math.min(gz0, gz1), gx1, Math.max(gz0, gz1), 3.3);
      // back yard: fence, pool, tree
      const by0 = Math.min(back, back - f * 14), by1 = Math.max(back, back - f * 14);
      for (const fx of [px0 + 0.1, px0 + pw - 0.1]) tr.box(fx - 0.05, by0, fx + 0.05, by1, CURB, CURB + 1.2, C('#f4f1ea'), 1, 1, 0, tr);
      if (R() < 0.35) { const cx = (hx0 + hx1) / 2, cz = back - f * 7; tr.box(cx - 3.2, cz - 2, cx + 3.2, cz + 2, CURB, CURB + 0.2, C('#e9e3da'), 1, 1); buf('water', ch).flat(cx - 2.8, cz - 1.6, cx + 2.8, cz + 1.6, CURB + 0.21, white); addBox(cx - 3.2, cz - 2, cx + 3.2, cz + 2, 0.4); }
      else if (R() < 0.8) { const tx = px0 + R.range(3, pw - 3), tz = back - f * R.range(5, 11); trees.push({ x: tx, z: tz, ry: R() * 6, s: R.range(0.9, 1.3) }); addCircle(tx, tz, 0.5); }
      // front lawn hedge / mailbox
      mt.box(px0 + pw - 1.4, zS - f * 0.6 - 0.15, px0 + pw - 1.1, zS - f * 0.6 + 0.15, CURB, CURB + 1.1, C('#2c2f34'), 1, 1);
    }
  }

  const palms = [], trees = [], lamps = [], umbrellas = [], bins = [], benches = [], hydrants = [], shelters = [], planters = [];
  const FURN = { downtown: 2, midtown: 2, residential: 2, deco: 1, beach: 1, suburb: 2, industrial: 1, park: 1 };
  const lampSpacing = 31;
  for (let bi = 0; bi < N; bi++) for (let bj = 0; bj < N; bj++) {
    const t = blockType(bi, bj), ch = chunkOf(bi, bj);
    const bx0 = nx(bi) + RH, bz0 = nx(bj) + RH, bx1 = nx(bi + 1) - RH, bz1 = nx(bj + 1) - RH;
    const lx0 = bx0 + SW, lz0 = bz0 + SW, lx1 = bx1 - SW, lz1 = bz1 - SW;
    if (t === 'water') {
      // promenades along the banks
      buf('walk').flat(bx0, bz0, bx1, bz0 + SW, CURB, white, 8); buf('walk').flat(bx0, bz1 - SW, bx1, bz1, CURB, white, 8);
      // bridge sidewalks next to the N-S roads
      buf('walk').flat(bx0, bz0 + SW, bx0 + SW, bz1 - SW, CURB, white, 8); buf('walk').flat(bx1 - SW, bz0 + SW, bx1, bz1 - SW, CURB, white, 8);
      addBox(lx0, lz0, lx1, lz1, 1.2);
      // railings
      const mt = buf('metal');
      for (const [ax, az, bx, bz] of [[lx0, lz0, lx1, lz0 + 0.1], [lx0, lz1 - 0.1, lx1, lz1], [lx0, lz0, lx0 + 0.1, lz1], [lx1 - 0.1, lz0, lx1, lz1]]) mt.box(ax, az, bx, bz, CURB + 0.9, CURB + 1.05, C('#d0d4da'), 1, 1, 0, mt);
      for (let x = lx0; x <= lx1; x += 2.5) { mt.box(x, lz0, x + 0.08, lz0 + 0.08, CURB, CURB + 1, C('#d0d4da'), 1, 1); mt.box(x, lz1 - 0.08, x + 0.08, lz1, CURB, CURB + 1, C('#d0d4da'), 1, 1); }
      // bank walls
      const tr = buf('trim');
      tr.box(lx0, lz0, lx1, lz0 + 0.3, -4, CURB, C('#a69c92'), 1, 1); tr.box(lx0, lz1 - 0.3, lx1, lz1, -4, CURB, C('#a69c92'), 1, 1);
      continue;
    }
    // curbs
    const cb = buf('curb');
    cb.quad([bx0, 0, bz1], [bx1, 0, bz1], [bx1, CURB, bz1], [bx0, CURB, bz1], [0, 0, 1], [0, 0, (bx1 - bx0) / 4, 1], white);
    cb.quad([bx1, 0, bz0], [bx0, 0, bz0], [bx0, CURB, bz0], [bx1, CURB, bz0], [0, 0, -1], [0, 0, (bx1 - bx0) / 4, 1], white);
    cb.quad([bx1, 0, bz1], [bx1, 0, bz0], [bx1, CURB, bz0], [bx1, CURB, bz1], [1, 0, 0], [0, 0, (bz1 - bz0) / 4, 1], white);
    cb.quad([bx0, 0, bz0], [bx0, 0, bz1], [bx0, CURB, bz1], [bx0, CURB, bz0], [-1, 0, 0], [0, 0, (bz1 - bz0) / 4, 1], white);
    // sidewalk ring (4 strips) + lot surface
    const walkTint = t === 'downtown' ? C('#ffffff') : C('#f4efea');
    for (const [a, b, c, d] of [[bx0, bz0, bx1, lz0], [bx0, lz1, bx1, bz1], [bx0, lz0, lx0, lz1], [lx1, lz0, bx1, lz1]]) buf('walk').flat(a, b, c, d, CURB, walkTint, 8);
    const lot = { park: 'grass', beach: 'sand', parking: 'asphalt', downtown: 'plaza', hill: 'grass', suburb: 'grass' }[t] || 'plaza';
    if (lot === 'plaza') buf('plaza').flat(lx0, lz0, lx1, lz1, CURB, t === 'downtown' ? white : C('#efe6dc'), 16);
    else buf(lot).flat(lx0, lz0, lx1, lz1, lot === 'asphalt' ? 0.05 : CURB, white, lot === 'grass' ? 10 : 16);

    // streetlights along the 4 sides (arm points to the road)
    if (t !== 'hill') for (const [sx0, sz0, sx1, sz1, ox, oz] of [[bx0, bz0, bx1, bz0, 0, -1], [bx0, bz1, bx1, bz1, 0, 1], [bx0, bz0, bx0, bz1, -1, 0], [bx1, bz0, bx1, bz1, 1, 0]]) {
      const len = Math.hypot(sx1 - sx0, sz1 - sz0), n = Math.floor(len / lampSpacing);
      for (let k = 1; k < n; k++) {
        const u = k / n, x = sx0 + (sx1 - sx0) * u - ox * 0.7, z = sz0 + (sz1 - sz0) * u - oz * 0.7;
        lamps.push({ x, z, ry: Math.atan2(-oz, ox) }); addCircle(x, z, 0.22);
        if (FURN[t]) { // street furniture between the lamps, facing the road
          const ax = (sx1 - sx0) / len, az = (sz1 - sz0) / len, ry = Math.atan2(ox, oz), side = (ox ? 2 : 0) + (ox + oz > 0 ? 1 : 0);
          if (k % 2 === 1) { bins.push({ x: x + ax * 1.5 - ox * 0.2, z: z + az * 1.5 - oz * 0.2, ry }); addCircle(x + ax * 1.5, z + az * 1.5, 0.35); }
          if (k % 3 === 2 && t !== 'industrial') { const bx = x + ax * 9 - ox * 1.6, bz = z + az * 9 - oz * 1.6; benches.push({ x: bx, z: bz, ry }); addCircle(bx, bz, 0.8); }
          if (k === 1 && side === (bi + bj) % 4) { hydrants.push({ x: x - ax * 3 + ox * 0.1, z: z - az * 3 + oz * 0.1, ry }); addCircle(x - ax * 3, z - az * 3, 0.3); }
          if (FURN[t] > 1 && k === Math.floor(n / 2) && side === (bi * 3 + bj) % 4) { const sx = x + ax * 13 - ox * 2.4, sz = z + az * 13 - oz * 2.4; shelters.push({ x: sx, z: sz, ry, ad: (bi + bj) % 4 }); addBox(sx - 2.2, sz - 2.2, sx + 2.2, sz + 2.2, 3); }
          if (t === 'downtown' && k % 2 === 0) { const px = x + ax * 5 - ox * 3.3, pz = z + az * 5 - oz * 3.3; planters.push({ x: px, z: pz, ry }); addCircle(px, pz, 0.8); }
        }
        // trees between lamps
        const tx = sx0 + (sx1 - sx0) * (u + 0.5 / n) - ox * 1.2, tz = sz0 + (sz1 - sz0) * (u + 0.5 / n) - oz * 1.2;
        if (k < n - 1 || true) {
          if (t === 'deco' || t === 'beach' || t === 'downtown' || (t === 'midtown' && R() < 0.4)) { palms.push({ x: tx, z: tz, ry: R() * 6.28, s: R.range(0.85, 1.2) }); addCircle(tx, tz, 0.35); }
          else if (t !== 'industrial' && t !== 'parking' && R() < 0.85) { trees.push({ x: tx, z: tz, ry: R() * 6.28, s: R.range(0.8, 1.15) }); addCircle(tx, tz, 0.4); }
        }
      }
    }

    const lw = lx1 - lx0, ld = lz1 - lz0;
    if (t === 'downtown' || t === 'midtown' || t === 'residential' || t === 'deco' || t === 'industrial') {
      // parcel split
      let splits;
      if (t === 'downtown') splits = R() < 0.45 ? [[0, 0, 1, 1]] : R() < 0.5 ? [[0, 0, 0.5, 1], [0.5, 0, 1, 1]] : [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
      else if (t === 'deco') splits = [[0, 0, 0.33, 0.5], [0.33, 0, 0.66, 0.5], [0.66, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
      else if (t === 'industrial') splits = bj === RIVER_ROW + 1 ? [[0, 0.3, 1, 0.66], [0, 0.72, 0.55, 1]] : [[0, 0, 1, 0.5], [0, 0.55, 0.55, 1]];
      else splits = [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
      for (const [a, b, c, d] of splits) {
        const gap = t === 'downtown' ? 4 : 2.5;
        let x0 = lx0 + lw * a + (a > 0 ? gap / 2 : 0), z0 = lz0 + ld * b + (b > 0 ? gap / 2 : 0), x1 = lx0 + lw * c - (c < 1 ? gap / 2 : 0), z1 = lz0 + ld * d - (d < 1 ? gap / 2 : 0);
        if (t === 'downtown' && splits.length === 1) { const ins = R.range(10, 16); x0 += ins; z0 += ins; x1 -= ins; z1 -= ins; }
        if (t === 'residential' && R() < 0.4) { x0 += 3; z0 += 3; }
        let h, kind, opts = {};
        if (t === 'downtown') { h = splits.length === 1 ? R.range(170, 280) : R.range(80, 200); kind = R() < 0.7 ? 'glass' : 'office'; const f = R(); opts = { sections: R.int(1, 3), crown: true, shop: kind === 'office' || R() < 0.5, form: splits.length <= 2 && f < 0.42 ? 'round' : null, fins: kind === 'glass' && R() < 0.5, diagrid: f > 0.7 }; }
        else if (t === 'midtown') { h = R.range(24, 110); kind = R() < 0.36 ? 'glass' : R() < 0.6 ? 'office' : 'resi'; opts = { sections: h > 60 ? 2 : 1, shop: R() < 0.75, crown: h > 70, fins: kind === 'glass' && R() < 0.35, board: h < 60 && R() < 0.35 ? (d > 0.5 ? 1 : -1) : 0 }; }
        else if (t === 'residential') { h = R.range(12, 42); kind = 'resi'; opts = { shop: R() < 0.3, sections: h > 30 ? 2 : 1 }; }
        else if (t === 'deco') { h = R.range(10, 26); kind = 'deco'; opts = { shop: true }; }
        else { h = R.range(9, 15); kind = 'ware'; }
        building(ch, x0, z0, x1, z1, h, kind, opts);
      }
      if (t === 'industrial') { // container stacks
        const tr = buf('trim', ch);
        for (let k = 0; k < 10; k++) {
          const cx = lx0 + lw * 0.62 + (k % 3) * 9.5, cz = lz0 + ld * 0.6 + Math.floor(k / 3) * 3.2, hgt = R.int(1, 3);
          for (let s = 0; s < hgt; s++) tr.box(cx, cz, cx + 9, cz + 2.6, CURB + s * 2.7, CURB + s * 2.7 + 2.6, C(R.pick(['#c0392b', '#2471a3', '#d68910', '#1e8449', '#7d3c98', '#5d6d7e'])), 1, 1, 0, tr);
          addBox(cx, cz, cx + 9, cz + 2.6, hgt * 2.7);
        }
      }
    } else if (t === 'park') {
      const pl = buf('plaza', ch), cx = (lx0 + lx1) / 2, cz = (lz0 + lz1) / 2;
      pl.flat(cx - 2.5, lz0, cx + 2.5, lz1, CURB + 0.01, C('#efe0cc'), 8); pl.flat(lx0, cz - 2.5, lx1, cz + 2.5, CURB + 0.01, C('#efe0cc'), 8);
      const tr = buf('trim', ch);
      tr.addGeo(xf(new THREE.CylinderGeometry(7, 7.4, 0.8, 24), cx, CURB + 0.4, cz), C('#d8d0c8'));
      tr.addGeo(xf(new THREE.CylinderGeometry(1.2, 1.6, 3, 12), cx, CURB + 1.5, cz), C('#e8e0d8'));
      buf('water', ch).addGeo(xf(new THREE.CylinderGeometry(6.4, 6.4, 0.1, 24), cx, CURB + 0.75, cz), white);
      addCircle(cx, cz, 7.4);
      for (let k = 0; k < 26; k++) { const x = R.range(lx0 + 3, lx1 - 3), z = R.range(lz0 + 3, lz1 - 3); if (Math.abs(x - cx) < 5 || Math.abs(z - cz) < 5) continue; trees.push({ x, z, ry: R() * 6, s: R.range(1, 1.5) }); addCircle(x, z, 0.5); }
    } else if (t === 'parking') {
      const d2 = buf('decal');
      for (let row = 0; row < 4; row++) {
        const z = lz0 + 8 + row * 19;
        for (let x = lx0 + 4; x < lx1 - 4; x += 2.8) { d2.flat(x, z, x + 0.12, z + 5.2, 0.065, white, 4); if (row % 2 === 0 && R() < 0.55 && x < lx1 - 7) city.parking.push({ x: x + 1.4, z: z + 2.6, h: R() < 0.5 ? 0 : Math.PI }); }
      }
      lamps.push({ x: (lx0 + lx1) / 2, z: (lz0 + lz1) / 2, ry: 0 }); addCircle((lx0 + lx1) / 2, (lz0 + lz1) / 2, 0.3);
    } else if (t === 'beach') {
      for (let k = 0; k < 14; k++) { const x = R.range(lx0 + 4, lx1 - 4), z = R.range(lz0 + 4, lz1 - 4); palms.push({ x, z, ry: R() * 6, s: R.range(1, 1.4) }); addCircle(x, z, 0.4); }
      for (let k = 0; k < 18; k++) umbrellas.push({ x: R.range(lx0 + 4, lx1 - 4), z: R.range(lz0 + 4, lz1 - 4), c: R.pick(['#e74c3c', '#f1c40f', '#3498db', '#ffffff', '#ff6fb5', '#2ecc71']) });
      const tr = buf('trim', ch), gx = R.range(lx0 + 10, lx1 - 10), gz = R.range(lz0 + 10, lz1 - 10);
      tr.box(gx - 1.5, gz - 1.5, gx + 1.5, gz + 1.5, 2.6, 5, C('#f5f5f5'), 1, 1, 0, tr); for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) tr.box(gx + a * 1.3 - 0.1, gz + b * 1.3 - 0.1, gx + a * 1.3 + 0.1, gz + b * 1.3 + 0.1, CURB, 2.6, C('#d35400'), 1, 1);
      tr.box(gx - 1.7, gz - 1.7, gx + 1.7, gz + 1.7, 5, 5.4, C('#e74c3c'), 1, 1, 0, tr);
      addBox(gx - 1.5, gz - 1.5, gx + 1.5, gz + 1.5, 5);
    } else if (t === 'hill') {
      const g = buf('grass', ch);
      const hill = taper(lx1 - lx0 + SW * 2, 10, lz1 - lz0 + SW * 2, 0.75, 0.82);
      g.addGeo(xf(hill, (bx0 + bx1) / 2, 5 + CURB, (bz0 + bz1) / 2), white, 10);
      for (let k = 0; k < 12; k++) trees.push({ x: R.range(lx0 + 14, lx1 - 14), z: R.range(lz0 + 14, lz1 - 14), y: 10.1, ry: R() * 6, s: R.range(1, 1.4) });
      addBox(bx0, bz0, bx1, bz1, 10);
    } else if (t === 'suburb') suburb(ch, lx0, lz0, lx1, lz1);
  }

  // ---------- tunnel ----------
  {
    const x = nx(TUNNEL.i), z0 = nx(TUNNEL.j0) + RH, z1 = nx(TUNNEL.j1) - RH, ch = chunkOf(TUNNEL.i, TUNNEL.j0), tr = buf('trim', ch);
    tr.box(x - RH - 0.6, z0, x - RH, z1, 0, 7.4, C('#b9b1aa'), 1, 1); tr.box(x + RH, z0, x + RH + 0.6, z1, 0, 7.4, C('#b9b1aa'), 1, 1);
    tr.box(x - RH - 0.6, z0, x + RH + 0.6, z1, 7.4, 8.6, C('#8f8780'), 1, 1, 0, null);
    buf('grass', ch).box(x - RH - 2, z0 + 2, x + RH + 2, z1 - 2, 8.6, 9.8, white, 8, 8, 0, buf('grass', ch));
    // underside of the roof faces down: add a downward quad
    tr.quad([x - RH, 7.4, z0], [x + RH, 7.4, z0], [x + RH, 7.4, z1], [x - RH, 7.4, z1], [0, -1, 0], [0, 0, 1, 1], C('#5a5550'));
    for (const zz of [z0, z1]) tr.box(x - RH - 3, zz - 0.8, x + RH + 3, zz + 0.8, 6.6, 10.4, C('#d8cfc6'), 1, 1, 0, tr);
    const ne = buf('neon', ch);
    for (let zz = z0 + 4; zz < z1 - 2; zz += 6) for (const ox of [-4, 4]) ne.box(x + ox - 0.2, zz, x + ox + 0.2, zz + 2.2, 7.25, 7.38, C('#ffe2a8'), 1, 1, 0, null);
    city.tunnel = { x, z0, z1 };
  }

  // ---------- bridges over the river ----------
  {
    const z0 = nx(RIVER_ROW) + RH, z1 = nx(RIVER_ROW + 1) - RH, tr = buf('trim'), mt = buf('metal');
    for (let i = 0; i <= N; i++) {
      const x = nx(i);
      tr.box(x - RH - SW, z0 + SW, x + RH + SW, z1 - SW, -1.6, -0.01, C('#a8a098'), 1, 1);
      for (const s of [-1, 1]) {
        mt.box(x + s * (RH + SW) - 0.12, z0 + SW, x + s * (RH + SW) + 0.12, z1 - SW, CURB, CURB + 1.1, C('#cfd4db'), 1, 1, 0, mt);
        for (let zz = z0 + SW; zz <= z1 - SW; zz += 3) mt.box(x + s * (RH + SW) - 0.1, zz, x + s * (RH + SW) + 0.1, zz + 0.2, CURB, CURB + 1.1, C('#cfd4db'), 1, 1);
      }
      for (const zz of [z0 + 30, z1 - 30]) tr.box(x - 6, zz - 2, x + 6, zz + 2, -6, -1.6, C('#9a9088'), 1, 1);
      if (i === 6) { // landmark: white cable-stayed arch over the main avenue, with lit cables
        const zc = (z0 + z1) / 2, half = RH + SW + 2.5, top = 52, ne = buf('neon');
        const curve = new THREE.CatmullRomCurve3([-1, -0.75, -0.45, 0, 0.45, 0.75, 1].map(u => new THREE.Vector3(x + u * half * 1.0, CURB + top * (1 - Math.pow(Math.abs(u), 2.4)), zc + u * u * 4 - 2)));
        ne.addGeo(new THREE.TubeGeometry(curve, 48, 1.1, 10, false), C('#4c4c56')); // floodlit white arch (neon material, so it reads at night)
        for (const sx of [-1, 1]) { mt.box(x + sx * half - 2, zc - 4, x + sx * half + 2, zc + 2, -1.6, CURB + 2, C('#e9e9ec'), 1, 1); addBox(x + sx * half - 2, zc - 4, x + sx * half + 2, zc + 2, 10); }
        // cable fans from the arch to both deck edges
        for (let k = 0; k < 9; k++) {
          const u = -0.62 + k * 0.155, a = curve.getPoint((u + 1) / 2);
          for (const zs of [-1, 1]) for (const ex of [-1, 1]) {
            const dz = zs * (12 + Math.abs(u) * 10 + (1 - Math.abs(u)) * 22), bx = x + ex * (RH + SW - 0.3), bz = zc + dz;
            if (Math.sign(u || ex) !== ex && Math.abs(u) > 0.1) continue;
            beam(ne, a.x, a.y, a.z, bx, CURB + 1.2, bz, 0.1, C('#2c4254'));
          }
        }
      } else if (i === 3 || i === 9) { // arch bridge
        const arch = new THREE.TorusGeometry((z1 - z0 - SW * 2) / 2, 0.7, 8, 40, Math.PI);
        for (const s of [-1, 1]) { mt.addGeo(xf(arch.clone(), x + s * (RH + 0.6), 0, (z0 + z1) / 2, 0, Math.PI / 2, 0, 1, 0.38, 1), C(i === 6 ? '#e8463c' : '#f2f2f2')); }
        for (let zz = z0 + SW + 6; zz < z1 - SW - 4; zz += 6) {
          const u = (zz - (z0 + z1) / 2) / ((z1 - z0 - SW * 2) / 2), hh = Math.sqrt(Math.max(0, 1 - u * u)) * (z1 - z0 - SW * 2) / 2 * 0.38;
          for (const s of [-1, 1]) mt.box(x + s * (RH + 0.6) - 0.06, zz, x + s * (RH + 0.6) + 0.06, zz + 0.12, CURB, hh, C('#dddddd'), 1, 1);
        }
      }
    }
    const wg = new THREE.PlaneGeometry(HALF * 2 + 200, z1 - z0); wg.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(wg, M.water); water.position.set(0, -2.6, (z0 + z1) / 2); scene.add(water);
    city.river = { z0, z1 };
  }

  // ---------- concrete median barrier on the main avenue (divided-highway look), gaps at every junction ----------
  {
    const sh = new THREE.Shape([[-0.3, 0], [0.3, 0], [0.3, 0.08], [0.12, 0.32], [0.08, 0.84], [-0.08, 0.84], [-0.12, 0.32], [-0.3, 0.08]].map(([a, b]) => new THREE.Vector2(a, b)));
    const cb = buf('trim'), x = nx(6);
    for (let j = 0; j < N; j++) {
      const za = nx(j) + RH + 2, zb = nx(j + 1) - RH - 2;
      const g = new THREE.ExtrudeGeometry(sh, { depth: zb - za, bevelEnabled: false, steps: 1 }); g.translate(x, 0.02, za);
      cb.addGeo(g, C('#b4b0a8')); addBox(x - 0.3, za, x + 0.3, zb, 0.9);
    }
  }

  // ---------- coast: boulevard edge, sand and ocean ----------
  {
    const sand = buf('sand');
    sand.flat(EDGE, -EDGE - 400, EDGE + 90, EDGE + 400, 0.1, white, 16);
    const og = new THREE.PlaneGeometry(3000, 3000); og.rotateX(-Math.PI / 2);
    const ocean = new THREE.Mesh(og, M.water); ocean.position.set(EDGE + 90 + 1500, -0.4, 0); scene.add(ocean);
    addBox(EDGE + 70, -2000, 4000, 2000, 2);
    // ferris wheel on the beach
    const fx = nx(11) + P / 2, fz = nx(4) + P / 2 + 10, mt = buf('metal'), ne = buf('neon');
    const wheel = new THREE.Group();
    const rim = new THREE.Mesh(merge([new THREE.TorusGeometry(22, 0.5, 8, 64), new THREE.TorusGeometry(20, 0.25, 6, 64), ...Array.from({ length: 16 }, (_, k) => xf(new THREE.CylinderGeometry(0.15, 0.15, 44, 5), 0, 0, 0, 0, 0, k / 16 * Math.PI))]), new THREE.MeshStandardMaterial({ color: 0xf4f4f4, metalness: 0.6, roughness: 0.3 }));
    wheel.add(rim);
    const cabs = new THREE.Mesh(merge(Array.from({ length: 16 }, (_, k) => { const a = k / 16 * Math.PI * 2; return colorize(xf(new THREE.BoxGeometry(2.2, 2.4, 2.2), Math.cos(a) * 22, Math.sin(a) * 22 - 1.6, 0), ['#ff6fb5', '#7fe8ff', '#ffd27f', '#b18cff'][k % 4]); })), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
    wheel.add(cabs);
    const lightsR = new THREE.Mesh(new THREE.TorusGeometry(22.6, 0.18, 6, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff7ac8').multiplyScalar(1) })); wheel.add(lightsR); city.wheelLights = lightsR.material;
    wheel.position.set(fx, 26, fz); wheel.rotation.y = Math.PI / 2; scene.add(wheel); city.beachWheel = wheel; city.wheelCabs = cabs;
    for (const s of [-1, 1]) mt.addGeo(xf(new THREE.CylinderGeometry(0.5, 0.8, 30, 8), fx, 13, fz + s * 7, -s * 0.45, 0, 0), C('#e8e8e8'));
    addBox(fx - 3, fz - 9, fx + 3, fz + 9, 30);
    void ne;
  }

  // ---------- city edge walls + distant skyline ----------
  {
    const tr = buf('trim');
    for (const [x0, z0, x1, z1] of [[-EDGE - 6, -EDGE - 6, -EDGE - 4.5, EDGE + 6], [-EDGE - 6, -EDGE - 6, EDGE + 6, -EDGE - 4.5], [-EDGE - 6, EDGE + 4.5, EDGE + 6, EDGE + 6]]) {
      tr.box(x0, z0, x1, z1, 0, 1.1, C('#cfc8c0'), 1, 1, 0, tr); addBox(x0, z0, x1, z1, 2);
    }
    buf('walk').flat(-EDGE - 6, -EDGE - 6, -EDGE, EDGE + 6, CURB, white, 8); buf('walk').flat(-EDGE, -EDGE - 6, EDGE + 6, -EDGE, CURB, white, 8); buf('walk').flat(-EDGE, EDGE, EDGE + 6, EDGE + 6, CURB, white, 8);
    // far skyline ring (outside the drivable area)
    const fb = buf('neon', 'far');
    for (let k = 0; k < 340; k++) {
      const side = R.int(0, 2), along = R.range(-HALF - 500, HALF + 500), out = R.range(40, 900);
      let x, z; if (side === 0) { x = -EDGE - out; z = along; } else if (side === 1) { z = -EDGE - out; x = along; } else { z = EDGE + out; x = along; }
      const w = R.range(20, 50), d = R.range(20, 50), h = out > 300 ? R.range(70, 330) : R.range(15, 90), kind = h > 120 ? R.pick(['glass', 'glass', 'office']) : R.pick(['glass', 'office', 'resi', 'office']);
      const mat = M.facades[kind], tint = C(R.pick(tints[kind]));
      if (h > 140 && R() < 0.35) { // round skyline tower
        const r = Math.min(w, d) / 2, g = new THREE.CylinderGeometry(r, r, h, 24, 1, true), uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.round(2 * Math.PI * r / mat.userData.tw), uv.getY(i) * h / mat.userData.th);
        buf(kind, 'far').addGeo(xf(g, x, h / 2, z), tint); fb.addGeo(xf(new THREE.CylinderGeometry(r + 0.4, r + 0.4, 1.2, 24, 1, true), x, h - 2, z), C(R.pick(['#7fe8ff', '#ff6fb5', '#ffd27f'])));
        continue;
      }
      buf(kind, 'far').box(x - w / 2, z - d / 2, x + w / 2, z + d / 2, 0, h, tint, mat.userData.tw, mat.userData.th, R(), buf('roof', 'far'));
      if (h > 150) { const sw = w * 0.6, sd = d * 0.6; buf(kind, 'far').box(x - sw / 2, z - sd / 2, x + sw / 2, z + sd / 2, h, h + h * 0.12, tint, mat.userData.tw, mat.userData.th, R(), buf('roof', 'far')); fb.box(x - w / 2 - 0.1, z - d / 2 - 0.1, x + w / 2 + 0.1, z + d / 2 + 0.1, h - 2, h - 1, C(R.pick(['#7fe8ff', '#ff6fb5', '#ffffff', '#ffd27f'])), 1, 1); }
    }
  }

  // ---------- instanced props ----------
  // Instanced props, split into 330 m chunks so frustum culling, shadow culling and distance LOD work per chunk.
  city.lod = [];
  const inst = (geo, mat, items, fn, shadow = true, o = {}) => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const groups = new Map();
    if (o.chunk === false) groups.set(0, items);
    else for (const it of items) { const ix = it.it || it, k = Math.floor((ix.x + HALF + 10) / 330) * 10 + Math.floor((ix.z + HALF + 10) / 330); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
    const out = [];
    for (const list of groups.values()) {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      let cx = 0, cz = 0;
      list.forEach((it, i) => { e.set(0, it.ry || 0, 0); q.setFromEuler(e); fn ? fn(m, it) : m.compose(p.set(it.x, it.y ?? CURB, it.z), q, s.setScalar(it.s || 1)); im.setMatrixAt(i, m); if (o.color) im.setColorAt(i, o.color(it)); const ix = it.it || it; cx += ix.x; cz += ix.z; });
      if (o.color) im.instanceColor.needsUpdate = true;
      im.castShadow = shadow && quality !== 'low'; im.receiveShadow = true; im.computeBoundingSphere(); im.computeBoundingBox();
      if (o.order) im.renderOrder = o.order;
      scene.add(im); out.push(im);
      if (o.chunk !== false) city.lod.push({ mesh: im, x: cx / list.length, z: cz / list.length, far: o.far || 520 });
    }
    return o.chunk === false ? out[0] : out;
  };
  city.updateLOD = (cx, cz, mul = 1) => { for (const l of city.lod) l.mesh.visible = Math.hypot(l.x - cx, l.z - cz) < (l.far + 240) * mul; };
  // palms
  {
    const trunk = [], leaves = []; let y = 0, x = 0;
    for (let i = 0; i < 7; i++) { const dx = 0.04 * (2 * i + 1), r0 = 0.28 - i * 0.017; trunk.push(xf(new THREE.CylinderGeometry(r0 - 0.017, r0, 1.32, 6, 1, true), x + dx / 2, y + 0.65, 0, 0, 0, -Math.atan2(dx, 1.3))); x += dx; y += 1.3; }
    for (let i = 0; i < 3; i++) trunk.push(xf(new THREE.IcosahedronGeometry(0.2, 0), x + Math.cos(i * 2.1) * 0.28, y - 0.3, Math.sin(i * 2.1) * 0.28));
    for (let k = 0; k < 10; k++) {
      const g = new THREE.PlaneGeometry(4.6, 1.2, 6, 1), p = g.attributes.position, up = 0.25 + (k % 3) * 0.12;
      for (let i = 0; i < p.count; i++) { const t = (p.getX(i) + 2.3) / 4.6, L = t * 4.6, wy = p.getY(i), wf = Math.pow(1 - t, 0.55) * Math.min(1, t / 0.12); p.setXYZ(i, L, L * up - L * L * 0.11 - Math.abs(wy * wf) * 0.35, wy * wf); }
      g.computeVertexNormals(); leaves.push(xf(g, x, y, 0, 0, k / 10 * Math.PI * 2 + (k % 2) * 0.2, 0));
    }
    M.palmTrunk = std({ color: 0x8b6b52, roughness: 0.95 }); M.palmLeaf = std({ color: 0x3a8a4c, roughness: 0.75, side: THREE.DoubleSide });
    inst(merge(trunk), M.palmTrunk, palms); inst(merge(leaves), M.palmLeaf, palms);
  }
  // round trees
  {
    const trunkG = xf(new THREE.CylinderGeometry(0.16, 0.24, 3.2, 6), 0, 1.6, 0);
    const crown = merge([xf(new THREE.IcosahedronGeometry(1.9, 1), 0, 4.2, 0), xf(new THREE.IcosahedronGeometry(1.5, 0), 0.9, 3.6, 0.4), xf(new THREE.IcosahedronGeometry(1.4, 0), -0.8, 3.7, -0.5), xf(new THREE.IcosahedronGeometry(1.2, 0), 0.1, 5.3, 0.1)]);
    M.treeTrunk = std({ color: 0x6b4f3a, roughness: 1 }); M.leaves = std({ color: 0x4c8c3c, roughness: 0.85, flatShading: true });
    inst(trunkG, M.treeTrunk, trees); const col = new THREE.Color();
    inst(crown, M.leaves, trees, null, true, { color: () => col.setHSL(0.24 + R() * 0.08, 0.45, 0.35 + R() * 0.12) });
  }
  // umbrellas
  if (umbrellas.length) {
    const g = merge([xf(new THREE.ConeGeometry(1.6, 0.7, 10), 0, 2.4, 0), xf(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 5), 0, 1.2, 0)]);
    inst(g, std({ roughness: 0.8 }), umbrellas, null, true, { color: u => new THREE.Color(u.c) });
  }
  // street furniture
  {
    M.bench = std({ color: 0x6b4a32, roughness: 0.8 }); M.street = std({ color: 0x2e3238, roughness: 0.5, metalness: 0.6 });
    const benchWood = merge([...[0, 1, 2].map(k => xf(new THREE.BoxGeometry(1.9, 0.05, 0.12), 0, 0.46, -0.16 + k * 0.15)), ...[0, 1].map(k => xf(new THREE.BoxGeometry(1.9, 0.12, 0.04), 0, 0.68 + k * 0.17, -0.27, -0.2, 0, 0))]);
    const benchMetal = merge([-0.8, 0.8].map(x => merge([xf(new THREE.BoxGeometry(0.06, 0.44, 0.5), x, 0.22, 0), xf(new THREE.BoxGeometry(0.06, 0.5, 0.06), x, 0.7, -0.29, -0.2, 0, 0)])));
    inst(benchWood, M.bench, benches); inst(benchMetal, M.street, benches);
    inst(merge([xf(new THREE.CylinderGeometry(0.3, 0.27, 0.95, 12), 0, 0.48, 0), xf(new THREE.CylinderGeometry(0.33, 0.33, 0.08, 12), 0, 0.98, 0)]), std({ color: 0x3b4a3f, roughness: 0.6, metalness: 0.4 }), bins);
    inst(merge([xf(new THREE.CylinderGeometry(0.16, 0.2, 0.7, 10), 0, 0.35, 0), xf(new THREE.SphereGeometry(0.17, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.7, 0), xf(new THREE.CylinderGeometry(0.07, 0.07, 0.42, 8), 0, 0.48, 0, 0, 0, Math.PI / 2)]), std({ color: 0xc8261e, roughness: 0.5 }), hydrants);
    inst(merge([xf(new THREE.BoxGeometry(1.4, 0.6, 1.4), 0, 0.3, 0), xf(new THREE.IcosahedronGeometry(0.75, 1), 0, 1.0, 0, 0, 0, 0, 1, 0.7, 1)]), std({ color: 0x8a8580, roughness: 0.8, flatShading: true }), planters, null, true, { color: () => new THREE.Color().setHSL(0.27 + R() * 0.06, 0.5, 0.3) });
    // bus shelters: frame, roof, glass back, bench and a lit advert panel
    const fr = merge([xf(new THREE.BoxGeometry(4.2, 0.12, 1.8), 0, 2.7, -0.1), ...[-2, 2].map(x => xf(new THREE.BoxGeometry(0.1, 2.7, 0.1), x, 1.35, -0.9)), ...[-2, 2].map(x => xf(new THREE.BoxGeometry(0.1, 2.7, 0.1), x, 1.35, 0.6)), xf(new THREE.BoxGeometry(3, 0.06, 0.4), 0, 0.5, -0.65), xf(new THREE.BoxGeometry(0.3, 1.9, 1.2), 2.0, 1.5, -0.2)]);
    inst(fr, M.street, shelters);
    inst(xf(new THREE.BoxGeometry(3.9, 2.2, 0.04), 0, 1.5, -0.92), std({ color: 0x9fc4d8, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.35, depthWrite: false }), shelters, null, false);
    for (let c = 0; c < 4; c++) { const it = shelters.filter(q => q.ad === c); if (it.length) inst(merge([xf(adGeo(1.1, 1.7, c), 2.16, 1.5, -0.2, 0, Math.PI / 2, 0), xf(adGeo(1.1, 1.7, (c + 2) % 4), 1.84, 1.5, -0.2, 0, -Math.PI / 2, 0)]), M.ads, it, null, false); }
  }
  // overhead direction signs (gantries) on the main avenues
  {
    const mt = buf('metal'), sg = buf('signs');
    const sCell = (w, h, i) => { const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / 4); return g; };
    const gantry = (x, z, alongX, cells) => { // road runs along z (alongX false) or x
      const ry = alongX ? Math.PI / 2 : 0, c = Math.cos(ry), sn = Math.sin(ry), L = RH * 2 + 3;
      for (const o of [-L / 2, L / 2]) { const px = x + c * o, pz = z - sn * o; mt.addGeo(xf(new THREE.CylinderGeometry(0.25, 0.3, 7.6, 10), px, 3.8, pz), C('#9aa0a8')); addCircle(px, pz, 0.4); }
      mt.addGeo(xf(new THREE.BoxGeometry(L + 0.6, 0.5, 0.5), x, 7.3, z, 0, ry, 0), C('#9aa0a8'));
      cells.forEach((cell, n) => { const o = (n - (cells.length - 1) / 2) * 4.6; for (const f of [1, -1]) sg.addGeo(xf(sCell(4.2, 3, f > 0 ? cell : (cell + 2) % 4), x + c * o + sn * 0.32 * f, 6.2, z - sn * o + c * 0.32 * f, 0, ry + (f > 0 ? 0 : Math.PI), 0), white); mt.addGeo(xf(new THREE.BoxGeometry(4.4, 3.2, 0.5), x + c * o, 6.2, z - sn * o, 0, ry, 0), C('#0b4f2b')); });
    };
    gantry(nx(6), nx(2) + P / 2, false, [0, 1]); gantry(nx(6), nx(10) + P / 2, false, [0, 3]);
    gantry(nx(2) + P / 2, nx(4), true, [2, 0]); gantry(nx(9) + P / 2, nx(4), true, [1, 3]);
    // roadside billboards facing the boulevards
    billboard('all', nx(8) + P / 2, nx(1) + RH + 6, CURB, 0, 0); billboard('all', nx(3) + P / 2, nx(10) - RH - 6, CURB, Math.PI, 3); billboard('all', nx(10) - RH - 6, nx(6) + P / 2, CURB, -Math.PI / 2, 1);
  }
  // harbor: container cranes on the river quay, a cargo ship and parked semi trucks
  {
    const mt = buf('metal'), tr = buf('trim'), qz = nx(RIVER_ROW + 1) + RH + SW + 1; // quay strip at the north edge of the harbor blocks
    for (const cx of [nx(0) + 40, nx(1) + 30, nx(1) + 75]) {
      const col = C(cx > nx(1) + 50 ? '#d84a2a' : '#e8e4dc');
      for (const [a, b] of [[-6, 0], [6, 0], [-6, 12], [6, 12]]) { mt.addGeo(xf(new THREE.BoxGeometry(1, 30, 1), cx + a, 15, qz + b), col); addBox(cx + a - 0.6, qz + b - 0.6, cx + a + 0.6, qz + b + 0.6, 30); }
      for (const b of [0, 12]) mt.addGeo(xf(new THREE.BoxGeometry(13, 1.2, 1.2), cx, 29, qz + b), col);
      mt.addGeo(xf(new THREE.BoxGeometry(2.2, 1.6, 66), cx, 31, qz - 20), col);
      for (const s2 of [-1, 1]) mt.addGeo(xf(new THREE.BoxGeometry(0.25, 0.25, 28), cx + s2 * 0.6, 37, qz - 6, -0.27, 0, 0), col);
      mt.addGeo(xf(new THREE.BoxGeometry(4, 3, 5), cx, 29.5, qz - 3), C('#f2f2f2'));
    }
    // cargo ship moored in the river
    const sz = nx(RIVER_ROW) + RH + (nx(RIVER_ROW + 1) - nx(RIVER_ROW) - 2 * RH) * 0.62, sx0 = nx(0) + 14, sx1 = nx(1) - 18;
    const hull = new THREE.Shape(); hull.moveTo(0, -6); hull.lineTo(sx1 - sx0 - 10, -6); hull.quadraticCurveTo(sx1 - sx0 + 2, 0, sx1 - sx0 - 10, 6); hull.lineTo(0, 6); hull.closePath();
    const hg = new THREE.ExtrudeGeometry(hull, { depth: 8, bevelEnabled: false }); hg.rotateX(-Math.PI / 2); tr.addGeo(xf(hg, sx0, -4.6, sz), C('#1f3a5a'));
    tr.box(sx0, sz - 6, sx0 + 12, sz + 6, 3.4, 13, C('#f2f2f2'), 1, 1, 0, tr);
    for (let k = 0; k < 14; k++) { const x = sx0 + 15 + (k % 7) * 6.4, zz = sz - 5 + Math.floor(k / 7) * 5.2; const hh = 2 + (k % 3); for (let l = 0; l < hh; l++) tr.box(x, zz, x + 6, zz + 2.5, 3.4 + l * 2.6, 3.4 + l * 2.6 + 2.5, C(R.pick(['#c0392b', '#2471a3', '#d68910', '#1e8449', '#7d3c98'])), 1, 1, 0, tr); }
    // semi trucks parked in the harbor yards
    for (const [x, z, ry] of [[nx(0) + 72, nx(9) + 26, Math.PI / 2], [nx(0) + 72, nx(9) + 34, -Math.PI / 2], [nx(1) + 52, nx(9) + 30, Math.PI / 2]]) {
      const c = Math.cos(ry), sn = Math.sin(ry), P2 = (o, y, w, h, l, col) => tr.addGeo(xf(new THREE.BoxGeometry(w, h, l), x + sn * o, y, z + c * o, 0, ry, 0), C(col));
      P2(5.6, 1.9, 2.4, 2.6, 2.6, R.pick(['#c0392b', '#f2f2f2', '#2c3e50'])); P2(4.1, 1.3, 2.4, 1.4, 1.2, '#333333'); P2(-1.8, 2.3, 2.5, 2.9, 10, '#d8d8d8'); P2(-1.8, 0.55, 2.3, 0.4, 10, '#333333');
      for (const o of [5.8, 3.2, -5.2, -6.4]) for (const sx of [-1.05, 1.05]) tr.addGeo(xf(new THREE.CylinderGeometry(0.5, 0.5, 0.4, 12), x + sn * o + c * sx, 0.5, z + c * o - sn * sx, 0, ry, Math.PI / 2), C('#18181a'));
      if (Math.abs(sn) > 0.5) addBox(x - 7.5, z - 1.4, x + 7.5, z + 1.4, 3.5); else addBox(x - 1.4, z - 7.5, x + 1.4, z + 7.5, 3.5);
    }
  }
  const poly2 = pts => { const sh = new THREE.Shape(); sh.moveTo(...pts[0]); for (const q of pts.slice(1)) sh.lineTo(...q); sh.closePath(); return sh; };
  // marina: wooden piers into the ocean with moored yachts and sailboats
  {
    const tr = buf('trim'), x0 = EDGE + 82, boats = [];
    for (const pz of [300, 340, 380]) {
      tr.box(x0, pz - 1.4, x0 + 110, pz + 1.4, 0.1, 0.6, C('#8a6a4c'), 1, 1, 0, tr);
      for (let x = x0 + 4; x < x0 + 110; x += 6) for (const s2 of [-1, 1]) tr.addGeo(xf(new THREE.CylinderGeometry(0.18, 0.18, 2.2, 6), x, -0.4, pz + s2 * 1.5), C('#5c4632'));
      for (let k = 0; k < 7; k++) for (const s2 of [-1, 1]) if (R() < 0.75) boats.push({ x: x0 + 12 + k * 14 + R.range(-1, 1), z: pz + s2 * 6.5, ry: Math.PI / 2 + (s2 < 0 ? 0 : Math.PI), sail: R() < 0.4, s: R.range(0.85, 1.2), y: -0.25 });
    }
    tr.box(x0 - 8, 290, x0, 390, 0.1, 0.6, C('#8a6a4c'), 1, 1, 0, tr);
    const hs = new THREE.Shape(); hs.moveTo(-1.4, -4.5); hs.lineTo(1.4, -4.5); hs.lineTo(1.5, 2.5); hs.quadraticCurveTo(0, 6, -1.5, 2.5); hs.closePath();
    const hullG = new THREE.ExtrudeGeometry(hs, { depth: 1.3, bevelEnabled: true, bevelSize: 0.25, bevelThickness: 0.25, bevelSegments: 2 }); hullG.rotateX(-Math.PI / 2);
    const yacht = merge([hullG, xf(new THREE.BoxGeometry(2.2, 1, 3.2), 0, 1.8, -0.8), xf(new THREE.BoxGeometry(1.8, 0.7, 2), 0, 2.6, -1.2)]);
    const sailG = merge([xf(new THREE.CylinderGeometry(0.07, 0.07, 9, 5), 0, 5.6, 0.4), new THREE.ShapeGeometry(poly2([[0.6, 1.8], [0.5, 9.8], [3.6, 1.9]])).rotateY(-Math.PI / 2), new THREE.ShapeGeometry(poly2([[0.3, 2.2], [0.35, 8.4], [-1.8, 2.3]])).rotateY(-Math.PI / 2)]);
    inst(yacht, std({ color: 0xf6f6f6, roughness: 0.35 }), boats.filter(b => !b.sail));
    inst(merge([hullG.clone(), xf(new THREE.BoxGeometry(1.4, 0.6, 1.8), 0, 1.6, -1.2)]), std({ color: 0xeef2f6, roughness: 0.35 }), boats.filter(b => b.sail));
    inst(sailG, std({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), boats.filter(b => b.sail));
  }
  // streetlights
  {
    const pole = merge([xf(new THREE.CylinderGeometry(0.09, 0.14, 8, 8), 0, 4, 0), xf(new THREE.BoxGeometry(2.7, 0.1, 0.1), 1.3, 7.9, 0), xf(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 8), 0, 0.25, 0)]);
    M.pole = std({ color: 0x4d4b52, roughness: 0.5, metalness: 0.6 });
    M.lampHead = std({ color: 0x222222, emissive: 0xffe0b0, emissiveIntensity: 0.2 });
    inst(pole, M.pole, lamps); inst(xf(new THREE.BoxGeometry(0.9, 0.14, 0.38), 2.5, 7.85, 0), M.lampHead, lamps, null, false);
    // light pools on the ground (visible at night)
    M.pool = new THREE.MeshBasicMaterial({ map: T.glow, color: 0xffdcb8, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4 });
    const pg = new THREE.PlaneGeometry(13, 13); pg.rotateX(-Math.PI / 2);
    inst(pg, M.pool, lamps, (m, it) => m.makeTranslation(it.x + Math.cos(it.ry) * 2.5, 0.06, it.z - Math.sin(it.ry) * 2.5), false, { order: 2 });
    city.lampPositions = lamps;
  }
  // traffic signals (mast arm over the lanes), bulbs coloured per phase
  {
    const items = [];
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (let k = 0; k < 4; k++) {
      const [dx, dz] = DIRS[k]; if (!validNode(i - dx, j - dz)) continue;
      const [rx, rz] = rightOf(k), x = nx(i) - dx * (RH + 1.4) + rx * (RH + 1.4), z = nx(j) - dz * (RH + 1.4) + rz * (RH + 1.4);
      const ax = -rx, az = -rz;
      items.push({ x, z, ry: Math.atan2(-az, ax), node: i * (N + 1) + j, k }); addCircle(x, z, 0.3);
    }
    const pole = merge([xf(new THREE.CylinderGeometry(0.13, 0.17, 6.6, 8), 0, 3.3, 0), xf(new THREE.CylinderGeometry(0.08, 0.1, 6.4, 6), 3.2, 6.3, 0, 0, 0, Math.PI / 2), xf(new THREE.BoxGeometry(0.42, 1.3, 0.36), 5.6, 5.7, 0), xf(new THREE.BoxGeometry(0.4, 1.0, 0.3), 0, 3.2, -0.25), xf(new THREE.BoxGeometry(1.6, 0.4, 0.05), 2.6, 6.8, 0)]);
    inst(pole, std({ color: 0x2c3036, roughness: 0.6, metalness: 0.5 }), items);
    const bulbs = [];
    for (const it of items) for (let b = 0; b < 3; b++) bulbs.push({ it, b });
    const bg = new THREE.IcosahedronGeometry(0.16, 0);
    M.bulb = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const m = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const bim = inst(bg, M.bulb, bulbs, (mm, { it, b }) => { e.set(0, it.ry, 0); q.setFromEuler(e); v.set(5.6, 6.1 - b * 0.4, -0.2).applyQuaternion(q).add(new THREE.Vector3(it.x, 0, it.z)); mm.compose(v, q, new THREE.Vector3(1, 1, 1)); }, false, { chunk: false });
    city.signalBulbs = bim; city.signalItems = items;
    const dim = new THREE.Color(0x222222); for (let i = 0; i < bulbs.length; i++) bim.setColorAt(i, dim);
    bim.instanceColor.needsUpdate = true;
    void m;
  }

  // ---------- build merged meshes ----------
  const matFor = k => M.facades[k] || M[k];
  city.meshes = [];
  for (const [key, b] of Object.entries(bufs)) {
    if (b.empty) continue;
    const [mk] = key.split('|');
    const mesh = new THREE.Mesh(b.build(), matFor(mk));
    const flat = ['road', 'asphalt', 'decal', 'walk', 'plaza', 'sand', 'curb'].includes(mk);
    mesh.receiveShadow = true; mesh.castShadow = !flat && quality !== 'low';
    if (mk === 'decal') mesh.renderOrder = 1;
    scene.add(mesh); city.meshes.push(mesh);
  }

  // ---------- minimap base image (1 px = 1 m, offset by 760) ----------
  city.mapImage = (() => {
    const S = 1520, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), o = 760;
    g.fillStyle = '#2b2a35'; g.fillRect(0, 0, S, S);
    g.fillStyle = '#1d4e66'; g.fillRect(o + EDGE + 70, 0, S, S);
    g.fillStyle = '#b9a77f'; g.fillRect(o + EDGE, 0, 70, S);
    const col = { downtown: '#4a4458', midtown: '#433f50', residential: '#454552', suburb: '#3c4f3e', deco: '#544560', beach: '#b9a77f', industrial: '#3f4246', park: '#2f5a35', parking: '#3a3a42', hill: '#2f5a35', water: '#1d4e66' };
    for (let bi = 0; bi < N; bi++) for (let bj = 0; bj < N; bj++) { const t = blockType(bi, bj); g.fillStyle = col[t]; g.fillRect(o + nx(bi) + RH, o + nx(bj) + RH, P - 2 * RH, P - 2 * RH); }
    g.fillStyle = '#625c72'; for (const cc of colliders) if (cc.box && cc.x1 - cc.x0 < 120 && cc.h > 5 && cc.x0 > -EDGE && cc.x1 < EDGE) g.fillRect(o + cc.x0, o + cc.z0, cc.x1 - cc.x0, cc.z1 - cc.z0);
    g.fillStyle = '#8d8a9a'; for (let i = 0; i <= N; i++) { g.fillRect(o + nx(i) - RH, o - EDGE, RH * 2, EDGE * 2); g.fillRect(o - EDGE, o + nx(i) - RH, EDGE * 2, RH * 2); }
    return c;
  })();
  return city;
}

// Facade realism (shader): every pane of glass sits at a very slightly different angle in a real curtain wall, so each
// one catches the sky a little differently; walls darken toward the pavement where daylight can't reach (ground
// occlusion); and the lit windows at night vary in brightness from room to room.
function patchFacade(m, cols, rows, glass) {
  m.userData.fogPatched = true; m.customProgramCacheKey = () => 'facade' + (glass ? 'G' : 'W');
  m.onBeforeCompile = sh => {
    fogShader(sh);
    sh.uniforms.fGrid = { value: new THREE.Vector2(cols, rows) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWYf;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vWYf = ( modelMatrix * vec4( transformed, 1.0 ) ).y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 fGrid; varying float vWYf;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  vec2 fCell = floor( vMapUv * fGrid );
  float fH = fract( sin( dot( fCell, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ), fH2 = fract( fH * 7.13 + 0.37 );
  float fAO = mix( 0.6, 1.0, smoothstep( 0.4, 13.0, vWYf ) );
  diffuseColor.rgb *= ( ${glass ? '0.86 + 0.28 * fH' : '0.94 + 0.12 * fH'} ) * fAO;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  ${glass ? 'roughnessFactor = clamp( roughnessFactor + ( fH2 - 0.5 ) * 0.16, 0.03, 1.0 );' : ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  ${glass ? 'metalnessFactor *= 0.8 + 0.3 * fH;' : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance *= 0.7 + 0.6 * fH2;`);
  };
  m.needsUpdate = true;
}

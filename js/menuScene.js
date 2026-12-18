// Pixel-art title screen. A sunset waterfront is drawn by a tiny software renderer into a canvas a few hundred pixels
// tall, which the page blows up with hard pixel edges (a whole number of screen pixels per art pixel). The player's car
// drives down a wet causeway toward the skyline: lane marks, guard rail, lamps, palms and traffic stream past in
// perspective, the road sweeps gently left and right (the car leans into the bends), the Ferris wheel turns, windows and
// beacons blink, the water and the wet road shimmer with the sun and the neon, and now and then the car fires its nitro.
// Cars with hand-made rear art (the picture cars) use that art; any other car is photographed once from behind in 3D
// and turned into a pixel sprite (reduced palette, dark outline, lamp mask) at the same scale as the art.
import * as THREE from 'three';
import { REAR_ART } from './rearArt.js';
import { buildCar } from './carModels.js';
import { setFinish } from './vehicle.js';
import { plateTexture } from './plate.js';

// ---------------------------------------------------------------- colour + pixel helpers
const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bay = (x, y) => (B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const pk = (r, g, b) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
const C = h => pk(...rgb(h));
const mixA = (a, b, t) => [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t));
const mix = (ha, hb, t) => pk(...mixA(rgb(ha), rgb(hb), t));
const unp = c => [c & 255, (c >>> 8) & 255, (c >>> 16) & 255];
const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// a sprite / layer: width, height and packed ABGR pixels (alpha 0 = empty)
const spr = (w, h) => ({ w, h, d: new Uint32Array(w * h) });
function pset(s, x, y, c) { x = Math.floor(x); y = Math.floor(y); if (x >= 0 && y >= 0 && x < s.w && y < s.h) s.d[y * s.w + x] = c; }
function hspan(s, y, x0, x1, c) { y = Math.floor(y); if (y < 0 || y >= s.h) return; x0 = Math.max(0, Math.round(x0)); x1 = Math.min(s.w, Math.round(x1)); const o = y * s.w; for (let x = x0; x < x1; x++) s.d[o + x] = c; }
function rect(s, x0, y0, x1, y1, c) { for (let y = Math.round(y0); y < Math.round(y1); y++) hspan(s, y, x0, x1, c); }
function disc(s, cx, cy, r, c) { for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) { const dy = y + 0.5 - cy; if (Math.abs(dy) > r) continue; const w = Math.sqrt(r * r - dy * dy); hspan(s, y, cx - w, cx + w, c); } }
function poly(s, pts, c) {
  let y0 = 1e9, y1 = -1e9; for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
    const yc = y + 0.5, xs = [];
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; if ((a[1] <= yc) !== (b[1] <= yc)) xs.push(a[0] + (yc - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
    xs.sort((p, q) => p - q); for (let i = 0; i + 1 < xs.length; i += 2) hspan(s, y, xs[i], xs[i + 1], c);
  }
}
function line(s, x0, y0, x1, y1, c, w = 1) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let e = dx + dy;
  for (;;) { if (w > 1.2) disc(s, x0 + 0.5, y0 + 0.5, w / 2, c); else pset(s, x0, y0, c); if (x0 === x1 && y0 === y1) break; const e2 = 2 * e; if (e2 >= dy) { e += dy; x0 += sx; } if (e2 <= dx) { e += dx; y0 += sy; } }
}
// copy a sprite into another (opaque pixels only), optionally scaled (nearest) to w x h
function blit(dst, s, x, y, w = s.w, h = s.h, flip = false) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h); if (w < 1 || h < 1) return;
  const X0 = Math.max(0, x), X1 = Math.min(dst.w, x + w), Y0 = Math.max(0, y), Y1 = Math.min(dst.h, y + h);
  for (let j = Y0; j < Y1; j++) {
    const sy = Math.min(s.h - 1, Math.floor((j - y + 0.5) * s.h / h)), so = sy * s.w, o = j * dst.w;
    for (let i = X0; i < X1; i++) { let sx = Math.min(s.w - 1, Math.floor((i - x + 0.5) * s.w / w)); if (flip) sx = s.w - 1 - sx; const c = s.d[so + sx]; if (c >>> 24) dst.d[o + i] = c; }
  }
}
// additive light: a soft disc of colour, stepped with the ordered dither so it stays pixel-art
function glow(dst, cx, cy, r, col, k) {
  if (k <= 0.01 || r < 0.5) return;
  const X0 = Math.max(0, Math.floor(cx - r)), X1 = Math.min(dst.w - 1, Math.ceil(cx + r)), Y0 = Math.max(0, Math.floor(cy - r)), Y1 = Math.min(dst.h - 1, Math.ceil(cy + r));
  for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r; if (d >= 1) continue;
    const f = Math.floor(((1 - d) * (1 - d) * k) * 5 + bay(x, y)) / 5; if (f <= 0) continue;
    const i = y * dst.w + x, c = dst.d[i];
    dst.d[i] = pk(Math.min(255, (c & 255) + col[0] * f), Math.min(255, ((c >>> 8) & 255) + col[1] * f), Math.min(255, ((c >>> 16) & 255) + col[2] * f));
  }
}
// blend a colour over one pixel
function tint(dst, x, y, col, a) {
  if (x < 0 || y < 0 || x >= dst.w || y >= dst.h) return; const i = y * dst.w + x, c = dst.d[i];
  dst.d[i] = pk((c & 255) + (col[0] - (c & 255)) * a | 0, ((c >>> 8) & 255) + (col[1] - ((c >>> 8) & 255)) * a | 0, ((c >>> 16) & 255) + (col[2] - ((c >>> 16) & 255)) * a | 0);
}

// ---------------------------------------------------------------- tiny pixel fonts
// 3x5 (licence plate) and 5x7 (neon sign) glyphs, one string row per line
const F3 = { A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010', U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010', Z: '111001010100111', 0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110', 4: '101101111001001', 5: '111100110001110', 6: '011100110101010', 7: '111001010010010', 8: '010101010101010', 9: '010101011001110', '-': '000000111000000', _: '000000000000111', ' ': '000000000000000' };
const F5 = { M: ['10001', '11011', '11111', '10101', '10001', '10001', '10001'], I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'], A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'] };

// ---------------------------------------------------------------- palette (sunset, picked to match the picture)
const SKY = ['#1a1245', '#2b1860', '#45207a', '#6a2a8c', '#93338e', '#bf4489', '#e45a76', '#f97a5c', '#ff9d4f', '#ffbd5c'];
const P = {
  sunTop: '#fff1a8', sunBot: '#ff8a3a', cloudD: '#4a2a78', cloudM: '#7a3a8e', cloudL: '#c2508a', cloudE: '#ff9a6a',
  bFar: '#4b2f78', bFar2: '#5d3a86', bMid: '#2a1d55', bMidL: '#3c2a6e', bNear: '#1d1540', bNearL: '#3a2464', bEdge: '#8c4a8c',
  win: '#ffd27a', win2: '#ffb24a', winC: '#7fe6ff', neonC: '#4ff0ff', neonP: '#ff4fc8', neonV: '#b46bff',
  water0: '#e0628a', water1: '#8a3c8e', water2: '#3e2a72', water3: '#1e1745',
  road: '#2a2142', roadFar: '#6a3f78', line: '#d9d0f0', lineY: '#ffd27a', curb: '#9a86b8', walk: '#5a3e6e', walkL: '#6e4c80', wall: '#4a3866', wallL: '#7a6498',
  rail: '#8f86b0', railD: '#3a3254', post: '#2a2440', trunk: '#5a3848', trunkL: '#8a5458', trunkD: '#3a2434', leaf: '#1f4a46', leafL: '#3a7a5a', leafD: '#142e30', leafE: '#d2774a',
  pole: '#2e2846', poleL: '#5a5078', lampW: '#ffd9a8', out: '#0b0a0e'
};

// ---------------------------------------------------------------- roadside sprites, drawn natively at a few sizes
function palmSprite(H, seed) {
  const W = Math.round(H * 0.86), s = spr(W, H), r = rng(seed), u = H / 128;
  const bx = W * 0.5, lean = (r() - 0.5) * 14 * u, topY = H * 0.16;
  // trunk: gently curved, ringed, lit from the left (the sun)
  const n = Math.max(6, Math.round(H * 0.6));
  for (let i = 0; i <= n; i++) {
    const t = i / n, y = H - 1 - t * (H - 1 - topY), x = bx + lean * t * t, w = Math.max(1, (4.2 - 1.8 * t) * u);
    const ring = Math.floor((1 - t) * 26) % 2 === 0;
    hspan(s, y, x - w, x + w, C(ring ? P.trunk : P.trunkD)); hspan(s, y, x - w, x - w + Math.max(1, w * 0.6), C(P.trunkL));
  }
  const cx = bx + lean, cy = topY;
  // fronds: arcs that rise then droop, with leaflets hanging off them; back fronds darker
  const fr = 9, base = r() * 0.6;
  for (const pass of [0, 1]) for (let k = 0; k < fr; k++) {
    const back = k % 2 === 0; if ((pass === 0) !== back) continue;
    const a = base + k / fr * Math.PI * 2, dirx = Math.cos(a), up = Math.sin(a) * 0.35 - 0.2;
    const L = (34 + r() * 14) * u * (back ? 0.85 : 1), col = C(back ? P.leafD : P.leaf), lc = C(back ? P.leaf : P.leafL);
    let px = cx, py = cy;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16, x = cx + dirx * L * t, y = cy + (up * L * t) + 0.9 * L * t * t * 0.55;
      line(s, px, py, x, y, col, Math.max(1, 2.6 * u * (1 - t * 0.7)));
      if (i > 2 && i % 2 === 0) { const ll = (9 - 5 * t) * u; line(s, x, y, x + dirx * ll * 0.5, y + ll, i % 4 ? col : lc, Math.max(1, u * 0.9)); line(s, x, y, x - dirx * ll * 0.15, y + ll * 0.9, col, Math.max(1, u * 0.9)); }
      if (!back && i > 3 && i < 12) pset(s, x, y - Math.max(1, u), C(i < 7 ? P.leafE : P.leafL));   // sunset rim on the top edge
      px = x; py = y;
    }
  }
  for (let i = 0; i < 3; i++) disc(s, cx + (i - 1) * 2.6 * u, cy + 3 * u, Math.max(0.8, 1.8 * u), C('#2a1a20'));
  return s;
}
function lampSprite(H) {
  const W = Math.max(3, Math.round(H * 0.5)), s = spr(W, H), u = H / 64, x = W - 3 * u;
  rect(s, x - 1.2 * u, 6 * u, x + 1.2 * u, H, C(P.pole)); rect(s, x - 1.2 * u, 6 * u, x - 0.4 * u, H, C(P.poleL));
  for (let i = 0; i <= 20; i++) { const t = i / 20; pset(s, x - t * (W - 6 * u), 6 * u - Math.sin(t * Math.PI * 0.5) * 3 * u, C(P.pole)); if (u > 1.2) pset(s, x - t * (W - 6 * u), 6 * u - Math.sin(t * Math.PI * 0.5) * 3 * u + 1, C(P.pole)); }
  rect(s, 1 * u, 6 * u, 7 * u, 8.5 * u, C(P.pole)); rect(s, 2 * u, 8.5 * u, 6 * u, 9.6 * u, C(P.lampW));
  rect(s, x - 2.2 * u, H - 3 * u, x + 2.2 * u, H, C(P.pole));
  return s;
}
// a generic car seen from behind (the traffic), coloured per car
function trafficSprite(H, body) {
  const W = Math.round(H * 1.5), s = spr(W, H), u = H / 32, b = rgb(body), dk = pk(...mixA(b, [10, 8, 20], 0.45)), lt = pk(...mixA(b, [255, 230, 240], 0.3));
  poly(s, [[W * 0.2, H * 0.08], [W * 0.8, H * 0.08], [W * 0.92, H * 0.42], [W * 0.08, H * 0.42]], pk(...b));
  poly(s, [[W * 0.26, H * 0.14], [W * 0.74, H * 0.14], [W * 0.83, H * 0.4], [W * 0.17, H * 0.4]], C('#221d33'));
  rect(s, W * 0.02, H * 0.42, W * 0.98, H * 0.82, pk(...b)); rect(s, W * 0.02, H * 0.42, W * 0.98, H * 0.42 + Math.max(1, u), lt);
  rect(s, W * 0.02, H * 0.7, W * 0.98, H * 0.82, dk);
  rect(s, W * 0.05, H * 0.48, W * 0.3, H * 0.58, C('#ff2a3a')); rect(s, W * 0.7, H * 0.48, W * 0.95, H * 0.58, C('#ff2a3a'));
  rect(s, W * 0.38, H * 0.56, W * 0.62, H * 0.68, C('#e9e6f0'));
  rect(s, W * 0.06, H * 0.82, W * 0.26, H, C('#121018')); rect(s, W * 0.74, H * 0.82, W * 0.94, H, C('#121018'));
  return s;
}
const SIZES = [8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384];
function mipSet(make) { return SIZES.map(h => ({ h, s: make(h) })); }
function pickMip(set, h) { for (const m of set) if (m.h >= h) return m.s; return set[set.length - 1].s; }

// ---------------------------------------------------------------- the scene
export class MenuScene {
  constructor(renderer) {
    this.renderer = renderer;
    const cv = this.cv = document.createElement('canvas'); cv.id = 'menu-bg'; cv.setAttribute('aria-hidden', 'true');
    this.ctx = cv.getContext('2d');
    this.t = 0; this.S = 0; this.speed = 33; this.nitro = 0; this.nitroT = 6; this.cars = new Map(); this.puffs = []; this.frame = 0; this.curv = 0;
    this.tcars = [{ lane: -3.6, z: 70, v: 21, k: 0 }, { lane: 0, z: 150, v: 25, k: 1 }, { lane: -3.6, z: 230, v: 19, k: 2 }];
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  mount(parent) { parent.prepend(this.cv); this.thumb = document.getElementById('mn-thumb'); }

  // a whole number of screen pixels per art pixel, chosen so the picture is close to 270 art pixels tall
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3), dw = Math.max(64, Math.round(innerWidth * dpr)), dh = Math.max(64, Math.round(innerHeight * dpr));
    // tall phones: pick the scale by width instead, so the car (128 art pixels) keeps room beside it
    const tall = dw < dh * 0.8, ref = tall ? dw : dh, want = tall ? 200 : 270;
    let sc = 1, bd = 1e9; for (let s = 1; s <= 12; s++) { const d = Math.abs(Math.log(ref / s / want)); if (d < bd) { bd = d; sc = s; } }
    const W = Math.ceil(dw / sc), H = Math.ceil(dh / sc);
    this.cv.style.width = (W * sc / dpr) + 'px'; this.cv.style.height = (H * sc / dpr) + 'px';
    if (W === this.W && H === this.H) return;
    this.W = W; this.H = H; this.cv.width = W; this.cv.height = H;
    this.img = this.ctx.createImageData(W, H); this.fb = { w: W, h: H, d: new Uint32Array(this.img.data.buffer) };
    this.layout(); this.buildLayers();
  }
  layout() {
    const { W, H } = this, port = W < H * 0.8;           // matches the title screen's portrait CSS (max-aspect-ratio 4/5)
    this.port = port;
    // portrait: the car sits between the logo and the button stack
    this.yh = Math.round(H * (port ? 0.475 : 0.6));      // horizon: the far end of the road and the water line
    this.yc = Math.round(H * (port ? 0.645 : 0.865));    // the car's ground row
    this.carX = Math.round(port ? W * 0.5 : W * 0.665);   // the car's centre column
    this.vpX = Math.round(port ? W * 0.47 : W * 0.585);   // where the road meets the horizon
    this.F = 300; this.zc = 6;                            // 50 px per metre at the car (6 m ahead): the art's own scale
    this.camH = (this.yc - this.yh) / 50;
    this.camX = 3.6 - (this.carX - this.vpX) / 50;        // the car runs in the right-hand lane (x = 3.6)
    this.M = Math.round(H * 0.25);                        // spare width of the backdrop for the bends' sideways shift
    this.sunX = port ? Math.round(W * 0.26) : this.vpX - Math.round(H * 0.36); this.sunY = this.yh - Math.round(H * 0.05); this.sunR = Math.round(H * 0.11);
    this.cityX = this.vpX + Math.round(H * 0.12);
  }

  // ---------------------------------------------------------------- static layers (rebuilt on resize)
  buildLayers() {
    const { W, H, M, yh } = this, BW = W + 2 * M, r = rng(9);
    // sky + sun
    const sky = this.sky = spr(BW, yh + 1);
    const sk = SKY.map(rgb);
    for (let y = 0; y <= yh; y++) {
      const t = Math.pow(y / yh, 1.25) * (sk.length - 1), i = Math.min(sk.length - 2, Math.floor(t)), f = t - i;
      for (let x = 0; x < BW; x++) sky.d[y * BW + x] = pk(...sk[f > bay(x, y) ? i + 1 : i]);
    }
    const sx = this.sunX + M, sy = this.sunY, R = this.sunR, sT = rgb(P.sunTop), sB = rgb(P.sunBot);
    for (let y = Math.floor(sy - R * 2.4); y <= yh; y++) for (let x = Math.floor(sx - R * 2.4); x <= sx + R * 2.4; x++) {   // halo
      const d = Math.hypot(x - sx, y - sy) / (R * 2.4); if (d >= 1 || x < 0 || x >= BW || y < 0) continue;
      const f = (1 - d) * 0.55; if (f > bay(x, y) * 0.9) tint(sky, x, y, [255, 170, 90], Math.min(0.5, f));
    }
    for (let y = Math.floor(sy - R); y <= Math.min(yh, sy + R); y++) {
      const dy = y + 0.5 - sy; if (Math.abs(dy) > R) continue; const w = Math.sqrt(R * R - dy * dy), t = (y - (sy - R)) / (2 * R);
      const c = pk(...mixA(sT, sB, Math.min(1, Math.floor(t * 6 + bay(y, 3)) / 6)));
      hspan(sky, y, sx - w, sx + w, c);
    }
    // thin cloud bands across the sun and low sky
    for (let i = 0; i < 4; i++) { const y = sy - R * 0.2 + i * R * 0.28; hspan(sky, y, sx - R * (1.5 - i * 0.2), sx + R * (0.9 + i * 0.25), C(i % 2 ? P.cloudL : P.cloudM)); }
    // clouds: separate sprites that drift
    this.clouds = [];
    for (let i = 0; i < 9; i++) {
      const w = Math.round(H * (0.16 + r() * 0.3)), h = Math.round(w * (0.16 + r() * 0.08)), c = spr(w, h + 2);
      const n = 4 + Math.floor(r() * 4);
      for (let k = 0; k < n; k++) { const cx = w * (0.12 + 0.76 * k / (n - 1)) + (r() - 0.5) * w * 0.08, rr = h * (0.3 + r() * 0.5); disc(c, cx, h - rr * 0.6, rr, C(P.cloudM)); }
      rect(c, w * 0.04, h * 0.62, w * 0.96, h, C(P.cloudM));
      for (let y = 0; y < c.h; y++) for (let x = 0; x < w; x++) {   // lit underside, darker top, rim
        const i0 = y * w + x; if (!(c.d[i0] >>> 24)) continue;
        const below = y + 1 >= c.h || !(c.d[i0 + w] >>> 24), above = y === 0 || !(c.d[i0 - w] >>> 24), b2 = y + 2 >= c.h || !(c.d[i0 + 2 * w] >>> 24);
        c.d[i0] = C(below ? P.cloudE : b2 ? P.cloudL : above ? P.cloudD : (y < h * 0.45 && bay(x, y) < 0.5) ? P.cloudD : P.cloudM);
      }
      this.clouds.push({ s: c, x: r() * BW, y: Math.round(yh * (0.06 + r() * 0.62)), v: 1.2 + r() * 2.5 });
    }
    // skyline (far silhouettes, then the lit towers), bridge, far-shore palms
    const city = this.city = spr(BW, yh + 1), cx = this.cityX + M;
    this.blinks = []; this.wins = [];
    for (let x = 0; x < BW;) {   // far layer across the whole width
      const w = 4 + Math.floor(r() * 10), h = Math.round(H * (0.03 + r() * (Math.abs(x - cx) < H * 0.8 ? 0.16 : 0.07)));
      rect(city, x, yh - h, x + w, yh, C(r() < 0.5 ? P.bFar : P.bFar2));
      for (let k = 0; k < w * h / 18; k++) if (r() < 0.5) pset(city, x + 1 + r() * (w - 2), yh - h + 2 + r() * (h - 3), C(P.win2));
      x += w + (r() < 0.3 ? 2 : 0);
    }
    const tower = (x, w, h, kind, neon, layer) => {
      const top = yh - h, body = C(layer ? P.bNear : P.bMid), lit = C(layer ? P.bNearL : P.bMidL);
      if (kind === 'slant') poly(city, [[x, top + w * 0.6], [x + w, top], [x + w, yh], [x, yh]], body);
      else if (kind === 'spire') { rect(city, x, top, x + w, yh, body); poly(city, [[x + w * 0.2, top], [x + w * 0.5, top - h * 0.22], [x + w * 0.8, top]], body); line(city, x + w * 0.5, top - h * 0.22, x + w * 0.5, top - h * 0.32, body); this.blinks.push([x + w * 0.5, top - h * 0.32, 0]); }
      else if (kind === 'step') { rect(city, x, top + h * 0.12, x + w, yh, body); rect(city, x + w * 0.18, top + h * 0.04, x + w * 0.82, top + h * 0.12, body); rect(city, x + w * 0.34, top, x + w * 0.66, top + h * 0.04, body); }
      else rect(city, x, top, x + w, yh, body);
      rect(city, x, top + (kind === 'slant' ? w * 0.6 : kind === 'step' ? h * 0.12 : 0), x + Math.max(1, w * 0.16), yh, lit);   // sunlit edge
      pset(city, x, top + 1, C(P.bEdge));
      // windows: a grid, some lit warm, a few cool
      const cols = Math.floor((w - 2) / 2), rows = Math.floor((h - 4) / 3);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const wx = x + 1 + i * 2 + (w - cols * 2) / 2, wy = top + 4 + j * 3; if (kind === 'slant' && wy < top + w * 0.6 * (1 - (wx - x) / w) + 3) continue;
        const v = r(); if (v < 0.38) { const c = v < 0.06 ? P.winC : v < 0.25 ? P.win : P.win2; pset(city, wx, wy, C(c)); if (r() < 0.06) this.wins.push([wx, wy, c, r() * 10]); }
      }
      // neon trim on the roof
      if (neon) { const nc = C(neon); if (kind === 'slant') line(city, x, top + w * 0.6, x + w - 1, top, nc); else if (kind === 'step') { hspan(city, top + h * 0.12, x, x + w, nc); hspan(city, top, x + w * 0.34, x + w * 0.66, nc); } else hspan(city, top, x, x + w, nc); rect(city, x, top, x + 1, top + Math.min(h, 14), nc); }
      if (kind !== 'spire' && r() < 0.5) { const ax = Math.round(x + w * (0.3 + r() * 0.4)), ah = Math.round(4 + r() * 6); line(city, ax, top, ax, top - ah, body); this.blinks.push([ax, top - ah - 1, r() * 3]); }
    };
    const T = [ // [offset from the city centre (in heights), width, height, kind, neon, layer]
      [-0.66, 0.05, 0.16, 'box', null, 0], [-0.58, 0.06, 0.24, 'box', P.neonC, 0], [-0.5, 0.05, 0.19, 'step', null, 0], [-0.4, 0.07, 0.33, 'box', P.neonP, 0],
      [-0.3, 0.06, 0.27, 'slant', P.neonC, 0], [-0.2, 0.08, 0.46, 'spire', P.neonP, 0], [-0.1, 0.06, 0.36, 'box', P.neonC, 0], [0.0, 0.07, 0.42, 'box', P.neonC, 0],
      [0.09, 0.06, 0.3, 'step', P.neonV, 0], [0.18, 0.07, 0.38, 'slant', P.neonP, 0], [0.28, 0.06, 0.25, 'box', P.neonC, 0], [0.38, 0.05, 0.2, 'box', null, 0], [0.46, 0.07, 0.29, 'step', P.neonC, 0],
      [-0.46, 0.06, 0.15, 'box', null, 1], [-0.26, 0.07, 0.21, 'box', P.neonC, 1], [-0.05, 0.08, 0.26, 'box', P.neonP, 1], [0.12, 0.07, 0.2, 'step', null, 1], [0.3, 0.06, 0.16, 'box', P.neonC, 1]
    ];
    for (const [o, w, h, k, n, l] of T) tower(Math.round(cx + o * H * 1.15), Math.max(4, Math.round(w * H)), Math.round(h * H), k, n, l);
    // the bridge: a long causeway along the horizon from the left edge into the city, with lamps
    const bx1 = cx - Math.round(H * 0.72), deckY = yh - Math.max(3, Math.round(H * 0.022));
    rect(city, 0, deckY, bx1, deckY + 2, C('#2b1f4a')); hspan(city, deckY - 1, 0, bx1, C('#5a3a7a'));
    for (let x = 4; x < bx1; x += 9) { rect(city, x, deckY + 2, x + 2, yh + 1, C('#24183f')); if ((x / 9 | 0) % 2 === 0) pset(city, x, deckY - 2, C(P.win)); }
    // far-shore palms (small silhouettes at the water line)
    for (let i = 0; i < 7; i++) {
      const x = cx + (r() - 0.5) * H * 1.3, h = 8 + r() * 8; line(city, x, yh, x + 1, yh - h, C('#1a1236'));
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; line(city, x + 1, yh - h, x + 1 + Math.cos(a) * 5, yh - h + Math.abs(Math.sin(a)) * 3 + 1, C('#1a1236')); }
    }
    // the right-hand shore: a low building with a big pink "MIAMI" neon sign, palms and shrubs
    const shore = this.shore = spr(BW, yh + 1), sxR = (this.port ? W * 0.8 : W * 0.89) + M, bw = Math.round(H * 0.3), bh = Math.round(H * 0.09);
    rect(shore, sxR - bw * 0.5, yh - bh, sxR + bw * 0.6, yh + 1, C('#2c2150')); hspan(shore, yh - bh, sxR - bw * 0.5, sxR + bw * 0.6, C('#6a4a8a'));
    for (let y = yh - bh + 3; y < yh - 1; y += 3) for (let x = sxR - bw * 0.46; x < sxR + bw * 0.56; x += 3) if (r() < 0.7) rect(shore, x, y, x + 2, y + 1, C(r() < 0.3 ? P.win2 : P.win));
    const sgW = 40, sgH = 13, sgX = Math.round(sxR - bw * 0.05), sgY = yh - bh - sgH - 3;
    rect(shore, sgX - 1, sgY - 1, sgX + sgW + 1, sgY + sgH + 1, C('#120c24')); rect(shore, sgX, sgY, sgX + sgW, sgY + sgH, C('#2a1640'));
    line(shore, sgX + 6, sgY + sgH + 1, sgX + 6, yh - bh, C('#120c24')); line(shore, sgX + sgW - 6, sgY + sgH + 1, sgX + sgW - 6, yh - bh, C('#120c24'));
    this.sign = { x: sgX, y: sgY, w: sgW, h: sgH };
    for (let i = 0; i < 4; i++) { const x = sxR - bw * 0.7 + i * bw * 0.45 + r() * 6; disc(shore, x, yh - 2, 3 + r() * 3, C('#173a34')); }
    // water: the sky's colours mirrored and darkened, with the sun's broken reflection and the towers' light columns
    const wh = H - yh, water = this.water = spr(BW, wh);
    const w0 = rgb(P.water0), w1 = rgb(P.water1), w2 = rgb(P.water2), w3 = rgb(P.water3);
    for (let y = 0; y < wh; y++) {
      const t = y / wh, a = t < 0.12 ? mixA(w0, w1, t / 0.12) : t < 0.45 ? mixA(w1, w2, (t - 0.12) / 0.33) : mixA(w2, w3, Math.min(1, (t - 0.45) / 0.5));
      const b = t < 0.12 ? mixA(w0, w1, Math.min(1, t / 0.12 + 0.25)) : mixA(w2, w3, Math.min(1, t + 0.2));
      for (let x = 0; x < BW; x++) water.d[y * BW + x] = pk(...((hash(x >> 2, y) < 0.18 && y % 2) ? b : a));
    }
    const sunC = [rgb('#ffd27a'), rgb('#ff9a4a'), rgb('#ff6a5a')];
    for (let y = 0; y < wh; y++) { const w = this.sunR * (0.9 - y / wh * 0.5), n = 3 + (y % 3); for (let k = 0; k < n; k++) { if (hash(k, y * 7) < 0.4) continue; const x0 = sx - w + hash(y, k) * 2 * w, l = 2 + hash(k * 3, y) * w * 0.4; hspan(water, y, x0, x0 + l, pk(...sunC[Math.min(2, (y / wh * 3) | 0)])); } }
    for (const [x0, y0] of this.blinks) for (let y = 1; y < wh * 0.4; y += 2) if (hash(x0 | 0, y) < 0.55) pset(water, x0, y, C(P.neonP));
    for (let x = 0; x < BW; x++) { const c = city.d[(yh - 3) * BW + x]; if (c >>> 24 && hash(x, 5) < 0.5) for (let y = 1; y < 10; y += 2) if (hash(x, y) < 0.5) water.d[y * BW + x] = c; }
  }

  // ---------------------------------------------------------------- car sprites
  setCar(def, custom = {}, plate = '') {
    const key = def.id + '|' + JSON.stringify(custom || {}) + '|' + plate;
    if (this.carKey === key) return; this.carKey = key;
    if (this.cars.has(key)) { this.car = this.cars.get(key); return; }
    const art = def.art && REAR_ART[def.id];
    if (art) {
      const im = new Image();
      im.onload = () => { const c = this.fromArt(im, art, plate); this.cars.set(key, c); if (this.carKey === key) this.car = c; };
      im.src = `assets/art/${def.id}_rear.png`;
    } else {
      let c = null; try { c = this.snapshot(def, custom, plate); } catch (e) { console.warn('menu car snapshot failed', e); }
      if (c) this.cars.set(key, c); this.car = c;
    }
  }
  fromArt(im, art, plate) {
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0); const data = new Uint32Array(g.getImageData(0, 0, cv.width, cv.height).data.buffer);
    const frames = [], masks = [];
    for (let f = 0; f < 3; f++) {
      const s = spr(art.w, art.h), m = new Uint8Array(art.w * art.h);
      for (let y = 0; y < art.h; y++) for (let x = 0; x < art.w; x++) { s.d[y * art.w + x] = data[y * cv.width + f * art.w + x]; m[y * art.w + x] = data[(y + art.h) * cv.width + f * art.w + x] & 255; }
      const pr = art.plate[f]; if (pr) this.plateText(s, pr, plate);
      frames.push(s); masks.push(m);
    }
    return this.finishCar(frames, masks, art.tips, art.ground);
  }
  plateText(s, [px, py, pw, ph], text, clear = false) {
    if (clear) { for (let y = py; y < py + ph; y++) for (let x = px; x < px + pw; x++) pset(s, x, y, C('#f3f2ec')); }
    const t = String(text || '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0, Math.max(1, Math.floor((pw + 1) / 4)));
    if (!t) return;
    const tw = t.length * 4 - 1, x0 = Math.round(px + (pw - tw) / 2), y0 = Math.round(py + (ph - 5) / 2), ink = C('#1c2046');
    for (let i = 0; i < t.length; i++) { const g = F3[t[i]] || F3[' ']; for (let k = 0; k < 15; k++) if (g[k] === '1') pset(s, x0 + i * 4 + (k % 3), y0 + Math.floor(k / 3), ink); }
  }
  finishCar(frames, masks, tips, ground) {
    // lamp columns (for the streaks on the wet road) and a soft halo map around the lit pixels
    const w = frames[0].w, h = frames[0].h, out = { frames, masks, tips, ground, w, h, halo: [], cols: [] };
    for (let f = 0; f < 3; f++) {
      const m = masks[f], halo = new Float32Array(w * h), cols = new Map();
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] > 150) { cols.set(x, Math.max(cols.get(x) || 0, y)); for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const X = x + dx, Y = y + dy, d = Math.hypot(dx, dy) / 4.5; if (X >= 0 && Y >= 0 && X < w && Y < h && d < 1) halo[Y * w + X] = Math.max(halo[Y * w + X], (1 - d) * (m[y * w + x] / 255)); } }
      out.halo.push(halo); out.cols.push([...cols.entries()]);
    }
    return out;
  }
  envTex() {
    if (this._env) return this._env;
    const es = new THREE.Scene(), g = new THREE.SphereGeometry(10, 32, 16);
    const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vP; void main(){ float y = normalize(vP).y; vec3 top = vec3(0.16,0.08,0.42), mid = vec3(1.0,0.42,0.3), low = vec3(0.07,0.04,0.12); vec3 c = y > 0.0 ? mix(mid, top, pow(y, 0.6)) : mix(mid * 0.5, low, pow(-y, 0.5)); gl_FragColor = vec4(c * 1.1, 1.0); }' });
    es.add(new THREE.Mesh(g, mat));
    const pm = new THREE.PMREMGenerator(this.renderer); this._env = pm.fromScene(es, 0.02).texture; pm.dispose(); g.dispose(); mat.dispose();
    return this._env;
  }
  // photograph a 3D car from behind at the art's scale (0.02 m per pixel, ground on row 93) and make it pixel art
  snapshot(def, custom, plate) {
    const R = this.renderer, Wd = 128, Hd = 96, SS = 4, G = 93, D = 6, hc = 1.45;
    const m = buildCar(def, custom || {}, { lite: false });
    if (m.paint) setFinish(m.paint, custom && custom.finish);
    if (m.tail) m.tail.emissiveIntensity = 1.8; if (m.brake) m.brake.visible = false; if (m.rev) m.rev.visible = false;
    if (custom && custom.underglow && m.setUnderglow) m.setUnderglow(null);
    const sc = new THREE.Scene(); sc.environment = this.envTex(); sc.add(m.group);
    sc.add(new THREE.HemisphereLight(0x9a86ff, 0x1a0e24, 0.75));
    const key = new THREE.DirectionalLight(0xffe6f0, 1.5); key.position.set(2.5, 9, m.rear - 4); sc.add(key);
    const rim = new THREE.DirectionalLight(0xff9a5a, 1.5); rim.position.set(-3, 6, 8); sc.add(rim);
    // second pass for the lamp mask: lamps white, everything else black (depth-correct)
    const black = new THREE.MeshBasicMaterial({ color: 0 }), white = new THREE.MeshBasicMaterial({ color: 0xff0000 }), green = new THREE.MeshBasicMaterial({ color: 0x00ff00 }), swaps = [];
    const lampMats = new Set([m.tail].filter(Boolean)), ptex = plateTexture(), isPlate = x => x && x.map === ptex;
    const pick = x => lampMats.has(x) ? white : isPlate(x) ? green : black;
    m.group.traverse(o => { if (o.isMesh) swaps.push([o, o.material]); });
    const r0 = G - hc / 0.02, Hf = 2 * (Hd - r0), fov = 2 * Math.atan(Hf / 2 * 0.02 / D) * 180 / Math.PI;
    const cam = new THREE.PerspectiveCamera(fov, Wd / Hf, 0.1, 60);
    cam.position.set(0, hc, m.rear - D); cam.lookAt(0, hc, m.rear + 10); cam.setViewOffset(Wd, Hf, 0, Hf / 2 - r0, Wd, Hd); cam.updateProjectionMatrix();
    const half = !R.capabilities.textureTypeReadable || R.capabilities.textureTypeReadable(THREE.HalfFloatType), type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const rt = new THREE.WebGLRenderTarget(Wd * SS, Hd * SS, { type, depthBuffer: true });
    const prevRT = R.getRenderTarget(), prevCol = new THREE.Color(), prevA = R.getClearAlpha(); R.getClearColor(prevCol);
    const frames = [], masks = [], tipsAll = [];
    const buf = half ? new Uint16Array(Wd * SS * Hd * SS * 4) : new Uint8Array(Wd * SS * Hd * SS * 4);
    const yaws = [0, 0.09, -0.09];
    try {
      for (let f = 0; f < 3; f++) {
        m.group.rotation.y = yaws[f]; m.group.updateMatrixWorld(true);
        R.setRenderTarget(rt); R.setClearColor(0x000000, 0); R.clear(); R.render(sc, cam);
        R.readRenderTargetPixels(rt, 0, 0, Wd * SS, Hd * SS, buf);
        const px = this.toPixels(buf, half, Wd, Hd, SS);
        for (const [o, mt] of swaps) o.material = Array.isArray(mt) ? mt.map(pick) : pick(mt);
        R.setClearColor(0x000000, 0); R.clear(); R.render(sc, cam); R.readRenderTargetPixels(rt, 0, 0, Wd * SS, Hd * SS, buf);
        for (const [o, mt] of swaps) o.material = mt;
        const { lamp: lm, plate: pr } = this.lampMask(buf, half, Wd, Hd, SS);
        for (let i = 0; i < lm.length; i++) if (lm[i] && (px.s.d[i] >>> 24)) { px.m[i] = lm[i]; if (lm[i] > 200) px.s.d[i] = C('#ff3a3a'); }
        if (pr) this.plateText(px.s, pr, plate, true);
        frames.push(px.s); masks.push(px.m);
        const tips = []; for (const e of m.exhausts || []) { const v = e.clone().applyMatrix4(m.group.matrixWorld).project(cam); tips.push([(v.x + 1) / 2 * Wd, (1 - v.y) / 2 * Hd]); }
        tipsAll.push(tips);
      }
    } finally { for (const [o, mt] of swaps) o.material = mt; R.setRenderTarget(prevRT); R.setClearColor(prevCol, prevA); rt.dispose(); sc.remove(m.group); if (m.dispose) m.dispose(); black.dispose(); white.dispose(); green.dispose(); }
    // sit the car on its tyres (they stand further ahead than the tail, so perspective lifts them a little)
    let low = 0; for (const f of frames) for (let i = f.d.length - 1; i >= 0; i--) if (f.d[i] >>> 24) { low = Math.max(low, Math.floor(i / Wd)); break; }
    return this.finishCar(frames, masks, tipsAll, low || G);
  }
  lampMask(buf, half, Wd, Hd, SS) {
    const out = new Uint8Array(Wd * Hd), W4 = Wd * SS, dec = half ? v => THREE.DataUtils.fromHalfFloat(v) : v => v / 255;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) {
      let n = 0, g = 0; for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) { const o = (((Hd - 1 - y) * SS + j) * W4 + x * SS + i) * 4; if (dec(buf[o]) > 0.5) n++; if (dec(buf[o + 1]) > 0.5) g++; }
      if (n >= SS * SS * 0.35) out[y * Wd + x] = n >= SS * SS * 0.7 ? 255 : 150;
      if (g >= SS * SS * 0.5) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    return { lamp: out, plate: x1 - x0 >= 8 && y1 - y0 >= 3 ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : null };
  }
  toPixels(buf, half, Wd, Hd, SS) {
    const s = spr(Wd, Hd), m = new Uint8Array(Wd * Hd), W4 = Wd * SS, rgbs = [], idx = [];
    const dec = half ? v => THREE.DataUtils.fromHalfFloat(v) : v => v / 255;
    const aces = x => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
    const enc = x => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055) * 255;
    for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) { const o = (((Hd - 1 - y) * SS + (SS - 1 - j)) * W4 + x * SS + i) * 4, al = dec(buf[o + 3]); if (al > 0.5) { r += dec(buf[o]); g += dec(buf[o + 1]); b += dec(buf[o + 2]); a++; } }
      if (a < SS * SS * 0.5) continue;
      r /= a; g /= a; b /= a;
      const e = 0.95, c = [enc(aces(r * e)), enc(aces(g * e)), enc(aces(b * e))];
      rgbs.push(c); idx.push(y * Wd + x);
    }
    // a small palette (k-means), so the car reads as flat pixel-art bands
    const K = Math.min(11, rgbs.length); let cen = [];
    const byL = rgbs.map((c, i) => [c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11, i]).sort((p, q) => p[0] - q[0]);
    for (let k = 0; k < K; k++) cen.push(rgbs[byL[Math.floor((k + 0.5) / K * byL.length)][1]].slice());
    const asg = new Int32Array(rgbs.length);
    for (let it = 0; it < 7; it++) {
      const sum = cen.map(() => [0, 0, 0, 0]);
      for (let i = 0; i < rgbs.length; i++) { let bi = 0, bd = 1e12; const c = rgbs[i]; for (let k = 0; k < K; k++) { const q = cen[k], d = (c[0] - q[0]) ** 2 * 0.3 + (c[1] - q[1]) ** 2 * 0.59 + (c[2] - q[2]) ** 2 * 0.11; if (d < bd) { bd = d; bi = k; } } asg[i] = bi; const S2 = sum[bi]; S2[0] += c[0]; S2[1] += c[1]; S2[2] += c[2]; S2[3]++; }
      cen = cen.map((q, k) => sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : q);
    }
    for (let i = 0; i < rgbs.length; i++) { const q = cen[asg[i]]; s.d[idx[i]] = pk(Math.round(q[0]), Math.round(q[1]), Math.round(q[2])); }
    // one-pixel dark outline
    const src = s.d.slice(), out = C(P.out);
    for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) { const i = y * Wd + x; if (src[i] >>> 24) continue; if ((x > 0 && src[i - 1] >>> 24) || (x < Wd - 1 && src[i + 1] >>> 24) || (y > 0 && src[i - Wd] >>> 24) || (y < Hd - 1 && src[i + Wd] >>> 24)) s.d[i] = out; }
    return { s, m };
  }

  // ---------------------------------------------------------------- per frame
  project(x, z) { return this.vpX + this.F * (x - this.camX) / z + this.F * this.curv * z * 0.5; }
  sprites() {
    if (this.palms) return;
    this.palms = [mipSet(h => palmSprite(h, 7)), mipSet(h => palmSprite(h, 21)), mipSet(h => palmSprite(h, 44))];
    this.lamp = mipSet(lampSprite);
    this.traffic = ['#e8e4f0', '#3a6ee8', '#1c1a24', '#c8303a'].map(c => mipSet(h => trafficSprite(Math.max(4, Math.round(h / 3)), c)));
  }
  render(dt) {
    if (!this.fb) return;
    this.sprites();
    dt = Math.min(0.05, dt); this.t += dt; this.frame++;
    const { W, H, M, yh, F, camH, fb } = this, BW = W + 2 * M, t = this.t;
    // gentle S-bends; nitro bursts now and then
    this.curv = 0.00042 * Math.sin(t * 0.12) + 0.00016 * Math.sin(t * 0.31 + 1.3);
    this.nitroT -= dt; if (this.nitroT <= 0 && this.nitro <= 0) { this.nitro = 1.4; this.nitroT = 9 + Math.random() * 6; }
    const boost = this.nitro > 0 ? Math.min(1, this.nitro / 0.3, (1.4 - this.nitro) / 0.2 + 0.2) : 0; this.nitro = Math.max(0, this.nitro - dt);
    const v = this.speed * (1 + 0.55 * boost); this.S += v * dt;
    const shift = Math.round(this.F * this.curv * 200 * 0.5), off = M + shift, shake = boost > 0.5 && (this.frame & 2) ? 1 : 0;
    const d = fb.d;
    // sky
    const sky = this.sky.d;
    for (let y = 0; y <= yh; y++) { const so = y * BW + off, o = y * W; for (let x = 0; x < W; x++) d[o + x] = sky[so + x]; }
    // clouds drift left (wrapping round the backdrop)
    for (const c of this.clouds) { c.x -= c.v * dt; if (c.x < -c.s.w) c.x += BW + c.s.w; blit(fb, c.s, c.x - off, c.y); }
    // skyline + bridge, then the turning Ferris wheel, then the near shore
    this.over(this.city, off);
    this.wheel(off, t);
    this.over(this.shore, off);
    this.neonSign(off, t);
    // blinking beacons and a few windows switching
    for (const [x, y, ph] of this.blinks) { if (Math.sin(t * 3 + ph * 5) > 0.2) { const X = Math.round(x - off), Y = Math.round(y); if (X >= 0 && X < W && Y >= 0) { d[Y * W + X] = C('#ff3a4a'); glow(fb, X + 0.5, Y + 0.5, 3, [200, 40, 60], 0.6); } } }
    for (const [x, y, c, ph] of this.wins) { const X = Math.round(x - off), Y = Math.round(y); if (X >= 0 && X < W && Y >= 0 && Y <= yh) d[Y * W + X] = Math.sin(t * 0.4 + ph) > 0 ? C(c) : C(P.bMid); }
    // the water below the horizon, each row wobbling sideways
    const wat = this.water.d, wh = H - yh;
    for (let j = 1; j < wh; j++) { const wb = Math.round(Math.sin(t * 2.2 + j * 0.9) * (0.6 + j * 0.035)), so = j * BW + off + wb, o = (yh + j) * W; for (let x = 0; x < W; x++) { const sx = so + x; d[o + x] = wat[sx < 0 ? 0 : sx >= wat.length ? wat.length - 1 : sx]; } }
    // the causeway, row by row from the horizon down
    this.road(off - M, t);
    // traffic, palms and lamps, far to near
    this.props(t, dt, v);
    // the player's car
    this.drawCar(t, dt, boost, shake);
    // speed lines during the nitro
    if (boost > 0.3) for (let i = 0; i < 10; i++) { const a = hash(i, this.frame >> 1) * Math.PI * 2, r0 = H * (0.35 + hash(i * 7, this.frame >> 1) * 0.3), l = H * 0.12 * boost; line(fb, this.vpX + Math.cos(a) * r0, yh + Math.sin(a) * r0 * 0.6, this.vpX + Math.cos(a) * (r0 + l), yh + Math.sin(a) * (r0 + l) * 0.6, C('#f4eaff')); }
    this.ctx.putImageData(this.img, 0, 0);
    // the little live picture in the welcome banner: the skyline and the water
    if (this.thumb && this.frame % 12 === 1 && this.thumb.offsetParent) {
      const g = this.thumbCtx || (this.thumbCtx = this.thumb.getContext('2d')), cw = Math.round(H * 1.3), ch = Math.round(cw * this.thumb.height / this.thumb.width);
      g.imageSmoothingEnabled = false; g.drawImage(this.cv, Math.max(0, Math.min(W - cw, this.cityX - shift - cw * 0.55)), Math.max(0, yh - Math.round(ch * 0.78)), cw, ch, 0, 0, this.thumb.width, this.thumb.height);
    }
  }
  over(layer, off) { const { W, fb } = this, BW = layer.w, d = fb.d, s = layer.d; for (let y = 0; y < layer.h && y < fb.h; y++) { const so = y * BW + off, o = y * W; for (let x = 0; x < W; x++) { const c = s[so + x]; if (c >>> 24) d[o + x] = c; } } }
  wheel(off, t) {
    const { H, yh, fb } = this, cx = (this.port ? this.W * 0.84 : this.W * 0.79) - off + this.M, R = Math.round(H * 0.095), cy = yh - Math.round(H * 0.035) - R;
    const leg = C('#2a1d4a'), rim = C('#e05ab8'), rimD = C('#8a2e8a');
    line(fb, cx, cy, cx - R * 0.55, yh, leg, 2); line(fb, cx, cy, cx + R * 0.55, yh, leg, 2);
    for (let a = 0; a < Math.PI * 2; a += 1 / R) { pset(fb, cx + Math.cos(a) * R, cy + Math.sin(a) * R, rim); pset(fb, cx + Math.cos(a) * (R - 2), cy + Math.sin(a) * (R - 2), rimD); }
    const n = 16, rot = t * 0.12;
    for (let k = 0; k < n; k++) {
      const a = rot + k / n * Math.PI * 2, x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      line(fb, cx, cy, x, y, rimD);
      rect(fb, x - 1, y, x + 2, y + 3, C(k % 3 === 0 ? '#ffd27a' : '#5a3a8a'));
      if (Math.sin(t * 4 + k * 1.7) > 0) { pset(fb, x, y - 1, C('#ffe0f4')); }
    }
    disc(fb, cx + 0.5, cy + 0.5, 2, C('#ffd0f0'));
  }
  neonSign(off, t) {
    const s = this.sign, x0 = Math.round(s.x - off), y0 = s.y + 3, fb = this.fb, flick = Math.sin(t * 9) > -0.95 || Math.sin(t * 1.3) < 0.9;
    const col = flick ? C('#ff5ad2') : C('#a0307a');
    const word = 'MIAMI'; let x = x0 + 3;
    for (const ch of word) { const g = F5[ch]; for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) if (g[j][i] === '1') pset(fb, x + i + Math.floor((6 - j) / 3), y0 + j, col); x += ch === 'I' ? 6 : 7; }
    for (let i = 0; i < s.w; i++) { pset(fb, x0 + i, s.y, col); pset(fb, x0 + i, s.y + s.h - 1, col); }
    if (flick) glow(fb, x0 + s.w / 2, s.y + s.h / 2, s.w * 0.75, [140, 30, 120], 0.55);
  }
  road(off, t) {
    const { W, H, yh, F, camH, fb } = this, d = fb.d, S = this.S;
    const roadN = rgb(P.road), roadF = rgb(P.roadFar), lineC = C(P.line), walk = C(P.walk), walkL = C(P.walkL), curb = C(P.curb), wall = C(P.wall), wallL = C(P.wallL);
    const sunCol = [rgb('#ffb34a'), rgb('#ff7a4a')], neon = [[this.cityX - this.H * 0.23 - off, rgb(P.neonP)], [this.cityX + this.H * 0.05 - off, rgb(P.neonC)], [this.cityX + this.H * 0.22 - off, rgb(P.neonP)]];
    const rails = [];
    for (let y = yh + 1; y < H; y++) {
      const dy = y - yh, z = F * camH / dy; if (z > 420) continue;
      const k = F / z, sx = x => this.project(x, z), o = y * W, fz = Math.min(1, Math.max(0, (z - 6) / 140));
      const rc = mixA(roadN, roadF, Math.pow(fz, 0.6)), roadC = pk(...rc);
      const xl = sx(-5.4), xr = sx(5.4), xc = sx(5.65), xw = sx(8.7), xw2 = sx(9.0), xb = sx(-5.45);
      const zs = z + S;
      // asphalt (with a world-anchored speckle so it visibly streams past) between the barrier and the curb
      const a0 = Math.max(0, Math.round(xb)), a1 = Math.min(W, Math.round(xc));
      for (let x = a0; x < a1; x++) {
        let c = roadC;
        if (z < 30) { const xw_ = (x - this.vpX - F * this.curv * z * 0.5) / k + this.camX; if (hash(Math.floor(xw_ * 5), Math.floor(zs * 5)) < 0.07) c = pk(...mixA(rc, [150, 130, 190], 0.25)); }
        d[o + x] = c;
      }
      // wet-road reflections: the sun and the neon as broken vertical streaks
      const wob = Math.sin(t * 3 + y * 0.8);
      const streak = (cx, w, col, kk) => { for (let x = Math.max(a0, Math.round(cx - w)); x < Math.min(a1, Math.round(cx + w)); x++) { const f = kk * (1 - Math.abs(x - cx) / w); if (f > bay(x, y + this.frame * 0) && hash(x, Math.floor(y / 2 + t * 6)) < 0.7) tint(fb, x, y, col, Math.min(0.75, f)); } };
      streak(this.sunX - off + wob * 1.5, 6 + dy * 0.14, sunCol[dy > 40 ? 1 : 0], 0.85 * (1 - Math.min(1, dy / (H - yh)) * 0.6));
      for (const [nx, nc] of neon) streak(nx + wob, 2 + dy * 0.05, nc, 0.45 * (1 - dy / (H - yh)));
      hspan(fb, y, sx(-7.4), sx(-5.75), Math.floor(zs / 3) % 2 ? C('#243a3c') : C('#2c4644')); hspan(fb, y, sx(-7.5), sx(-7.4) + 1, C('#4a3866'));
      // lane marks: dashed between lanes, solid at the edges
      const lw = Math.max(1, 0.14 * k);
      for (const lx of [-1.8, 1.8]) if (((zs / 9) % 1 + 1) % 1 < 0.38) hspan(fb, y, sx(lx) - lw / 2, sx(lx) + lw / 2, lineC);
      for (const lx of [-5.15, 5.15]) hspan(fb, y, sx(lx) - lw / 2, sx(lx) + lw / 2, lx > 0 ? C(P.lineY) : lineC);
      // right side: curb, tiled walk, low sea wall
      hspan(fb, y, xr, xc, curb);
      const tile = Math.floor(zs / 1.5) % 2 === 0;
      hspan(fb, y, xc, xw, tile ? walk : walkL);
      rails.push([y, z, k, xb]);
      // the sea wall's face (0.5 m high) at the far edge of the walk
      const top = yh + F * (camH - 0.5) / z; for (let yy = Math.round(top); yy <= y; yy++) hspan(fb, yy, xw, xw2, yy < top + 1.5 ? wallL : wall);
    }
    // left guard rail on the barrier (0.9 m), drawn far to near so the near parts cover the far
    for (const [y, z, k, xb] of rails) {
      const top = yh + F * (camH - 0.9) / z, x0 = this.project(-5.75, z), x1 = Math.max(x0 + 1, xb), zs = z + this.S;
      const post = ((zs / 2.4) % 1 + 1) % 1 < Math.max(0.12, 0.6 / k);
      for (let yy = Math.round(top); yy <= y; yy++) hspan(fb, yy, x0, x1, post ? C(P.post) : C(P.railD));
      const rr = yh + F * (camH - 0.72) / z; hspan(fb, Math.round(top), x0, x1 + 1, C(P.rail)); hspan(fb, Math.round(rr), x0, x1 + 1, C(P.rail));
    }
  }
  props(t, dt, v) {
    const { W, H, yh, F, camH, fb } = this, S = this.S, list = [];
    const ahead = 260;
    const add = (x, spacing, phase, kind) => { const n0 = Math.floor((S - phase) / spacing) + 1; for (let n = n0; ; n++) { const z = n * spacing + phase - S; if (z > ahead) break; if (z > 1.5) list.push({ x, z, kind, n }); } };
    add(8.0, 16, 0, 'palm'); add(6.2, 16, 8, 'lampR'); add(-6.5, 22, 5, 'palm'); add(-5.9, 22, 16, 'lampL');
    for (const c of this.tcars) { c.z -= (v - c.v) * dt; if (c.z < -8) { c.z = 200 + Math.random() * 120; c.lane = Math.random() < 0.5 ? -3.6 : 0; c.k = (c.k + 1) % this.traffic.length; } if (c.z > 1.5) list.push({ x: c.lane, z: c.z, kind: 'car', c }); }
    list.sort((a, b) => b.z - a.z);
    this.near = list.filter(o => o.z < this.zc);
    for (const o of list) if (o.z >= this.zc) this.drawProp(o, t);
  }
  drawProp(o, t) {
    const { yh, F, camH, fb } = this, k = F / o.z, gy = yh + F * camH / o.z, x = this.project(o.x, o.z);
    if (o.kind === 'palm') {
      const h = 9 * k; if (h < 4) return; const set = this.palms[((o.n % 3) + 3) % 3], s = pickMip(set, h), w = h * s.w / s.h;
      blit(fb, s, x - w / 2, gy - h, w, h, o.x < 0);
    } else if (o.kind === 'lampR' || o.kind === 'lampL') {
      const h = 7.5 * k; if (h < 4) return; const s = pickMip(this.lamp, h), w = h * s.w / s.h, left = o.kind === 'lampR';
      const x0 = left ? x - w + 3 * h / 64 : x - 3 * h / 64;
      blit(fb, s, x0, gy - h, w, h, !left);
      const hx = left ? x0 + 4 * h / 64 : x0 + w - 4 * h / 64, hy = gy - h + 9 * h / 64;
      glow(fb, hx, hy, Math.max(2, 7 * h / 64), [255, 140, 180], 0.9);
    } else if (o.kind === 'car') {
      const h = 1.45 * k; if (h < 2) return; const s = pickMip(this.traffic[o.c.k], h * 3); const w = h * s.w / s.h;
      blit(fb, s, x - w / 2, gy - h, w, h);
      if (o.z > 25) { glow(fb, x - w * 0.32, gy - h * 0.45, Math.max(1.5, h * 0.4), [255, 40, 60], 0.8); glow(fb, x + w * 0.32, gy - h * 0.45, Math.max(1.5, h * 0.4), [255, 40, 60], 0.8); }
    }
  }
  drawCar(t, dt, boost, shake) {
    const c = this.car, fb = this.fb, { W, H } = this;
    // props nearer than the car get drawn after it
    const near = this.near || [];
    if (!c) { for (const o of near) this.drawProp(o, t); return; }
    const fr = this.curv > 0.00022 ? 2 : this.curv < -0.00022 ? 1 : 0;   // bending right: nose right
    const s = c.frames[fr], m = c.masks[fr], halo = c.halo[fr];
    const bob = (Math.sin(t * 17) > 0.6 ? 1 : 0) + (Math.sin(t * 2.3) > 0.85 ? 1 : 0), sway = Math.round(Math.sin(t * 0.7) * 1.5 + this.curv * 2400);
    const x0 = this.carX - (s.w >> 1) + sway, y0 = this.yc - c.ground - bob + shake;
    // shadow on the road
    for (let y = this.yc - 2; y <= this.yc + 3; y++) { const w = s.w * 0.43 * (1 - Math.abs(y - this.yc - 0.5) / 5); for (let x = Math.round(this.carX + sway - w); x < this.carX + sway + w; x++) tint(fb, x, y, [10, 6, 20], 0.55); }
    // the tail lamps' red streaks on the wet road
    for (const [cx, cy] of c.cols[fr]) { const X = x0 + cx; for (let y = this.yc + 2; y < Math.min(H, this.yc + 2 + (H - this.yc) * 0.95); y++) { const f = 0.55 * (1 - (y - this.yc) / (H - this.yc + 2)); if (f > bay(X, y) && hash(X, Math.floor(y / 2 + t * 8)) < 0.65) tint(fb, X, y, [255, 40, 70], f); } }
    // the car itself
    blit(fb, s, x0, y0);
    // lamp halo
    const d = fb.d;
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) { const hv = halo[y * s.w + x]; if (hv <= 0 || m[y * s.w + x]) continue; /* glow around the lamps, never over their drawn graphic */ const X = x0 + x, Y = y0 + y; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const f = Math.floor(hv * 0.55 * 4 + bay(X, Y)) / 4; if (f <= 0) continue; const i = Y * W + X, q = d[i]; d[i] = pk(Math.min(255, (q & 255) + 200 * f), Math.min(255, ((q >>> 8) & 255) + 20 * f), Math.min(255, ((q >>> 16) & 255) + 40 * f)); }
    // exhaust: small puffs, and flames during the nitro
    const tips = c.tips[fr] || [];
    if (Math.random() < dt * 6) for (const tp of tips) if (Math.random() < 0.5) this.puffs.push({ x: x0 + tp[0], y: y0 + tp[1], vx: (Math.random() - 0.5) * 6, vy: 10 + Math.random() * 8, l: 0, L: 0.6 + Math.random() * 0.4 });
    this.puffs = this.puffs.filter(p => (p.l += dt) < p.L);
    for (const p of this.puffs) { p.x += p.vx * dt; p.y += p.vy * dt; const r = 1 + p.l * 4, a = 0.35 * (1 - p.l / p.L); for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) if (xx * xx + yy * yy <= r * r && a > bay(Math.round(p.x + xx), Math.round(p.y + yy))) tint(fb, Math.round(p.x + xx), Math.round(p.y + yy), [190, 170, 220], 0.5); }
    if (boost > 0.05) for (const tp of tips) {
      const X = x0 + tp[0], Y = y0 + tp[1], L = (3 + boost * 5) * (0.8 + Math.random() * 0.4);
      glow(fb, X, Y + 1, L * 1.6, [255, 120, 60], 0.9 * boost);
      disc(fb, X, Y + L * 0.35, L * 0.5, C('#ff8a3a')); disc(fb, X, Y + L * 0.2, L * 0.32, C('#ffe27a')); disc(fb, X, Y + 0.5, Math.max(1, L * 0.16), C('#8ad8ff'));
    }
    for (const o of near) this.drawProp(o, t);
  }
}

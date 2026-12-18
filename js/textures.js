// Procedural canvas textures: road surfaces, ground, building facades and storefronts.
import * as THREE from 'three';
import { canvasTex, makeRng } from './util.js';

const R = makeRng(77);
function noise(g, w, h, n, a0, a1, light = 0.5) {
  for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${R() < light ? '255,255,255' : '0,0,0'},${a0 + R() * (a1 - a0)})`; g.fillRect(R() * w, R() * h, 1 + R() * 2.5, 1 + R() * 2.5); }
}

export function makeTextures(quality = 'high') {
  const T = {};
  // Road: 512px = 16 m across and 16 m along. u across (0..1 => -8..8 m).
  T.road = canvasTex(512, 512, (g, w, h) => {
    const m = w / 16;
    g.fillStyle = '#3c3c44'; g.fillRect(0, 0, w, h); noise(g, w, h, 16000, 0.02, 0.08);
    g.fillStyle = 'rgba(0,0,0,.13)';
    for (const c of [-5.6, -2.0, 2.0, 5.6]) { g.fillRect((8 + c - 1.1) * m, 0, 0.5 * m, h); g.fillRect((8 + c + 0.6) * m, 0, 0.5 * m, h); }
    for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(20,20,26,${0.1 + R() * 0.15})`; g.beginPath(); g.ellipse(R() * w, R() * h, 10 + R() * 40, 6 + R() * 20, R() * 3, 0, 7); g.fill(); }
    g.fillStyle = '#e9b92e'; for (const c of [-0.17, 0.17]) g.fillRect((8 + c - 0.06) * m, 0, 0.12 * m, h);
    g.fillStyle = '#ecebe4'; for (const c of [-7.4, 7.4]) g.fillRect((8 + c - 0.07) * m, 0, 0.14 * m, h);
    for (const c of [-3.8, 3.8]) for (let p = 0; p < 16; p += 8) g.fillRect((8 + c - 0.06) * m, p * m, 0.12 * m, 3 * m);
  });
  T.asphalt = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#3d3d45'; g.fillRect(0, 0, w, h); noise(g, w, h, 16000, 0.02, 0.08);
    for (let i = 0; i < 10; i++) { g.fillStyle = `rgba(20,20,26,${0.08 + R() * 0.12})`; g.fillRect(R() * w, R() * h, 30 + R() * 120, 20 + R() * 80); }
  });
  T.walk = canvasTex(512, 512, (g, w, h) => { // 8 m tile, 1.6 m slabs
    g.fillStyle = '#c9c1ba'; g.fillRect(0, 0, w, h); noise(g, w, h, 9000, 0.02, 0.07);
    for (let i = 0; i < 25; i++) { g.fillStyle = `rgba(${R() < 0.5 ? 255 : 0},${R() < 0.5 ? 255 : 0},0,0.03)`; const s = w / 5; g.fillRect(Math.floor(R() * 5) * s, Math.floor(R() * 5) * s, s, s); }
    g.strokeStyle = 'rgba(70,60,60,.45)'; g.lineWidth = 2;
    for (let i = 0; i <= 5; i++) { const p = i * w / 5; g.beginPath(); g.moveTo(p, 0); g.lineTo(p, h); g.moveTo(0, p); g.lineTo(w, p); g.stroke(); }
  });
  T.plaza = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#d8d0c6'; g.fillRect(0, 0, w, h); noise(g, w, h, 8000, 0.02, 0.06);
    const s = w / 8; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { g.fillStyle = (i + j) % 2 ? 'rgba(120,100,90,.12)' : 'rgba(255,255,255,.06)'; g.fillRect(i * s, j * s, s, s); }
    g.strokeStyle = 'rgba(80,70,70,.3)'; g.lineWidth = 2; for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke(); }
  });
  T.grass = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#4f8a3a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 30000; i++) { const v = R(); g.fillStyle = v < 0.5 ? `rgba(30,70,20,${R() * 0.3})` : `rgba(160,200,90,${R() * 0.25})`; g.fillRect(R() * w, R() * h, 1, 2 + R() * 3); }
  });
  T.sand = canvasTex(512, 512, (g, w, h) => { g.fillStyle = '#e6cf9f'; g.fillRect(0, 0, w, h); noise(g, w, h, 25000, 0.03, 0.1, 0.4); });
  T.curb = canvasTex(128, 32, (g, w, h) => { g.fillStyle = '#b5aea8'; g.fillRect(0, 0, w, h); noise(g, w, h, 300, 0.03, 0.1); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 0, 2, h); });
  T.roof = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#7c7477'; g.fillRect(0, 0, w, h); noise(g, w, h, 9000, 0.04, 0.14); g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2); });

  // ---- facades: map (tinted by vertex colour) + emissive night windows ----
  function facade(cols, rows, draw, lit, litP = 0.32) {
    const S = 1024, cw = S / cols, rh = S / rows;
    const map = canvasTex(S, S, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, S, S); for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) draw(g, c * cw, r * rh, cw, rh, r, c); noise(g, S, S, 6000, 0.01, 0.04); });
    const em = canvasTex(S, S, (g) => { g.fillStyle = '#000'; g.fillRect(0, 0, S, S); for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (R() < litP) { const v = R(); g.fillStyle = v < 0.62 ? `hsl(${32 + R() * 10},${70 + R() * 20}%,${52 + R() * 22}%)` : v < 0.88 ? `hsl(45,${20 + R() * 25}%,${68 + R() * 20}%)` : `hsl(${195 + R() * 20},45%,${62 + R() * 18}%)`; lit(g, c * cw, r * rh, cw, rh, r, c); } });
    return { map, em };
  }
  // ---- facades v2: real-scale bays and floors in a tall tile (W x 2W px). Night lighting is decided per floor for
  // offices (dark / partly occupied / fully lit floors with ceiling strips, blinds, desks) and per unit for homes
  // (warm lamps, curtains, the odd TV glow), so towers read like real buildings instead of random checkerboards.
  const FS = quality === 'low' ? 512 : 1024;
  const lightCol = (k) => {
    if (k === 'cool') return `hsl(${198 + R() * 14},${22 + R() * 18}%,${76 + R() * 12}%)`;
    if (k === 'tv') return `hsl(${208 + R() * 20},${60 + R() * 20}%,${52 + R() * 12}%)`;
    const v = R();
    if (v < 0.55) return `hsl(${33 + R() * 9},${46 + R() * 22}%,${60 + R() * 14}%)`;
    if (v < 0.85) return `hsl(${44 + R() * 6},${16 + R() * 20}%,${72 + R() * 14}%)`;
    return `hsl(${200 + R() * 12},${22 + R() * 16}%,${74 + R() * 12}%)`;
  };
  function room(g, x, y, w, h, col, a, o) {
    g.globalAlpha = a;
    const gr = g.createLinearGradient(x, y, x, y + h); gr.addColorStop(0, col); gr.addColorStop(0.5, col); gr.addColorStop(1, 'rgba(0,0,0,.55)');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    if (o.strips) { g.fillStyle = 'rgba(255,255,255,.8)'; g.fillRect(x, y + h * 0.05, w, Math.max(1, h * 0.035)); }
    if (o.blinds && R() < o.blinds) { const bh = h * (0.15 + R() * 0.55); g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(x, y, w, bh); g.fillStyle = 'rgba(0,0,0,.3)'; for (let k = y + 1; k < y + bh; k += Math.max(2, h * 0.07)) g.fillRect(x, k, w, 1); }
    if (o.furn && R() < o.furn) { g.fillStyle = 'rgba(0,0,0,.55)'; const fw = w * (0.2 + R() * 0.5), fx = x + R() * (w - fw); g.fillRect(fx, y + h * (0.6 + R() * 0.15), fw, h * 0.4); }
    if (o.curtain && R() < o.curtain) { g.fillStyle = 'rgba(255,236,210,.32)'; const cw = w * (0.2 + R() * 0.3); g.fillRect(x, y, cw, h); g.fillRect(x + w - cw, y, cw, h); }
    g.globalAlpha = 1;
  }
  const lowF = (x, y) => 0.5 + 0.25 * Math.sin(x * 0.006 + y * 0.0021) + 0.25 * Math.sin(x * 0.013 - y * 0.0047 + 1.3); // soft reflection patches
  function facade2(cols, rows, bayW, floorH, drawMap, win, mode, o) {
    const W = FS, H = FS * 2, cw = W / cols, rh = H / rows;
    const map = canvasTex(W, H, g => { for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) drawMap(g, c * cw, r * rh, cw, rh, r, c); noise(g, W, H, 9000, 0.01, 0.035); });
    const em = canvasTex(W, H, g => {
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      for (let r = 0; r < rows; r++) {
        const f = R(), floorCol = lightCol(mode === 'office' && R() < 0.55 ? 'cool' : ''), st = mode === 'home' ? 'units' : f < 0.36 ? 'dark' : f < 0.78 ? 'part' : 'full';
        let on = R() < 0.5;
        for (let c = 0; c < cols; c++) {
          let lit = false, col = floorCol, a = 0.7 + R() * 0.3;
          if (st === 'units') { lit = R() < 0.3; col = lightCol(R() < 0.1 ? 'tv' : ''); a = 0.55 + R() * 0.45; }
          else if (st === 'dark') { lit = R() < 0.04; a *= 0.6; }
          else if (st === 'part') { if (R() < 0.22) on = !on; lit = on; }
          else lit = R() > 0.04;
          if (lit) { const [x, y, w, h] = win(c * cw, r * rh, cw, rh); room(g, x, y, w, h, col, a, o); }
        }
      }
    });
    // relief: windows sit in recessed reveals and spandrels stand proud, so low sun rakes across real depth.
    // A height map from the same window layout becomes a normal map (Sobel), blurred a little for bevelled edges.
    let nrm = null;
    if (o.relief) {
      const NW = W / 2, NH = H / 2, hc = document.createElement('canvas'); hc.width = NW; hc.height = NH; const hg = hc.getContext('2d');
      hg.fillStyle = '#fff'; hg.fillRect(0, 0, NW, NH); hg.fillStyle = '#000';
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const [x, y, w, h] = win(c * cw, r * rh, cw, rh); hg.fillRect(x / 2, y / 2, w / 2, h / 2); }
      const bc = document.createElement('canvas'); bc.width = NW; bc.height = NH; const bg = bc.getContext('2d'); bg.filter = 'blur(1px)'; bg.drawImage(hc, 0, 0);
      const hd = bg.getImageData(0, 0, NW, NH).data, out = bg.createImageData(NW, NH), od = out.data, k = o.relief;
      const H_ = (x, y) => hd[(((y + NH) % NH) * NW + ((x + NW) % NW)) * 4] / 255;
      for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) {
        const dx = (H_(x + 1, y) - H_(x - 1, y)) * k, dy = (H_(x, y + 1) - H_(x, y - 1)) * k, l = Math.hypot(dx, dy, 1), i = (y * NW + x) * 4;
        od[i] = (-dx / l * 0.5 + 0.5) * 255; od[i + 1] = (dy / l * 0.5 + 0.5) * 255; od[i + 2] = (1 / l * 0.5 + 0.5) * 255; od[i + 3] = 255;
      }
      bg.putImageData(out, 0, 0); nrm = new THREE.CanvasTexture(bc); nrm.wrapS = nrm.wrapT = THREE.RepeatWrapping; nrm.anisotropy = 4;
    }
    return { map, em, nrm, tw: cols * bayW, th: rows * floorH, cols, rows };
  }
  // glass curtain wall: 1.5 m bays, 3.6 m floors, dark spandrels, thin mullions
  T.glass = facade2(16, 28, 1.5, 3.6, (g, x, y, w, h) => {
    const k = lowF(x, y) * 0.8 + R() * 0.2, mw = Math.max(1.5, w * 0.04);
    const gr = g.createLinearGradient(x, y, x, y + h * 0.8);
    gr.addColorStop(0, `rgb(${112 + k * 80 | 0},${134 + k * 76 | 0},${160 + k * 70 | 0})`); gr.addColorStop(1, `rgb(${66 + k * 50 | 0},${84 + k * 52 | 0},${110 + k * 52 | 0})`);
    g.fillStyle = gr; g.fillRect(x, y, w, h * 0.8);
    g.fillStyle = '#2a3140'; g.fillRect(x, y + h * 0.8, w, h * 0.2);
    g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(x, y + h * 0.8, w, Math.max(1, h * 0.02));
    g.fillStyle = '#9aa4b4'; g.fillRect(x, y, mw, h);
  }, (x, y, w, h) => { const mw = Math.max(1.5, w * 0.04); return [x + mw, y, w - mw, h * 0.8]; }, 'office', { strips: 1, blinds: 0.25, furn: 0.25, relief: 2.2 });
  // highway towers: deep blue-violet reflective curtain wall with slim mullions (sky reflections drift across it)
  T.hwglass = facade2(12, 24, 1.5, 3.6, (g, x, y, w, h) => {
    const k = lowF(x * 1.3, y * 0.7), p = R() * 0.12, mw = Math.max(1.2, w * 0.035);
    const gr = g.createLinearGradient(x, y, x, y + h * 0.84);
    gr.addColorStop(0, `rgb(${66 + k * 78 + p * 150 | 0},${88 + k * 66 | 0},${146 + k * 70 | 0})`); gr.addColorStop(1, `rgb(${32 + k * 36 | 0},${46 + k * 32 | 0},${88 + k * 40 | 0})`);
    g.fillStyle = gr; g.fillRect(x, y, w, h * 0.84);
    g.fillStyle = '#1b2034'; g.fillRect(x, y + h * 0.84, w, h * 0.16);
    g.fillStyle = 'rgba(220,226,255,.35)'; g.fillRect(x, y + h * 0.84, w, Math.max(1, h * 0.018));
    g.fillStyle = '#5d6684'; g.fillRect(x, y, mw, h);
  }, (x, y, w, h) => { const mw = Math.max(1.2, w * 0.035); return [x + mw, y, w - mw, h * 0.84]; }, 'office', { strips: 1, blinds: 0.2, furn: 0.2, relief: 1.6 });
  // condo core: floor-to-ceiling teal-blue glass between slabs (the white slabs + glass rails are geometry)
  T.condo = facade2(8, 28, 3.0, 3.2, (g, x, y, w, h) => {
    const k = lowF(x, y * 1.4);
    const gr = g.createLinearGradient(x, y, x, y + h); gr.addColorStop(0, `rgb(${70 + k * 70 | 0},${100 + k * 60 | 0},${140 + k * 60 | 0})`); gr.addColorStop(1, `rgb(${30 + k * 30 | 0},${44 + k * 30 | 0},${70 + k * 34 | 0})`);
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(240,240,236,.9)'; g.fillRect(x, y, Math.max(1.5, w * 0.03), h);
    g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(x + w * 0.5, y, 1, h);
  }, (x, y, w, h) => [x + w * 0.04, y + h * 0.05, w * 0.92, h * 0.9], 'home', { curtain: 0.5, blinds: 0.2, furn: 0.3, relief: 1.4 });
  // office: precast panels with punched twin windows
  T.office = facade2(12, 26, 2.0, 3.6, (g, x, y, w, h) => {
    g.fillStyle = '#e6e1d8'; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(0,0,0,.07)'; g.fillRect(x, y + h - 2, w, 2); g.fillRect(x + w - 1, y, 1, h);
    const wx = x + w * 0.14, wy = y + h * 0.16, ww = w * 0.72, wh = h * 0.6, k = lowF(x, y);
    g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 5);
    const gr = g.createLinearGradient(wx, wy, wx, wy + wh); gr.addColorStop(0, `rgb(${80 + k * 60 | 0},${95 + k * 60 | 0},${118 + k * 55 | 0})`); gr.addColorStop(1, '#27303e');
    g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
    g.fillStyle = '#cfcac2'; g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
    g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(wx - 2, wy + wh + 1, ww + 4, 2);
  }, (x, y, w, h) => [x + w * 0.14, y + h * 0.16, w * 0.72, h * 0.6], 'office', { strips: 1, blinds: 0.35, furn: 0.3, relief: 3.2 });
  // residential: 3 m bays, balconies with railings, curtains
  T.resi = facade2(8, 28, 3.0, 3.0, (g, x, y, w, h, r, c) => {
    g.fillStyle = '#efe9e0'; g.fillRect(x, y, w, h);
    const wx = x + w * 0.2, wy = y + h * 0.18, ww = w * 0.6, wh = h * 0.58;
    g.fillStyle = '#3a4660'; g.fillRect(wx, wy, ww, wh);
    g.fillStyle = `rgba(235,225,205,${0.25 + R() * 0.5})`; g.fillRect(wx, wy, ww, wh * R() * 0.6);
    g.fillStyle = '#d6d0c6'; g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
    if ((c + (r % 2)) % 3 === 0) {
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + w * 0.1, y + h * 0.8, w * 0.8, h * 0.06);
      g.fillStyle = 'rgba(70,72,80,.85)'; for (let k = x + w * 0.12; k < x + w * 0.88; k += Math.max(3, w * 0.05)) g.fillRect(k, y + h * 0.62, 1.5, h * 0.18);
      g.fillRect(x + w * 0.1, y + h * 0.6, w * 0.8, 2);
    }
  }, (x, y, w, h) => [x + w * 0.2, y + h * 0.18, w * 0.6, h * 0.58], 'home', { curtain: 0.55, blinds: 0.15, furn: 0.35, relief: 3.2 });
  // art deco: rounded windows and eyebrow ledges
  T.deco = facade2(8, 24, 3.0, 3.5, (g, x, y, w, h, r, c) => {
    g.fillStyle = '#ffffff'; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(x, y + h * 0.08, w, h * 0.05);
    const wx = x + w * 0.22, wy = y + h * 0.25, ww = w * 0.56, wh = h * 0.55;
    g.fillStyle = '#3d5a78'; g.beginPath(); g.roundRect(wx, wy, ww, wh, Math.min(ww, wh) * 0.18); g.fill();
    g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(wx, wy + 2, ww, 2);
    if (c % 4 === 1) { g.fillStyle = 'rgba(0,0,0,.07)'; for (let k = 0; k < 3; k++) g.fillRect(x, y + h * 0.8 + k * h * 0.06, w, 1.5); }
  }, (x, y, w, h) => [x + w * 0.22, y + h * 0.25, w * 0.56, h * 0.55], 'home', { curtain: 0.5, furn: 0.3, relief: 3.0 });
  // Warehouse: corrugated metal with clerestory windows.
  T.ware = facade(4, 2, (g, x, y, w, h, r) => {
    g.fillStyle = '#e8e6e2'; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(0,0,0,.12)'; for (let k = x; k < x + w; k += 10) g.fillRect(k, y, 4, h);
    if (r === 0) { g.fillStyle = '#4a5468'; g.fillRect(x + 20, y + 30, w - 40, 50); }
    else { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + 40, y + 120, w - 80, h - 120); g.fillStyle = 'rgba(255,255,255,.15)'; for (let k = y + 130; k < y + h; k += 14) g.fillRect(x + 40, k, w - 80, 3); }
  }, (g, x, y, w, h, r) => { if (r === 0) g.fillRect(x + 20, y + 30, w - 40, 50); }, 0.25);
  T.ware.tw = 24; T.ware.th = 12;

  // Storefronts: 4096x256 = 96 m x 6 m strip of 12 different shops (8 m each).
  const names = ['CAFÉ SOL', 'PIZZERIA', 'BOUTIQUE', 'PHARMACY', 'FITNESS', 'SUSHI BAR', 'BAKERY', 'BOOKS', 'TAQUERIA', 'SURF SHOP', 'FLORIST', 'BURGERS', 'JUICE BAR', 'ELECTRONICS', 'GELATO', 'BARBER', 'DELI', 'OPTICS', 'BANK', 'NAILS', 'WINE & CO', 'RAMEN', 'SNEAKERS', 'MARKET'];
  const signC = ['#c8102e', '#1565c0', '#00796b', '#e09b00', '#6a1b9a', '#111418', '#bf360c', '#00838f', '#2e7d32', '#ad1457', '#37474f', '#f5f5f5'];
  const walls = ['#d9d3cb', '#c7bba8', '#efeae2', '#8f8a84', '#5b5f66', '#b8a48c', '#e6d8c3', '#2d3036'];
  const fonts = ['bold 40px Arial', 'bold 38px Georgia', '900 38px Arial', 'italic bold 40px Georgia', 'bold 36px Courier New', '600 40px Trebuchet MS'];
  const order = names.slice().sort(() => R() - 0.5);
  const shopLayout = [];
  for (let s = 0; s < 12; s++) shopLayout.push({ name: order[s], sc: signC[Math.floor(R() * signC.length)], wall: walls[Math.floor(R() * walls.length)], font: fonts[Math.floor(R() * fonts.length)],
    aw: R() < 0.5 ? (R() < 0.5 ? 'stripe' : 'solid') : null, warm: R() < 0.7, door: R() < 0.5 ? 'left' : 'right', panes: 2 + Math.floor(R() * 3), hue: R() * 360, items: Array.from({ length: 9 }, () => [R(), R(), R()]) });
  const shop = (g, em) => {
    const sw = 4096 / 12;
    shopLayout.forEach((s, i) => {
      const x = i * sw, light = s.sc === '#f5f5f5';
      const doorX = s.door === 'left' ? x + 22 : x + sw - 22 - 62, winX0 = s.door === 'left' ? x + 92 : x + 18, winX1 = s.door === 'left' ? x + sw - 18 : x + sw - 92;
      if (!em) {
        g.fillStyle = s.wall; g.fillRect(x, 0, sw, 256);
        g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x, 0, 3, 256); g.fillRect(x + sw - 3, 0, 3, 256);
        // sign band
        g.fillStyle = s.sc; g.fillRect(x + 8, 12, sw - 16, 50);
        g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(x + 8, 12, sw - 16, 4);
        g.fillStyle = light ? '#1a1a1a' : '#fff'; g.font = s.font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s.name, x + sw / 2, 38, sw - 40);
        // shop window: interior with shelves and goods, then glass reflections and mullions
        const wy0 = 92, wy1 = 236;
        const ig = g.createLinearGradient(0, wy0, 0, wy1); ig.addColorStop(0, s.warm ? '#5a4632' : '#3c4652'); ig.addColorStop(1, s.warm ? '#2a2018' : '#1c232c');
        g.fillStyle = ig; g.fillRect(winX0, wy0, winX1 - winX0, wy1 - wy0);
        for (let r = 0; r < 3; r++) { const y = wy0 + 34 + r * 38; g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(winX0 + 6, y, winX1 - winX0 - 12, 4);
          for (const it of s.items) { if (it[2] < 0.35) continue; g.fillStyle = `hsl(${(s.hue + it[1] * 80) % 360},${40 + it[2] * 30}%,${45 + it[0] * 25}%)`; const ix = winX0 + 10 + it[0] * (winX1 - winX0 - 34), h = 10 + it[1] * 18; g.fillRect(ix + r * 7 % 20, y - h, 12 + it[2] * 10, h); } }
        const rg = g.createLinearGradient(winX0, wy0, winX1, wy1); rg.addColorStop(0, 'rgba(190,215,240,.30)'); rg.addColorStop(0.45, 'rgba(190,215,240,.06)'); rg.addColorStop(0.55, 'rgba(255,255,255,.16)'); rg.addColorStop(1, 'rgba(120,150,190,.12)');
        g.fillStyle = rg; g.fillRect(winX0, wy0, winX1 - winX0, wy1 - wy0);
        g.fillStyle = '#23272d'; g.fillRect(winX0 - 4, wy0 - 4, winX1 - winX0 + 8, 6); g.fillRect(winX0 - 4, wy1, winX1 - winX0 + 8, 6);
        for (let k = 0; k <= s.panes; k++) g.fillRect(winX0 - 3 + k * (winX1 - winX0) / s.panes, wy0 - 4, 6, wy1 - wy0 + 8);
        // door
        g.fillStyle = '#23272d'; g.fillRect(doorX - 4, 96, 70, 160);
        const dg = g.createLinearGradient(0, 100, 0, 256); dg.addColorStop(0, s.warm ? '#6b543a' : '#4a5664'); dg.addColorStop(1, '#1d2329');
        g.fillStyle = dg; g.fillRect(doorX + 2, 102, 58, 154); g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(doorX + 6, 104, 14, 150);
        g.fillStyle = '#c9ccd1'; g.fillRect(doorX + (s.door === 'left' ? 48 : 8), 170, 4, 30);
        // plinth
        g.fillStyle = '#3a3c40'; g.fillRect(x, 242, sw, 14);
        // awning
        if (s.aw) { const n = 12, aw = (sw - 16) / n; for (let k = 0; k < n; k++) { g.fillStyle = s.aw === 'stripe' && k % 2 ? '#f4f1ea' : s.sc; g.fillRect(x + 8 + k * aw, 66, aw + 1, 18); }
          g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + 8, 80, sw - 16, 4); }
      } else {
        g.fillStyle = light ? '#202020' : s.sc; g.globalAlpha = 0.35; g.fillRect(x + 8, 12, sw - 16, 50); g.globalAlpha = 1;
        g.fillStyle = light ? '#ffffff' : '#fff6e8'; g.font = s.font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s.name, x + sw / 2, 38, sw - 40);
        g.fillStyle = s.warm ? '#7a5a34' : '#4c5a6a'; g.fillRect(winX0, 92, winX1 - winX0, 144);
        g.fillStyle = s.warm ? '#5a4024' : '#3a4654'; g.fillRect(doorX + 2, 102, 58, 154);
        g.fillStyle = '#000'; for (let k = 0; k <= s.panes; k++) g.fillRect(winX0 - 3 + k * (winX1 - winX0) / s.panes, 88, 6, 152);
      }
    });
  };
  T.shop = { map: canvasTex(4096, 256, (g) => shop(g, false)), em: canvasTex(4096, 256, (g) => { g.fillStyle = '#000'; g.fillRect(0, 0, 4096, 256); shop(g, true); }) };
  T.shop.tw = 96; T.shop.th = 6;

  // Water normal map
  T.waterN = canvasTex(256, 256, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = Math.sin(x / w * Math.PI * 8 + Math.sin(y / h * Math.PI * 4) * 2), b = Math.cos(y / h * Math.PI * 10 + Math.sin(x / w * Math.PI * 6));
      const i = (y * w + x) * 4; img.data[i] = 128 + a * 50; img.data[i + 1] = 128 + b * 50; img.data[i + 2] = 255; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  // Soft radial glow (streetlight pools, headlight flares)
  T.glow = canvasTex(128, 128, (g, w) => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); }, { repeat: false });
  T.smoke = canvasTex(64, 64, (g, w) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(0.6, 'rgba(255,255,255,.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); }, { repeat: false });
  return T;
}

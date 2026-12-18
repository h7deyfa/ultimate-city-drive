// Pixel-art pieces of the title screen UI, drawn into tiny canvases that CSS blows up with hard pixel edges:
// the logo (gold crown, chunky italic letters with a black outline and drop shadow, a checkered stripe that
// trails off into speed lines) and the small icons on the buttons and badges.

// ---------------------------------------------------------------- logo
const G = { // 9 rows each; '1' = ink
  U: ['11...11', '11...11', '11...11', '11...11', '11...11', '11...11', '11...11', '1111111', '.11111.'],
  L: ['11....', '11....', '11....', '11....', '11....', '11....', '11....', '111111', '111111'],
  T: ['111111', '111111', '..11..', '..11..', '..11..', '..11..', '..11..', '..11..', '..11..'],
  I: ['11', '11', '11', '11', '11', '11', '11', '11', '11'],
  M: ['11.....11', '111...111', '1111.1111', '11.111.11', '11..1..11', '11.....11', '11.....11', '11.....11', '11.....11'],
  A: ['..111..', '.11111.', '11...11', '11...11', '1111111', '1111111', '11...11', '11...11', '11...11'],
  E: ['111111', '111111', '11....', '11....', '11111.', '11111.', '11....', '111111', '111111'],
  C: ['.111111', '1111111', '11.....', '11.....', '11.....', '11.....', '11.....', '1111111', '.111111'],
  Y: ['11..11', '11..11', '11..11', '111111', '.1111.', '..11..', '..11..', '..11..', '..11..'],
  D: ['111111.', '1111111', '11...11', '11...11', '11...11', '11...11', '11...11', '1111111', '111111.'],
  R: ['111111.', '1111111', '11...11', '11...11', '1111111', '111111.', '11.111.', '11..111', '11...11'],
  V: ['11...11', '11...11', '11...11', '11...11', '111.111', '.11.11.', '.11111.', '..111..', '...1...'],
  ' ': ['...', '...', '...', '...', '...', '...', '...', '...', '...']
};
const hex = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255, 255]; };

function wordMask(text, s) {
  const gl = [...text].map(ch => G[ch] || G[' ']), w = gl.reduce((a, g) => a + g[0].length + 1, -1) * s, h = 9 * s, shear = Math.ceil(h / 4);
  const W = w + shear, m = new Uint8Array(W * h);
  let x0 = 0;
  for (const g of gl) {
    for (let j = 0; j < 9; j++) for (let i = 0; i < g[j].length; i++) if (g[j][i] === '1')
      for (let b = 0; b < s; b++) for (let a = 0; a < s; a++) { const y = j * s + b, x = x0 + i * s + a + Math.floor((h - 1 - y) / 4); m[y * W + x] = 1; }
    x0 += (g[0].length + 1) * s;
  }
  return { m, w: W, h };
}

export function drawLogo(cv) {
  const s = 2, top = wordMask('ULTIMATE', s), bot = wordMask('CITY DRIVE', s);
  const pad = 4, crownH = 13, gap = 3, flagH = 8;
  const W = Math.max(top.w + 8, bot.w) + pad * 2 + 4, H = crownH + top.h + gap + bot.h + gap + flagH + pad * 2 + 3;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  const ink = new Uint8Array(W * H), col = new Array(W * H);
  const put = (x, y, c) => { if (x >= 0 && y >= 0 && x < W && y < H) { ink[y * W + x] = 1; col[y * W + x] = c; } };
  // words: white "ULTIMATE" (lavender shade at the bottom), magenta-to-violet "CITY DRIVE" with a pink top edge
  const place = (wm, ox, oy, shadeOf) => { for (let y = 0; y < wm.h; y++) for (let x = 0; x < wm.w; x++) if (wm.m[y * wm.w + x]) put(ox + x, oy + y, shadeOf(y / (wm.h - 1), wm.m[(y - 1) * wm.w + x] !== 1 || y === 0)); };
  const tY = pad + crownH, bY = tY + top.h + gap, tX = pad + 8, bX = pad;
  place(top, tX, tY, (t, edge) => edge ? '#ffffff' : t < 0.55 ? '#f6f2ff' : t < 0.8 ? '#d6ccf2' : '#a898d8');
  place(bot, bX, bY, (t, edge) => edge ? '#ffc8fb' : t < 0.3 ? '#ff6ef2' : t < 0.55 ? '#e04cf0' : t < 0.8 ? '#b23ae8' : '#7f28d4');
  // checkered stripe under "CITY DRIVE", trailing off to the left in speed lines
  const fY = bY + bot.h + gap, fX0 = bX + Math.round(bot.w * 0.3), fX1 = bX + bot.w - 2;
  for (let y = 0; y < flagH; y++) {
    const sh = Math.floor((flagH - 1 - y) / 4);
    for (let x = fX0; x < fX1; x++) { const cx = Math.floor((x - fX0) / 4), cy = Math.floor(y / 4); put(x + sh, fY + y, (cx + cy) % 2 ? '#14091f' : '#f4f0ff'); }
    if (y % 3 !== 2) { const len = Math.round((bot.w * 0.28) * (0.4 + 0.6 * ((y * 7) % 5) / 4)); for (let x = fX0 - len; x < fX0 - 2; x++) if ((x + y) % 7 < 5) put(x + sh, fY + y, '#f4f0ff'); }
  }
  // gold crown above the middle of "ULTIMATE"
  const cX = tX + Math.round(top.w * 0.36), cY = pad;
  const crownC = (x, y) => { // 17 x 12
    if (y >= 8) return x >= 1 && x <= 15 ? (y === 8 ? '#fff0a0' : y === 11 ? '#b06a08' : x < 8 ? '#ffd23a' : '#f0a818') : null;
    for (const [px, ty] of [[2, 2], [8, 0], [14, 2]]) { const hw = (y - ty) / (8 - ty) * 3.2; if (y >= ty && Math.abs(x + 0.5 - (px + 0.5)) <= hw + 0.5) return x < px ? '#ffe36a' : x === px ? '#ffd23a' : '#e8a21a'; }
    if (y >= 5 && x >= 1 && x <= 15) return x < 8 ? '#ffd23a' : '#f0a818';
    return null;
  };
  for (let y = 0; y < 12; y++) for (let x = 0; x < 17; x++) { const c = crownC(x, y); if (c) put(cX + x, cY + y, c); }
  for (const [x, y, c] of [[4, 9, '#ff3a5a'], [5, 9, '#ff3a5a'], [8, 9, '#4ad8ff'], [9, 9, '#4ad8ff'], [12, 9, '#ff3a5a'], [13, 9, '#ff3a5a'], [4, 10, '#b01a3a'], [5, 10, '#b01a3a'], [8, 10, '#1a8ac8'], [9, 10, '#1a8ac8'], [12, 10, '#b01a3a'], [13, 10, '#b01a3a']]) put(cX + x, cY + y, c);
  for (const [px, ty] of [[2, 2], [8, 0], [14, 2]]) put(cX + px, cY + ty - 1, '#fff6c0');
  // black outline (2 px) and a deep purple drop shadow
  const out = new Uint8Array(W * H);
  for (let r = 0; r < 2; r++) {
    const src = r === 0 ? ink : out.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (ink[y * W + x] || out[y * W + x]) continue;
      let hit = false; for (const [ox, oy] of (r === 0 ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]])) { const u = x + ox, v = y + oy; if (u >= 0 && v >= 0 && u < W && v < H && (src[v * W + u] || (r === 1 && ink[v * W + u]))) { hit = true; break; } }
      if (hit) out[y * W + x] = 1;
    }
  }
  const setPx = (i, c) => { const q = hex(c); d[i * 4] = q[0]; d[i * 4 + 1] = q[1]; d[i * 4 + 2] = q[2]; d[i * 4 + 3] = 255; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const sx = x - 2, sy = y - 3; if (sx >= 0 && sy >= 0 && (ink[sy * W + sx] || out[sy * W + sx])) setPx(y * W + x, '#3a1466'); }
  for (let i = 0; i < W * H; i++) if (out[i]) setPx(i, '#0d0618');
  for (let i = 0; i < W * H; i++) if (ink[i]) setPx(i, col[i]);
  g.putImageData(img, 0, 0);
  return { w: W, h: H };
}

// ---------------------------------------------------------------- icons
const IC = {
  play: ['ww.........', 'wwww.......', 'wwwwww.....', 'wwwwwwww...', 'wwwwwwwwww.', 'wwwwwwwwwww', 'wwwwwwwwwww', 'wwwwwwwwww.', 'wwwwwwww...', 'wwwwww.....', 'wwww.......', 'ww.........'],
  ff: ['ww....ww....', 'www...www...', '.www...www..', '..www...www.', '...www...www', '...www...www', '..www...www.', '.www...www..', 'www...www...', 'ww....ww....'],
  garage: ['....wwwwwwww....', '...wkkkkkkkkw...', '..wkkkkkkkkkkw..', '.wkkkkkkkkkkkkw.', 'wwwwwwwwwwwwwwww', 'wyywwwwwwwwwwyyw', 'wyywwkkkkkkwwyyw', 'wwwwwkkkkkkwwwww', 'wwwwwwwwwwwwwwww', 'gggggggggggggggg', 'ww............ww', 'ww............ww'],
  car: ['....wwwwwww.....', '...ww.ww..ww....', '..ww..ww...ww...', 'wwwwwwwwwwwwwwww', 'wwwwwwwwwwwwwwww', 'wwwkkkwwwwwkkkww', '..kgggk...kgggk.', '...kgk.....kgk..'],
  trophy: ['..yyyyyyyyyy..', 'yyyyyyyyyyyyyy', 'y.yyyyyyyyyo.y', 'y.yyyyyyyyyo.y', '.yyyyyyyyyyoy.', '..yyyyyyyyoo..', '...yyyyyyoo...', '....yyyyoo....', '.....yyoo.....', '......yo......', '......yo......', '....yyyyoo....', '...oooooooo...', '...oooooooo...'],
  gear: ['.....wwww.....', '.....wwww.....', '..ww.wwww.ww..', '..wwwwwwwwww..', '...wwwwwwww...', 'wwwwww..wwwwww', 'wwwww....wwwww', 'wwwww....wwwww', 'wwwwww..wwwwww', '...wwwwwwww...', '..wwwwwwwwww..', '..ww.wwww.ww..', '.....wwww.....', '.....wwww.....'],
  pad: ['..wwwwwwwwwwww..', '.wwwwwwwwwwwwww.', 'ww.wwwwwwwwwrwww', 'w...wwwwwwwrwrww', 'ww.wwwwwwwwwrwww', 'wwwwwwwwwwwwwwww', 'wwwwww....wwwwww', 'wwwww......wwwww', '.www........www.'],
  cash: ['..DDDDDDDDDDDDDD', '.DLLLLLLLLLLLLLD', 'DDDDDDDDDDDDDDDD', 'DGGGGGLLLLGGGGGD', 'DGGGGLGGGGLGGGGD', 'DGGGGLGLLGLGGGGD', 'DGGGGLGGGGLGGGGD', 'DGGGGGLLLLGGGGGD', 'DDDDDDDDDDDDDDDD', '.DDDDDDDDDDDDDDD'],
  star: ['......yy......', '......yy......', '.....yyyy.....', '.....yyyy.....', 'yyyyyyyyyyyyyy', '.yyyyyyyyyyyo.', '..yyyyyyyyoo..', '...yyyyyyyo...', '...yyyyyyyo...', '..yyyyyoyyoo..', '..yyyo..yyoo..', '.yyo......yoo.', '.yo........oo.'],
  user: ['....wwww....', '...wwwwww...', '...wwwwww...', '...wwwwww...', '....wwww....', '............', '..wwwwwwww..', '.wwwwwwwwww.', 'wwwwwwwwwwww', 'wwwwwwwwwwww'],
  exit: ['wwwwwww.....', 'w.....w.....', 'w.....w..w..', 'w.....w...w.', 'w...wwwwwwww', 'w.....w...w.', 'w.....w..w..', 'w.....w.....', 'wwwwwww.....']
};
const PALI = { w: '#f4f0ff', g: '#9a92c0', k: '#1a1030', y: '#ffcc33', o: '#d08a10', G: '#3ccf5a', D: '#16703a', L: '#a8ff9a', r: '#ff4a6a' };
const urls = new Map();
export function iconURL(name) {
  if (urls.has(name)) return urls.get(name);
  const rows = IC[name]; if (!rows) return '';
  const w = rows[0].length + 2, h = rows.length + 2, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'), img = g.createImageData(w, h), d = img.data, ink = (x, y) => x >= 1 && y >= 1 && x <= w - 2 && y <= h - 2 && rows[y - 1][x - 1] !== '.';
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c = null;
    if (ink(x, y)) c = PALI[rows[y - 1][x - 1]];
    else if (ink(x + 1, y) || ink(x - 1, y) || ink(x, y + 1) || ink(x, y - 1)) c = '#0b0618';
    if (!c) continue; const q = hex(c), i = (y * w + x) * 4; d[i] = q[0]; d[i + 1] = q[1]; d[i + 2] = q[2]; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const u = { url: cv.toDataURL(), w, h }; urls.set(name, u); return u;
}
// give every element with data-icon its pixel icon, sized to a whole number of screen pixels per icon pixel
export function paintIcons(root, px = 2) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    const u = iconURL(el.dataset.icon); if (!u) continue; const k = Number(el.dataset.px || px);
    el.style.backgroundImage = `url(${u.url})`; el.style.width = u.w * k + 'px'; el.style.height = u.h * k + 'px';
  }
}

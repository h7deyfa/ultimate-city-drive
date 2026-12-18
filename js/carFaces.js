// Front fascias for the pixel-art cars: each face is drawn in 2D (metres: x across the car from its centre line, y up
// from the ground) and projected straight back onto the real 3D nose, so headlights, grilles and intakes sit exactly
// where they are on the body and pixelate with it. Original drawings (no badges, logos or lettering).
import * as THREE from 'three';

const PX = 400;   // texture pixels per metre
const cache = new Map();

class Pen {
  constructor(W, H) {
    this.W = W; this.H = H;
    const mk = () => { const c = document.createElement('canvas'); c.width = Math.ceil(W * PX); c.height = Math.ceil(H * PX); return c; };
    this.c = mk(); this.e = mk();
    this.g = this.c.getContext('2d'); this.ge = this.e.getContext('2d');
    for (const g of [this.g, this.ge]) g.setTransform(PX, 0, 0, -PX, this.c.width / 2, this.c.height);
    this.ge.fillStyle = '#000'; this.ge.fillRect(-W, 0, W * 2, H);
  }
  _path(g, pts) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); }
  _sides(o) { return o.mirror === false ? [1] : [1, -1]; }
  // filled polygon (mirrored to the other side unless mirror: false); glow paints the light layer; cut punches a hole
  poly(pts, col, o = {}) {
    for (const s of this._sides(o)) {
      const P = pts.map(([x, y]) => [x * s, y]), g = this.g;
      g.save(); if (o.cut) g.globalCompositeOperation = 'destination-out'; g.fillStyle = col || '#000'; this._path(g, P); g.fill(); g.restore();
      if (o.glow) { this.ge.fillStyle = o.glow; this._path(this.ge, P); this.ge.fill(); }
    }
  }
  rect(x0, y0, x1, y1, col, o) { this.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], col, o); }
  circle(x, y, r, col, o = {}) {
    for (const s of this._sides(o)) {
      const g = this.g; g.save(); if (o.cut) g.globalCompositeOperation = 'destination-out'; g.fillStyle = col; g.beginPath(); g.arc(x * s, y, r, 0, Math.PI * 2); g.fill(); g.restore();
      if (o.glow) { this.ge.fillStyle = o.glow; this.ge.beginPath(); this.ge.arc(x * s, y, r, 0, Math.PI * 2); this.ge.fill(); }
    }
  }
  ring(x, y, r, w, col, o = {}) {
    for (const s of this._sides(o)) for (const g of o.glow ? [this.g, this.ge] : [this.g]) { g.strokeStyle = g === this.ge ? o.glow : col; g.lineWidth = w; g.beginPath(); g.arc(x * s, y, r, 0, Math.PI * 2); g.stroke(); }
  }
  line(pts, w, col, o = {}) {
    for (const s of this._sides(o)) for (const g of o.glow ? [this.g, this.ge] : [this.g]) {
      g.save(); if (o.cut && g === this.g) g.globalCompositeOperation = 'destination-out';
      g.strokeStyle = g === this.ge ? o.glow : col; g.lineWidth = w; g.lineJoin = 'round'; g.lineCap = o.cap || 'butt';
      g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x * s, y) : g.moveTo(x * s, y))); if (o.closed) g.closePath(); g.stroke(); g.restore();
    }
  }
  // horizontal slats across a region (grille mesh)
  slats(x0, y0, x1, y1, n, w, col, o) { for (let i = 1; i < n; i++) { const y = y0 + (y1 - y0) * i / n; this.line([[x0, y], [x1, y]], w, col, o); } }
}

const BLACK = '#0a0a0c', GLOSS = '#151518', MESH = '#202024', LENS = '#1b1f27', CHROME = '#b9bec6', AMBER = '#ff9a1a';

// ---- the five faces ----
const FACES = {
  // super-SUV: slim angular lamps on the top corners, slim hex upper grille, huge black lower mouth, side intakes split
  // by two body-colour blades, black splitter band
  ariete(p) {
    p.poly([[0.44, 0.85], [0.86, 0.905], [0.98, 0.87], [0.93, 0.81], [0.56, 0.8]], LENS);
    p.line([[0.48, 0.842], [0.85, 0.888], [0.95, 0.862]], 0.018, '#dfeaff', { glow: '#cfe0ff' });
    p.line([[0.66, 0.862], [0.61, 0.815]], 0.014, '#dfeaff', { glow: '#cfe0ff' });
    p.poly([[-0.34, 0.845], [0.34, 0.845], [0.41, 0.805], [0.34, 0.765], [-0.34, 0.765], [-0.41, 0.805]], GLOSS, { mirror: false });
    p.slats(-0.33, 0.77, 0.33, 0.84, 4, 0.008, '#2a2b30', { mirror: false });
    p.poly([[-0.5, 0.735], [0.5, 0.735], [0.43, 0.47], [-0.43, 0.47]], BLACK, { mirror: false });
    p.slats(-0.46, 0.48, 0.46, 0.73, 5, 0.012, '#26272c', { mirror: false });
    p.poly([[0.57, 0.75], [0.93, 0.79], [0.96, 0.5], [0.6, 0.48]], BLACK);
    p.line([[0.6, 0.665], [0.95, 0.69]], 0.034, '#000', { cut: true });
    p.line([[0.6, 0.575], [0.95, 0.595]], 0.034, '#000', { cut: true });
    p.rect(-0.92, 0.4, 0.92, 0.445, GLOSS, { mirror: false });
  },
  // boxy JDM coupe: rectangular lamps with two round projectors each, black upper grille between them, big black lower
  // intake, small corner ducts with amber indicators, dark lip
  ryujin(p) {
    p.poly([[0.37, 0.615], [0.79, 0.605], [0.8, 0.735], [0.39, 0.745]], CHROME);
    p.poly([[0.39, 0.627], [0.775, 0.618], [0.785, 0.722], [0.405, 0.73]], LENS);
    for (const [x, r] of [[0.5, 0.048], [0.66, 0.042]]) { p.circle(x, 0.676, r, '#3a3f48'); p.ring(x, 0.676, r - 0.008, 0.012, '#e8eef8', { glow: '#d8e4ff' }); p.circle(x, 0.676, r * 0.38, '#f4f8ff', { glow: '#eef3ff' }); }
    p.rect(-0.355, 0.62, 0.355, 0.73, BLACK, { mirror: false });
    p.slats(-0.34, 0.63, 0.34, 0.72, 4, 0.01, '#25262b', { mirror: false });
    p.rect(-0.43, 0.33, 0.43, 0.545, BLACK, { mirror: false });
    p.slats(-0.42, 0.34, 0.42, 0.535, 5, 0.012, '#212226', { mirror: false });
    p.rect(0.53, 0.33, 0.74, 0.475, BLACK);
    p.rect(0.58, 0.515, 0.74, 0.56, AMBER, { glow: '#7a3a00' });
    p.rect(-0.8, 0.22, 0.8, 0.27, GLOSS, { mirror: false });
  },
  // mid-engine berlinetta: slim swept lamps on the nose corners, dark slot at the front of the bonnet, wide black lower
  // mouth with a body-colour V blade, outer corner ducts
  fiamma(p) {
    p.poly([[0.56, 0.56], [0.9, 0.665], [0.96, 0.64], [0.95, 0.6], [0.62, 0.53]], LENS);
    p.line([[0.6, 0.548], [0.93, 0.647]], 0.014, '#e8f0ff', { glow: '#e0ebff' });
    p.poly([[-0.3, 0.565], [0.3, 0.565], [0.26, 0.61], [-0.26, 0.61]], BLACK, { mirror: false });
    p.poly([[-0.74, 0.43], [0.74, 0.43], [0.7, 0.27], [-0.7, 0.27]], BLACK, { mirror: false });
    p.slats(-0.7, 0.28, 0.7, 0.42, 4, 0.01, '#232327', { mirror: false });
    p.line([[-0.2, 0.425], [0, 0.31], [0.2, 0.425]], 0.04, '#000', { cut: true, mirror: false });
    p.line([[0.36, 0.43], [0.34, 0.29]], 0.03, '#000', { cut: true });
    p.poly([[0.79, 0.46], [0.95, 0.5], [0.95, 0.3], [0.8, 0.28]], BLACK);
    p.rect(-0.8, 0.24, 0.8, 0.265, '#111114', { mirror: false });
  },
  // rounded twin-turbo coupe: oval lamps with three round projectors, wide black centre intake with a bar, amber
  // indicators and small ducts in the lower corners
  hikari(p) {
    const lamp = [[0.36, 0.585], [0.44, 0.54], [0.78, 0.54], [0.87, 0.585], [0.84, 0.645], [0.72, 0.67], [0.44, 0.665], [0.36, 0.63]];
    p.poly(lamp, '#121419');
    for (const [x, r] of [[0.47, 0.045], [0.6, 0.045], [0.73, 0.042]]) { p.ring(x, 0.603, r, 0.012, '#cfd6e2', { glow: '#c8d6ff' }); p.circle(x, 0.603, r * 0.42, '#eef3ff', { glow: '#e6eeff' }); }
    p.rect(-0.43, 0.33, 0.43, 0.47, BLACK, { mirror: false });
    p.rect(-0.43, 0.39, 0.43, 0.41, '#2a2b30', { mirror: false });
    p.rect(0.57, 0.41, 0.74, 0.465, AMBER, { glow: '#7a3a00' });
    p.rect(0.56, 0.33, 0.75, 0.39, BLACK);
    p.rect(-0.6, 0.28, 0.6, 0.3, GLOSS, { mirror: false });
  },
  // quad-turbo hypercar: tall horseshoe grille outlined in blue light, four-cell blue lamps, black intakes either side
  // with a blue light line along the lip
  notturno(p) {
    const arch = (w, y0, y1) => { const pts = []; for (let i = 0; i <= 16; i++) { const a = Math.PI * i / 16; pts.push([-Math.cos(a) * w, y1 - w + Math.sin(a) * w * 1.05]); } return [[-w, y0], ...pts, [w, y0]]; };
    p.poly(arch(0.2, 0.31, 0.65), BLACK, { mirror: false });
    p.line(arch(0.2, 0.31, 0.65), 0.028, '#2f86ff', { mirror: false, closed: true, glow: '#2f86ff' });
    p.slats(-0.17, 0.33, 0.17, 0.6, 6, 0.008, '#1b1c22', { mirror: false });
    p.poly([[0.46, 0.58], [0.9, 0.6], [0.97, 0.66], [0.9, 0.7], [0.48, 0.67]], '#0d0f14');
    for (let k = 0; k < 4; k++) { const x = 0.52 + k * 0.1; p.rect(x, 0.605 + k * 0.006, x + 0.07, 0.65 + k * 0.006, '#a8ceff', { glow: '#3d8bff' }); }
    p.line([[0.48, 0.665], [0.9, 0.69]], 0.012, '#2f86ff', { glow: '#2f86ff' });
    p.poly([[0.25, 0.5], [0.86, 0.5], [0.9, 0.31], [0.27, 0.3]], BLACK);
    p.slats(0.28, 0.31, 0.86, 0.49, 3, 0.01, '#1c1d22');
    p.line([[0.24, 0.292], [0.92, 0.3]], 0.018, '#2f86ff', { glow: '#2f86ff' });
    p.line([[0.9, 0.31], [0.95, 0.52]], 0.016, '#2f86ff', { glow: '#2f86ff' });
  }
};

export const hasFace = id => !!FACES[id];

// colour + light textures for a face (cached per car)
export function faceTextures(id, W, H) {
  const k = id + ':' + W + ':' + H;
  if (cache.has(k)) return cache.get(k);
  const p = new Pen(W, H); FACES[id](p);
  const mk = (c, srgb) => { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.userData = { shared: true }; return t; };
  const out = { map: mk(p.c, true), emissiveMap: mk(p.e, true) };
  cache.set(k, out); return out;
}

// the face decal: the body's forward-facing triangles near the nose, lifted a hair off the paint, with UVs from a straight
// projection along the car's length
export function faceGeometry(src, zMin, W, H) {
  const pos = src.attributes.position, nor = src.attributes.normal, idx = src.index, n = idx ? idx.count : pos.count;
  const P = [], N = [], U = [], v = new THREE.Vector3(), nv = new THREE.Vector3();
  for (let t = 0; t < n; t += 3) {
    const ids = [0, 1, 2].map(k => (idx ? idx.getX(t + k) : t + k));
    let ok = true, nz = 0;
    for (const i of ids) { if (pos.getZ(i) < zMin || pos.getY(i) > H) ok = false; nz += nor.getZ(i); }
    if (!ok || nz / 3 < 0.22) continue;
    for (const i of ids) {
      nv.fromBufferAttribute(nor, i); v.fromBufferAttribute(pos, i).addScaledVector(nv, 0.004);
      P.push(v.x, v.y, v.z); N.push(nv.x, nv.y, nv.z); U.push(0.5 + v.x / W, v.y / H);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  return g;
}

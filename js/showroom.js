// Showroom: a dark studio with a reflective floor, LED light strips and a turntable. Hosts the garage car and the
// inspection mode (preset views, orbit / zoom, animated exploded view of every body panel and component).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { buildCar } from './carModels.js';
import { markPixelCar, pixelCarsOn, keepPixelMark } from './pixelcars.js';
import { setFinish } from './vehicle.js';
import { canvasTex, clamp, lerp } from './util.js';

const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

// ---- the picture's hand-drawn art for the pixel cars, repainted for the paint swatches ----
const ART = new Map();   // art path -> { img, ready, base: [h,s,l], mode, out: Map(colour -> data URL) }
function hsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function rgbOf(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, b + m];
}
function loadArt(def) {
  if (ART.has(def.art)) return ART.get(def.art);
  const img = new Image(), a = { img, ready: false, out: new Map() }; ART.set(def.art, a);
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, c.width, c.height), p = px.data;
    const pc = hsl(...hexRGB(def.paint));
    a.mode = pc[1] > 0.35 ? 'hue' : pc[2] > 0.6 ? 'light' : 'dark'; a.hue = pc[0];
    // which pixels are body paint, and their typical lightness (the shading ramp is kept around it)
    const isPaint = (h, s, l) => a.mode === 'hue' ? s > 0.3 && l > 0.07 && Math.min(Math.abs(h - a.hue), 360 - Math.abs(h - a.hue)) < 28
      : a.mode === 'light' ? s < 0.3 && l > 0.28 : false;   // a near-black body can't be told apart from its glass and grille
    const ls = [];
    for (let i = 0; i < p.length; i += 4) { if (p[i + 3] < 128) continue; const q = hsl(p[i] / 255, p[i + 1] / 255, p[i + 2] / 255); if (isPaint(...q)) ls.push(q[2]); }
    ls.sort((u, v) => u - v); a.lb = ls.length ? ls[ls.length >> 1] : 0.5;
    a.canvas = c; a.ctx = x; a.src = px; a.isPaint = isPaint; a.ready = true;
  };
  img.src = def.art; return a;
}
function hexRGB(hex) { const n = parseInt(String(hex).replace('#', ''), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
// the art's path for the stock colour; a repainted copy (data URL) for any other colour once the art has loaded
function artCanRepaint(def) { const c = hsl(...hexRGB(def.paint)); return c[1] > 0.35 || c[2] > 0.6; }
function artSrc(def, paint) {
  if (!paint || String(paint).toLowerCase() === String(def.paint).toLowerCase()) return def.art;
  const a = ART.get(def.art); if (!a || !a.ready) return def.art;
  const key = String(paint).toLowerCase(); if (a.out.has(key)) return a.out.get(key);
  const [ht, st, lt0] = hsl(...hexRGB(paint)), lt = Math.max(0.12, lt0), src = a.src.data, out = new ImageData(a.src.width, a.src.height), o = out.data, lb = a.lb;
  for (let i = 0; i < src.length; i += 4) {
    o[i] = src[i]; o[i + 1] = src[i + 1]; o[i + 2] = src[i + 2]; o[i + 3] = src[i + 3];
    if (src[i + 3] < 8) continue;
    const [h, s, l] = hsl(src[i] / 255, src[i + 1] / 255, src[i + 2] / 255); if (!a.isPaint(h, s, l)) continue;
    // keep the drawn shading: lightness below/above the typical body tone maps below/above the new colour's tone
    const l2 = l < lb ? lt * (l / lb) : lt + (1 - lt) * ((l - lb) / Math.max(1e-3, 1 - lb));
    const s2 = a.mode === 'hue' ? Math.min(1, st * Math.min(1.15, s / 0.85)) : st;
    const [r, g, b] = rgbOf(ht, s2, Math.min(1, Math.max(0, l2)));
    o[i] = r * 255; o[i + 1] = g * 255; o[i + 2] = b * 255;
  }
  a.ctx.putImageData(out, 0, 0); const url = a.canvas.toDataURL('image/png'); a.out.set(key, url); return url;
}

export class Showroom {
  constructor(renderer, canvas, quality) {
    this.renderer = renderer; this.quality = quality;
    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050608);
    scene.fog = new THREE.Fog(0x050608, 18, 42);
    this.cam = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.05, 200);
    this.cam.position.set(5.5, 1.6, 5.5);
    const c = this.controls = new OrbitControls(this.cam, canvas);
    c.enableDamping = true; c.dampingFactor = 0.08; c.minDistance = 1.2; c.maxDistance = 16; c.maxPolarAngle = Math.PI * 0.495; c.enablePan = false;
    c.target.set(0, 0.6, 0); c.enabled = false; c.rotateSpeed = 0.6; c.zoomSpeed = 0.8;
    c.addEventListener('start', () => { this.userT = 4; this.tween = null; });
    this.userT = 0; this.tween = null; this.spin = 0;

    // room: floor, back wall ring, LED strips, softboxes
    const room = this.room = new THREE.Group(); scene.add(room);
    if (quality !== 'low') {
      const refl = new Reflector(new THREE.CircleGeometry(40, 48), { textureWidth: 1024, textureHeight: 1024, color: 0x8a8f99, clipBias: 0.003 });
      refl.rotation.x = -Math.PI / 2; refl.position.y = -0.002; room.add(refl); this.reflector = refl;
    }
    const tileTex = canvasTex(256, 256, g => {
      g.fillStyle = '#16181d'; g.fillRect(0, 0, 256, 256); g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 2; g.strokeRect(0, 0, 256, 256);
      for (let i = 0; i < 900; i++) { const v = 20 + Math.random() * 14; g.fillStyle = `rgba(${v},${v},${v + 4},.5)`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
    });
    tileTex.repeat.set(16, 16);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 48), new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.32, metalness: 0.1, transparent: quality !== 'low', opacity: quality !== 'low' ? 0.78 : 1 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; room.add(floor);
    // turntable
    const tt = this.turntable = new THREE.Group(); scene.add(tt);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.65, 0.06, 72), new THREE.MeshStandardMaterial({ color: 0x1c1e23, metalness: 0.7, roughness: 0.28 }));
    plate.position.y = 0.03; plate.receiveShadow = true; scene.add(plate); this.plate = plate;
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3b5c).multiplyScalar(2.2) });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.66, 0.018, 6, 128), ringMat); ring.rotation.x = Math.PI / 2; ring.position.y = 0.05; scene.add(ring); this.ringMat = ringMat;
    // wall: dark panels with vertical LED strips
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x0d0e12, roughness: 0.7, metalness: 0.2, side: THREE.BackSide });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(20, 20, 11, 64, 1, true), wallMat); wall.position.y = 5.5; room.add(wall);
    const led = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdfe8ff).multiplyScalar(1.6) });
    const ledRed = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2448).multiplyScalar(1.8) });
    for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2, m = new THREE.Mesh(new THREE.BoxGeometry(0.12, 6.5, 0.05), i % 7 === 0 ? ledRed : led); m.position.set(Math.sin(a) * 19.9, 3.6, Math.cos(a) * 19.9); m.rotation.y = a; room.add(m); }
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(19.85, 19.85, 0.06, 64, 1, true), ledRed); skirt.position.y = 0.35; room.add(skirt);
    // ceiling softboxes: long light bars over the car (they show up as streaks in the paint)
    const soft = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(2.2), side: THREE.DoubleSide });
    for (const x of [-2.2, 0, 2.2]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 9), soft); m.rotation.x = Math.PI / 2; m.position.set(x, 10.2, 0); room.add(m); }
    for (const z of [-6, 6]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(9, 0.3), soft); m.rotation.x = Math.PI / 2; m.position.set(0, 10.2, z); room.add(m); }
    const ceil = new THREE.Mesh(new THREE.CircleGeometry(20, 48), new THREE.MeshStandardMaterial({ color: 0x08090c, roughness: 0.9 })); ceil.rotation.x = Math.PI / 2; ceil.position.y = 10.5; room.add(ceil);
    // environment map from the room itself (LED strips and softboxes reflect in the paint)
    const pm = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene(); envScene.background = new THREE.Color(0x0a0b0e);
    envScene.add(room.clone(true).traverse(o => { if (o === this.reflector) o.visible = false; }) || room.clone(true));
    envScene.children[0].traverse(o => { if (o.isMesh && o.material && o.material.isMeshBasicMaterial) { o.material = o.material.clone(); o.material.color.multiplyScalar(1.8); } if (o.type === 'Reflector') o.visible = false; });
    envScene.add(new THREE.HemisphereLight(0xffffff, 0x222222, 1.2));
    this.env = pm.fromScene(envScene, 0.02, 0.1, 60).texture; pm.dispose();
    scene.environment = this.env; scene.environmentIntensity = 1;
    // lights: key with soft shadow, rim lights, low fill
    scene.add(new THREE.HemisphereLight(0xc8d4ff, 0x101014, 0.5));
    const key = this.key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 10, 4); key.castShadow = quality !== 'low';
    key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 20 }); key.shadow.bias = -0.0004; key.shadow.radius = 4;
    scene.add(key);
    for (const [x, z, col] of [[-6, -5, 0xff9aa8], [6, -4, 0x8ab8ff]]) { const r = new THREE.SpotLight(col, 4, 20, 0.5, 0.8); r.position.set(x, 1.6, z); r.target.position.set(0, 0.6, 0); scene.add(r, r.target); }
    this.model = null; this.def = null; this.explodeT = 0; this.explodeTo = 0; this.view = 'orbit'; this.active = false;
  }

  setCar(def, custom = {}) {
    this.custom = custom; if (def.art) loadArt(def);
    if (this.model) { this.turntable.remove(this.model.group); this.model.dispose(); }
    const m = this.model = buildCar(def, custom, { inspect: true });
    setFinish(m.paint, custom.finish);
    if (def.pixel) markPixelCar(m);
    this.def = def; this.turntable.add(m.group);
    if (def.pixel) keepPixelMark(this.scene);   // studio glows over the car leave it pixel art
    m.group.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
    for (const e of m.explode) { e.base = e.obj.position.clone(); e.baseRot = e.obj.rotation.clone(); }
    // stagger the exploded animation: panels first, then interior, engine, chassis, suspension
    const order = ['bumperF', 'bumperR', 'hood', 'deck', 'canopy', 'doorL', 'doorR', 'doorFL', 'doorFR', 'doorBL', 'doorBR', 'fenderFL', 'fenderFR', 'fenderRL', 'fenderRR', 'skirtL', 'skirtR', 'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR', 'brake', 'body', 'interior', 'engine', 'suspFL', 'suspFR', 'suspRL', 'suspRR', 'chassis'];
    for (const e of m.explode) { const i = order.indexOf(e.name); e.delay = (i < 0 ? order.length : i) / order.length * 0.45; }
    this.applyExplode(this.explodeT);
    return m;
  }
  setExplode(on) { this.explodeTo = on ? 1 : 0; }
  applyExplode(t) {
    if (!this.model) return;
    const s = this.def.L / 4.7;
    for (const e of this.model.explode) {
      const k = ease(clamp((t - e.delay) / 0.55, 0, 1));
      e.obj.position.copy(e.base).addScaledVector(e.off, k * s);
      if (e.rot) e.obj.rotation.set(e.baseRot.x + e.rot.x * k, e.baseRot.y + e.rot.y * k, e.baseRot.z + e.rot.z * k);
    }
    // lift the whole set slightly so it sits nicely above the plate when apart
    this.model.group.position.y = ease(t) * 0.35;
  }
  // preset camera views relative to the car size
  views() {
    const d = this.def, L = d.L, W = d.W, h = this.model ? this.model.roofY : 1.2, eye = this.model ? this.model.driverEye : new THREE.Vector3(0.38, 1, 0);
    const ex = this.explodeT > 0.5 ? 1.5 : 1;
    return {
      orbit: [[L * 0.95 * ex, 1.5 * ex, L * 1.05 * ex], [0, 0.6, 0]],
      front: [[0, 0.95, L * 1.25 * ex], [0, 0.65, 0]],
      rear: [[0, 1.05, -L * 1.25 * ex], [0, 0.65, 0]],
      side: [[L * 1.35 * ex, 0.8, 0.0001], [0, 0.6, 0]],
      top: [[0, L * 1.65 * ex, 0.02], [0, 0, 0]],
      interior: (this.model && this.model.interiorView) || [[eye.x, eye.y + 0.04, eye.z - 0.28], [eye.x * 0.3, eye.y - 0.12, eye.z + 1.5]],
      wheel: [[W / 2 + 1.0, 0.55, d.axF + 0.65], [W / 2 - 0.1, d.wr, d.axF]],
      engine: this.model && this.model.engineZ !== undefined ? [[1.6, h + 1.3 + (ex - 1) * 1.6, Math.sign(this.model.engineZ) * L * 0.6], [0, 0.6 + (ex - 1) * 0.9, this.model.engineZ * 0.75]]
        : [[1.6, h + 1.3 + (ex - 1) * 1.6, (this.model && d.group === 'super' && d.id !== 'strada' && d.id !== 'falke' ? -1 : 1) * (L * 0.55)], [0, 0.8 + (ex - 1) * 0.9, (d.group === 'super' && d.id !== 'strada' && d.id !== 'falke' ? -0.8 : 0.9)]]
    };
  }
  setView(name) {
    const v = this.views()[name]; if (!v) return;
    this.view = name; this.userT = 0;
    // presets are in car space: follow the turntable's current angle
    const Y = new THREE.Vector3(0, 1, 0), a = this.turntable.rotation.y;
    this.tween = { t: 0, p0: this.cam.position.clone(), t0: this.controls.target.clone(), p1: new THREE.Vector3(...v[0]).applyAxisAngle(Y, a), t1: new THREE.Vector3(...v[1]).applyAxisAngle(Y, a) };
    this.controls.minDistance = name === 'interior' ? 0.05 : name === 'wheel' ? 0.5 : 1.2;
  }
  enter(def, custom) {
    this.active = true; this.controls.enabled = true;
    if (!this.model || this.def !== def) this.setCar(def, custom);
    this.turntable.rotation.y = 0; this.explodeT = this.explodeTo = 0; this.applyExplode(0);
    const v = this.views().orbit; this.cam.position.set(...v[0]); this.controls.target.set(...v[1]); this.tween = null; this.view = 'orbit';
  }
  // name of the car part under a screen point (for the inspection tooltip)
  pick(sx, sy) {
    if (!this.model) return null;
    this._ray = this._ray || new THREE.Raycaster(); this._v = this._v || new THREE.Vector2();
    this._v.set(sx / innerWidth * 2 - 1, -sy / innerHeight * 2 + 1); this._ray.setFromCamera(this._v, this.cam);
    const hits = this._ray.intersectObject(this.model.group, true);
    for (const h of hits) { let o = h.object; if (o.material && o.material.transparent && o.material.opacity < 0.5) continue; while (o && !(o.userData && o.userData.part && o.userData.part !== 'body' || o === this.model.group)) o = o.parent; if (o && o !== this.model.group) return o.userData.part; return 'body'; }
    return null;
  }
  leave() { this.active = false; this.controls.enabled = false; this.showArt(false); }
  // the hand-drawn picture of a stock pixel car stands in for the 3D model on the turntable (exactly the art);
  // the 3D car takes over for custom paint/rims/spoiler, any camera preset, exploded view and Inspect 3D
  showArt(on) {
    const el = this.artEl, m = this.model; if (!el) return;
    if (el.hidden === !on && (!m || m.group.visible === !on)) return;
    el.hidden = !on; if (m) m.group.visible = !on;
  }
  updateArt(inspecting) {
    const el = this.artEl, d = this.def, g = el && el.parentElement;
    const repaint = this.custom && this.custom.paint && String(this.custom.paint).toLowerCase() !== String(d && d.paint).toLowerCase();
    const on = !!(el && d && d.art && this.model && this.active && !inspecting && this.artStock && (!repaint || artCanRepaint(d)) && pixelCarsOn() && this.view === 'orbit' && this.explodeT === 0
      && g && !g.hidden && getComputedStyle(g).visibility !== 'hidden');
    this.showArt(on); if (!on) return;
    const src = artSrc(d, this.custom && this.custom.paint);
    if (el.dataset.src !== src) { el.src = src; el.dataset.src = src; }
    // size from the camera (like the 3D car would be), then fit the free stage between / above the panels
    const c = (this._artV || (this._artV = new THREE.Vector3())).set(0, 0.62, 0).project(this.cam);
    const dist = this.cam.position.distanceTo(this.controls.target), ppm = innerHeight / (2 * dist * Math.tan(this.cam.fov * Math.PI / 360));
    const ar = el.naturalWidth ? el.naturalHeight / el.naturalWidth : 0.53;
    let w = d.L * 1.12 * ppm, cx = (c.x + 1) / 2 * innerWidth, cy = (1 - c.y) / 2 * innerHeight;
    const lp = g.querySelector('.g-left'), rp = g.querySelector('.g-detail'), tp = g.querySelector('.g-top'), bp = g.querySelector('.g-bottom');
    const lr = lp && lp.getBoundingClientRect(), rr = rp && rp.getBoundingClientRect();
    let x0 = 0, x1 = innerWidth, y0 = tp ? tp.getBoundingClientRect().bottom : 0, y1 = bp ? bp.getBoundingClientRect().top : innerHeight;
    if (lr && rr && rr.width && rr.left > innerWidth * 0.5) { x0 = lr.right; x1 = rr.left; cx = (x0 + x1) / 2; }   // side panels (desktop)
    else if (lr && rr) y1 = Math.min(y1, lr.top || y1, rr.top || y1);   // panels stacked at the bottom (phone)
    w = Math.max(80, Math.min(w, (x1 - x0) - 28, ((y1 - y0) - 16) / ar));
    const h = w * ar; cy = Math.min(Math.max(cy, y0 + h / 2 + 8), y1 - h / 2 - 8);
    const W = Math.round(w), x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);
    if (el._w !== W || el._x !== x || el._y !== y) { el._w = W; el._x = x; el._y = y; el.style.width = W + 'px'; el.style.left = x + 'px'; el.style.top = y + 'px'; }
  }
  update(dt, aspect, inspecting) {
    this.cam.aspect = aspect; this.cam.updateProjectionMatrix();
    // explode animation
    if (this.explodeT !== this.explodeTo) {
      const d = this.explodeTo - this.explodeT; this.explodeT += Math.sign(d) * Math.min(Math.abs(d), dt / 1.6);
      this.applyExplode(this.explodeT);
    }
    // camera tween between presets
    if (this.tween) {
      const tw = this.tween; tw.t = Math.min(1, tw.t + dt / 1.1); const k = ease(tw.t);
      // arc over the car instead of passing through it
      const p = tw.p0.clone().lerp(tw.p1, k); const lift = Math.sin(Math.PI * k) * (this.view === 'interior' || this.view === 'wheel' ? 0.3 : 1.2); p.y += lift;
      if (this.view !== 'interior' && this.view !== 'wheel') { const r = Math.max(Math.hypot(p.x, p.z), Math.min(Math.hypot(tw.p0.x, tw.p0.z), Math.hypot(tw.p1.x, tw.p1.z)) * 0.9); const a = Math.atan2(p.x, p.z); if (this.view !== 'top') { p.x = Math.sin(a) * r; p.z = Math.cos(a) * r; } }
      this.cam.position.copy(p); this.controls.target.copy(tw.t0.clone().lerp(tw.t1, k));
      if (tw.t >= 1) this.tween = null;
    }
    // slow turntable when idle in the garage (not while inspecting a detail)
    this.userT -= dt;
    if (!inspecting && !this.tween && this.userT <= 0) this.turntable.rotation.y += dt * 0.18;
    this.plate.rotation.y = this.turntable.rotation.y;
    this.updateArt(inspecting);
    this.ringMat.color.setRGB(2.2, 0.3 + 0.1 * Math.sin(performance.now() / 600), 0.5);
    if (!this.tween) this.controls.update();
  }
}

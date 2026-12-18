// Wreck animations (chosen in Settings): what happens when the car's condition hits zero on the highway.
//   fireball – the car bursts into a rolling fireball with a soft shockwave, debris, sparks and a smoke column, and is left scorched
//   roll     – the car launches into a slow-motion barrel roll and slams back down in a shower of sparks, glass and dust
//   shatter  – time almost freezes while the camera sweeps round and the glass bursts outward in glittering, tumbling shards
// Everything is eased: the slow motion glides in and out, the camera blends out of the chase view, and every particle fades.
import * as THREE from 'three';
import { clamp, lerp, rand } from './util.js';

export const WRECK_STYLES = [['fireball', 'Fireball'], ['roll', 'Barrel roll'], ['shatter', 'Glass shatter']];
const ease = k => k * k * (3 - 2 * k);
const easeIO = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const sm = (a, b, x) => ease(clamp((x - a) / (b - a), 0, 1));
const DARK = new THREE.Color(0.05, 0.05, 0.06);

function radial(stops, size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'), h = size / 2, gr = g.createRadialGradient(h, h, 0, h, h, h);
  stops.forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// a dark, irregular pool of oil and coolant with a faint sheen at its edge
function puddleTex() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * 60, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r, s = 30 + Math.random() * 50;
    const gr = g.createRadialGradient(x, y, 0, x, y, s); gr.addColorStop(0, 'rgba(14,11,9,.95)'); gr.addColorStop(0.7, 'rgba(18,14,12,.85)'); gr.addColorStop(1, 'rgba(18,14,12,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, s, 0, Math.PI * 2); g.fill();
  }
  const d = g.getImageData(0, 0, 256, 256), p = d.data;
  for (let i = 0; i < p.length; i += 4) { const a = p[i + 3]; p[i + 3] = a > 150 ? 235 : a > 60 ? Math.min(255, a * 1.6) : 0; if (a > 60 && a < 150) { p[i] += 30; p[i + 1] += 22; p[i + 2] += 40; } }
  g.putImageData(d, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Wreck {
  constructor(scene, fx, audio) {
    Object.assign(this, { scene, fx, audio }); this.active = false; this.t = 0; this.style = 'fireball';
    const add = (map, col) => new THREE.SpriteMaterial({ map, color: col, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, fog: false });
    // white-hot core flash of the explosion (short), and the cold flash of the glass burst
    this.ball = new THREE.Sprite(add(radial([[0, 'rgba(255,255,245,1)'], [0.2, 'rgba(255,226,150,.85)'], [0.5, 'rgba(255,130,40,.35)'], [1, 'rgba(120,30,0,0)']]), 0xffffff));
    this.flashS = new THREE.Sprite(add(radial([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(205,232,255,.35)'], [1, 'rgba(120,160,255,0)']]), 0xffffff));
    // soft shockwave ring on the road and a scorch mark left behind
    const ringTex = radial([[0, 'rgba(255,255,255,0)'], [0.62, 'rgba(255,255,255,0)'], [0.86, 'rgba(255,255,255,.9)'], [1, 'rgba(255,255,255,0)']], 256);
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: ringTex, color: new THREE.Color(1.5, 0.82, 0.4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -6 }));
    this.ring.rotation.x = -Math.PI / 2;
    const scorchTex = radial([[0, 'rgba(8,6,6,.92)'], [0.45, 'rgba(14,10,10,.7)'], [1, 'rgba(20,16,16,0)']], 128);
    this.scorch = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5 }));
    this.scorch.rotation.x = -Math.PI / 2;
    for (const o of [this.ball, this.ring, this.flashS, this.scorch]) { o.visible = false; o.renderOrder = 5; scene.add(o); }
    this.scorch.renderOrder = 2;
    // glass, paint chips and bits of trim strewn round the wreck, and a pool of fluid spreading from the crushed end
    const cv = this.debrisCv = document.createElement('canvas'); cv.width = cv.height = 512;
    this.debrisTex = new THREE.CanvasTexture(cv); this.debrisTex.colorSpace = THREE.SRGBColorSpace; this.debrisTex.anisotropy = 4;
    this.debris = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: this.debrisTex, transparent: true, depthWrite: false, roughness: 0.3, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    this.debris.rotation.order = 'YXZ';
    this.puddle = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: puddleTex(), color: 0xffffff, transparent: true, depthWrite: false, roughness: 0.06, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    this.puddle.rotation.order = 'YXZ';
    for (const o of [this.debris, this.puddle]) { o.visible = false; o.renderOrder = 2; scene.add(o); }
    this._v = new THREE.Vector3(); this._l = new THREE.Vector3(); this._o = new THREE.Vector3(); this._vent = new THREE.Vector3(); this.frame = { nx: 0, ny: 0, fw: 1, fh: 1, at: -1 };
  }
  // the scatter on the road, drawn for this car's paint
  drawDebris(paint) {
    const g = this.debrisCv.getContext('2d'), C = 256, R = Math.random;
    g.clearRect(0, 0, 512, 512);
    const col = '#' + paint.getHexString(), dark = '#' + paint.clone().multiplyScalar(0.55).getHexString();
    const piece = (x, y, w, h, a, fill, edge) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = fill; g.beginPath(); g.moveTo(-w / 2, -h / 2); g.lineTo(w / 2, -h / 2 + R() * h * 0.4); g.lineTo(w / 2 - R() * w * 0.3, h / 2); g.lineTo(-w / 2, h / 2 - R() * h * 0.3); g.closePath(); g.fill(); if (edge) { g.strokeStyle = edge; g.lineWidth = 1; g.stroke(); } g.restore(); };
    // scuffs where the car slid
    g.globalAlpha = 0.28; g.strokeStyle = '#0c0b0d'; g.lineCap = 'round';
    for (let i = 0; i < 5; i++) { g.lineWidth = 2 + R() * 4; g.beginPath(); const x = C + (R() - 0.5) * 120; g.moveTo(x, C - 30 - R() * 60); g.quadraticCurveTo(x + (R() - 0.5) * 40, C - 140, x + (R() - 0.5) * 70, 12); g.stroke(); }   // behind the car (canvas top)
    g.globalAlpha = 1;
    // glass: hundreds of small bright crumbs, densest near the car
    for (let i = 0; i < 1100; i++) {
      const r = Math.pow(R(), 1.7) * 235, a = R() * Math.PI * 2, x = C + Math.cos(a) * r * 0.8, y = C + Math.sin(a) * r, s = 1 + R() * (r < 90 ? 3.2 : 2);
      const l = 205 + R() * 50 | 0; g.fillStyle = `rgba(${l - 25},${l - 8},${Math.min(255, l + 12)},${0.55 + R() * 0.45})`; g.fillRect(x, y, s, s * (0.6 + R() * 0.8));
    }
    // paint chips, black trim, a few bigger pieces
    for (let i = 0; i < 60; i++) { const r = Math.pow(R(), 1.3) * 200, a = R() * Math.PI * 2; piece(C + Math.cos(a) * r * 0.8, C + Math.sin(a) * r, 3 + R() * 7, 2 + R() * 5, R() * 6, col, dark); }
    for (let i = 0; i < 45; i++) { const r = Math.pow(R(), 1.3) * 210, a = R() * Math.PI * 2; piece(C + Math.cos(a) * r * 0.8, C + Math.sin(a) * r, 3 + R() * 8, 2 + R() * 4, R() * 6, '#141417'); }
    for (let i = 0; i < 7; i++) { const r = 70 + R() * 130, a = R() * Math.PI * 2; piece(C + Math.cos(a) * r * 0.8, C + Math.sin(a) * r, 12 + R() * 18, 5 + R() * 8, R() * 6, i % 2 ? col : '#1b1b1f', i % 2 ? dark : '#050506'); }
    // red and amber lens shards
    for (let i = 0; i < 26; i++) { const r = Math.pow(R(), 1.4) * 170, a = R() * Math.PI * 2; g.fillStyle = i % 3 ? 'rgba(170,24,32,.8)' : 'rgba(210,140,40,.8)'; g.fillRect(C + Math.cos(a) * r * 0.8, C + Math.sin(a) * r, 2 + R() * 2, 1.5 + R() * 2); }
    this.debrisTex.needsUpdate = true;
  }
  start(car, style, rig, dir = 1) {
    this.dir = dir;   // which way the orbit swings: towards the side with less traffic in the way
    this.active = true; this.t = 0; this.style = style || 'fireball'; this.car = car; this.boomed = false; this.landed = false; this.launched = false; this.c0 = null;
    const b = car.body; this.h0 = b.h; this.v0 = b.speed;
    if (rig) rig.bump(0.7);
    const m = car.model; this.paint0 = m.paint.color.clone(); this.burnt = 0;
    car.wreckReset = () => this.reset();
    if (car.dmg) car.dmg.wreck(this.style);   // the struck end crumples, glass cracks, lamps smash, a wheel bends
    this.frame = { nx: 0, ny: 0, fw: 1, fh: 1, at: -1 };
    this.drawDebris(this.paint0); this.debris.visible = true; this.debris.material.opacity = 0; this.stopT = -1; this.puddle.visible = false; this.sparkT = 1.5;
    if (this.style === 'shatter') { this.audio.shatter(); this.burstGlass(); }
  }
  reset() {
    if (!this.car) return; const g = this.car.model.group, m = this.car.model;
    g.rotation.x = 0; g.rotation.z = 0; m.body.rotation.y = 0; if (this.paint0) m.paint.color.copy(this.paint0);
    for (const o of [this.ball, this.ring, this.flashS, this.scorch, this.debris, this.puddle]) o.visible = false;
    this.active = false; this.car.wreckReset = null; this.car = null;
  }
  // slow motion for the simulation: glides in over a few frames and eases back out (never snaps)
  timeScale() {
    if (!this.active) return 1; const t = this.t;
    const [lo, a, b] = this.style === 'shatter' ? [0.07, 1.45, 2.35] : this.style === 'roll' ? [0.4, 1.55, 2.4] : [0.24, 0.4, 1.25];
    return t < 0.12 ? lerp(1, lo, sm(0, 0.12, t)) : lerp(lo, 1, sm(a, b, t));
  }
  burstGlass() {
    const b = this.car.body, fx = this.fx, s = Math.sin(b.h), c = Math.cos(b.h);
    // glints: short twinkling streaks
    for (let i = 0; i < 130; i++) { const a = rand(0, Math.PI * 2), u = rand(-0.2, 1), r = rand(1.5, 8); fx.sparks.emit(b.x + rand(-0.8, 0.8), rand(0.8, 1.3), b.z + rand(-1.4, 1.4), Math.cos(a) * r + b.vx * 0.3, u * 4 + 1.5, Math.sin(a) * r + b.vz * 0.3, rand(1.2, 2.4), rand(0.05, 0.11), 0, 0.9, 1.7, 2.0, 2.5, 0.7, 4, 1); }
    // real tumbling shards that catch the sky
    for (let i = 0; i < 80; i++) {
      const side = i % 2 ? 1 : -1, along = rand(-1.3, 1.3), sz = rand(0.04, 0.13);
      const x = b.x + side * 0.7 * c + along * s, z = b.z - side * 0.7 * s + along * c;
      fx.shards.emit(x, rand(0.85, 1.25), z, side * c * rand(2, 6) + b.vx * 0.35 + rand(-1, 1), rand(1, 4.5), -side * s * rand(2, 6) + b.vz * 0.35 + rand(-1, 1), sz, 0.01, sz * rand(0.6, 1), rand(2.6, 3.6));
    }
    this.flashS.visible = true; this.flashS.position.set(b.x, 1, b.z); this.flashS.scale.setScalar(0.1);
  }
  explode() {
    const car = this.car, b = car.body, fx = this.fx, paint = this.paint0;
    this.audio.boom(1);
    // rolling fireball: white-hot puffs that billow outward and upward and cool to orange and red
    for (let i = 0; i < 38; i++) { const a = rand(0, Math.PI * 2), r = rand(0.8, 3.6); fx.fire.emit(b.x + rand(-0.8, 0.8), rand(0.3, 1.1), b.z + rand(-1.6, 1.6), Math.cos(a) * r + b.vx * 0.85, rand(1.2, 4), Math.sin(a) * r + b.vz * 0.85, rand(0.7, 1.3), rand(0.55, 1.0), rand(1.3, 2.2), 0.42, 1, 1, 1, 1.5, -2.6); }
    // sparks: a fast spray of streaks that bounce along the road
    for (let i = 0; i < 140; i++) { const a = rand(0, Math.PI * 2), r = rand(4, 17); fx.sparks.emit(b.x, rand(0.4, 1.4), b.z, Math.cos(a) * r + b.vx * 0.5, rand(2, 10), Math.sin(a) * r + b.vz * 0.5, rand(0.6, 1.6), rand(0.07, 0.15), 0, 1, 3.4, 1.7, 0.5, 0.55, 9.8); }
    // debris: body-colour panels and dark parts tumbling away
    for (let i = 0; i < 14; i++) { const a = rand(0, Math.PI * 2), r = rand(2, 7); fx.chunks.emit(b.x + rand(-0.6, 0.6), rand(0.6, 1.3), b.z + rand(-1.4, 1.4), Math.cos(a) * r + b.vx * 0.5, rand(3, 8), Math.sin(a) * r + b.vz * 0.5, rand(0.05, 0.18), rand(0.01, 0.03), rand(0.05, 0.15), rand(2.2, 3.2), i % 3 ? DARK : paint); }
    for (let i = 0; i < 26; i++) { const a = rand(0, Math.PI * 2), r = rand(2, 7); fx.shards.emit(b.x, rand(0.9, 1.3), b.z + rand(-1, 1), Math.cos(a) * r + b.vx * 0.5, rand(2, 6), Math.sin(a) * r + b.vz * 0.5, rand(0.04, 0.1), 0.01, rand(0.04, 0.1), rand(2, 3)); }
    this.scorch.visible = true; this.scorch.position.set(b.x, 0.03, b.z); this.scorch.scale.setScalar(0.1); this.scorch.material.opacity = 0;
  }
  update(dt, rdt) {
    if (!this.active) return;
    this.t += rdt; const t = this.t, car = this.car, b = car.body, g = car.model.group, m = car.model, fx = this.fx;
    if (this.style === 'fireball') {
      if (!this.boomed && t > 0.04) { this.boomed = true; this.explode(); }
      // the core flash is brief; the fire particles carry the rest
      const k = clamp(t / 0.38, 0, 1);
      this.ball.visible = t < 0.55; this.ball.position.set(b.x, 1 + ease(k) * 0.9, b.z); this.ball.scale.setScalar(1.2 + ease(k) * 3.6); this.ball.material.opacity = (1 - sm(0.03, 0.42, t)) * 0.55;
      const rk = clamp(t / 1.3, 0, 1), re = 1 - Math.pow(1 - rk, 3);
      this.ring.visible = rk < 1; this.ring.position.set(b.x, 0.06, b.z); this.ring.scale.setScalar(1 + re * 15); this.ring.material.opacity = Math.pow(1 - rk, 1.6) * 0.9;
      if (this.scorch.visible) { this.scorch.position.set(b.x, 0.03, b.z); this.scorch.scale.setScalar(lerp(0.5, 6.5, sm(0, 0.5, t))); this.scorch.material.opacity = sm(0.05, 0.6, t) * 0.85; }
      // paint chars over a fraction of a second instead of switching instantly
      const burn = sm(0.03, 0.4, t); m.paint.color.copy(this.paint0).multiplyScalar(car.dmg ? lerp(1, 0.72, burn) : lerp(1, 0.16, burn));
      if (car.dmg) { car.dmg.U.dmgBurn.value = burn; car.dmg.U.dmgEmber.value = burn * (1 - sm(2.5, 10, t)); }
      // the car hops and settles with eased motion
      const hk = clamp(t / 1.0, 0, 1), hop = Math.sin(Math.PI * hk) * 1.05 * (1 - hk * 0.3);
      g.position.y = car.susp.y + hop; g.rotation.z = Math.sin(Math.PI * hk) * 0.32 * (1 - hk * 0.2); g.rotation.x = -Math.sin(Math.PI * hk) * 0.12;
      // trailing flames for a moment, then a dark smoke column and a few rising embers
      if (t < 0.9 && Math.random() < rdt * 34) fx.fire.emit(b.x + rand(-0.6, 0.6), g.position.y + rand(0.4, 1), b.z + rand(-1.2, 1.2), rand(-0.8, 0.8) + b.vx * 0.3, rand(1.5, 3), rand(-0.8, 0.8) + b.vz * 0.3, rand(0.5, 0.9), rand(0.45, 0.8), 1.6, 0.4 * (1 - t / 0.9), 1, 1, 1, 2, -2);
      if (t > 0.18 && Math.random() < rdt * 22) { const v = rand(0.018, 0.04); fx.smoke.emit(b.x + rand(-0.6, 0.6), g.position.y + 1, b.z + rand(-1, 1), rand(-0.5, 0.5) + b.vx * 0.2, rand(1.8, 3.4), rand(-0.5, 0.5) + b.vz * 0.2, rand(2.8, 3.8), rand(1.1, 1.6), rand(2.4, 3.2), 0.5, v, v * 0.92, v * 0.9, 0.9, -0.35); }
      if (t > 0.3 && t < 2.8 && Math.random() < rdt * 26) fx.sparks.emit(b.x + rand(-0.6, 0.6), g.position.y + 0.9, b.z + rand(-1, 1), rand(-0.8, 0.8), rand(1, 2.6), rand(-0.8, 0.8), rand(0.7, 1.3), 0.06, 0, 0.9, 3, 1.3, 0.35, 1.2, -1.2);
    } else if (this.style === 'roll') {
      const T = 1.5, k = clamp(t / T, 0, 1);
      if (!this.launched) { this.launched = true; this.audio.hit(30); for (let i = 0; i < 40; i++) fx.sparks.emit(b.x + rand(-0.8, 0.8), 0.1, b.z + rand(-1.5, 1.5), rand(-3, 3) + b.vx * 0.6, rand(0.5, 3), rand(-3, 3) + b.vz * 0.6, rand(0.4, 0.9), 0.08, 0, 1, 3.2, 1.8, 0.6, 1, 9.8); }
      if (k < 1) {
        const lift = Math.sin(Math.PI * k);
        g.position.y = car.susp.y + lift * 2.3; g.rotation.z = easeIO(k) * Math.PI * 2; g.rotation.x = lift * 0.22; m.body.rotation.y = 0;
      } else { const s = t - T, bounce = Math.abs(Math.sin(s * 8)) * Math.exp(-s * 4.5) * 0.32; g.position.y = car.susp.y + bounce; g.rotation.z = Math.sin(s * 8) * Math.exp(-s * 4.5) * 0.1; g.rotation.x = 0; }
      if (!this.landed && k >= 1) {
        this.landed = true; this.audio.hit(40); this.audio.boom(0.45); if (car.dmg) car.dmg.rollLanded(this.dir);
        for (let i = 0; i < 110; i++) { const a = rand(0, Math.PI * 2), r = rand(2, 11); fx.sparks.emit(b.x + rand(-1, 1), 0.25, b.z + rand(-2, 2), Math.cos(a) * r + b.vx * 0.6, rand(1, 5.5), Math.sin(a) * r + b.vz * 0.6, rand(0.4, 1.1), rand(0.07, 0.14), 0, 1, 3.3, 1.8, 0.6, 1, 9.8); }
        for (let i = 0; i < 18; i++) fx.smoke.emit(b.x + rand(-1.3, 1.3), 0.4, b.z + rand(-2.2, 2.2), rand(-1.8, 1.8) + b.vx * 0.2, rand(0.4, 1.4), rand(-1.8, 1.8) + b.vz * 0.2, rand(1.8, 2.6), rand(0.9, 1.4), rand(2, 2.8), 0.38, 0.6, 0.57, 0.54, 1.4, -0.1);
        for (let i = 0; i < 30; i++) fx.shards.emit(b.x + rand(-0.8, 0.8), 0.9, b.z + rand(-1.4, 1.4), rand(-4, 4) + b.vx * 0.5, rand(1.5, 4), rand(-4, 4) + b.vz * 0.5, rand(0.04, 0.1), 0.01, rand(0.04, 0.09), rand(2, 3));
        for (let i = 0; i < 12; i++) fx.chunks.emit(b.x + rand(-0.8, 0.8), 0.5, b.z + rand(-1.6, 1.6), rand(-3.5, 3.5) + b.vx * 0.5, rand(1.5, 4), rand(-3.5, 3.5) + b.vz * 0.5, rand(0.05, 0.16), rand(0.01, 0.03), rand(0.05, 0.14), rand(2, 3), i % 2 ? DARK : this.paint0);
      }
      if (this.landed) m.paint.color.copy(this.paint0).multiplyScalar(lerp(1, car.dmg ? 0.88 : 0.72, sm(T, T + 0.25, t)));
      // a stream of sparks from the roof scraping the road at the bottom of the roll
      if (k > 0.35 && k < 0.65 && Math.random() < rdt * 60) fx.sparks.emit(b.x + rand(-0.4, 0.4), Math.max(0.15, g.position.y - 0.2), b.z + rand(-1.4, 1.4), rand(-2.5, 2.5) + b.vx * 0.6, rand(0.5, 2.5), rand(-2.5, 2.5) + b.vz * 0.6, rand(0.4, 0.8), 0.07, 0, 1, 3.2, 1.7, 0.55, 1, 9.8);
    } else { // shatter
      const k = clamp(t / 0.55, 0, 1);
      this.flashS.visible = t < 0.9; this.flashS.position.set(b.x, 1, b.z); this.flashS.scale.setScalar(1 + ease(k) * 10); this.flashS.material.opacity = Math.pow(clamp(1 - t / 0.9, 0, 1), 1.8) * 0.7;
      const wob = sm(0, 1.6, t); g.rotation.z = Math.sin(wob * Math.PI) * 0.1; g.position.y = car.susp.y + Math.sin(wob * Math.PI) * 0.22;
      if (t < 1.5 && Math.random() < rdt * 30) fx.sparks.emit(b.x + rand(-1, 1), rand(0.6, 1.4), b.z + rand(-1.6, 1.6), rand(-1, 1), rand(0, 1), rand(-1, 1), rand(0.8, 1.4), 0.06, 0, 0.9, 1.8, 2.2, 2.8, 1.5, 0, 1);
    }
    this.aftermath(t, rdt);
  }
  // after the crash: steam (or flames) from the crushed end, a spark now and then, the debris and the spreading pool
  aftermath(t, rdt) {
    const car = this.car, b = car.body, fx = this.fx, dm = car.dmg;
    // the scatter stays round the car until it has stopped, then stays put
    if (this.stopT < 0) { this.debris.position.set(b.x, 0.035, b.z); this.debris.rotation.set(-Math.PI / 2, 0, 0); this.debris.rotation.y = b.h; this.debris.scale.set(9, 9, 1); if (b.speed < 0.6 && t > 0.8) this.stopT = t; }
    this.debris.material.opacity = sm(0.05, 0.6, t);
    if (!dm) return;
    const v = dm.ventPoint(this._vent);
    if (this.stopT >= 0) {
      const k = sm(this.stopT + 0.3, this.stopT + 9, t);
      if (!this.puddle.visible) { this.puddle.visible = true; this.puddle.position.set(v.x, 0.04, v.z); this.puddle.rotation.set(-Math.PI / 2, 0, 0); this.puddle.rotation.y = Math.random() * 6.28; }
      this.puddle.scale.setScalar(0.2 + k * 2.1); this.puddle.material.opacity = Math.min(1, k * 3);
    }
    if (t < 0.9) return;
    if (this.style === 'fireball') {
      // small flames lick out of the crushed end for a while, then just smoke
      const f = 1 - sm(6, 16, t);
      if (f > 0 && Math.random() < rdt * 18 * f) fx.fire.emit(v.x + rand(-0.35, 0.35), v.y + rand(-0.1, 0.2), v.z + rand(-0.35, 0.35), rand(-0.3, 0.3), rand(0.8, 1.8), rand(-0.3, 0.3), rand(0.35, 0.6), rand(0.22, 0.4), 1.2, 0.55 * f, 1, 1, 1, 2, -1.5);
    } else if (Math.random() < rdt * 9) {
      // thin wisps of steam from the burst radiator
      const g = rand(0.62, 0.78); fx.smoke.emit(v.x + rand(-0.25, 0.25), v.y, v.z + rand(-0.25, 0.25), rand(-0.25, 0.25), rand(1.1, 1.9), rand(-0.25, 0.25), rand(1.1, 1.6), 0.22, 1.1, 0.13, g, g, g * 1.02, 1.3, -0.5);
    }
    // shorted wiring: a little burst of sparks every couple of seconds
    this.sparkT -= rdt;
    if (this.sparkT < 0) { this.sparkT = rand(1.4, 3.2); for (let i = 0; i < 9; i++) fx.sparks.emit(v.x + rand(-0.2, 0.2), v.y - 0.25, v.z, rand(-1.6, 1.6), rand(0.4, 2.4), rand(-1.6, 1.6), rand(0.3, 0.6), 0.05, 0, 1, 3.2, 1.8, 0.6, 1.2, 9.8); }
  }
  // cinematic orbit camera; blends out of the chase camera so the cut never jumps. Returns true while it owns the camera.
  camera(cam, rdt) {
    if (!this.active) return false;
    const t = this.t, car = this.car, b = car.body, gy = car.model.group.position.y;
    if (!this.c0) { // remember where the chase camera was, relative to the car
      const d = cam.getWorldDirection(this._v.set(0, 0, 0)).clone();
      this.c0 = { off: cam.position.clone().sub(this._o.set(b.x, 0, b.z)), look: cam.position.clone().addScaledVector(d, 10).sub(this._o.set(b.x, 0, b.z)), fov: cam.fov };
    }
    const dur = this.style === 'shatter' ? 2.8 : 3.1, k = easeIO(clamp(t / dur, 0, 1));
    const sweep = this.style === 'shatter' ? Math.PI * 1.1 : this.style === 'roll' ? Math.PI * 0.75 : Math.PI * 0.55;
    // then a slow, close walk round the wreck so the damage can be seen (framed beside the results card)
    const k2 = easeIO(clamp((t - dur) / 2.4, 0, 1)), F = this.framing(rdt, cam);
    const a = this.h0 + Math.PI + this.dir * (k * sweep + Math.max(0, t - dur - 0.4) * 0.13 * k2);
    const rEnd = this.style === 'fireball' ? 10.5 : 8, yEnd = this.style === 'fireball' ? 5.4 : 3.4;
    const r = lerp(lerp(5.4, rEnd, k), F.r, k2), y = lerp(lerp(1.55, yEnd, k), 1.45 + F.r * 0.2, k2);
    // a gentle hand-held drift keeps the orbit alive
    const hx = Math.sin(t * 1.3) * 0.08, hy = Math.sin(t * 1.7 + 1) * 0.05;
    const ox = b.x + Math.sin(a) * r + hx, oy = Math.max(0.6, y + hy), oz = b.z + Math.cos(a) * r;
    const w = easeIO(clamp(t / 0.6, 0, 1));
    const c0 = this.c0;
    cam.position.set(lerp(b.x + c0.off.x, ox, w), lerp(c0.off.y, oy, w), lerp(b.z + c0.off.z, oz, w));
    // aim off the car so it sits in the free part of the screen: right = (cos a, 0, -sin a)
    const fov = lerp(lerp(lerp(c0.fov, 58, w), 48, k), 42, k2), th = Math.tan(fov * Math.PI / 360), tw = th * cam.aspect;
    const sx = -this.frame.nx * r * tw * k2, sy = -this.frame.ny * r * th * k2;
    this._l.set(lerp(b.x + c0.look.x, b.x, w) + Math.cos(a) * sx, lerp(c0.look.y, gy + 0.65, w) + sy, lerp(b.z + c0.look.z, b.z, w) - Math.sin(a) * sx);
    cam.lookAt(this._l);
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    return true;
  }
  // where the results card leaves room: the car goes in the middle of the free part, as large as fits
  framing(rdt, cam) {
    const fr = this.frame, now = performance.now();
    if (now - fr.at > 250) {
      fr.at = now; let nx = 0, ny = 0, fw = 1, fh = 1;
      const el = document.querySelector('#result:not([hidden]) .dialog');
      if (el) {
        const R = el.getBoundingClientRect(), W = innerWidth, H = innerHeight;
        if (R.left > W * 0.3) { fw = R.left / W; nx = fw - 1; }
        else if (R.top > H * 0.22) { const top = H * 0.1; fh = (R.top - top) / H; ny = 1 - (top + R.top) / H; }
      }
      fr.tnx = nx; fr.tny = ny; fr.tfw = fw; fr.tfh = fh;
    }
    const e = 1 - Math.exp(-rdt * 3);
    fr.nx += ((fr.tnx || 0) - fr.nx) * e; fr.ny += ((fr.tny || 0) - fr.ny) * e; fr.fw += ((fr.tfw || 1) - fr.fw) * e; fr.fh += ((fr.tfh || 1) - fr.fh) * e;
    const B = this.car.dmg && this.car.dmg.B, len = B ? B.max.z - B.min.z : 4.6;
    const th = Math.tan(21 * Math.PI / 180), tw = th * cam.aspect, half = Math.max(2.7, len * 0.66);   // long cars need more room
    // a tall phone screen is narrow, so the camera has to stand further back to fit the whole car above the card
    fr.r = clamp(Math.max(half / (tw * fr.fw), half * 0.62 / (th * fr.fh)), 4.6, cam.aspect < 0.8 ? 17 : 10);
    return fr;
  }
}

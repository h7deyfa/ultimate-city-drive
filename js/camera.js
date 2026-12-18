// Camera rig: chase, close chase, first-person cockpit and cinematic, with building collision.
import * as THREE from 'three';
import { clamp, damp, wrapAngle, rand } from './util.js';
import { raycast } from './world.js';

export const CAM_MODES = ['chase', 'close', 'cockpit', 'cinematic'];
export const CAM_NAMES = { chase: 'Chase', close: 'Close chase', cockpit: 'First person', cinematic: 'Cinematic' };

export class CameraRig {
  constructor(camera) {
    this.cam = camera; this.mode = 'chase'; this.yaw = 0; this.dist = 7; this.height = 2.4; this.shake = 0; this.pull = 0;
    this.pos = new THREE.Vector3(); this.look = new THREE.Vector3(); this.cine = { t: 0, shot: 0, p: new THREE.Vector3() }; this.fov = 60;
    this.shakeMul = 1; this.high = false;
  }
  // how far the chase camera rises for this car: nothing for the low sports cars, enough to see over an SUV's roof
  liftFor(car, close) {
    const roof = car.model.roofY || 1.2, tall = Math.max(0, roof - 1.22) * (close ? 1.8 : 1.5);
    return tall + (this.high ? (close ? 0.4 : 0.5) : 0);
  }
  next() { this.mode = CAM_MODES[(CAM_MODES.indexOf(this.mode) + 1) % CAM_MODES.length]; this.cine.t = 0; return this.mode; }
  snap(car) { this.yaw = car.h; this.update(0.0001, car, true); }
  bump(a) { this.shake = Math.min(1.2, this.shake + a); this.jolt = Math.min(1.1, (this.jolt || 0) * Math.exp(-(this.joltT || 0) * 6) + a); this.joltT = 0; }   // jolt: one smooth, decaying knock
  update(dt, car, snap = false, extraFov = 0) {
    const b = car.body, speed = b.speed, cam = this.cam;
    // follow heading, leaning toward the travel direction when sliding
    const velYaw = speed > 4 ? Math.atan2(b.vx, b.vz) : b.h;
    const drift = clamp(Math.abs(wrapAngle(velYaw - b.h)) * 2, 0, 1);
    let tgtYaw = b.h + wrapAngle(velYaw - b.h) * 0.45 * drift;
    if (b.reverse && b.vF < -2) tgtYaw = b.h;
    if (this.hw) tgtYaw = b.h * 0.35;   // highway: the camera stays square to the road while the car weaves
    this.yaw += wrapAngle(tgtYaw - this.yaw) * (snap ? 1 : 1 - Math.exp(-(4 + speed * 0.05) * dt));
    this.pull = damp(this.pull, clamp(b.ax / 12, -0.6, 1), 3, dt || 1);
    this.shake *= Math.exp(-(dt || 0) * 2.6); if (this.shake < 0.01) this.shake = 0;
    const sf = clamp(speed / 70, 0, 1);
    let fov = (this.hw ? 58 : 62) + sf * (this.hw ? 13 : 14) + extraFov, px, py, pz, lx, ly, lz;
    const gy = car.model.group.position.y;
    const ck = this.mode === 'cockpit';
    if (car.model.setCockpit && (this._cock !== ck || this._cockCar !== car)) { this._cock = ck; this._cockCar = car; car.model.setCockpit(ck); }
    if (this.mode === 'chase' || this.mode === 'close') {
      const close = this.mode === 'close';
      let dist = (close ? 4.9 : 7.2) + sf * (close ? 0.8 : 1.6) + this.pull * 0.6, hgt = (close ? 1.75 : 2.45) + sf * 0.2;
      if (this.hw) { dist = (close ? 4.0 : 4.85) + sf * 0.55 + this.pull * 0.35; hgt = (close ? 1.32 : 1.52) + sf * 0.06; }   // low, tight chase cam like the video
      // tall cars (the SUVs) would hide the road ahead from that low camera: it rises over the roof and backs off
      // a little, so the traffic in front stays in view. The 'High' setting lifts it further for every car.
      const lift = this.liftFor(car, close);
      dist += lift * 1.1; hgt += lift;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      px = b.x - fx * dist; pz = b.z - fz * dist; py = gy + hgt;
      // avoid clipping into buildings
      const t = raycast(b.x, b.z, px, pz, 0.6, 3);
      if (t < 1) { const k = Math.max(0.12, t - 0.06); px = b.x + (px - b.x) * k; pz = b.z + (pz - b.z) * k; py = gy + hgt + (1 - k) * 1.2; }
      lx = b.x + fx * 3.5; lz = b.z + fz * 3.5; ly = gy + (close ? 1.0 : 1.15);
      if (this.hw) { lx = b.x + fx * 11; lz = b.z + fz * 11; ly = gy + 0.95; }
      ly += lift * 0.45;
      if (close) fov += 4;
    } else if (this.mode === 'cockpit') {
      const e = car.model.driverEye.clone(); car.model.body.localToWorld(e);
      px = e.x; py = e.y; pz = e.z;
      const fx = Math.sin(b.h + b.steer * 0.25), fz = Math.cos(b.h + b.steer * 0.25);
      lx = px + fx * 10; ly = py - 0.45; lz = pz + fz * 10; fov += 4;
    } else { // cinematic: rotate between trackside, low and aerial shots
      const C = this.cine; C.t -= dt || 0;
      if (C.t <= 0) {
        C.t = rand(4.5, 7); C.shot = (C.shot + 1) % 4;
        const fx = Math.sin(b.h), fz = Math.cos(b.h), ahead = 25 + speed * 1.6, side = rand(5, 9) * (Math.random() < 0.5 ? -1 : 1);
        C.p.set(b.x + fx * ahead - fz * side, gy + rand(0.6, 2.2), b.z + fz * ahead + fx * side);
        if (raycast(b.x, b.z, C.p.x, C.p.z, 0.5, 3) < 1) C.shot = 1;
      }
      if (C.shot === 0) { px = C.p.x; py = C.p.y; pz = C.p.z; fov = 40; }
      else if (C.shot === 1) { const a = performance.now() / 4000; px = b.x + Math.sin(a) * 6.5; pz = b.z + Math.cos(a) * 6.5; py = gy + 0.7; fov = 55; }
      else if (C.shot === 2) { const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw); px = b.x - fx * 18; pz = b.z - fz * 18; py = gy + 14; fov = 50; }
      else { const fx = Math.sin(b.h), fz = Math.cos(b.h); px = b.x + fx * 6 - fz * 2.4; pz = b.z + fz * 6 + fx * 2.4; py = gy + 0.55; fov = 70; }
      lx = b.x; ly = gy + 0.8; lz = b.z;
    }
    const sh = (this.shake * this.shake * 0.35 + (this.mode !== 'cockpit' ? sf * sf * 0.022 : sf * 0.01)) * this.shakeMul;
    if (snap || this.mode === 'cockpit' || this.mode === 'cinematic') this.pos.set(px, py, pz);
    else if (this.hw && (this.mode === 'chase' || this.mode === 'close')) { // follow tightly along the road, trail a little sideways through lane changes
      this.pos.z = pz; this.pos.x += (px - this.pos.x) * (1 - Math.exp(-7.5 * dt)); this.pos.y += (py - this.pos.y) * (1 - Math.exp(-10 * dt));
    }
    else { const k = 1 - Math.exp(-18 * dt); this.pos.x += (px - this.pos.x) * k; this.pos.y += (py - this.pos.y) * k; this.pos.z += (pz - this.pos.z) * k; }
    // smooth (not jittery) shake: layered sines
    const tt = (this.tt = (this.tt || 0) + (dt || 0)), n1 = Math.sin(tt * 21.7) * 0.6 + Math.sin(tt * 37.3 + 1.3) * 0.4, n2 = Math.sin(tt * 18.1 + 2.1) * 0.6 + Math.sin(tt * 31.9 + 0.4) * 0.4;
    this.joltT = (this.joltT || 0) + (dt || 0); const je = (this.jolt || 0) * Math.exp(-this.joltT * 6) * this.shakeMul, jx = Math.sin(this.joltT * 31) * je * 0.09, jy = Math.sin(this.joltT * 27 + 1.2) * je * 0.12;
    cam.position.set(this.pos.x + n1 * sh * 0.5 + jx, Math.max(0.5, this.pos.y + n2 * sh * 0.5 + jy), this.pos.z);
    this.look.set(lx, ly, lz); cam.lookAt(this.look);
    if (this.mode === 'chase' || this.mode === 'close') { this.roll = damp(this.roll || 0, clamp(-b.ay * (this.hw ? 0.0022 : 0.0016), -0.045, 0.045), 6, dt || 1); cam.rotateZ(this.roll); }
    this.fov = snap ? fov : damp(this.fov, fov, 4, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    car.model.group.visible = true;
  }
}

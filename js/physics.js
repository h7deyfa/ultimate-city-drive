// Vehicle dynamics (bicycle model with slip-angle tyres, load transfer, friction circle) and collision response.
import { clamp, lerp } from './util.js';
import { query, surfaceAt } from './world.js';

const G = 9.81;
const tyre = (x) => { const a = Math.abs(x); return Math.sign(x) * (a < 1 ? a * (1.5 - 0.5 * a * a) : Math.max(0.86, 1 - 0.07 * (a - 1))); };

export class VehicleBody {
  constructor(def, upg = {}) {
    this.def = def;
    this.setUpgrades(upg);
    this.a = def.axF; this.b = -def.axR; this.Lb = this.a + this.b;
    this.halfL = def.L / 2; this.halfW = def.W / 2;
    this.reset(0, 0, 0);
  }
  setUpgrades(u) {
    const d = this.def;
    this.upg = { engine: 0, tires: 0, nitro: 0, armor: 0, ...u };
    this.m = d.mass; this.I = this.m * 1.15 * (d.axF * -d.axR + 0.6);
    this.power = d.power * 1000 * (1 + 0.1 * this.upg.engine);
    this.vmax = d.vmax * (1 + 0.035 * this.upg.engine);
    this.drag = this.power / Math.pow(this.vmax, 3);
    this.mu = d.grip * (1 + 0.05 * this.upg.tires);
    this.brakeG = d.brake;
    this.nitroCap = 1 + 0.35 * this.upg.nitro;
    this.armor = d.dur * (1 + 0.25 * this.upg.armor);
    this.gears = d.ev ? [this.vmax * 1.05] : [0.2, 0.34, 0.49, 0.65, 0.82, 1.03].map(f => f * this.vmax);
  }
  reset(x, z, h) {
    Object.assign(this, { x, z, h, vx: 0, vz: 0, w: 0, steer: 0, gear: 1, rpm: 900, shiftT: 0, reverse: false, revHold: 0,
      ax: 0, ay: 0, slip: 0, spin: 0, sliding: 0, surf: { h: 0, grip: 1, kind: 'road' }, nitro: this.nitroCap || 1, boosting: false, vF: 0, vR: 0, beta: 0, speed: 0, frontLoad: 0.5, rearSlip: 0, frontSlip: 0, airborne: 0 });
  }
  get fx() { return Math.sin(this.h); } get fz() { return Math.cos(this.h); }
  get rx() { return -Math.cos(this.h); } get rz() { return Math.sin(this.h); }

  // inp: {throttle, brake, steer, handbrake, boost}; env: {gripMul, assist ('grip'|'drift'), ai}
  step(dt, inp, env) {
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    this.surf = surfaceAt(this.x, this.z);
    for (let i = 0; i < n; i++) if (env.arcade) this.arcade(h, inp); else this.sub(h, inp, env);
    // telemetry
    const speed = Math.hypot(this.vx, this.vz); this.speed = speed;
    if (this.reverse) { this.gear = 0; this.rpm = 1000 + Math.min(1, Math.abs(this.vF) / 14) * 4500; }
    else if (this.def.ev) { this.gear = 1; this.rpm = 1000 + Math.min(1, speed / this.gears[0]) * 13000; }
    else {
      if (this.gear < 1) this.gear = 1;
      const top = this.gears[this.gear - 1], lo = this.gear > 1 ? this.gears[this.gear - 2] : 0;
      let r = 900 + (speed / top) * 6600 + (this.spin > 0.3 ? 1500 * this.spin : 0);
      if (this.shiftT > 0) this.shiftT -= dt;
      if (r > 7300 && this.gear < this.gears.length && (inp.throttle > 0.1 || r > 7700)) { this.gear++; this.shiftT = 0.16; this.shifted = 1; }
      else if (this.gear > 1 && speed < lo * 0.8) { this.gear--; this.shifted = -1; }
      this.rpm = lerp(this.rpm, clamp(r, 850, 7600), Math.min(1, dt * 12));
    }
  }
  // Arcade lane handling (highway, road along +z): the car keeps pointing down the road and steering slides it
  // smoothly across lanes, like a traffic-racer. No drifting, no spins: after a knock it straightens itself.
  arcade(dt, inp) {
    const m = this.m, G2 = 9.81;
    let vz = this.vz, vx = this.vx;
    const fwd = vz >= 0 ? 1 : -1, sp = Math.abs(vz);
    let throttle = inp.throttle, brake = inp.brake;
    if (!this.reverse && brake > 0.1 && vz < 0.6 && throttle < 0.1) { this.revHold += dt; if (this.revHold > 0.25) this.reverse = true; }
    else if (!(brake > 0.1)) this.revHold = 0;
    if (this.reverse && throttle > 0.1 && vz > -0.6) { this.reverse = false; this.gear = 1; }
    const grip = this.mu * this.surf.grip;
    let a = 0;
    if (this.reverse) { if (brake > 0) a = vz > -9 ? -4.5 * brake : 0; if (throttle > 0) a += 9 * throttle; }
    else {
      let P = this.power * (this.boosting ? 1.55 : 1); if (this.shiftT > 0) P *= 0.35;
      if (throttle > 0) a += Math.min(grip * G2 * 1.05, P / m / Math.max(sp, 4)) * throttle;
      if (brake > 0 && vz > 0) a -= this.brakeG * G2 * brake;
    }
    a -= (this.drag * vz * vz / m + (sp > 0.05 ? 0.014 * G2 : 0)) * fwd;
    if (!throttle && !brake && sp < 0.3) vz *= 0.9;
    vz += a * dt;
    // lateral: steer moves the car toward a lateral speed that grows with road speed
    const latMax = Math.min(sp * 1.2, 4.5 + 4.5 * clamp(sp / 45, 0, 1)) * (this.reverse ? 0.5 : 1);
    const tvx = -inp.steer * latMax * fwd, k = 30 + 12 * clamp(sp / 40, 0, 1);
    const dvx = clamp((tvx - vx) * (1 - Math.exp(-6.5 * dt)), -k * dt, k * dt); vx += dvx;   // eased lane changes
    // heading follows the travel direction (small yaw), recovering quickly from knocks
    const th = sp > 1 ? Math.atan2(vx, Math.max(sp, 6)) * fwd * 0.9 - inp.steer * 0.025 * clamp(sp / 30, 0, 1) : this.h * 0.9;
    const hNew = this.h + (th - this.h) * (1 - Math.exp(-9 * dt));
    this.w = (hNew - this.h) / dt; this.h = hNew;
    this.vx = vx; this.vz = vz; this.x += vx * dt; this.z += vz * dt;
    this.ax = lerp(this.ax, a, 0.15); this.ay = lerp(this.ay, -dvx / dt * 0.75, 0.1);
    this.vF = vx * this.fx + vz * this.fz; this.vR = vx * this.rx + vz * this.rz;
    this.steer += (inp.steer * 0.16 - this.steer) * Math.min(1, dt * 10);
    this.beta = 0; this.spin = 0; this.sliding = 0; this.rearSlip = 0; this.frontSlip = 0; this.airborne = 0;
    this.frontLoad = 0.5 - clamp(this.ax / 40, -0.1, 0.1);
  }
  sub(dt, inp, env) {
    const m = this.m, fx = this.fx, fz = this.fz, rx = this.rx, rz = this.rz;
    let vF = this.vx * fx + this.vz * fz, vR = this.vx * rx + this.vz * rz;
    const speed = Math.hypot(vF, vR);
    // gear selection: hold brake at standstill to engage reverse
    let throttle = inp.throttle, brake = inp.brake;
    if (!this.reverse && brake > 0.1 && vF < 0.6 && throttle < 0.1) { this.revHold += dt; if (this.revHold > 0.25) this.reverse = true; }
    else if (!(brake > 0.1)) this.revHold = 0;
    if (this.reverse && throttle > 0.1 && vF > -0.6) { this.reverse = false; this.gear = 1; }
    let drive = 0, brk = 0;
    if (this.reverse) { drive = -brake; brk = throttle; } else { drive = throttle; brk = brake; }

    // steering: speed-sensitive lock, smoothed, with counter-steer help
    const maxLock = lerp(0.6, 0.13, clamp(speed / 52, 0, 1));
    const beta = speed > 3 ? Math.atan2(vR, Math.abs(vF)) : 0; this.beta = beta;
    let target = inp.steer * maxLock;
    if (vF > 4) target += clamp(beta, -0.5, 0.5) * (env.assist === 'drift' ? 0.55 : 0.35);
    const rate = (Math.sign(target) !== Math.sign(this.steer) || Math.abs(target) < Math.abs(this.steer)) ? 5 : 3.2;
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
    const d = this.steer;

    const a = this.a, b = this.b, L = this.Lb, hcg = 0.5;
    const grip = this.mu * this.surf.grip * (env.gripMul || 1);
    let Nf = m * G * b / L - m * this.ax * hcg / L, Nr = m * G * a / L + m * this.ax * hcg / L;
    Nf = clamp(Nf, m * G * 0.2, m * G * 0.8); Nr = m * G - Nf;
    this.frontLoad = Nf / (m * G);

    // longitudinal forces
    let P = this.power * (this.boosting ? 1.55 : 1);
    if (this.shiftT > 0) P *= 0.25;
    const Fmax = grip * m * G * 1.05;
    let Fdrive = 0;
    if (drive > 0) Fdrive = Math.min(Fmax * 1.3, P / Math.max(Math.abs(vF), 4)) * drive;
    else if (drive < 0) Fdrive = vF > -11 ? -Math.min(Fmax * 0.6, P * 0.5 / Math.max(Math.abs(vF), 3)) * -drive : 0;
    const split = this.def.drive === 'FWD' ? 1 : this.def.drive === 'AWD' ? 0.4 : 0;
    let Fxf = Fdrive * split, Fxr = Fdrive * (1 - split);
    // traction control in grip mode
    const limR = grip * Nr, limF = grip * Nf;
    this.spin = 0;
    if (Math.abs(Fxr) > limR * 0.92) { if (env.assist === 'grip') Fxr = Math.sign(Fxr) * limR * 0.9; else { this.spin = clamp((Math.abs(Fxr) - limR * 0.92) / limR, 0, 1); Fxr = Math.sign(Fxr) * limR * 0.97; } }
    if (Math.abs(Fxf) > limF * 0.92) { this.spin = Math.max(this.spin, 0.4); Fxf = Math.sign(Fxf) * limF * 0.92; }
    // brakes (front 60 / rear 40) + handbrake on rear
    let Fbf = 0, Fbr = 0;
    if (brk > 0) { const Fb = this.brakeG * m * G * brk; Fbf = Fb * 0.6; Fbr = Fb * 0.4; }
    if (inp.handbrake) Fbr += m * G * 0.32;
    Fbf = Math.min(Fbf, limF); Fbr = Math.min(Fbr, limR);
    const sv = Math.abs(vF) < 0.3 ? vF / 0.3 : Math.sign(vF);
    Fxf -= Fbf * sv; Fxr -= Fbr * sv;
    // lateral tyre forces with friction circle
    const den = Math.max(Math.abs(vF), 2.5);
    const af = Math.atan2(vR - this.w * a, den) - d * Math.sign(vF || 1);
    const ar = Math.atan2(vR + this.w * b, den);
    const pk = 0.13;
    let rearMu = 1; if (env.assist === 'drift') rearMu = 0.95; if (inp.handbrake) rearMu = env.assist === 'drift' ? 0.55 : 0.92;
    const latF = Math.sqrt(Math.max(0, limF * limF - Fxf * Fxf));
    const latR = Math.sqrt(Math.max(0, (limR * rearMu) ** 2 - Fxr * Fxr)) * (1 - this.spin * 0.45);
    const Ff = -latF * tyre(af / pk), Fr = -latR * tyre(ar / pk);
    this.frontSlip = Math.abs(af); this.rearSlip = Math.abs(ar);
    // resistances
    const drag = this.drag * speed * speed, roll = 0.014 * m * G;
    let Ffwd = Fxf * Math.cos(d) - Ff * Math.sin(d) + Fxr - (drag + roll * Math.min(1, speed)) * (speed > 0.01 ? vF / speed : 0);
    let Fright = Fxf * Math.sin(d) + Ff * Math.cos(d) + Fr - (drag) * (speed > 0.01 ? vR / speed : 0);
    let tau = -a * (Fxf * Math.sin(d) + Ff * Math.cos(d)) + b * Fr;
    // stability control (grip mode): damp excessive yaw and body slip
    if (env.assist === 'grip' && speed > 6) {
      tau -= this.w * m * 1.4;
      if (Math.abs(beta) > 0.16) Fright -= vR * m * 0.9;
    }
    tau -= this.w * m * (env.assist === 'drift' ? 0.75 : 0.3);
    // arcade drift help: cap the slide angle and keep speed while drifting on throttle
    if (speed > 5 && !(this.reverse)) {
      const lim = env.assist === 'drift' ? 0.62 : 0.42, over = Math.abs(beta) - lim;
      if (over > 0) tau += -Math.sign(beta) * over * m * (env.assist === 'drift' ? 28 : 45);
      const ret = clamp(Math.abs(beta) / 0.45, 0, 1) * Math.max(0, drive) * m * (env.assist === 'drift' ? 4.5 : 3);
      Ffwd += ret * vF / speed; Fright += ret * vR / speed;
    }
    const axL = Ffwd / m, ayL = Fright / m;
    this.ax = lerp(this.ax, axL, 0.15); this.ay = lerp(this.ay, ayL, 0.15);
    vF += axL * dt; vR += ayL * dt;
    this.w += tau / this.I * dt;
    // standstill handling: no creeping, kinematic steering at low speed
    if (!drive && brk > 0 && Math.abs(vF) < 0.4) vF = 0;
    const k = clamp(1 - speed / 3.5, 0, 1);
    if (k > 0) { const wk = -vF * Math.tan(d) / L; this.w = lerp(this.w, wk, k); vR *= 1 - k * 0.5; }
    if (!drive && !brk && speed < 0.25) { vF *= 0.9; vR *= 0.9; }
    this.vx = fx * vF + rx * vR; this.vz = fz * vF + rz * vR;
    this.h += this.w * dt;
    this.x += this.vx * dt; this.z += this.vz * dt;
    this.vF = vF; this.vR = vR;
    this.sliding = clamp((this.rearSlip - 0.12) / 0.3, 0, 1) * clamp(speed / 8, 0, 1);
  }

  // Circles approximating the body footprint in world space.
  circles(out = []) {
    const fx = this.fx, fz = this.fz, r = this.halfW * 0.98, o = this.halfL - r;
    out.length = 0;
    for (const s of [o, 0, -o]) out.push({ x: this.x + fx * s, z: this.z + fz * s, r });
    return out;
  }
  applyImpulse(px, pz, jx, jz) { // impulse J at world point p
    this.vx += jx / this.m; this.vz += jz / this.m;
    const rx = px - this.x, rz = pz - this.z;
    this.w += (rz * jx - rx * jz) / this.I;
  }
  pointVel(px, pz) { const rx = px - this.x, rz = pz - this.z; return [this.vx + this.w * rz, this.vz - this.w * rx]; }
}

const _q = [], _c = [];
// Resolve against static world; returns strongest impact (m/s) and contact point.
export function collideStatic(body, e = 0.25) {
  let maxHit = 0, hit = null;
  body.circles(_c);
  for (const c of _c) {
    query(c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r, _q);
    for (const s of _q) {
      let nx, nz, pen;
      if (s.box) {
        const qx = clamp(c.x, s.x0, s.x1), qz = clamp(c.z, s.z0, s.z1);
        let dx = c.x - qx, dz = c.z - qz, dist = Math.hypot(dx, dz);
        if (dist === 0) { // centre inside box: push out the nearest side
          const l = c.x - s.x0, r = s.x1 - c.x, t = c.z - s.z0, bt = s.z1 - c.z, mn = Math.min(l, r, t, bt);
          if (mn === l) { nx = -1; nz = 0; } else if (mn === r) { nx = 1; nz = 0; } else if (mn === t) { nx = 0; nz = -1; } else { nx = 0; nz = 1; }
          pen = mn + c.r;
        } else { if (dist >= c.r) continue; nx = dx / dist; nz = dz / dist; pen = c.r - dist; }
      } else {
        const dx = c.x - s.x, dz = c.z - s.z, dist = Math.hypot(dx, dz), rr = c.r + s.r;
        if (dist >= rr || dist === 0) continue; nx = dx / dist; nz = dz / dist; pen = rr - dist;
      }
      body.x += nx * pen; body.z += nz * pen; c.x += nx * pen; c.z += nz * pen;
      const px = c.x - nx * c.r, pz = c.z - nz * c.r;
      const [vx, vz] = body.pointVel(px, pz), vn = vx * nx + vz * nz;
      if (vn < 0) {
        const rx = px - body.x, rz = pz - body.z, rn = rz * nx - rx * nz;
        const j = -(1 + e) * vn / (1 / body.m + rn * rn / body.I);
        body.applyImpulse(px, pz, nx * j, nz * j);
        // tangential friction
        const tx = -nz, tz = nx, vt = vx * tx + vz * tz;
        const jt = clamp(-vt / (1 / body.m + 1 / body.I), -j * 0.35, j * 0.35);
        body.applyImpulse(px, pz, tx * jt, tz * jt);
        if (-vn > maxHit) { maxHit = -vn; hit = { x: px, z: pz, nx, nz }; }
      }
    }
  }
  return { speed: maxHit, hit };
}

// Two dynamic bodies (player vs police). mB = Infinity treats B as immovable.
export function collideBodies(A, B, e = 0.2) {
  const ca = A.circles([]), cb = B.circles([]);
  let best = null;
  for (const a of ca) for (const b of cb) {
    const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz), rr = a.r + b.r;
    if (d < rr && d > 0 && (!best || rr - d > best.pen)) best = { nx: dx / d, nz: dz / d, pen: rr - d, px: b.x + dx / d * b.r, pz: b.z + dz / d * b.r };
  }
  if (!best) return 0;
  const { nx, nz, pen, px, pz } = best, tm = A.m + B.m;
  A.x += nx * pen * B.m / tm; A.z += nz * pen * B.m / tm; B.x -= nx * pen * A.m / tm; B.z -= nz * pen * A.m / tm;
  const [avx, avz] = A.pointVel(px, pz), [bvx, bvz] = B.pointVel(px, pz);
  const vn = (avx - bvx) * nx + (avz - bvz) * nz;
  if (vn >= 0) return 0;
  const ra = (pz - A.z) * nx - (px - A.x) * nz, rb = (pz - B.z) * nx - (px - B.x) * nz;
  const j = -(1 + e) * vn / (1 / A.m + 1 / B.m + ra * ra / A.I + rb * rb / B.I);
  A.applyImpulse(px, pz, nx * j, nz * j); B.applyImpulse(px, pz, -nx * j, -nz * j);
  return { speed: -vn, x: px, z: pz };
}

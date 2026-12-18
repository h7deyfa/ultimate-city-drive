// Police: wanted level (heat), pursuit AI driving real vehicle physics, evade and bust logic.
import { Car } from './vehicle.js';
import { POLICE_DEF } from './carModels.js';
import { collideStatic, collideBodies } from './physics.js';
import { N, nx, DIRS, validNode, nearestNode, raycast, onRoad, LANE, rightOf, P, RH } from './world.js';
import { clamp, lerp, wrapAngle, rand, pick } from './util.js';

const b0 = u => u.car.body.speed > 8 ? 1 : 0;
// The node a car should head for first: along the road it is on, choosing the end closer to the goal node.
function entryNode(b, gi, gj) {
  const fi = (b.x + N * P / 2) / P, fj = (b.z + N * P / 2) / P, ri = Math.round(fi), rj = Math.round(fj);
  const onNS = Math.abs(b.x - nx(ri)) < RH + 5, onEW = Math.abs(b.z - nx(rj)) < RH + 5;
  let c = [];
  if (onNS) c.push([ri, Math.floor(fj)], [ri, Math.ceil(fj)]);
  if (onEW) c.push([Math.floor(fi), rj], [Math.ceil(fi), rj]);
  if (!c.length) { const n = nearestNode(b.x, b.z); return [n, n[0] > 0 ? [n[0] - 1, n[1]] : [n[0] + 1, n[1]]]; }
  c = c.filter(([i, j]) => validNode(i, j));
  if (c.length < 2) { const n = c[0] || nearestNode(b.x, b.z); return [n, n[0] > 0 ? [n[0] - 1, n[1]] : [n[0] + 1, n[1]]]; }
  let best = c[0], bd = 1e9;
  for (const n of c) {
    const tx = nx(n[0]) - b.x, tz = nx(n[1]) - b.z, ahead = tx * Math.sin(b.h) + tz * Math.cos(b.h) > 0 ? 0 : 1.5;
    const dd = Math.abs(n[0] - gi) + Math.abs(n[1] - gj) + ahead; if (dd < bd) { bd = dd; best = n; }
  }
  // the other end of the same road segment is the node we came from
  const other = c.find(n => n !== best && (n[0] === best[0] || n[1] === best[1]) && Math.abs(n[0] - best[0]) + Math.abs(n[1] - best[1]) === 1) || [best[0] - 1, best[1]];
  if (other[0] === best[0] && other[1] === best[1]) return [best, best[0] > 0 ? [best[0] - 1, best[1]] : [best[0] + 1, best[1]]];
  return [best, other];
}
export const HEAT_LEVELS = [10, 40, 90, 160, 250];

class Unit {
  constructor(police, x, z, h) {
    this.car = new Car(police.scene, POLICE_DEF, {}, {}, {});
    this.car.place(x, z, h); this.car.siren = true; this.car.headlights = true;
    this.wp = null; this.prev = null; this.stuck = 0; this.revT = 0; this.see = false; this.lostT = 0; this.age = 0;
    this.inp = { throttle: 0, brake: 0, steer: 0, handbrake: 0, boost: false };
  }
}

export class Police {
  constructor(scene, traffic) {
    this.scene = scene; this.traffic = traffic; this.units = [];
    this.heat = 0; this.level = 0; this.enabled = true; this.evadeT = 0; this.bustT = 0; this.busted = false; this.cooldown = 0;
    this.evadeNeed = 10; this.seen = false; this.events = [];
  }
  get wanted() { return this.level > 0; }
  addHeat(n, reason) {
    if (!this.enabled || this.busted || this.cooldown > 0) return;
    const before = this.level;
    this.heat = Math.min(400, this.heat + n);
    this.level = HEAT_LEVELS.filter(t => this.heat >= t).length;
    if (this.level > before) this.events.push({ type: 'level', level: this.level, reason });
    this.evadeT = 0;
  }
  setLevel(l) { this.heat = l > 0 ? HEAT_LEVELS[l - 1] + 1 : 0; this.level = l; this.evadeT = 0; }
  clear(silent) {
    for (const u of this.units) u.car.dispose(); this.units.length = 0;
    this.heat = 0; this.level = 0; this.evadeT = 0; this.bustT = 0; this.busted = false;
    if (!silent) this.cooldown = 4;
  }
  // Is any police presence within range (used to decide if a crime is witnessed)?
  witness(x, z, r = 140) {
    if (this.units.some(u => Math.hypot(u.car.x - x, u.car.z - z) < r)) return true;
    return this.traffic.cars.some(c => c.type === 'patrol' && !c.wreck && Math.hypot(c.x - x, c.z - z) < r);
  }
  spawnAt(x, z, h) { const u = new Unit(this, x, z, h); this.units.push(u); return u; }
  spawnUnit(px, pz, ph) {
    for (let t = 0; t < 20; t++) {
      const [ci, cj] = nearestNode(px, pz);
      const i = clamp(ci + Math.round(rand(-2, 2)), 0, N), j = clamp(cj + Math.round(rand(-2, 2)), 0, N);
      const x = nx(i), z = nx(j), d = Math.hypot(x - px, z - pz);
      if (d < 110 || d > 260) continue;
      // prefer behind / out of sight
      if (raycast(px, pz, x, z, 0, 3) >= 1 && t < 14) continue;
      const h = Math.atan2(px - x, pz - z), snap = Math.round(h / (Math.PI / 2)) * Math.PI / 2;
      const u = new Unit(this, x, z, snap); this.units.push(u); return u;
    }
    return null;
  }
  // Convert nearby traffic patrol cars into pursuing units.
  recruit(px, pz) {
    const tc = this.traffic.cars;
    for (let i = tc.length - 1; i >= 0; i--) {
      const c = tc[i]; if (c.type !== 'patrol' || c.wreck) continue;
      if (Math.hypot(c.x - px, c.z - pz) > 150 || this.units.length >= this.maxUnits()) continue;
      tc.splice(i, 1);
      const u = new Unit(this, c.x, c.z, c.h); u.car.body.vx = Math.sin(c.h) * c.v; u.car.body.vz = Math.cos(c.h) * c.v; this.units.push(u);
    }
  }
  maxUnits() { return Math.min(1 + this.level, 6); }

  update(dt, player, staticHit, gameMode, night) {
    this.events.length = 0;
    if (this.cooldown > 0) this.cooldown -= dt;
    for (const c of this.traffic.cars) if (c.type === 'patrol') c.alert = this.level > 0;
    const pb = player.body, px = pb.x, pz = pb.z;
    if (!this.enabled && this.level) this.clear(true);
    if (this.level === 0) {
      // units disengage and are removed once far away / out of sight
      for (let i = this.units.length - 1; i >= 0; i--) { const u = this.units[i]; u.car.siren = false; this.drive(u, dt, null, night); if (Math.hypot(u.car.x - px, u.car.z - pz) > 160 || u.age > 30) { u.car.dispose(); this.units.splice(i, 1); } }
      return;
    }
    // reinforce
    this.recruit(px, pz);
    this.spawnT = (this.spawnT || 0) - dt;
    if (this.units.length < this.maxUnits() && this.spawnT <= 0) { this.spawnUnit(px, pz, pb.h); this.spawnT = 2.5; }
    // AI + sight
    let anySee = false, nearest = 1e9;
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i]; u.car.siren = true;
      const d = Math.hypot(u.car.x - px, u.car.z - pz);
      u.see = d < 140 && raycast(u.car.x, u.car.z, px, pz, 1.1, 3) >= 1;
      if (u.see) anySee = true;
      nearest = Math.min(nearest, d);
      this.drive(u, dt, player, night);
      if (b0(u) > 0.5) u.stuckN = 0;
      if (d > 480 || (u.stuckN > 4 && d > 50 && !u.see)) { u.car.dispose(); this.units.splice(i, 1); }
    }
    // police vs player
    for (const u of this.units) {
      const r = collideBodies(pb, u.car.body, 0.25);
      if (r && r.speed > 2) this.events.push({ type: 'ram', speed: r.speed, x: r.x, z: r.z, unit: u });
    }
    for (let a = 0; a < this.units.length; a++) for (let b = a + 1; b < this.units.length; b++) collideBodies(this.units[a].car.body, this.units[b].car.body, 0.2);
    // escalate slowly while being chased in sight
    if (anySee) { this.heat += dt * 1.2; this.level = HEAT_LEVELS.filter(t => this.heat >= t).length; }
    // evade
    this.evadeNeed = 8 + 2 * this.level;
    if (anySee) this.evadeT = Math.max(0, this.evadeT - dt * 3); else this.evadeT += dt;
    this.seen = anySee;
    if (this.evadeT >= this.evadeNeed) { this.events.push({ type: 'evaded', level: this.level }); this.level = 0; this.heat = 0; this.evadeT = 0; this.cooldown = 3; for (const u of this.units) { u.age = 0; u.car.siren = false; } return; }
    // bust
    const slow = pb.speed < 2.5, close = nearest < 9;
    if (slow && close) this.bustT += dt; else this.bustT = Math.max(0, this.bustT - dt * 1.5);
    if (this.bustT > 3.5) { this.busted = true; this.events.push({ type: 'busted', level: this.level }); }
  }

  drive(u, dt, player, night, depth = 0) {
    const b = u.car.body; u.age += dt;
    let tx, tz, pursuing = false, turnSlow = 1e9;
    const chasing = player && this.level > 0;
    const pb = player && player.body;
    const goal = chasing ? nearestNode(pb.x, pb.z) : null;
    if (chasing && u.see && Math.hypot(pb.x - b.x, pb.z - b.z) < 70) { // pure pursuit on the predicted position
      const d = Math.hypot(pb.x - b.x, pb.z - b.z), lead = clamp(d / 40, 0, 1.2);
      tx = pb.x + pb.vx * lead; tz = pb.z + pb.vz * lead; pursuing = true; u.wp = null;
    } else {
      // follow the road grid: segment A->B then B->C, steering at a look-ahead point (smooth corners)
      const pick2 = (n, not) => {
        let best = null, bd = 1e9;
        for (const [dx, dz] of DIRS) {
          const c = [n[0] + dx, n[1] + dz]; if (!validNode(c[0], c[1]) || (not && c[0] === not[0] && c[1] === not[1])) continue;
          const dd = goal ? Math.abs(c[0] - goal[0]) + Math.abs(c[1] - goal[1]) + Math.random() * 0.4 : Math.random();
          if (dd < bd) { bd = dd; best = c; }
        }
        return best || not;
      };
      if (!u.wp) { const e = entryNode(b, goal ? goal[0] : nearestNode(b.x, b.z)[0] + Math.round(Math.sin(b.h) * 3), goal ? goal[1] : nearestNode(b.x, b.z)[1] + Math.round(Math.cos(b.h) * 3)); u.wp = e[0]; u.prev = e[1]; u.wp2 = pick2(u.wp, u.prev); u.replan = 1; }
      u.replan -= dt;
      const A = u.prev, B = u.wp;
      const ax = nx(A[0]), az = nx(A[1]), bx = nx(B[0]), bz = nx(B[1]);
      let dx = bx - ax, dz = bz - az; const segL = Math.hypot(dx, dz) || 1; dx /= segL; dz /= segL;
      const along = (b.x - bx) * dx + (b.z - bz) * dz; // negative before B
      if (u.replan < 0 && along < -35) { u.wp2 = pick2(B, A); u.replan = 1; }
      if (along > -5) { u.prev = B; u.wp = u.wp2; u.wp2 = pick2(u.wp, u.prev); u.replan = 1; if (depth < 2) return this.drive(u, dt, player, night, depth + 1); }
      const C = u.wp2, cx = nx(C[0]) - bx, cz = nx(C[1]) - bz, cl = Math.hypot(cx, cz) || 1;
      const look = clamp(b.speed * 0.9, 9, 34), dB = -along;
      if (dB > look) { tx = bx - dx * (dB - look); tz = bz - dz * (dB - look); }
      else { tx = bx + cx / cl * (look - dB); tz = bz + cz / cl * (look - dB); }
      const turning = Math.abs(dx * cx / cl + dz * cz / cl) < 0.5;
      if (turning) turnSlow = 13 + Math.max(0, dB - 12) * 0.5;
    }
    const want = Math.atan2(tx - b.x, tz - b.z), err = wrapAngle(want - b.h), dist = Math.hypot(tx - b.x, tz - b.z);
    const inp = u.inp;
    // speed plan: slow for sharp turns
    const vmax = player ? 46 + this.level * 4 : 18;
    let vt = lerp(vmax, 9, clamp(Math.abs(err) / 1.1, 0, 1));
    vt = Math.min(vt, turnSlow);
    if (pursuing && player && player.body.speed < 3) vt = Math.min(vt, Math.max(4, dist * 0.8));
    if (u.revT > 0) { // backing out after getting stuck
      u.revT -= dt; inp.throttle = 0; inp.brake = 1; inp.steer = clamp(err * 2, -1, 1); inp.handbrake = 0;
    } else {
      inp.steer = clamp(-err * 2.2, -1, 1);
      if (b.reverse) { inp.throttle = 1; inp.brake = 0; }
      else { const sp = b.vF; inp.throttle = sp < vt ? 1 : 0; inp.brake = sp > vt + 4 ? clamp((sp - vt) / 8, 0.2, 1) : 0; }
      inp.handbrake = Math.abs(err) > 1.4 && b.speed > 12 ? 1 : 0;
      inp.boost = false;
      if (b.speed < 1.2 && inp.throttle > 0) u.stuck += dt; else u.stuck = Math.max(0, u.stuck - dt);
      if (u.stuck > 1.4) { u.stuck = 0; u.revT = 1.3; u.wp = null; u.stuckN = (u.stuckN || 0) + 1; }
    }
    if (u.revT <= 0 && b.reverse && b.vF > -0.5) { inp.brake = 0; inp.throttle = 1; }
    u.car.input = inp;
    b.step(dt, inp, { assist: 'grip', gripMul: 1 });
    if (!Number.isFinite(b.x + b.z + b.vx + b.vz + b.w)) { u.stuckN = 99; b.reset(b.x || 0, b.z || 0, 0); }
    collideStatic(b, 0.2);
    u.car.sync(dt, night);
  }
}

// Traffic: signal phases, lane-following agents (IDM car-following), lane changes, turns, wrecks, parked cars. Instanced rendering.
import * as THREE from 'three';
import { TRAFFIC_TYPES, TRAFFIC_COLORS, trafficGeos } from './carModels.js';
import { trafficDecals } from './carBuilder.js';
import { VehicleBody, collideStatic } from './physics.js';
import { N, nx, DIRS, laneEdge, turnEdge, edgePoint, exitsFrom, validNode, addBox, nearestNode, LANE } from './world.js';
import { clamp, lerp, rand, pick, smooth, wrapAngle } from './util.js';

const CYCLE = [['NS', 'G', 12], ['NS', 'Y', 3], ['-', 'R', 1.5], ['EW', 'G', 12], ['EW', 'Y', 3], ['-', 'R', 1.5]];
const CYCLE_T = CYCLE.reduce((a, c) => a + c[2], 0);
const IDM = { a: 2.2, b: 3.2, T: 1.15, s0: 2.6 };
const _p = {}, _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);

export class Signals {
  constructor(city) {
    this.city = city; this.n = (N + 1) * (N + 1);
    this.off = Array.from({ length: this.n }, (_, i) => ((i * 7.31) % CYCLE_T));
    this.state = new Array(this.n).fill(''); this.t = 0;
    this.red = new THREE.Color(5, 0.15, 0.1); this.yel = new THREE.Color(5, 2.6, 0.1); this.grn = new THREE.Color(0.2, 4, 1.2); this.off_ = new THREE.Color(0.06, 0.06, 0.06);
  }
  phase(node) { let t = (this.t + this.off[node]) % CYCLE_T; for (const c of CYCLE) { if (t < c[2]) return c; t -= c[2]; } return CYCLE[0]; }
  light(i, j, k) { const c = this.phase(i * (N + 1) + j); const axis = k % 2 === 0 ? 'EW' : 'NS'; return c[0] === axis ? c[1] : 'R'; }
  update(dt) {
    this.t += dt;
    const items = this.city.signalItems, bim = this.city.signalBulbs; let dirty = false;
    for (let node = 0; node < this.n; node++) {
      const c = this.phase(node), key = c[0] + c[1];
      if (key === this.state[node]) continue; this.state[node] = key; dirty = true;
    }
    if (!dirty) return;
    for (let it = 0; it < items.length; it++) {
      const { node, k } = items[it], c = this.phase(node), axis = k % 2 === 0 ? 'EW' : 'NS', L = c[0] === axis ? c[1] : 'R';
      bim.setColorAt(it * 3, L === 'R' ? this.red : this.off_); bim.setColorAt(it * 3 + 1, L === 'Y' ? this.yel : this.off_); bim.setColorAt(it * 3 + 2, L === 'G' ? this.grn : this.off_);
    }
    bim.instanceColor.needsUpdate = true;
  }
}

function bodyFor(a) { // lightweight rigid body so the player's physics can push traffic cars around
  const b = Object.create(VehicleBody.prototype);
  const heavy = a.type === 'bus' ? 9000 : a.type === 'van' || a.type === 'pickup' ? 2400 : 1600;
  Object.assign(b, { x: a.x, z: a.z, h: a.h, vx: Math.sin(a.h) * a.v, vz: Math.cos(a.h) * a.v, w: a.wreck ? a.wreck.w : 0, m: heavy, I: heavy * a.l * a.l / 10, halfL: a.l / 2, halfW: a.w / 2 });
  if (a.wreck) { b.vx = a.wreck.vx; b.vz = a.wreck.vz; }
  return b;
}

export class Traffic {
  constructor(scene, city, signals, quality) {
    this.scene = scene; this.city = city; this.signals = signals; this.cars = []; this.target = 40; this.parked = [];
    this.types = Object.keys(TRAFFIC_TYPES);
    this.cap = 80;
    const mats = {
      paint: new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.55, vertexColors: true }),
      glass: new THREE.MeshStandardMaterial({ color: 0x121822, roughness: 0.08, metalness: 0.75 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.85 }),
      tail: new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xffffff, emissiveIntensity: 1 }),
      head: new THREE.MeshBasicMaterial({ color: 0xd8d8d0 }),
      trim: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.4, metalness: 0.7 }),
      gloss: new THREE.MeshStandardMaterial({ color: 0x060608, roughness: 0.15, metalness: 0.3 }),
      plate: new THREE.MeshStandardMaterial({ map: trafficDecals().map, emissive: 0xffffff, emissiveMap: trafficDecals().emissiveMap, roughness: 0.45 }),
      beacon: new THREE.MeshBasicMaterial({ vertexColors: true })
    };
    this.mats = mats;
    this.meshes = {};
    for (const t of this.types) {
      const g = trafficGeos(t), set = {};
      for (const k of Object.keys(g)) {
        if (!g[k].attributes.position || !g[k].attributes.position.count || !mats[k]) continue;
        if (k === 'paint' && !g[k].attributes.color) g[k].setAttribute('color', new THREE.BufferAttribute(new Float32Array(g[k].attributes.position.count * 3).fill(1), 3));
        const im = new THREE.InstancedMesh(g[k], mats[k], this.cap); im.count = 0; im.frustumCulled = false;
        im.castShadow = quality !== 'low' && (k === 'paint' || k === 'dark'); im.receiveShadow = k === 'paint';
        if (k === 'paint' || k === 'tail') { im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3); }
        scene.add(im); set[k] = im;
      }
      this.meshes[t] = set;
    }
    // patrol car light bars (red/blue)
    const lb = new THREE.BoxGeometry(0.5, 0.1, 0.22);
    this.lbRed = new THREE.InstancedMesh(lb, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.08, 0.1) }), 20); this.lbRed.count = 0; this.lbRed.frustumCulled = false;
    this.lbBlue = new THREE.InstancedMesh(lb, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.3, 2.5) }), 20); this.lbBlue.count = 0; this.lbBlue.frustumCulled = false;
    scene.add(this.lbRed, this.lbBlue);
    this.blink = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.12, 0.08), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.8, 0.1) }), this.cap * 4);
    this.blink.count = 0; this.blink.frustumCulled = false; scene.add(this.blink);
    this.tailOn = new THREE.Color(5, 0.15, 0.2); this.tailOff = new THREE.Color(1.1, 0.04, 0.06); this.tailNight = new THREE.Color(2.2, 0.08, 0.1);
    this.addParked();
  }

  addParked() { // static parked cars in the parking lots (instanced through the same meshes)
    for (const p of this.city.parking) {
      const type = pick(['sport', 'sedan', 'suv', 'hatch', 'sport', 'pickup']), T = TRAFFIC_TYPES[type];
      const a = { type, w: T.w, l: T.l, x: p.x, z: p.z, h: p.h, v: 0, color: new THREE.Color(pick(TRAFFIC_COLORS)), parked: true };
      this.parked.push(a);
      const hw = T.w / 2, hl = T.l / 2; addBox(p.x - hw, p.z - hl, p.x + hw, p.z + hl, 1.5);
    }
  }

  spawn(px, pz, minD = 90, maxD = 330) {
    for (let tries = 0; tries < 12; tries++) {
      const [ci, cj] = nearestNode(px, pz);
      const i = clamp(ci + Math.round(rand(-3, 3)), 0, N), j = clamp(cj + Math.round(rand(-3, 3)), 0, N), k = Math.floor(rand(0, 4));
      const [dx, dz] = DIRS[k]; if (!validNode(i + dx, j + dz)) continue;
      const lane = Math.random() < 0.5 ? 0 : 1, e = laneEdge(i, j, k, lane), s = rand(5, e.len - 25);
      edgePoint(e, s, _p);
      const d = Math.hypot(_p.x - px, _p.z - pz); if (d < minD || d > maxD) continue;
      if (this.cars.some(c => Math.hypot(c.x - _p.x, c.z - _p.z) < 16)) continue;
      let type = 'sedan', r = Math.random(); for (const [t, T] of Object.entries(TRAFFIC_TYPES)) { if ((r -= T.wt) <= 0) { type = t; break; } }
      const T = TRAFFIC_TYPES[type];
      const color = type === 'taxi' ? '#f2c12e' : type === 'patrol' ? '#16181d' : type === 'bus' ? pick(['#e8e8e8', '#2e7dd1', '#e0245e']) : pick(TRAFFIC_COLORS);
      const a = { type, w: T.w, l: T.l, edge: e, s, v: rand(...T.v) * 0.8, v0: rand(...T.v), color: new THREE.Color(color), lat: 0, latV: 0, blink: 0, blinkDir: 0, laneT: rand(4, 14), x: _p.x, z: _p.z, h: Math.atan2(_p.tx, _p.tz), acc: 0, stuck: 0, ignoreT: 0, honk: 0, id: Math.random() };
      this.planTurn(a);
      this.cars.push(a); return a;
    }
    return null;
  }
  planTurn(a) { // choose the heading to take at the end of the current lane edge
    const e = a.edge; if (e.type !== 'lane') return;
    const ex = exitsFrom(e.ni, e.nj, e.k);
    const r = Math.random(); let k2 = ex.includes(e.k) && r < 0.62 ? e.k : pick(ex);
    a.nextK = k2; a.wantLane = k2 === (e.k + 1) % 4 ? 1 : k2 === (e.k + 3) % 4 ? 0 : e.lane;
  }
  fill(px, pz) { let n = 0; while (this.cars.length < this.target && n++ < 200) this.spawn(px, pz, 25, 320); }
  setVisible(v) { this.shown = v; for (const t in this.meshes) for (const k in this.meshes[t]) this.meshes[t][k].visible = v && this.meshes[t][k].count > 0; for (const m of [this.lbRed, this.lbBlue, this.blink]) m.visible = v && m.count > 0; }
  clear() { this.cars.length = 0; }

  // obstacles: array of {x,z,h,l,w,v,player?}
  update(dt, obstacles, night, px, pz) {
    const cars = this.cars, sig = this.signals;
    // maintain population around the player
    for (let i = cars.length - 1; i >= 0; i--) { const c = cars[i]; if (Math.hypot(c.x - px, c.z - pz) > 380 || c.remove) cars.splice(i, 1); }
    if (cars.length < this.target) this.spawn(px, pz);
    const all = cars.concat(obstacles);
    for (const a of cars) {
      if (a.wreck) { this.updateWreck(a, dt); continue; }
      const fx = Math.sin(a.h), fz = Math.cos(a.h), rx = -fz, rz = fx;
      // nearest obstacle ahead in our path
      let gap = 1e9, lv = 0, isPlayer = false;
      if (a.ignoreT > 0) a.ignoreT -= dt;
      for (const o of all) {
        if (o === a) continue;
        const dx = o.x - a.x, dz = o.z - a.z; if (Math.abs(dx) > 50 || Math.abs(dz) > 50) continue;
        const along = dx * fx + dz * fz; if (along <= 0 || along > 48) continue;
        const lat = dx * rx + dz * rz, ofx = Math.sin(o.h), ofz = Math.cos(o.h), dot = ofx * fx + ofz * fz;
        if (Math.abs(lat) > (o.w + a.w) * 0.5 + 0.25) continue;
        if (dot < -0.6 && Math.abs(lat) > 0.8) continue; // oncoming in the other lane
        if (a.ignoreT > 0 && !o.player) continue;
        const g = along - (o.l + a.l) / 2;
        if (g < gap) { gap = g; lv = Math.max(0, (o.v || 0) * Math.max(0, dot)); isPlayer = !!o.player; }
      }
      // signals: treat a red/yellow light as a stopped car at the stop line
      const e = a.edge;
      if (e.type === 'lane') {
        const toEnd = e.len - a.s - 2.2;
        const L = sig.light(e.ni, e.nj, e.k);
        if (L === 'R' || (L === 'Y' && toEnd > a.v * 1.1)) { if (toEnd < gap && toEnd > -1.5) { gap = Math.max(0.1, toEnd); lv = 0; isPlayer = false; } }
        // slow for turns
        if (a.nextK !== e.k && toEnd < 30) a.vt = Math.min(a.v0, 7 + toEnd * 0.3); else a.vt = a.v0;
      } else a.vt = e.c ? Math.min(a.v0, 8) : a.v0;
      // IDM
      const v = a.v, v0 = a.vt || a.v0;
      let acc = IDM.a * (1 - Math.pow(v / v0, 4));
      if (gap < 1e8) { const ss = IDM.s0 + v * IDM.T + v * (v - lv) / (2 * Math.sqrt(IDM.a * IDM.b)); acc -= IDM.a * Math.pow(Math.max(ss, 0) / Math.max(gap, 0.3), 2); }
      acc = clamp(acc, -9, IDM.a);
      a.acc = acc; a.v = Math.max(0, v + acc * dt);
      if (gap < 0.5) a.v = Math.min(a.v, lv);
      // deadlock breaker + honking at the player
      if (a.v < 0.3 && gap < 6) { a.stuck += dt; if (isPlayer) a.honk += dt; } else { a.stuck = 0; a.honk = 0; }
      if (a.stuck > 6 && !isPlayer) { a.ignoreT = 2.5; a.stuck = 0; }
      a.s += a.v * dt;
      // lane change toward the lane needed for the next turn, or to pass slower cars
      if (e.type === 'lane') {
        a.laneT -= dt;
        const want = a.wantLane != null && a.wantLane !== e.lane && e.len - a.s > 35;
        const pass = a.laneT < 0 && gap < 25 && lv < a.v0 * 0.6 && e.len - a.s > 50;
        if ((want || pass) && !a.blink && Math.abs(a.lat) < 0.01) {
          const nl = 1 - e.lane;
          if (this.laneClear(a, e, nl)) { a.blink = 1.4; a.blinkDir = nl > e.lane ? 1 : -1; a.toLane = nl; }
          a.laneT = rand(5, 12);
        }
        if (a.blink > 0) { a.blink -= dt; if (a.blink <= 0) { a.blink = 0; const ne = laneEdge(e.i, e.j, e.k, a.toLane); a.lat = LANE[e.lane] - LANE[a.toLane]; a.edge = ne; a.nextK = a.nextK; a.laneBlink = 1.8; } }
      }
      if (a.lat) { const s = Math.sign(a.lat); a.lat -= s * dt * 1.9; if (Math.sign(a.lat) !== s) a.lat = 0; }
      if (a.laneBlink > 0) a.laneBlink -= dt;
      // advance along the edge chain
      while (a.s >= a.edge.len) {
        const ce = a.edge; a.s -= ce.len;
        if (ce.type === 'lane') a.edge = turnEdge(ce.ni, ce.nj, ce.k, a.nextK, ce.lane);
        else { const [dx, dz] = DIRS[ce.k2]; a.edge = validNode(ce.i + dx, ce.j + dz) ? laneEdge(ce.i, ce.j, ce.k2, ce.lane) : laneEdge(ce.i, ce.j, (ce.k2 + 2) % 4, ce.lane); this.planTurn(a); }
      }
      edgePoint(a.edge, a.s, _p);
      const [lrx, lrz] = [-_p.tz, _p.tx];
      // lateral offset during lane change is applied along the lane's right vector
      a.x = _p.x + lrx * a.lat * (a.edge.type === 'lane' ? 1 : 0); a.z = _p.z + lrz * a.lat * (a.edge.type === 'lane' ? 1 : 0);
      a.h = Math.atan2(_p.tx, _p.tz) + (a.lat ? Math.sign(a.lat) * 0.06 : 0);
      a.turnBlink = a.edge.type === 'lane' && a.nextK !== a.edge.k && a.edge.len - a.s < 40 ? (a.nextK === (a.edge.k + 1) % 4 ? 1 : -1) : (a.edge.type === 'turn' && a.edge.k2 !== a.edge.k ? (a.edge.k2 === (a.edge.k + 1) % 4 ? 1 : -1) : 0);
    }
    this.render(night);
  }
  laneClear(a, e, lane) {
    const off = LANE[lane] - LANE[e.lane], [rx, rz] = [-DIRS[e.k][1], DIRS[e.k][0]];
    const tx = a.x + rx * off, tz = a.z + rz * off;
    return !this.cars.some(o => o !== a && Math.hypot(o.x - tx, o.z - tz) < 14);
  }
  // Called when the player (or police) hits a traffic car: switch it to a physics wreck.
  makeBody(a) { return bodyFor(a); }
  knock(a, b) { a.wreck = { vx: b.vx, vz: b.vz, w: b.w, t: 0 }; a.x = b.x; a.z = b.z; a.h = b.h; a.v = 0; }
  updateWreck(a, dt) {
    const W = a.wreck; W.t += dt;
    const k = Math.exp(-1.6 * dt); W.vx *= k; W.vz *= k; W.w *= Math.exp(-2.5 * dt);
    a.x += W.vx * dt; a.z += W.vz * dt; a.h += W.w * dt;
    const b = bodyFor(a); b.vx = W.vx; b.vz = W.vz; b.w = W.w;
    collideStatic(b, 0.2); a.x = b.x; a.z = b.z; W.vx = b.vx; W.vz = b.vz; W.w = b.w;
  }

  render(night) {
    const counts = {}; for (const t of this.types) counts[t] = 0;
    let bl = 0, lbn = 0;
    const flash = (performance.now() / 380 | 0) % 2 === 0;
    const sirenPh = (performance.now() / 140 | 0) % 2;
    const list = this.cars.concat(this.parked);
    for (const a of list) {
      const set = this.meshes[a.type], i = counts[a.type]++;
      if (i >= this.cap) continue;
      _e.set(0, a.h, 0); _q.setFromEuler(_e); _m.compose(_v.set(a.x, 0, a.z), _q, _s);
      for (const k in set) set[k].setMatrixAt(i, _m);
      set.paint.setColorAt(i, a.color);
      const braking = !a.parked && (a.acc < -0.8 || a.v < 0.3 || a.wreck);
      if (set.tail) set.tail.setColorAt(i, braking ? this.tailOn : night > 0.3 ? this.tailNight : a.parked ? this.tailOff.clone().multiplyScalar(0.3) : this.tailOff);
      // indicators / hazards
      const dir = a.wreck ? 2 : a.blink > 0 || a.laneBlink > 0 ? a.blinkDir : a.turnBlink;
      if (dir && flash && bl < this.blink.instanceMatrix.count - 4) {
        const fx = Math.sin(a.h), fz = Math.cos(a.h), rx = -fz, rz = fx, y = a.type === 'bus' ? 0.95 : 0.78;
        for (const side of dir === 2 ? [1, -1] : [dir]) for (const end of [-1, 1]) {
          _m.compose(_v.set(a.x + rx * side * (a.w / 2 - 0.05) + fx * end * (a.l / 2 + 0.02), y - (end > 0 ? 0.08 : 0), a.z + rz * side * (a.w / 2 - 0.05) + fz * end * (a.l / 2 + 0.02)), _q, _s);
          this.blink.setMatrixAt(bl++, _m);
        }
      }
      if (a.type === 'patrol' && lbn < 20) {
        const fx = Math.sin(a.h), fz = Math.cos(a.h), rx = -fz, rz = fx;
        const on = a.alert;
        for (const [side, im] of [[1, this.lbRed], [-1, this.lbBlue]]) { const show = !on || (side > 0) === (sirenPh === 0); _m.compose(_v.set(a.x + rx * side * 0.3 - fx * 0.2, show ? 1.93 : -5, a.z + rz * side * 0.3 - fz * 0.2), _q, _s); im.setMatrixAt(lbn, _m); }
        lbn++;
      }
    }
    const show = this.shown !== false, up = (m, n) => { m.count = n; m.visible = show && n > 0; if (n) for (const a of [m.instanceMatrix, m.instanceColor]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; } };
    for (const t of this.types) { const set = this.meshes[t], n = Math.min(this.cap, counts[t]); for (const k in set) up(set[k], n); }
    up(this.blink, bl); up(this.lbRed, lbn); up(this.lbBlue, lbn);
    this.mats.head.color.setScalar(lerp(0.85, 4, night));
  }
}

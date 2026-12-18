// Game modes: free roam, checkpoint races, time trial, speed traps, drift challenge, police chase.
import * as THREE from 'three';
import { nx, DIRS, nearestNode, LANE, N } from './world.js';
import { clamp, fmtTime, lerp } from './util.js';
import { levelOf } from './levels.js';

const MPH = 2.23694;
export const EVENTS = [
  { id: 'roam', type: 'roam', name: 'Free roam', tag: 'Open world', desc: 'Cruise all of Solara Bay. Drift, find near misses and watch out for patrol cars.' },
  { id: 'highway', type: 'highway', name: 'Neon Highway', tag: 'Traffic rush', desc: 'Endless sunset highway through the city and across the bay. Weave through traffic flat out, chain near misses for up to ×10 combos and keep the car in one piece.', medals: [60000, 30000, 12000] },
  { id: 'circuit', type: 'race', name: 'Downtown Circuit', tag: 'Checkpoint race', desc: 'A lap of the downtown towers through 8 checkpoints. Traffic is live.', start: [4, 4, 0], cps: [[7, 4], [9, 4], [9, 6], [7, 6], [7, 7], [4, 7], [4, 5], [4, 4]], medals: [72, 88, 110] },
  { id: 'bayfront', type: 'race', name: 'Bayfront Run', tag: 'Checkpoint race', desc: 'Cross the river, hit the beach strip and come back over the bridges.', start: [2, 6, 0], cps: [[5, 6], [5, 10], [10, 10], [10, 8], [11, 8], [11, 3], [8, 3], [8, 1]], medals: [112, 135, 165] },
  { id: 'coastal', type: 'trial', name: 'Coastal Sprint', tag: 'Time trial', desc: 'Empty roads, one goal: the fastest run down Ocean Drive and back west.', start: [12, 1, 1], cps: [[12, 4], [12, 8], [12, 12], [9, 12], [6, 12]], medals: [44, 52, 64] },
  { id: 'traps', type: 'speed', name: 'Speed Traps', tag: 'Speed challenge', desc: 'Blast through 5 speed cameras in 120 seconds. Your score is the total MPH.', start: [1, 2, 0], traps: [[3.5, 2], [8.5, 2], [12, 5.5], [12, 9.5], [8.5, 12]], route: [[12, 2], [12, 12], [8, 12]], limit: 120, medals: [760, 640, 500] },
  { id: 'drift', type: 'drift', name: 'Drift Zone', tag: 'Drift challenge', desc: 'Rack up as many drift points as you can in 75 seconds. Handbrake, counter-steer, stay on the gas.', start: [1, 10, 1], limit: 75, medals: [24000, 14000, 7000] },
  { id: 'wanted', type: 'chase', name: 'Most Wanted', tag: 'Police chase', desc: 'Start at 3 stars with the whole department on you. Lose them without getting busted.', start: [6, 6, 0], medals: [60, 100, 160] }
];
const REWARD = [3000, 1800, 900, 300];
// Points of interest for the map / minimap: the garage, the dealership and every event start.
const lotCentre = (bi, bj) => ({ x: (nx(bi) + nx(bi + 1)) / 2, z: (nx(bj) + nx(bj + 1)) / 2 });
export const POIS = [
  { id: 'garage', type: 'garage', name: 'Garage', desc: 'Customise, upgrade and inspect your cars', action: 'Open garage', ...lotCentre(6, 9) },
  { id: 'dealer', type: 'dealer', name: 'Luxury Autos', desc: 'Dealership: buy new cars', action: 'Visit dealership', ...lotCentre(3, 7) },
  ...EVENTS.filter(e => e.start).map(e => { const [i, j, k] = e.start, [dx, dz] = DIRS[k]; return { id: e.id, type: e.type, name: e.name, desc: e.desc, action: 'Start event', x: nx(i) - dx * 22 - dz * LANE[1], z: nx(j) - dz * 22 + dx * LANE[1] }; })
];
const MEDAL = ['Gold', 'Silver', 'Bronze'];

function gate(color, trap) { // checkpoint arch + light beam
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.2), transparent: true, opacity: 0.95 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(7.6, 0.32, 8, 48, Math.PI), mat); g.add(ring);
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 0.5), mat); p.position.set(s * 7.6, 0.3, 0); g.add(p); }
  const beamM = new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 160, 16, 1, true), beamM); beam.position.y = 80; g.add(beam);
  if (trap) { const cam = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 1.1), new THREE.MeshStandardMaterial({ color: 0x222222 })); cam.position.set(7.6, 8.2, 0); g.add(cam); }
  g.userData = { mat, beamM };
  return g;
}

const POI_COL = { garage: '#40e0ff', dealer: '#ffc24a', race: '#ff3b5c', trial: '#ff8a3b', speed: '#ff3bd0', drift: '#b07bff', chase: '#3b8cff' };
const POI_LBL = { garage: 'G', dealer: '$', race: 'R', trial: 'T', speed: 'S', drift: 'D', chase: '★' };
export class Modes {
  constructor(o) {
    Object.assign(this, o);
    this.ev = EVENTS[0]; this.frozen = false; this.active = false; this.gates = []; this.t = 0; this.cd = 0;
    this.wreckT = 0;
    // world markers for points of interest: glowing ring + light column
    this.poiMeshes = POIS.map(p => {
      const col = new THREE.Color(POI_COL[p.type]), grp = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.8, 40), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2), transparent: true, opacity: 0.85, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.12; grp.add(ring);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 60, 24, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      beam.position.y = 30; grp.add(beam); grp.position.set(p.x, 0, p.z); this.scene.add(grp); return grp;
    });
  }
  policeAllowed() { const t = this.ev.type; return t === 'roam' || t === 'chase'; }
  get car() { return this.getCar(); }
  clearGates() { for (const g of this.gates) { this.scene.remove(g); g.traverse(o => { if (o.geometry) o.geometry.dispose(); }); } this.gates = []; }

  // Start an event (or free roam).
  start(id) {
    const ev = EVENTS.find(e => e.id === id) || EVENTS[0];
    if (this.highway && ev.type !== 'highway') this.highway.stop();
    this.ev = ev; this.game.mode = ev.type; this.clearGates(); this.police.clear(true);
    const car = this.car, g = this.game, hud = this.hud;
    // grip handling everywhere (no drifting); only the Drift Zone challenge switches to drift handling while it runs
    if (ev.type === 'drift') { if (this.prevAssist == null) this.prevAssist = g.assist; g.assist = 'drift'; } else if (this.prevAssist != null) { g.assist = this.prevAssist; this.prevAssist = null; }
    g.stats = {}; g.drift.total = 0; g.drift.on = false; g.target = null; g.route = null; hud.markers = []; if (ev.type !== 'roam') this.waypoint = null; else if (this.waypoint) g.route = this.routeTo(this.waypoint); this.nearPoi = null; hud.poiPrompt(null); if (this.poiMeshes) for (const m of this.poiMeshes) m.visible = ev.type === 'roam';
    car.repair(); g.wrecked = false; car.body.nitro = car.body.nitroCap;
    this.t = 0; this.result = null; this.idx = 0; this.trapSpeeds = []; this.crashes = 0;
    if (ev.type === 'highway') {
      this.traffic.clear(); this.points = []; this.clearGates();
      this.highway.bestScore = this.profile.best.highway || 0;
      this.highway.start(car); this.rig.snap(car);
      hud.set('hud-mode', 'Neon Highway'); hud.set('hud-obj', 'Chain near misses'); hud.set('hud-timer', ''); hud.set('hud-sub', '');
      this.active = true; this.frozen = true; this.cd = 3.5; this.refreshGates();
      return;
    }
    if (ev.start) {
      const [i, j, k] = ev.start, [dx, dz] = DIRS[k], rx = -dz, rz = dx;
      const x = nx(i) - dx * 30 + rx * LANE[1], z = nx(j) - dz * 30 + rz * LANE[1];
      car.place(x, z, Math.atan2(dx, dz)); this.rig.snap(car);
    }
    // traffic for the event
    this.traffic.clear();
    this.savedTraffic = this.savedTraffic ?? this.traffic.target;
    this.traffic.target = ev.type === 'trial' ? 0 : ev.type === 'drift' ? Math.min(this.savedTraffic, 18) : this.savedTraffic;
    this.traffic.fill(car.x, car.z);
    this.police.enabled = this.ui ? this.ui.settings.police && this.policeAllowed() : true;
    if (ev.type === 'chase') this.police.enabled = true;
    // checkpoints
    this.points = [];
    if (ev.cps) this.points = ev.cps.map(([i, j]) => ({ x: nx(i), z: nx(j), i, j }));
    if (ev.traps) this.points = ev.traps.map(([i, j]) => ({ x: nx(0) + i * 110, z: nx(0) + j * 110, trap: true }));
    this.points.forEach((p, n) => {
      const prev = n ? this.points[n - 1] : { x: car.x, z: car.z }, ang = Math.atan2(p.x - prev.x, p.z - prev.z);
      const gte = gate(p.trap ? '#ff3b5c' : n === this.points.length - 1 ? '#8dff9a' : '#ffcc33', p.trap);
      gte.position.set(p.x, 0, p.z); gte.rotation.y = Math.round(ang / (Math.PI / 2)) * Math.PI / 2; this.scene.add(gte); this.gates.push(gte);
    });
    // HUD texts
    const titles = { roam: 'Free roam', race: 'Checkpoint race', trial: 'Time trial', speed: 'Speed challenge', drift: 'Drift challenge', chase: 'Police chase' };
    hud.set('hud-mode', titles[ev.type]); hud.set('hud-obj', ev.type === 'roam' ? 'Explore Solara Bay' : ev.name);
    hud.set('hud-timer', ''); hud.set('hud-sub', '');
    this.active = ev.type !== 'roam';
    if (this.active) { this.frozen = true; this.cd = 3.5; } else { this.frozen = false; this.cd = 0; }
    this.refreshGates();
  }
  restart() { this.start(this.ev.id); }
  stopToRoam() { this.start('roam'); }

  refreshGates() {
    this.gates.forEach((g, n) => {
      const d = n - this.idx;
      g.visible = d >= 0 && d < 3;
      g.userData.mat.opacity = d === 0 ? 0.95 : 0.35; g.userData.beamM.opacity = d === 0 ? 0.2 : 0.06;
      g.scale.setScalar(d === 0 ? 1 : 0.8);
    });
    const p = this.points[this.idx];
    this.game.target = p ? { x: p.x, z: p.z } : null;
    this.hud.markers = this.points.slice(this.idx, this.idx + 2).map((q, n) => ({ x: q.x, z: q.z, color: q.trap ? '#ff3b5c' : this.idx + n === this.points.length - 1 ? '#8dff9a' : '#ffcc33', label: q.trap ? '' : String(this.idx + n + 1), big: n === 0 }));
    this.game.route = p ? this.routeTo(p) : null;
  }
  // L-shaped path along the street grid from the car to a point (for the minimap line).
  routeTo(p) {
    const car = this.car, [ci, cj] = nearestNode(car.x, car.z), [ti, tj] = nearestNode(p.x, p.z);
    const pts = [{ x: nx(ci), z: nx(cj) }];
    const horizFirst = Math.abs(car.z - nx(cj)) < Math.abs(car.x - nx(ci));
    if (horizFirst) pts.push({ x: nx(ti), z: nx(cj) }); else pts.push({ x: nx(ci), z: nx(tj) });
    pts.push({ x: p.x, z: p.z });
    return pts;
  }

  update(dt) {
    const g = this.game, hud = this.hud, car = this.car, ev = this.ev;
    if (g.state !== 'drive') return;
    // countdown
    if (this.cd > 0) {
      const before = Math.ceil(this.cd - 0.5); this.cd -= dt; const now = Math.ceil(this.cd - 0.5);
      if (now !== before && now >= 1) { this.audio.blip(520, 0.14, 0.18); hud.pulse('countdown'); }
      hud.set('countdown', this.cd > 0.5 ? String(now) : 'GO!');
      if (this.cd <= 0.5 && this.frozen) { hud.pulse('countdown'); this.frozen = false; if (this.onGo) this.onGo(); this.audio.blip(1040, 0.16, 0.35); if (ev.type === 'chase') this.police.setLevel(3); }
      if (this.cd <= 0) hud.set('countdown', '');
      return;
    }
    // wrecked in free roam: tow + repair after a moment
    if (g.wrecked) {
      this.wreckT += dt;
      if (this.wreckT > 2.5 && !(this.wreckHold && this.wreckHold())) { this.wreckT = 0; if (this.active) this.finish(false, 'Wrecked'); else { const fee = Math.min(g.cash, 250); g.cash -= fee; this.profile.cash = g.cash; car.repair(); g.wrecked = false; this.ui.resetCar(); hud.notify(`Towed and repaired −$${fee}`, 'red'); } }
      return;
    }
    if (!this.active) { this.roam(dt); return; }
    if (this.result) return;
    this.t += dt;
    // route line refresh
    this.routeT = (this.routeT || 0) - dt; if (this.routeT <= 0) { this.routeT = 0.5; const p = this.points[this.idx]; g.route = p ? this.routeTo(p) : null; }
    // checkpoints / traps
    const p = this.points[this.idx];
    if (p && Math.hypot(car.x - p.x, car.z - p.z) < (p.trap ? 14 : 13)) {
      if (p.trap) { const mph = Math.round(car.speed * MPH); this.trapSpeeds.push(mph); hud.notify(`Speed trap ${mph} mph`, mph > 150 ? 'gold' : 'cyan'); this.audio.blip(1400, 0.1, 0.1); this.flash(); }
      else { this.audio.chime(true); if (this.idx < this.points.length - 1) hud.notify(`Checkpoint ${this.idx + 1}/${this.points.length}  ${fmtTime(this.t)}`, 'gold'); }
      this.idx++; this.refreshGates();
      if (this.idx >= this.points.length) { this.finish(true); return; }
    }
    // mode specific HUD + end conditions
    if (ev.type === 'race' || ev.type === 'trial') {
      hud.set('hud-timer', fmtTime(this.t)); hud.set('hud-sub', `Checkpoint ${Math.min(this.idx + 1, this.points.length)} / ${this.points.length} · Gold ${fmtTime(ev.medals[0])}`);
    } else if (ev.type === 'speed') {
      const left = ev.limit - this.t; hud.set('hud-timer', fmtTime(left)); hud.set('hud-sub', `Trap ${Math.min(this.idx + 1, 5)} / 5 · Total ${this.trapSpeeds.reduce((a, b) => a + b, 0)} mph`);
      if (left <= 0) this.finish(true, 'Time up');
    } else if (ev.type === 'drift') {
      const left = ev.limit - this.t, pts = Math.round(g.drift.total + (g.drift.on ? g.drift.pts : 0));
      hud.set('hud-timer', fmtTime(left)); hud.set('hud-sub', `Score ${pts.toLocaleString('en-US')} · Gold ${ev.medals[0].toLocaleString('en-US')}`);
      if (left <= 0) { if (g.drift.on) { g.drift.total += Math.round(g.drift.pts); g.drift.on = false; } this.finish(true, 'Time up'); }
    } else if (ev.type === 'highway') {
      hud.set('hud-timer', fmtTime(this.t));
    } else if (ev.type === 'chase') {
      hud.set('hud-timer', fmtTime(this.t)); hud.set('hud-sub', this.police.level ? `${this.police.level}★ wanted · break line of sight` : '');
    }
  }
  // free roam: POI prompts, waypoint navigation, POI markers on the minimap
  setWaypoint(p) { this.waypoint = p; this.game.route = p ? this.routeTo(p) : null; this.routeT = 0.5; }
  roam(dt) {
    const g = this.game, car = this.car, hud = this.hud;
    this.routeT = (this.routeT || 0) - dt;
    if (this.waypoint && this.routeT <= 0) { this.routeT = 0.5; g.route = this.routeTo(this.waypoint); if (Math.hypot(car.x - this.waypoint.x, car.z - this.waypoint.z) < 18) { hud.notify('You have arrived', 'gold'); this.audio.chime(true); this.setWaypoint(null); } }
    const mk = POIS.map(p => ({ x: p.x, z: p.z, color: POI_COL[p.type], label: POI_LBL[p.type], poi: true }));
    if (this.waypoint) mk.push({ x: this.waypoint.x, z: this.waypoint.z, color: '#8dff9a', label: '', big: true });
    hud.markers = mk;
    for (const m of this.poiMeshes) m.visible = true;
    let near = null;
    for (const p of POIS) if (Math.hypot(car.x - p.x, car.z - p.z) < 14) near = p;
    if (near !== this.nearPoi) { this.nearPoi = near; hud.poiPrompt(near ? `${near.action}: ${near.name}` : null); }
  }
  interact() { const p = this.nearPoi; if (!p || this.active || this.game.state !== 'drive') return; if (this.car.speed > 9) { this.hud.notify('Slow down to stop here', 'cyan'); return; } this.ui.openPoi(p); }
  flash() { const f = document.getElementById('flash'); f.style.transition = 'none'; f.style.opacity = 0.5; requestAnimationFrame(() => { f.style.transition = 'opacity .5s'; f.style.opacity = 0; }); }

  finish(ok, why) {
    if (this.result) return;
    const ev = this.ev, g = this.game; let score = this.t, big = '', medal = 3, lines = [];
    if (ev.type === 'race' || ev.type === 'trial') {
      big = ok ? fmtTime(this.t) : why; if (ok) medal = ev.medals.findIndex(m => this.t <= m); if (medal < 0) medal = 3;
      lines = [['Time', ok ? fmtTime(this.t) : '—'], ['Medal times', ev.medals.map(fmtTime).join(' · ')], ['Top speed', Math.round((g.stats.top || 0) * MPH) + ' mph'], ['Crashes', this.crashes]];
      score = this.t;
    } else if (ev.type === 'speed') {
      const tot = this.trapSpeeds.reduce((a, b) => a + b, 0); score = tot; big = tot + ' mph';
      medal = ev.medals.findIndex(m => tot >= m); if (medal < 0) medal = 3; if (!ok) medal = 3;
      lines = this.trapSpeeds.map((s, n) => [`Trap ${n + 1}`, s + ' mph']).concat([['Medal scores', ev.medals.join(' · ')]]);
    } else if (ev.type === 'drift') {
      const pts = Math.round(g.drift.total); score = pts; big = pts.toLocaleString('en-US');
      medal = ev.medals.findIndex(m => pts >= m); if (medal < 0) medal = 3; if (!ok) medal = 3;
      lines = [['Drift score', pts.toLocaleString('en-US')], ['Medal scores', ev.medals.map(m => (m / 1000) + 'k').join(' · ')], ['Crashes', this.crashes]];
    } else if (ev.type === 'highway') {
      const r = this.highway.results(); score = r.score; big = score.toLocaleString('en-US');
      medal = ev.medals.findIndex(m => score >= m); if (medal < 0) medal = 3;
      lines = r.lines.concat([['Medal scores', ev.medals.map(m => (m / 1000) + 'k').join(' · ')]]);
    } else if (ev.type === 'chase') {
      big = ok ? fmtTime(this.t) : why; medal = ok ? ev.medals.findIndex(m => this.t <= m) : 3; if (medal < 0) medal = 3; score = this.t;
      lines = [['Escape time', ok ? fmtTime(this.t) : '—'], ['Medal times', ev.medals.map(fmtTime).join(' · ')], ['Near misses', g.stats.near || 0]];
    }
    const hw = ev.type === 'highway';
    const reward = hw ? REWARD[medal] + Math.round(score / 10) : ok || ev.type === 'drift' || ev.type === 'speed' ? REWARD[medal] : 0;
    // best record
    const best = this.profile.best[ev.id], better = (ok || hw) && (best == null || ((ev.type === 'speed' || ev.type === 'drift' || hw) ? score > best : score < best));
    if (better) { this.profile.best[ev.id] = score; if (hw) { this.profile.bestCar = this.car.def.id; this.profile.bestAt = Date.now(); } }
    if (hw) { const gain = Math.max(0, Math.round(score / 10)), lv0 = levelOf(this.profile.xp || 0); this.profile.xp = (this.profile.xp || 0) + gain; const lv1 = levelOf(this.profile.xp); lines.push(['XP', '+' + gain.toLocaleString('en-US') + (lv1 > lv0 ? `  → level ${lv1}!` : '')]); }
    lines.push(['Reward', '$' + reward.toLocaleString('en-US')]);
    if (best != null) lines.push(['Personal best', (ev.type === 'speed' ? best + ' mph' : ev.type === 'drift' || hw ? best.toLocaleString('en-US') : fmtTime(best)) + (better ? '  → new!' : '')]);
    g.cash += reward; this.profile.cash = g.cash; this.saveProfile();
    this.result = { title: hw ? (medal < 3 ? MEDAL[medal] + ' medal' : why === 'Wrecked' ? 'Wrecked!' : 'Run over') + (better && best != null ? ' · new best' : '') : ok ? (medal < 3 ? MEDAL[medal] + ' medal' : 'Finished') : (why || 'Failed'), big, lines, medal, count: hw ? score : null };
    this.frozen = true; this.police.clear(true); g.target = null; g.route = null; this.hud.markers = [];
    this.audio.chime(ok && medal < 3);
    setTimeout(() => this.ui.showResult(this.result), 900);
  }

  // hooks from the simulation
  onCrash(sp) { if (this.active && sp > 6) this.crashes++; if (this.ev.type === 'highway') this.highway.crash(sp); }
  onWrecked() { this.wreckT = 0; }
  onDrift() {}
  onNear() {}
  onEvade(level) { if (this.ev.type === 'chase' && !this.result) this.finish(true); }
  onBusted() {
    const g = this.game;
    if (this.ev.type === 'chase') { this.police.clear(true); this.finish(false, 'Busted'); return; }
    const fine = Math.min(g.cash, 500 * Math.max(1, this.police.level));
    g.cash -= fine; this.profile.cash = g.cash; this.saveProfile();
    this.police.clear(); this.hud.notify(`Busted! Fine −$${fine.toLocaleString('en-US')}`, 'red'); this.audio.chime(false);
    this.car.body.vx = this.car.body.vz = 0;
  }
}

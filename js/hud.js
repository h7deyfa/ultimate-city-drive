// HUD: dashboard (speedometer, RPM, gear), rotating minimap of the real city, meters, indicators, wanted stars, notifications.
import { CAM_NAMES } from './camera.js';
import { DISTRICT_NAMES, districtAt } from './world.js';
import { clamp, lerp, fmt } from './util.js';

const $ = id => document.getElementById(id);
const MPH = 2.23694, KMH = 3.6;

export class HUD {
  constructor(city) {
    this.city = city; this.units = 'mph';
    this.el = $('hud'); this.dash = $('dash').getContext('2d'); this.map = $('map').getContext('2d');
    this.mapImg = city.mapImage; this.zoom = 1; this.shiftFlash = 0; this.lastGear = 1;
    this.cache = {}; this.stars = [];
    const w = $('wanted'); for (let i = 0; i < 5; i++) { const s = document.createElement('i'); w.appendChild(s); this.stars.push(s); }
    this.markers = []; // {x,z,color,label,big}
    this.dispSpeed = 0; this.dispRpm = 0;
  }
  show(v) { this.el.hidden = !v; }
  set(id, text) { if (this.cache[id] !== text) { this.cache[id] = text; $(id).textContent = text; } }
  cls(id, c, on) { const k = id + c; if (this.cache[k] !== on) { this.cache[k] = on; $(id).classList.toggle(c, on); } }
  style(id, prop, v) { const k = id + prop; if (this.cache[k] !== v) { this.cache[k] = v; $(id).style[prop] = v; } }
  notify(text, kind = '') {
    const n = document.createElement('div'); n.className = 'note ' + kind; n.textContent = text;
    const box = $('notify'); box.appendChild(n); while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => n.remove(), 2500);
  }
  pulse(id) { const e = $(id); e.classList.remove('pulse'); void e.offsetWidth; e.classList.add('pulse'); }
  speedText(ms) { return Math.round(Math.abs(ms) * (this.units === 'mph' ? MPH : KMH)); }

  update(dt, s) {
    // s: {car, game, police, sky, rig, traffic, fps}
    const car = s.car, b = car.body;
    this.dispSpeed = lerp(this.dispSpeed, b.speed, Math.min(1, dt * 10));
    this.dispRpm = lerp(this.dispRpm, b.rpm, Math.min(1, dt * 14));
    if (b.gear !== this.lastGear) { this.shiftFlash = 0.35; this.lastGear = b.gear; }
    this.shiftFlash = Math.max(0, this.shiftFlash - dt);
    if (document.body.classList.contains('hwmode')) this.drawDashHW(b, car); else this.drawDash(b, car);
    if (!this.noMap) this.drawMap(car, s);
    // meters + indicators
    this.style('nitrofill', 'width', (clamp(b.nitro / b.nitroCap, 0, 1) * 100).toFixed(1) + '%');
    const cond = Math.max(0, 100 - car.damage);
    this.style('condfill', 'width', cond.toFixed(1) + '%');
    this.style('condfill', 'background', cond > 60 ? 'linear-gradient(90deg,#40e0ff,#4dff9a)' : cond > 30 ? 'linear-gradient(90deg,#ffb340,#ffd84d)' : 'linear-gradient(90deg,#ff3b3b,#ff7b4d)');
    this.set('cond-pct', Math.round(cond) + '%');
    this.cls('i-lights', 'on', car.headlights);
    this.cls('i-hand', 'on', !!(car.input && car.input.handbrake));
    this.set('i-assist', s.game.assist === 'drift' ? 'Drift' : 'Grip'); this.cls('i-assist', 'on', s.game.assist === 'drift');
    this.set('i-cam', CAM_NAMES[s.rig.mode]);
    // location + clock
    this.set('hud-district', DISTRICT_NAMES[districtAt(car.x, car.z)] || '');
    const t = s.sky.time, hh = Math.floor(t) % 24, mm = Math.floor((t % 1) * 60);
    this.set('hud-clock', (hh % 12 || 12) + ':' + String(mm).padStart(2, '0') + (hh < 12 ? ' AM' : ' PM'));
    this.set('hud-cash', '$' + fmt(s.game.cash || 0));
    // wanted
    const P = s.police, lvl = P ? P.level : 0;
    this.stars.forEach((st, i) => { const on = i < lvl; if (st._on !== on) { st._on = on; st.classList.toggle('on', on); } });
    this.cls('wanted', 'flash', lvl > 0 && P.seen);
    this.style('wanted', 'visibility', lvl > 0 || (P && P.enabled && s.game.mode !== 'race') ? 'visible' : 'hidden');
    const bust = P && lvl > 0 && P.bustT > 0.05, ev = P && lvl > 0 && !P.seen && P.evadeT > 0.2;
    if ($('bust').hidden === bust) $('bust').hidden = !bust;
    if ($('evade').hidden === ev) $('evade').hidden = !ev;
    if (bust) this.style('bustfill', 'width', clamp(P.bustT / 3.5 * 100, 0, 100).toFixed(0) + '%');
    if (ev) this.style('evadefill', 'width', clamp(P.evadeT / P.evadeNeed * 100, 0, 100).toFixed(0) + '%');
    // objective arrow
    const tgt = s.game.target;
    if (tgt) {
      const dx = tgt.x - car.x, dz = tgt.z - car.z, ang = Math.atan2(dx, dz) - car.h;
      // screen: forward = up; world-left (positive angle) is screen-left
      this.style('arrow', 'transform', `rotate(${(-ang * 180 / Math.PI).toFixed(1)}deg)`);
      if ($('arrow').hidden) $('arrow').hidden = false;
    } else if (!$('arrow').hidden) $('arrow').hidden = true;
    if (s.showFps) { $('fps').hidden = false; this.set('fps', Math.round(s.fps) + ' FPS'); } else $('fps').hidden = true;
  }

  drawDash(b, car) {
    const g = this.dash, W = 560, H = 460, cx = 300, cy = 250, R = 190;
    g.clearRect(0, 0, W, H);
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, maxR = car.def.ev ? 14 : 8;
    const rpmK = clamp(this.dispRpm / 1000 / maxR, 0, 1), red = car.def.ev ? 99 : 7;
    // face
    const bg = g.createRadialGradient(cx, cy - 40, 20, cx, cy, R + 10);
    bg.addColorStop(0, 'rgba(30,34,60,.78)'); bg.addColorStop(1, 'rgba(8,9,20,.82)');
    g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, R + 8, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = 2; g.stroke();
    // track
    g.lineCap = 'butt'; g.lineWidth = 16; g.strokeStyle = 'rgba(255,255,255,.08)';
    g.beginPath(); g.arc(cx, cy, R - 20, a0, a1); g.stroke();
    // red zone
    if (red < maxR) { g.strokeStyle = 'rgba(255,40,70,.45)'; g.beginPath(); g.arc(cx, cy, R - 20, a0 + (a1 - a0) * red / maxR, a1); g.stroke(); }
    // fill
    const ae = a0 + (a1 - a0) * rpmK;
    const gr = g.createLinearGradient(cx - R, cy, cx + R, cy); gr.addColorStop(0, '#40e0ff'); gr.addColorStop(0.6, '#a46bff'); gr.addColorStop(1, '#ff3b5c');
    g.strokeStyle = gr; g.shadowColor = rpmK * maxR > red ? '#ff3b5c' : '#40e0ff'; g.shadowBlur = 14;
    g.beginPath(); g.arc(cx, cy, R - 20, a0, ae); g.stroke(); g.shadowBlur = 0;
    // ticks + numbers
    g.fillStyle = 'rgba(255,255,255,.75)'; g.font = '600 22px "Chakra Petch",monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const step = car.def.ev ? 2 : 1;
    for (let i = 0; i <= maxR; i += 0.5) {
      const a = a0 + (a1 - a0) * i / maxR, major = i % step === 0, c = Math.cos(a), sn = Math.sin(a);
      g.strokeStyle = i >= red ? '#ff5a74' : major ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.35)'; g.lineWidth = major ? 3 : 2;
      g.beginPath(); g.moveTo(cx + c * (R - 34), cy + sn * (R - 34)); g.lineTo(cx + c * (R - (major ? 48 : 42)), cy + sn * (R - (major ? 48 : 42))); g.stroke();
      if (major) { g.fillStyle = i >= red ? '#ff7a8e' : 'rgba(255,255,255,.75)'; g.fillText(String(i), cx + c * (R - 68), cy + sn * (R - 68)); }
    }
    // needle
    const nc = Math.cos(ae), ns = Math.sin(ae);
    g.strokeStyle = '#ff3b5c'; g.lineWidth = 4; g.lineCap = 'round'; g.shadowColor = '#ff3b5c'; g.shadowBlur = 10;
    g.beginPath(); g.moveTo(cx + nc * (R - 92), cy + ns * (R - 92)); g.lineTo(cx + nc * (R - 22), cy + ns * (R - 22)); g.stroke(); g.shadowBlur = 0;
    // speed
    const sp = this.speedText(this.dispSpeed);
    g.fillStyle = '#fff'; g.font = '700 108px "Chakra Petch",monospace'; g.fillText(String(sp), cx, cy - 6);
    g.fillStyle = 'rgba(255,255,255,.6)'; g.font = '700 22px Rajdhani,sans-serif'; g.fillText(this.units === 'mph' ? 'MPH' : 'KM/H', cx, cy + 50);
    // gear
    const gear = b.reverse ? 'R' : car.def.ev ? 'D' : b.speed < 0.3 && !(car.input && car.input.throttle > 0.1) ? 'N' : String(b.gear);
    g.fillStyle = this.shiftFlash > 0 ? 'rgba(64,224,255,.35)' : 'rgba(255,255,255,.1)';
    roundRect(g, cx - 34, cy + 72, 68, 60, 12); g.fill();
    g.strokeStyle = gear === 'R' ? '#ff5a74' : 'rgba(64,224,255,.6)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = gear === 'R' ? '#ff7a8e' : '#fff'; g.font = '700 44px "Chakra Petch",monospace'; g.fillText(gear, cx, cy + 104);
    g.fillStyle = 'rgba(255,255,255,.45)'; g.font = '600 15px Rajdhani,sans-serif'; g.fillText('RPM ×1000', cx, cy + 156);
    // boost / drift lamps
    if (b.boosting) { g.fillStyle = '#40e0ff'; g.font = '700 18px Rajdhani,sans-serif'; g.fillText('NITRO', cx - 110, cy + 120); }
    if (b.sliding > 0.4) { g.fillStyle = '#ffcc33'; g.font = '700 18px Rajdhani,sans-serif'; g.fillText('SLIDE', cx + 110, cy + 120); }
  }

  // compact racing gauge for the highway: open arc of fine ticks, speed sweep, big italic speed, gear chip, nitro + condition arcs
  drawDashHW(b, car) {
    const g = this.dash, W = 560, H = 460, cx = 320, cy = 262, R = 176;
    g.clearRect(0, 0, W, H);
    const mph = this.units === 'mph', maxV = mph ? 220 : 360, step = mph ? 10 : 20, a0 = Math.PI * 0.78, a1 = Math.PI * 2.22;
    const v = Math.abs(this.dispSpeed) * (mph ? MPH : KMH), k = clamp(v / maxV, 0, 1), ae = a0 + (a1 - a0) * k;
    // soft backing so the gauge reads over a bright sky
    const bg = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R + 26);
    bg.addColorStop(0, 'rgba(6,8,18,.55)'); bg.addColorStop(0.72, 'rgba(6,8,18,.38)'); bg.addColorStop(1, 'rgba(6,8,18,0)');
    g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, R + 26, 0, Math.PI * 2); g.fill();
    // outer hairline + sweep
    g.lineCap = 'butt';
    g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, R, a0, a1); g.stroke();
    const gr = g.createConicGradient(a0, cx, cy); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.45, '#ffd2a8'); gr.addColorStop(0.75, '#ff7a2f'); gr.addColorStop(1, '#ff2d55');
    g.strokeStyle = gr; g.lineWidth = 9; g.shadowColor = 'rgba(255,120,60,.8)'; g.shadowBlur = 12;
    g.beginPath(); g.arc(cx, cy, R - 2, a0, ae); g.stroke(); g.shadowBlur = 0;
    // ticks: minor every step, major every 2 steps with a number
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'italic 700 21px "Chakra Petch",monospace';
    for (let s = 0; s <= maxV; s += step / 2) {
      const a = a0 + (a1 - a0) * s / maxV, c = Math.cos(a), sn = Math.sin(a), major = s % (step * 2) === 0, mid = !major && s % step === 0;
      const lit = s <= v, len = major ? 22 : mid ? 14 : 8, red = s >= maxV * 0.82;
      g.strokeStyle = red ? (lit ? '#ff4d6a' : 'rgba(255,77,106,.6)') : lit ? '#ffffff' : 'rgba(255,255,255,.42)'; g.lineWidth = major ? 3.5 : 2;
      g.beginPath(); g.moveTo(cx + c * (R - 12), cy + sn * (R - 12)); g.lineTo(cx + c * (R - 12 - len), cy + sn * (R - 12 - len)); g.stroke();
      if (major && s % (step * 4) === 0) { g.fillStyle = red ? '#ff7a8e' : lit ? '#fff' : 'rgba(255,255,255,.6)'; g.fillText(String(s), cx + c * (R - 54), cy + sn * (R - 54)); }
    }
    // needle tip marker on the arc
    const nc = Math.cos(ae), ns = Math.sin(ae);
    g.strokeStyle = '#fff'; g.lineWidth = 5; g.lineCap = 'round'; g.shadowColor = '#ff7a2f'; g.shadowBlur = 16;
    g.beginPath(); g.moveTo(cx + nc * (R - 40), cy + ns * (R - 40)); g.lineTo(cx + nc * (R + 6), cy + ns * (R + 6)); g.stroke(); g.shadowBlur = 0;
    // inner arcs: nitro (right) and condition (left)
    const nit = clamp(b.nitro / b.nitroCap, 0, 1), cond = clamp(1 - car.damage / 100, 0, 1), ri = R - 76;
    g.lineWidth = 6; g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.arc(cx, cy, ri, Math.PI * 0.06, Math.PI * 0.62); g.stroke(); g.beginPath(); g.arc(cx, cy, ri, Math.PI * 0.38, Math.PI * 0.94); g.stroke();
    if (nit > 0.01) { g.strokeStyle = b.boosting ? '#7cf3ff' : '#40c8ff'; g.shadowColor = '#40e0ff'; g.shadowBlur = b.boosting ? 14 : 0; g.beginPath(); g.arc(cx, cy, ri, Math.PI * 0.62 - Math.PI * 0.56 * nit, Math.PI * 0.62); g.stroke(); g.shadowBlur = 0; }
    if (cond > 0.01) { g.strokeStyle = cond > 0.6 ? '#5dff9e' : cond > 0.3 ? '#ffc94d' : '#ff4d5e'; g.beginPath(); g.arc(cx, cy, ri, Math.PI * 0.38, Math.PI * 0.38 + Math.PI * 0.56 * cond); g.stroke(); }
    // speed number
    const sp = this.speedText(this.dispSpeed);
    g.fillStyle = '#fff'; g.font = 'italic 700 112px "Chakra Petch",monospace'; g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 14; g.shadowOffsetY = 3;
    g.fillText(String(sp), cx - 6, cy - 22); g.shadowBlur = 0; g.shadowOffsetY = 0;
    g.fillStyle = 'rgba(255,255,255,.78)'; g.font = 'italic 700 22px Rajdhani,sans-serif'; g.fillText(mph ? 'MPH' : 'KM/H', cx - 4, cy + 38);
    // gear chip
    const gear = b.reverse ? 'R' : car.def.ev ? 'D' : b.speed < 0.3 && !(car.input && car.input.throttle > 0.1) ? 'N' : String(b.gear);
    const gx = cx - 30, gy = cy + 62;
    g.fillStyle = this.shiftFlash > 0 ? '#ff6a3d' : '#e8202f'; roundRect(g, gx, gy, 60, 54, 10); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#fff'; g.font = 'italic 700 40px "Chakra Petch",monospace'; g.fillText(gear, cx + 1, gy + 29);
    g.fillStyle = 'rgba(255,255,255,.6)'; g.font = '700 15px Rajdhani,sans-serif';
    g.fillText('N₂O', cx + Math.cos(Math.PI * 0.34) * (ri + 2) + 30, cy + Math.sin(Math.PI * 0.34) * (ri + 2) + 18);
    g.fillText('CAR', cx + Math.cos(Math.PI * 0.66) * (ri + 2) - 30, cy + Math.sin(Math.PI * 0.66) * (ri + 2) + 18);
  }

  poiPrompt(t) { const b = $('poi-btn'); if (!b) return; b.hidden = !t; if (t) b.innerHTML = `<kbd>E</kbd> ${t}`; }
  drawMap(car, s) {
    const g = this.map, S = 440, c = S / 2, b = car.body;
    const range = lerp(150, 300, clamp(b.speed / 60, 0, 1));   // metres from centre to edge
    this.zoom = lerp(this.zoom, c / range, 0.05);
    const z = this.zoom;
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(c, c, c - 4, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#1b1a24'; g.fillRect(0, 0, S, S);
    g.translate(c, c + 50); g.rotate(b.h - Math.PI); g.scale(z, z); g.translate(-b.x, -b.z);
    g.drawImage(this.mapImg, -760, -760);
    // route line to objective
    const gm = s.game;
    if (gm.route && gm.route.length) {
      g.strokeStyle = s.game.mode === 'roam' ? 'rgba(141,255,154,.9)' : 'rgba(255,204,51,.9)'; g.lineWidth = 6 / z * 1.4; g.lineJoin = 'round'; g.beginPath(); g.moveTo(b.x, b.z);
      for (const p of gm.route) g.lineTo(p.x, p.z); g.stroke();
    }
    // traffic
    g.fillStyle = 'rgba(235,235,245,.75)';
    for (const a of s.traffic.cars) { if (Math.abs(a.x - b.x) > range * 1.5 || Math.abs(a.z - b.z) > range * 1.5) continue; g.fillRect(a.x - 2.2, a.z - 2.2, 4.4, 4.4); }
    // police
    const ph = (performance.now() / 250 | 0) % 2;
    if (s.police) for (const u of s.police.units) { g.fillStyle = ph ? '#ff3b5c' : '#3b8cff'; g.beginPath(); g.arc(u.car.x, u.car.z, 7, 0, Math.PI * 2); g.fill();
      if (s.police.level) { g.strokeStyle = 'rgba(255,60,90,.25)'; g.lineWidth = 2 / z; g.beginPath(); g.arc(u.car.x, u.car.z, 40, 0, Math.PI * 2); g.stroke(); } }
    for (const a of s.traffic.cars) if (a.type === 'patrol') { g.fillStyle = '#3b8cff'; g.fillRect(a.x - 4, a.z - 4, 8, 8); }
    g.restore();
    // markers (checkpoints, garage, events) clamped to the edge
    for (const m of this.markers) {
      const dx = m.x - b.x, dz = m.z - b.z, ang = b.h - Math.PI;
      let sx = (dx * Math.cos(ang) - dz * Math.sin(ang)) * z, sy = (dx * Math.sin(ang) + dz * Math.cos(ang)) * z + 50;
      const d = Math.hypot(sx, sy), lim = c - 22; let edge = false;
      if (d > lim) { if (m.poi) continue; sx *= lim / d; sy *= lim / d; edge = true; }
      g.fillStyle = m.color; g.strokeStyle = '#000'; g.lineWidth = 3;
      g.beginPath(); g.arc(c + sx, c + sy, m.big ? 15 : 11, 0, Math.PI * 2); g.fill(); g.stroke();
      if (m.label) { g.fillStyle = '#111'; g.font = '700 16px Rajdhani,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(m.label, c + sx, c + sy + 1); }
      if (edge && m.big) { g.globalAlpha = 0.5; g.beginPath(); g.arc(c + sx, c + sy, 20, 0, Math.PI * 2); g.strokeStyle = m.color; g.stroke(); g.globalAlpha = 1; }
    }
    // player arrow
    g.save(); g.translate(c, c + 50);
    g.fillStyle = '#ff3b5c'; g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -16); g.lineTo(11, 12); g.lineTo(0, 6); g.lineTo(-11, 12); g.closePath(); g.fill(); g.stroke();
    g.restore();
    // north marker
    const na = b.h - Math.PI, r = c - 18; // world -z ("north") rotated into screen space
    const px = c + Math.sin(na) * r, py = c - Math.cos(na) * r;
    g.fillStyle = 'rgba(10,12,24,.85)'; g.beginPath(); g.arc(px, py, 14, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = '700 17px Rajdhani,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', px, py + 1);
    // rim
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 6; g.beginPath(); g.arc(c, c, c - 4, 0, Math.PI * 2); g.stroke();
  }
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

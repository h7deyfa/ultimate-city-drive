// Full-screen city map: pan (drag), zoom (wheel / pinch / buttons), points of interest, events and a GPS waypoint.
import { clamp } from './util.js';
import { HALF, nearestNode, nx } from './world.js';

const $ = id => document.getElementById(id);
export const POI_STYLE = {
  garage: { color: '#40e0ff', label: 'G', name: 'Garage' },
  dealer: { color: '#ffc24a', label: '$', name: 'Dealership' },
  race: { color: '#ff3b5c', label: 'R', name: 'Race' },
  trial: { color: '#ff8a3b', label: 'T', name: 'Time trial' },
  speed: { color: '#ff3bd0', label: 'S', name: 'Speed traps' },
  drift: { color: '#b07bff', label: 'D', name: 'Drift zone' },
  chase: { color: '#3b8cff', label: '★', name: 'Police chase' },
  waypoint: { color: '#8dff9a', label: '', name: 'Waypoint' }
};

export class BigMap {
  constructor(city) {
    this.city = city; this.cv = $('bigmap'); this.g = this.cv.getContext('2d');
    this.cx = 0; this.cz = 0; this.scale = 0.6; this.open = false; this.ptrs = new Map(); this.moved = 0;
    const cv = this.cv;
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.moved = 0; this.pinch = null; });
    cv.addEventListener('pointermove', e => {
      const p = this.ptrs.get(e.pointerId); if (!p) { this.hover(e); return; }
      if (this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()], d0 = Math.hypot(a.x - b.x, a.y - b.y);
        p.x = e.clientX; p.y = e.clientY; const [a2, b2] = [...this.ptrs.values()], d1 = Math.hypot(a2.x - b2.x, a2.y - b2.y);
        if (d0 > 0) this.zoomAt(d1 / d0, (a2.x + b2.x) / 2, (a2.y + b2.y) / 2); this.moved += 10; return;
      }
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; this.moved += Math.abs(dx) + Math.abs(dy);
      this.cx -= dx / this.scale; this.cz -= dy / this.scale; this.clampView(); this.draw();
    });
    const up = e => { const had = this.ptrs.delete(e.pointerId); if (had && this.moved < 8 && this.ptrs.size === 0) this.tap(e); };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', e => this.ptrs.delete(e.pointerId));
    cv.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX, e.clientY); }, { passive: false });
    $('m-in').addEventListener('click', () => this.zoomAt(1.4, innerWidth / 2, innerHeight / 2));
    $('m-out').addEventListener('click', () => this.zoomAt(1 / 1.4, innerWidth / 2, innerHeight / 2));
    $('m-me').addEventListener('click', () => { const c = this.ctx.car; this.cx = c.x; this.cz = c.z; this.draw(); });
    $('m-clear').addEventListener('click', () => { this.ctx.setWaypoint(null); this.info(null); this.draw(); });
    addEventListener('resize', () => { if (this.open) this.show(this.ctx); });
  }
  // ctx: { car, pois, waypoint, setWaypoint(p), onPoi(poi), traffic, police }
  show(ctx) {
    this.ctx = ctx; this.open = true;
    const dpr = Math.min(devicePixelRatio, 2); this.dpr = dpr;
    this.cv.width = innerWidth * dpr; this.cv.height = innerHeight * dpr;
    if (!this.placed) { this.cx = 0; this.cz = 0; this.scale = Math.min(innerWidth, innerHeight - 40) / 1420; this.placed = true; }
    $('m-legend').innerHTML = Object.entries(POI_STYLE).map(([k, v]) => `<span><i style="background:${v.color}"></i>${v.name}</span>`).join('') + '<span><i style="background:#ff3b5c;border-radius:2px"></i>You</span>';
    this.info(ctx.waypoint ? { name: 'Waypoint set', desc: 'Follow the green line on the minimap' } : null);
    this.clampView(); this.draw();
  }
  hide() { this.open = false; }
  clampView() { this.scale = clamp(this.scale, Math.min(innerWidth, innerHeight) / 1800, 3.2); this.cx = clamp(this.cx, -HALF - 80, HALF + 80); this.cz = clamp(this.cz, -HALF - 80, HALF + 80); }
  zoomAt(f, sx, sy) { const [wx, wz] = this.toWorld(sx, sy); this.scale *= f; this.clampView(); const [wx2, wz2] = this.toWorld(sx, sy); this.cx += wx - wx2; this.cz += wz - wz2; this.clampView(); this.draw(); }
  toWorld(sx, sy) { return [this.cx + (sx - innerWidth / 2) / this.scale, this.cz + (sy - innerHeight / 2) / this.scale]; }
  toScreen(x, z) { return [(x - this.cx) * this.scale + innerWidth / 2, (z - this.cz) * this.scale + innerHeight / 2]; }
  poiAt(sx, sy) { for (const p of this.ctx.pois) { const [px, py] = this.toScreen(p.x, p.z); if (Math.hypot(px - sx, py - sy) < 20) return p; } return null; }
  hover(e) { this.cv.style.cursor = this.poiAt(e.clientX, e.clientY) ? 'pointer' : 'crosshair'; }
  tap(e) {
    const poi = this.poiAt(e.clientX, e.clientY);
    if (poi) { this.ctx.setWaypoint({ x: poi.x, z: poi.z, poi }); this.info(poi); this.draw(); return; }
    const [x, z] = this.toWorld(e.clientX, e.clientY);
    if (Math.abs(x) > HALF || Math.abs(z) > HALF) return;
    // snap the waypoint onto the nearest street
    const [i, j] = nearestNode(x, z), sx = nx(i), sz = nx(j), p = Math.abs(x - sx) < Math.abs(z - sz) ? { x: sx, z } : { x, z: sz };
    this.ctx.setWaypoint(p); this.info({ name: 'Waypoint set', desc: 'Follow the green line on the minimap' }); this.draw();
  }
  info(p) {
    const el = $('m-info');
    if (!p) { el.hidden = true; return; }
    el.hidden = false; el.innerHTML = `<div><b>${p.name}</b><div class="muted">${p.desc || ''}</div></div>`;
    if (p.action) { const b = document.createElement('button'); b.className = 'cta sm'; b.textContent = p.action; b.addEventListener('click', () => this.ctx.onPoi(p)); el.appendChild(b); }
  }
  draw() {
    if (!this.open) return;
    const g = this.g, d = this.dpr, s = this.scale, c = this.ctx;
    g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = '#0b0d14'; g.fillRect(0, 0, innerWidth, innerHeight);
    g.save(); g.translate(innerWidth / 2, innerHeight / 2); g.scale(s, s); g.translate(-this.cx, -this.cz);
    g.imageSmoothingEnabled = true; g.drawImage(this.city.mapImage, -760, -760);
    // grid labels (street numbers) at higher zoom
    if (s > 1.1) { g.fillStyle = 'rgba(255,255,255,.35)'; g.font = `600 ${11 / s}px Rajdhani,sans-serif`; g.textAlign = 'center'; for (let i = 0; i <= 12; i++) { g.fillText(`${i + 1} St`, nx(i), -HALF - 14); g.fillText(`${i + 1} Ave`, -HALF - 26, nx(i)); } }
    // route to waypoint
    if (c.route && c.route.length) { g.strokeStyle = '#8dff9a'; g.lineWidth = 7 / s; g.lineJoin = 'round'; g.setLineDash([16 / s, 10 / s]); g.beginPath(); g.moveTo(c.car.x, c.car.z); for (const p of c.route) g.lineTo(p.x, p.z); g.stroke(); g.setLineDash([]); }
    // police
    if (c.police) for (const u of c.police.units) { g.fillStyle = '#3b8cff'; g.beginPath(); g.arc(u.car.x, u.car.z, 7 / s, 0, 7); g.fill(); }
    g.restore();
    // POIs (constant screen size)
    for (const p of c.pois) {
      const st = POI_STYLE[p.type], [x, y] = this.toScreen(p.x, p.z);
      g.fillStyle = st.color; g.strokeStyle = '#000'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 13, 0, 7); g.fill(); g.stroke();
      g.fillStyle = '#111'; g.font = '700 15px Rajdhani,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(st.label, x, y + 1);
      if (s > 0.75) { g.fillStyle = '#fff'; g.font = '700 13px Rajdhani,sans-serif'; g.shadowColor = '#000'; g.shadowBlur = 4; g.fillText(p.name, x, y - 22); g.shadowBlur = 0; }
    }
    if (c.waypoint) { const [x, y] = this.toScreen(c.waypoint.x, c.waypoint.z); g.strokeStyle = '#8dff9a'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 30); g.stroke(); g.fillStyle = '#8dff9a'; g.beginPath(); g.moveTo(x, y - 30); g.lineTo(x + 18, y - 24); g.lineTo(x, y - 18); g.fill(); g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    // player
    const [px, py] = this.toScreen(c.car.x, c.car.z), h = c.car.h;
    g.save(); g.translate(px, py); g.rotate(Math.PI - h); g.fillStyle = '#ff3b5c'; g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -15); g.lineTo(10, 11); g.lineTo(0, 5); g.lineTo(-10, 11); g.closePath(); g.fill(); g.stroke(); g.restore();
    // compass
    g.fillStyle = 'rgba(10,12,24,.85)'; g.beginPath(); g.arc(innerWidth - 40, 100, 18, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = '700 17px Rajdhani,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', innerWidth - 40, 101);
  }
}

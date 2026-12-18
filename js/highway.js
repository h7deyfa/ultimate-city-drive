// Neon Highway: an endless divided night highway (8 lanes, concrete median, lit gantries, skyline, neon, a white
// arch bridge over the bay and a ferris wheel) with lane traffic, near-miss combos, score and slow-motion crashes.
// It lives in its own region of the world (far east of the city) and reuses the city's materials and the player car.
import * as THREE from 'three';
import { GeoBuf, xf, merge, clamp, lerp, damp, rand, pick, makeRng, canvasTex, fmt, sstep, beamTex, taper, colorize } from './util.js';
import { addBox } from './world.js';
import { trafficGeos, TRAFFIC_TYPES, TRAFFIC_COLORS } from './carModels.js';
import { trafficDecals } from './carBuilder.js';
import { plateText } from './plate.js';
import { VehicleBody, collideBodies } from './physics.js';
import { patchRoadMaterial, patchFogTree, fogShader, LAYER_DETAIL, LAYER_NOREFL } from './look.js';

export const HX = 9000;                       // highway centre line x (far from the city)
const CL = 144, NCH = 9;                      // chunk length (12 dash periods) and chunks kept alive
const LANES = [2.85, 6.55, 10.25, 13.95];     // lane centres, distance from the median
const R_IN = 0.35, R_OUT = 17.3, WALL = 17.8; // road edges / outer wall (distance from median)
const ZMAX = 120000;                          // length of the wall colliders
const MPH = 2.23694, KMH = 3.6;
const $ = id => document.getElementById(id);
const C = c => new THREE.Color(c);
const MIX = [['sport', 0.14], ['sedan', 0.27], ['suv', 0.25], ['hatch', 0.07], ['van', 0.07], ['pickup', 0.08], ['taxi', 0.05], ['bus', 0.04], ['patrol', 0.03]];
// daytime traffic like a real highway: mostly white, silver, black and grey cars
const DAY_COLS = [['#f4f4f2', 0.3], ['#e9e6df', 0.08], ['#c9ccd2', 0.14], ['#1b1c20', 0.13], ['#6c6f76', 0.1], ['#2b3f6b', 0.07], ['#8c1d2a', 0.05], ['#a8c9e8', 0.04], ['#3d5a4a', 0.03], ['#b8b09c', 0.06]];
const pickCol = () => { let r = Math.random(); for (const [c, w] of DAY_COLS) { if ((r -= w) <= 0) return c; } return '#f4f4f2'; };
const SPORT_COLS = ['#ff5a1f', '#d81e2c', '#f2c014', '#1f6fff', '#f4f4f6', '#141416', '#7a2ed8', '#18b37a', '#ff3d8b', '#c9ccd2'];
const pickType = () => { let r = Math.random(); for (const [t, w] of MIX) { if ((r -= w) <= 0) return t; } return 'sedan'; };
// chunk sequence (repeats): c = city blocks, g = city with a sign gantry, w = bridge over water, a = bridge arch, p = park with the ferris wheel
// t = elevated transit bridge (with a train) crossing over the highway
const SEQ = ['c0', 't0', 'c2', 'g1', 'c3', 'c5', 'c1', 't1', 'c2', 'g4', 'w1', 'a', 'w2', 'c3', 'g0', 'c4', 't2', 'p', 'c5', 'g2', 'c1', 'c4', 't0', 'c0', 'g3', 'c5', 'c2', 'c3'];

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _c = new THREE.Color();
const _tn = new THREE.Color(0.55, 0.02, 0.03), _tb = new THREE.Color(1.3, 0.04, 0.05);   // tail-light glow on the road: running / braking

const flipGeo = g => { const n = g.index ? g.toNonIndexed() : g, p = n.attributes.position.array, nn = n.attributes.normal.array; for (let i = 0; i < p.length; i += 9) for (let c = 0; c < 3; c++) { let t = p[i + 3 + c]; p[i + 3 + c] = p[i + 6 + c]; p[i + 6 + c] = t; t = nn[i + 3 + c]; nn[i + 3 + c] = nn[i + 6 + c]; nn[i + 6 + c] = t; } for (let i = 0; i < nn.length; i++) nn[i] = -nn[i]; return n; };   // show a surface's back side
export class Highway {
  constructor({ scene, city, quality, audio, hud, rig }) {
    Object.assign(this, { scene, city, quality, audio, hud, rig });
    this.active = false; this.built = false; this.timeScale = 1; this.cars = []; this.opp = [];
  }

  // ---------------------------------------------------------------- world ----
  build() {
    if (this.built) return; this.built = true;
    const M = this.city.mats, T = this.city.T;
    this.group = new THREE.Group(); this.group.visible = false; this.scene.add(this.group);
    // materials (city materials where possible, so night lighting / fog / windows behave the same)
    const roadTex = canvasTex(1024, 1024, (g, w, h) => {
      const span = R_OUT - R_IN, px = x => (x - R_IN) / span * w;
      g.fillStyle = '#2a2a2f'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 90000; i++) { const v = 16 + Math.random() * 50 | 0; g.fillStyle = `rgba(${v},${v},${v + 5},${0.18 + Math.random() * 0.4})`; g.fillRect(Math.random() * w, Math.random() * h, 1.8, 1.8); }
      // resurfaced patches with sealed seams
      for (let i = 0; i < 6; i++) { const x = Math.random() * w, y = Math.random() * h, pw = 50 + Math.random() * 170, ph = 80 + Math.random() * 280; g.fillStyle = Math.random() < 0.6 ? 'rgba(8,8,12,.2)' : 'rgba(90,90,98,.1)'; g.fillRect(x, y, pw, ph); g.strokeStyle = 'rgba(6,6,8,.4)'; g.lineWidth = 2.5; g.strokeRect(x, y, pw, ph); }
      // tar-sealed cracks wandering along the lanes
      g.strokeStyle = 'rgba(5,5,7,.5)'; g.lineWidth = 2.2;
      for (let i = 0; i < 16; i++) { let x = Math.random() * w, y = Math.random() * h; g.beginPath(); g.moveTo(x, y); const dy = (Math.random() < 0.5 ? 1 : -1) * (18 + Math.random() * 26), n = 6 + Math.random() * 10 | 0; for (let k = 0; k < n; k++) { x += (Math.random() - 0.5) * 22; y += dy * (0.5 + Math.random()); g.lineTo(x, y); } g.stroke(); }
      // worn tyre paths and oil drips down the lane centres
      for (const c of LANES) for (const sd of [-0.85, 0.85]) { const a = px(c + sd - 0.55), b2 = px(c + sd + 0.55), gr = g.createLinearGradient(a, 0, b2, 0); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(0,0,0,.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(a, 0, b2 - a, h); }
      for (const c of LANES) for (let i = 0; i < 12; i++) { const x = px(c) + (Math.random() - 0.5) * 24, y = Math.random() * h, r = 5 + Math.random() * 12, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(0,0,0,.32)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
      // rumble strips just inside both edge lines
      for (const xe of [1.5, 15.3]) { const x0 = px(xe - 0.18), x1 = px(xe + 0.18); for (let y = 0; y < h; y += 10) { g.fillStyle = 'rgba(0,0,0,.42)'; g.fillRect(x0, y, x1 - x0, 4); g.fillStyle = 'rgba(120,120,128,.12)'; g.fillRect(x0, y + 4, x1 - x0, 2); } }
      const lw = Math.max(6, 0.16 / span * w);
      const line = (x, col, dash) => { g.fillStyle = col; if (!dash) g.fillRect(px(x) - lw / 2, 0, lw, h); else for (let y = 0; y < h; y += h / 2) g.fillRect(px(x) - lw / 2, y, lw, h / 8); };
      line(1.0, '#e8b630', false); line(15.8, '#ebe8e0', false); for (const x of [4.7, 8.4, 12.1]) line(x, '#efeee8', true);
      // worn paint: aggregate shows through the markings
      for (let i = 0; i < 26000; i++) { const v = 30 + Math.random() * 40 | 0; g.fillStyle = `rgba(${v},${v},${v + 4},${0.15 + Math.random() * 0.3})`; g.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
    });
    // roughness: polished tyre paths and smoother paint catch the low sun
    const roadRough = canvasTex(256, 256, (g, w, h) => {
      const span = R_OUT - R_IN, px = x => (x - R_IN) / span * w;
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      for (const c of LANES) for (const sd of [-0.85, 0.85]) { const a = px(c + sd - 0.5), b2 = px(c + sd + 0.5), gr = g.createLinearGradient(a, 0, b2, 0); gr.addColorStop(0, '#fff'); gr.addColorStop(0.5, '#a8a8a8'); gr.addColorStop(1, '#fff'); g.fillStyle = gr; g.fillRect(a, 0, b2 - a, h); }
      g.fillStyle = '#b4b4b4'; for (const x of [1.0, 15.8]) g.fillRect(px(x) - 2, 0, 4, h); for (const x of [4.7, 8.4, 12.1]) for (let y = 0; y < h; y += h / 2) g.fillRect(px(x) - 2, y, 4, h / 8);
    }, { srgb: false });
    const lineTex = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      const span = R_OUT - R_IN, px = x => (x - R_IN) / span * w, lw = Math.max(4, 0.16 / span * w);
      const line = (x, col, dash) => { g.fillStyle = col; if (!dash) g.fillRect(px(x) - lw / 2, 0, lw, h); else for (let y = 0; y < h; y += h / 2) g.fillRect(px(x) - lw / 2, y, lw, h / 8); };
      line(1.0, '#c89418', false); line(15.8, '#bdbab2', false); for (const x of [4.7, 8.4, 12.1]) line(x, '#c4c3be', true);
    });
    const road = new THREE.MeshStandardMaterial({ map: roadTex, roughnessMap: roadRough, emissiveMap: lineTex, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.42, metalness: 0.08 }); patchRoadMaterial(road, 1.9);
    const arch = new THREE.MeshStandardMaterial({ color: 0xf4f4f8, emissive: 0x8c96c8, emissiveIntensity: 0.4, roughness: 0.35, metalness: 0.1 });
    const cable = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.62, 0.85) });
    const gantryTex = canvasTex(1024, 512, g => {
      const cell = (cx, cy, f) => { g.save(); g.translate(cx * 512, cy * 256); f(); g.restore(); };
      const panel = () => { g.fillStyle = '#0b6a3c'; g.fillRect(0, 0, 512, 256); g.strokeStyle = '#f2f2f2'; g.lineWidth = 7; g.strokeRect(12, 12, 488, 232); };
      const t = (s, x, y, sz, w = 700, al = 'left') => { g.fillStyle = '#f6f6f2'; g.font = `${w} ${sz}px Arial`; g.textAlign = al; g.textBaseline = 'middle'; g.fillText(s, x, y); };
      const tab = (s) => { g.fillStyle = '#f2c014'; g.fillRect(300, 12, 200, 52); g.fillStyle = '#111'; g.font = '800 34px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, 400, 40); };
      cell(0, 0, () => { panel(); tab('EXIT 23'); t('Ocean Dr', 40, 120, 64); t('Solara Beach', 40, 190, 50, 600); t('↗', 430, 170, 100, 900, 'center'); });
      cell(1, 0, () => { panel(); t('DOWNTOWN', 256, 95, 66, 800, 'center'); t('Solara Bay Ctr', 256, 160, 44, 600, 'center'); t('↓    ↓', 256, 215, 44, 900, 'center'); });
      cell(0, 1, () => { panel(); tab('EXIT 24'); t('Harbor', 40, 120, 64); t('District', 40, 190, 54, 600); t('↗', 430, 170, 100, 900, 'center'); });
      cell(1, 1, () => { panel(); g.fillStyle = '#1d4fd8'; g.beginPath(); g.moveTo(60, 50); g.lineTo(160, 50); g.lineTo(170, 120); g.quadraticCurveTo(110, 200, 110, 200); g.quadraticCurveTo(50, 150, 50, 120); g.closePath(); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke(); t('1', 110, 115, 60, 900, 'center'); t('NORTH', 200, 90, 50, 800); t('Palm Heights', 200, 150, 46, 600); t('Hillside  12', 200, 205, 40, 600); });
    }, { repeat: false });
    const gantry = new THREE.MeshStandardMaterial({ map: gantryTex, emissiveMap: gantryTex, emissive: 0xffffff, emissiveIntensity: 0.32, roughness: 0.4 });
    const lobbyTex = canvasTex(1024, 256, (g, w, h) => { // 16 m x 6 m lit lobby behind glass
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#fff3dc'); gr.addColorStop(0.2, '#ffd9a4'); gr.addColorStop(0.68, '#b8885c'); gr.addColorStop(1, '#3e2c20');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(70,45,30,.35)'; g.fillRect(0, h * 0.28, w, h * 0.3);
      for (let x = 18; x < w; x += 40) { g.fillStyle = 'rgba(255,255,255,.95)'; g.fillRect(x, 16, 16, 4); }
      for (let k = 0; k < 5; k++) { const x = Math.random() * (w - 120); g.fillStyle = 'rgba(40,26,18,.8)'; g.fillRect(x, h * 0.66, 110, h * 0.3); g.fillStyle = 'rgba(255,240,210,.5)'; g.fillRect(x, h * 0.66, 110, 3); }
      for (let k = 0; k < 14; k++) { const x = Math.random() * w, ph = h * (0.26 + Math.random() * 0.06); g.fillStyle = 'rgba(25,18,14,.75)'; g.beginPath(); g.roundRect(x, h - ph - 6, 9, ph, 4); g.fill(); g.beginPath(); g.arc(x + 4.5, h - ph - 12, 6, 0, 7); g.fill(); }
      for (let k = 0; k < 6; k++) { const x = Math.random() * w; g.fillStyle = 'rgba(30,60,30,.8)'; g.beginPath(); g.arc(x, h * 0.8, 16, 0, 7); g.fill(); }
      g.fillStyle = '#16181e'; for (let x = 0; x < w; x += 96) g.fillRect(x, 0, 6, h); g.fillRect(0, 0, w, 9); g.fillRect(0, h * 0.62, w, 4);
    });
    const lobby = new THREE.MeshStandardMaterial({ map: lobbyTex, emissiveMap: lobbyTex, emissive: 0xffffff, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.3 });
    const beacon = new THREE.MeshBasicMaterial({ color: 0xff2020 });
    const glassP = new THREE.MeshStandardMaterial({ color: 0x9fe6ee, transparent: true, opacity: 0.32, roughness: 0.04, metalness: 0.9, side: THREE.DoubleSide, depthWrite: false });
    const lettersTex = canvasTex(1024, 512, (g, w, h) => { // white rooftop name letters (4 rows)
      g.clearRect(0, 0, w, h);
      ['SOLARA', 'BAYSIDE', 'OCEAN ONE', 'MARINA'].forEach((t, i) => { g.fillStyle = '#fff'; g.font = '800 104px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; const m = g.measureText(t).width, k = Math.min(1, 960 / m); g.save(); g.translate(w / 2, i * 128 + 66); g.scale(k, 1); g.fillText(t, 0, 0); g.restore(); });
    }, { repeat: false });
    const letters = new THREE.MeshStandardMaterial({ map: lettersTex, emissiveMap: lettersTex, emissive: 0xfff4e8, emissiveIntensity: 0.3, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5 });
    // sidewalk pavers: 0.75 m slabs in two warm tones with dark joints, a darker banding course every 6 m
    const paveTex = canvasTex(1024, 1024, (g, w, h) => {
      const n = 8, sz = w / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const t = (i + j) % 2 ? 0 : 1, v = 200 + (Math.random() * 16 - 8) - t * 14; g.fillStyle = `rgb(${v},${v - 8},${v - 16})`; g.fillRect(i * sz, j * sz, sz, sz); }
      for (let i = 0; i < 14000; i++) { const v = Math.random() * 255 | 0; g.fillStyle = `rgba(${v},${v},${v},.05)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      for (let i = 0; i < 18; i++) { const x = Math.random() * w, y = Math.random() * h, r = 10 + Math.random() * 40, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(60,50,45,.12)'); gr.addColorStop(1, 'rgba(60,50,45,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
      g.fillStyle = 'rgba(120,96,84,.35)'; g.fillRect(0, 0, w, sz * 0.5);
      g.fillStyle = 'rgba(48,40,38,.7)'; for (let i = 0; i <= n; i++) { g.fillRect(i * sz - 2, 0, 4, h); g.fillRect(0, i * sz - 2, w, 4); } g.fillRect(0, sz * 0.5 - 2, w, 4);
    });
    const pave = new THREE.MeshStandardMaterial({ map: paveTex, roughness: 0.8, vertexColors: true });
    // clipped hedges / flowering shrubs: a leafy greyscale texture tinted per bush by vertex colour
    const leafTex = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = '#b0b0b0'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) { const v = 110 + Math.random() * 145 | 0, x = Math.random() * w, y = Math.random() * h; g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.ellipse(x, y, 2 + Math.random() * 4, 1.2 + Math.random() * 2, Math.random() * 3, 0, 7); g.fill(); }
    });
    const hedge = new THREE.MeshStandardMaterial({ map: leafTex, roughness: 0.92, vertexColors: true });
    const verge = M.grass;
    const glowM = (c) => new THREE.MeshBasicMaterial({ map: T.glow, color: c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const pool = glowM(0xffe6c8), streak = glowM(0xffd9a8);
    this.mats = { road, pave, hedge, verge, glassP, letters, arch, cable, gantry, streak, lobby, beacon, trim: M.trim, metal: M.metal, neon: M.neon, nsign: M.nsign, ads: M.ads, roof: M.roof, walk: M.walk, asphalt: M.asphalt, lampHead: M.lampHead, pool, water: M.water, palmTrunk: M.palmTrunk, palmLeaf: M.palmLeaf, palmTrunkLo: M.palmTrunk, palmLeafLo: M.palmLeaf, ...Object.fromEntries(Object.entries(M.facades).map(([k, m]) => ['f_' + k, m])) };
    this.palmGeo = palmGeometry(); this.palmGeoLo = palmGeometry(true);   // full palms near the road, light ones in the distance
    M.palmTrunk.color.set(0x8a7f72);
    if (!M.palmLeaf.map) { M.palmLeaf.map = frondTex(); M.palmLeaf.alphaTest = 0.45; M.palmLeaf.color.set(0xffffff); M.palmLeaf.needsUpdate = true; }
    // variants
    this.variants = {};
    for (const k of new Set(SEQ)) this.variants[k] = this.buildVariant(k);
    // chunk slots: one mesh per material, geometry swapped on recycle
    this.slots = [];
    for (let i = 0; i < NCH; i++) {
      const g = new THREE.Group(), meshes = {};
      for (const k of Object.keys(this.mats)) { const m = new THREE.Mesh(new THREE.BufferGeometry(), this.mats[k]); m.visible = false; m.receiveShadow = k === 'road' || k === 'walk'; meshes[k] = m; g.add(m); }
      this.group.add(g); this.slots.push({ g, meshes, idx: -999 });
    }
    // ferris wheel + skyline backdrop
    this.wheel = ferrisWheel(); this.wheel.visible = false; this.group.add(this.wheel);
    this.train = trainMesh(); this.train.visible = false; this.train.userData.x = -200; this.group.add(this.train);
    this.skyline = [];
    for (const [d, far, seed] of [[430, 0, 3], [820, 1, 9]]) for (const s of [-1, 1]) {
      const tex = skylineTex(seed + (s > 0 ? 50 : 0), far), dtex = skylineTex(seed + (s > 0 ? 50 : 0), far, true); tex.repeat.set(4, 1); dtex.repeat.set(4, 1);
      const mat = new THREE.MeshBasicMaterial({ map: dtex, alphaTest: 0.5, fog: false, side: THREE.DoubleSide }); mat.userData = { tex, dtex };
      const h = far ? 330 : 240, pl = new THREE.Mesh(new THREE.PlaneGeometry(4800, h), mat);
      pl.rotation.y = s * -Math.PI / 2; pl.position.set(HX + s * d, h / 2 - 8, 0); pl.userData = { tex, dtex, period: 1200 }; pl.frustumCulled = false;
      this.group.add(pl); this.skyline.push(pl);
    }
    // traffic rendering (instanced per type and material slot)
    const tm = {
      paint: new THREE.MeshPhysicalMaterial({ roughness: 0.3, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06, vertexColors: true }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0x172230, roughness: 0.04, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2.4 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x111113, roughness: 0.7, metalness: 0.1 }),
      gloss: new THREE.MeshPhysicalMaterial({ color: 0x060608, roughness: 0.14, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }),
      plate: new THREE.MeshStandardMaterial({ map: trafficDecals().map, emissive: 0xffffff, emissiveMap: trafficDecals().emissiveMap, emissiveIntensity: 1, roughness: 0.45 }),
      beacon: new THREE.MeshBasicMaterial({ vertexColors: true }),
      tail: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      head: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      trim: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.4, metalness: 0.7 })
    };
    // glass picks up the sky: sloped and grazing glass reflects the horizon colour (the fog colour, so it follows the
    // time of day), upright glass at a steep view stays dark like tinted windows
    tm.glass.onBeforeCompile = sh => {
      fogShader(sh); tm.glass.userData.fogPatched = true;
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        #ifdef USE_FOG
        { vec3 gV = normalize(vViewPosition), gR = inverseTransformDirection(reflect(-gV, normal), viewMatrix);
          float gUp = smoothstep(-0.08, 0.5, gR.y), gF = 0.2 + 0.8 * pow(1.0 - max(dot(normal, gV), 0.0), 3.0);
          outgoingLight += fogColor * gUp * gF * 0.85 + fogColor * 0.04; }
        #endif
        #include <opaque_fragment>`);
    };
    tm.glass.customProgramCacheKey = () => 'sunfog|tglass-sky';
    this.tmats = tm; this.cap = 64; this.tmesh = {};
    for (const t of Object.keys(TRAFFIC_TYPES)) for (const lod of ['hi', 'lo']) {   // full detail near the player, the same design at low resolution further away
      const g = trafficGeos(t, lod), set = {}; if (!g) continue;
      for (const k of Object.keys(g)) {
        if (!g[k].attributes.position || !g[k].attributes.position.count || !tm[k]) continue;
        if (k === 'paint' && !g[k].attributes.color) g[k].setAttribute('color', new THREE.BufferAttribute(new Float32Array(g[k].attributes.position.count * 3).fill(1), 3));
        const im = new THREE.InstancedMesh(g[k], tm[k], this.cap); im.count = 0; im.frustumCulled = false;
        im.castShadow = this.quality === 'high' && k === 'paint';
        if (k === 'paint' || k === 'tail' || k === 'head') im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3);
        this.group.add(im); set[k] = im;
      }
      this.tmesh[lod === 'hi' ? t : t + '|lo'] = set;
    }
    // distant traffic (beyond ~180 m, a few pixels wide): one simple shape per body style, sized and painted per car
    this.far = {}; const farM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.35 });
    for (const st of ['car', 'tall', 'bus']) { const im = new THREE.InstancedMesh(farCarGeo(st), farM, FAR_CAP); im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(FAR_CAP * 3), 3); im.count = 0; im.visible = false; im.frustumCulled = false; this.group.add(im); this.far[st] = im; }
    const flareGeo = new THREE.PlaneGeometry(1, 1), fm = c => new THREE.MeshBasicMaterial({ map: T.glow, color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    this.headFlare = new THREE.InstancedMesh(flareGeo, fm(new THREE.Color(1.9, 1.6, 1.05)), 160); this.headFlare.frustumCulled = false; this.headFlare.count = 0;
    this.tailFlare = new THREE.InstancedMesh(flareGeo, fm(new THREE.Color(1.5, 0.06, 0.08)), 160); this.tailFlare.frustumCulled = false; this.tailFlare.count = 0;
    this.blink = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.12, 0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.0, 0.06) }), 64); this.blink.frustumCulled = false; this.blink.count = 0;
    this.group.add(this.headFlare, this.tailFlare, this.blink);
    // after dark every car throws its headlights onto the road ahead and a soft red glow from its tail lights behind
    const poolM = (map, c) => new THREE.MeshBasicMaterial({ map, color: c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
    const flatG = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).rotateY(Math.PI);   // texture top (v = 1) points along +z
    this.headPool = new THREE.InstancedMesh(flatG, poolM(beamTex(), new THREE.Color(1, 0.9, 0.76)), 128);
    this.tailPool = new THREE.InstancedMesh(flatG, poolM(T.glow, new THREE.Color(1, 1, 1)), 128); this.tailPool.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(128 * 3), 3);
    for (const m of [this.headPool, this.tailPool]) { m.frustumCulled = false; m.count = 0; m.renderOrder = 1; this.group.add(m); }
    // soft contact shadow under every car (grounds the traffic at any distance, also beyond the sun's shadow map)
    this.shadowBlob = new THREE.InstancedMesh(flatG, new THREE.MeshBasicMaterial({ map: blobTex(), color: 0x000000, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 192);
    this.shadowBlob.frustumCulled = false; this.shadowBlob.count = 0; this.group.add(this.shadowBlob);
    // real street-light pools: a few point lights hop between the median lamps nearest the player (night only)
    this.lamps = [];
    for (let i = 0, n = this.quality === 'high' ? 4 : this.quality === 'medium' ? 3 : 0; i < n; i++) { const L = new THREE.PointLight(0xffd9ae, 0, 36, 1.5); L.visible = false; this.group.add(L); this.lamps.push(L); }
    patchFogTree(this.group);
    // render layers: small detail is drawn by the main camera only; solid surfaces are also seen by the car's reflection probe,
    // but the planar road reflection keeps to the lights, signs and facades that actually show in it
    const L1 = ['palmLeaf', 'palmTrunk', 'palmLeafLo', 'palmTrunkLo', 'hedge', 'verge', 'pool', 'streak'], L2 = ['trim', 'metal', 'glassP', 'road', 'pave', 'walk', 'asphalt', 'roof', 'water'];
    for (const sl of this.slots) for (const [k, m] of Object.entries(sl.meshes)) { if (L1.includes(k)) m.layers.set(LAYER_DETAIL); else if (L2.includes(k)) m.layers.set(LAYER_NOREFL); }
    for (const [t, set] of Object.entries(this.tmesh)) for (const [k, m] of Object.entries(set)) if (k !== 'tail' && k !== 'head' && k !== 'beacon') m.layers.set(t.includes('|lo') ? LAYER_DETAIL : LAYER_NOREFL);
    for (const m of [this.headPool, this.tailPool, this.shadowBlob, ...Object.values(this.far)]) m.layers.set(LAYER_DETAIL);
    // walls: median and outer barriers on both carriageways (static colliders, low so the camera ignores them)
    addBox(HX - R_IN, -400, HX + R_IN, ZMAX, 0.9);
    addBox(HX - WALL - 0.6, -400, HX - R_OUT, ZMAX, 1.1); addBox(HX + R_OUT, -400, HX + WALL + 0.6, ZMAX, 1.1);
    addBox(HX - WALL - 0.6, -420, HX + WALL + 0.6, -400, 3); // closed end behind the start
  }

  buildVariant(kind) {
    const B = {}, b = k => B[k] || (B[k] = new GeoBuf());
    const R = makeRng(kind.charCodeAt(0) * 977 + (kind.charCodeAt(1) || 7) * 131);
    const water = kind[0] === 'w' || kind === 'a', park = kind === 'p', white = C('#ffffff');
    // road surface (both carriageways)
    for (const s of [-1, 1]) {
      const xa = s < 0 ? -R_OUT : R_IN, xb = s < 0 ? -R_IN : R_OUT;
      b('road').quad([xa, 0, CL], [xb, 0, CL], [xb, 0, 0], [xa, 0, 0], [0, 1, 0], s < 0 ? [1, CL / 24, 0, 0] : [0, CL / 24, 1, 0], white);
      // raised reflective studs (cat's eyes): amber by the median line, white between the lanes
      for (let z = 7.5; z < CL; z += 12) for (const [d, col] of [[1.0, '#ffb43c'], [4.7, '#f4f2ec'], [8.4, '#f4f2ec'], [12.1, '#f4f2ec']]) {
        b('trim').box(s * d - 0.06, z - 0.06, s * d + 0.06, z + 0.06, 0, 0.022, C('#d8d6d0'), 1, 1, 0, b('trim'));
        b('neon').addGeo(xf(new THREE.BoxGeometry(0.1, 0.014, 0.02), s * d, 0.02, z - 0.065), C(col).multiplyScalar(0.6));
      }
      // expansion joint across the carriageway (steel plates + black rubber seals)
      { const zj = CL * 0.82, x0 = Math.min(xa, xb), x1 = Math.max(xa, xb); b('metal').flat(x0, zj - 0.09, x1, zj + 0.09, 0.012, C('#6c7078'), 1); for (const dz of [-0.11, 0.11]) b('trim').flat(x0, zj + dz - 0.02, x1, zj + dz + 0.02, 0.013, C('#121316'), 1); for (let x = x0 + 0.4; x < x1; x += 0.8) b('metal').flat(x - 0.02, zj - 0.09, x + 0.02, zj + 0.09, 0.014, C('#8a8e96'), 1); }
      // storm-drain grates along the kerb
      for (let z = 6; z < CL; z += 18) { const x = s * (R_OUT - 0.34), x0 = x - 0.26, x1 = x + 0.26; b('trim').flat(x0, z - 0.48, x1, z + 0.48, 0.011, C('#16171a'), 1); for (let k = -3; k <= 3; k++) b('metal').flat(x0 + 0.03, z + k * 0.13 - 0.025, x1 - 0.03, z + k * 0.13 + 0.025, 0.013, C('#5c6068'), 1); }
      // manhole cover in a wheel path
      { const x = s * (LANES[R.int(0, 3)] + R.pick([-0.85, 0.85])), z = R.range(10, CL - 10); b('metal').addGeo(xf(new THREE.CircleGeometry(0.4, 16), x, 0.011, z, -Math.PI / 2), C('#55585f')); b('trim').addGeo(xf(new THREE.CircleGeometry(0.34, 16), x, 0.013, z, -Math.PI / 2), C('#2c2d31')); for (let k = -2; k <= 2; k++) b('metal').flat(x - 0.26, z + k * 0.1 - 0.015, x + 0.26, z + k * 0.1 + 0.015, 0.015, C('#6a6d74'), 1); }
      // painted lane arrows before the sign gantries
      if (kind[0] === 'g') for (const ln of LANES) { const x = s * ln, z = CL / 2 - 26, dir = s < 0 ? 1 : -1, pc = C('#e9e7e0').multiplyScalar(0.85);
        b('trim').flat(x - 0.075, z - 1.6, x + 0.075, z + 1.6, 0.012, pc, 1);
        const sh = new THREE.Shape(); sh.moveTo(-0.45, 0); sh.lineTo(0.45, 0); sh.lineTo(0, 1.25); sh.closePath();
        const hg = new THREE.ShapeGeometry(sh); hg.rotateX(-Math.PI / 2); if (dir > 0) hg.rotateY(Math.PI); hg.translate(x, 0.012, z + dir * 1.6); b('trim').addGeo(hg, pc); }
    }
    // jersey barriers: median + outer walls, with reflector studs
    const sh = new THREE.Shape([[-0.32, 0], [0.32, 0], [0.32, 0.08], [0.13, 0.32], [0.09, 0.86], [-0.09, 0.86], [-0.13, 0.32], [-0.32, 0.08]].map(([x, y]) => new THREE.Vector2(x, y)));
    const jersey = new THREE.ExtrudeGeometry(sh, { depth: CL, bevelEnabled: false, steps: 1 });
    for (const x of [0, -(R_OUT + 0.3), R_OUT + 0.3]) b('trim').addGeo(jersey.clone().translate(x, 0, 0), C(x ? '#b4b0a8' : '#dcd9d2'));
    for (let z = 4; z < CL; z += 12) for (const x of [-0.16, 0.16, -(R_OUT + 0.15), R_OUT + 0.15]) b('neon').addGeo(xf(new THREE.BoxGeometry(0.04, 0.07, 0.16), x, 0.62, z), C(x === -0.16 || x === R_OUT + 0.15 ? '#ffb43c' : '#ff3040').multiplyScalar(0.55));
    // median lights every 48 m: tall pole, two arms, warm heads, light pools
    for (let z = 24; z < CL; z += 48) {
      b('metal').addGeo(xf(new THREE.CylinderGeometry(0.13, 0.2, 11, 8), 0, 6.3, z), C('#8a8c94'));
      for (const s of [-1, 1]) {
        b('metal').addGeo(xf(new THREE.CylinderGeometry(0.07, 0.09, 4.2, 6), s * 2.0, 11.4, z, 0, 0, s * -1.35), C('#8a8c94'));
        b('lampHead').addGeo(xf(new THREE.BoxGeometry(1.3, 0.22, 0.55), s * 4.0, 11.6, z), white);
        b('pool').addGeo(xf(new THREE.PlaneGeometry(12, 12), s * 5.5, 0.04, z, -Math.PI / 2), white);
        b('streak').addGeo(xf(new THREE.PlaneGeometry(1.6, 30), s * 4.0, 0.05, z - 9, -Math.PI / 2), white);
      }
    }
    if (water) {
      // bridge deck, piers, railings, water
      b('trim').box(-WALL - 0.4, 0, WALL + 0.4, CL, -1.6, -0.01, C('#8e8a84'), 1, 1);
      for (let z = 24; z < CL; z += 48) for (const x of [-11, 11]) b('trim').box(x - 1.4, z - 2, x + 1.4, z + 2, -40, -1.6, C('#7a7670'), 1, 1);
      for (const s of [-1, 1]) { b('metal').box(s * (WALL + 0.1) - 0.05, 0, s * (WALL + 0.1) + 0.05, CL, 0.95, 1.05, C('#c8ccd4'), 1, 1); for (let z = 0; z < CL; z += 3) b('metal').box(s * (WALL + 0.1) - 0.04, z, s * (WALL + 0.1) + 0.04, z + 0.08, 0.86, 1.0, C('#c8ccd4'), 1, 1); }
      for (const s of [-1, 1]) b('water').flat(s < 0 ? -900 : WALL + 0.4, 0, s < 0 ? -WALL - 0.4 : 900, CL, -6, white, 40);
      b('water').flat(-WALL - 0.4, 0, WALL + 0.4, CL, -6, white, 40);
      if (kind === 'w1') b('trim').box(-400, -0.6, 400, 0, -6, 0.05, C('#4a4650'), 1, 1);
      if (kind === 'w2') b('trim').box(-400, CL, 400, CL + 0.6, -6, 0.05, C('#4a4650'), 1, 1);
      // a lit promenade + low towers on the far shores
      for (const s of [-1, 1]) for (let z = 6; z < CL; z += 9) b('neon').addGeo(xf(new THREE.BoxGeometry(0.4, 0.4, 0.4), s * 240, -4.5, z), C(R.pick(['#ff4fa3', '#45e8ff', '#ffcf3f'])).multiplyScalar(0.8));
      if (kind === 'a') {
        // white tied arch over the median with a harp of cables down to both deck edges
        const pts = []; for (let i = 0; i <= 40; i++) { const z = 2 + (CL - 4) * i / 40, u = (z - CL / 2) / (CL / 2 - 2); pts.push(new THREE.Vector3(0, 1.0 + 50 * (1 - u * u), z)); }
        b('arch').addGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 1.1, 10), white);
        for (const s of [-1, 1]) b('arch').addGeo(xf(new THREE.CylinderGeometry(1.6, 2.4, 3, 10), 0, 1.5, s < 0 ? 3 : CL - 3), white);
        for (let z = 10; z < CL - 8; z += 5) { const u = (z - CL / 2) / (CL / 2 - 2), y = 1.0 + 50 * (1 - u * u); for (const s of [-1, 1]) beam(b('cable'), 0, y - 0.8, z, s * (WALL + 0.1), 1.0, z, 0.09); }
        for (const s of [-1, 1]) for (let z = 4; z < CL; z += 6) b('neon').addGeo(xf(new THREE.BoxGeometry(0.25, 0.12, 0.25), s * 0.7, 0.9, z), C('#7f9bff').multiplyScalar(0.9));
      }
      return this.finishVariant(B);
    }
    // ---- city side strips: planted verge with palms + hedges, paver sidewalk, street furniture, frontage ----
    const V0 = WALL + 1.2, V1 = 23.2, P1 = 31;     // verge 19.0–23.2, sidewalk 23.2–31 (front row faces at 31)
    for (const s of [-1, 1]) {
      const X = (a, c) => [Math.min(s * a, s * c), Math.max(s * a, s * c)];
      { const [a, c] = X(WALL + 0.3, V0); b('trim').box(a, 0, c, CL, 0.0, 0.2, C('#d8d4cc'), 1, 1, 0, b('trim')); }   // kerb
      { const [a, c] = X(V0, V1); b('verge').flat(a, 0, c, CL, 0.16, white, 3); }
      { const [a, c] = X(V1 - 0.18, V1); b('trim').box(a, 0, c, CL, 0.0, 0.26, C('#cfcac2'), 1, 1, 0, b('trim')); }    // low verge edging
      { const [a, c] = X(V1, P1); b('pave').flat(a, 0, c, CL, 0.15, white, 6); }
      b('asphalt').flat(s < 0 ? -400 : 31, 0, s < 0 ? -31 : 400, CL, 0.05, white, 16);
      // palms down the verge and a second staggered row in square planters on the sidewalk
      const inner = []; for (let z = 3 + R() * 4; z < CL; z += R.range(9, 12.5)) { const x = s * R.range(21.4, 22.2); inner.push(z); b('palm').p.push({ x, z, ry: R() * 6.28, s: R.range(1.05, 1.45) }); }
      for (let z = 8 + R() * 6; z < CL; z += R.range(15, 22)) if (!(kind[0] === 't' && Math.abs(z - CL / 2) < 8)) {
        const x = s * R.range(27.6, 28.6); b('palm').p.push({ x, z, ry: R() * 6.28, s: R.range(1.2, 1.7) });
        const tr = b('trim'), rc = C('#d9d3ca'); tr.box(x - 0.95, z - 0.95, x + 0.95, z - 0.8, 0, 0.45, rc, 1, 1, 0, tr); tr.box(x - 0.95, z + 0.8, x + 0.95, z + 0.95, 0, 0.45, rc, 1, 1, 0, tr); tr.box(x - 0.95, z - 0.8, x - 0.8, z + 0.8, 0, 0.45, rc, 1, 1, 0, tr); tr.box(x + 0.8, z - 0.8, x + 0.95, z + 0.8, 0, 0.45, rc, 1, 1, 0, tr);
        tr.box(x - 0.8, z - 0.8, x + 0.8, z + 0.8, 0, 0.36, C('#3a2c22'), 1, 1, 0, tr, false);
      }
      // clipped hedges between the verge palms, some flowering (magenta / coral / white)
      const hc = [C('#6fb04e'), C('#7cbc58'), C('#5fa046')], fc = [C('#d6318a'), C('#e0507a'), C('#f2f0ea'), C('#ff7a4a')];
      for (let z = 1 + R() * 3; z < CL - 2;) {
        const len = R.range(4, 9), z1 = Math.min(CL - 0.5, z + len); if (inner.some(pz => pz > z - 1.2 && pz < z1 + 1.2)) { z += 2.5; continue; }
        const cx = s * R.range(19.9, 20.3), hw = R.range(0.45, 0.6), hh = R.range(0.8, 1.1), L = z1 - z;
        const g = new THREE.CapsuleGeometry(hw, Math.max(0.1, L - hw * 2), 3, 8); g.rotateX(Math.PI / 2); g.scale(1, hh / (hw * 2) * 1.6, 1);
        b('hedge').addGeo(xf(g, cx, 0.16 + hh * 0.42, (z + z1) / 2), R.pick(hc), 1.2);
        if (R() < 0.45) { const col = R.pick(fc); for (let k = 0; k < Math.floor(L * 1.6); k++) b('hedge').addGeo(xf(new THREE.IcosahedronGeometry(R.range(0.16, 0.3), 0), cx + R.range(-hw, hw) * 0.6, 0.16 + hh * 1.05 + R.range(-0.08, 0.1), R.range(z + 0.3, z1 - 0.3)), col, 1); }
        z = z1 + R.range(1.6, 3.5);
      }
      // pedestrian lamps, benches with bins, and a bus shelter on some blocks
      for (let z = 12; z < CL; z += 24) {
        const x = s * 23.8, mc = C('#24262b');
        b('metal').addGeo(xf(new THREE.CylinderGeometry(0.06, 0.08, 4.3, 6), x, 2.3, z), mc);
        b('metal').addGeo(xf(new THREE.CylinderGeometry(0.16, 0.12, 0.12, 8), x, 4.5, z), mc);
        b('lampHead').addGeo(xf(new THREE.CylinderGeometry(0.15, 0.15, 0.42, 8), x, 4.22, z), white);
      }
      for (let z = 30 + R() * 10; z < CL - 6; z += R.range(34, 50)) {
        const x = s * 24.6, wc = C('#8a6446'), mc = C('#2a2c31');
        b('trim').box(x - 0.24, z - 0.95, x + 0.24, z + 0.95, 0.42, 0.5, wc, 1, 1, 0, b('trim'));
        const bx = x + s * 0.26; b('trim').box(Math.min(bx, bx + s * 0.06), z - 0.95, Math.max(bx, bx + s * 0.06), z + 0.95, 0.55, 0.95, wc, 1, 1, 0, b('trim'));
        for (const dz of [-0.75, 0.75]) b('metal').box(x - 0.2, z + dz - 0.04, x + 0.2, z + dz + 0.04, 0.15, 0.42, mc, 1, 1);
        b('metal').addGeo(xf(new THREE.CylinderGeometry(0.26, 0.24, 0.9, 10), x, 0.6, z + 1.6), C('#1f3b2c'));
      }
      if (kind === 'c1' || kind === 'c4' || kind === 'g2') {
        const z = CL * 0.36, x = s * 25.2, mc = C('#30333a'), wc = C('#f2f2f0');
        b('trim').box(x - 0.95, z - 2.2, x + 0.95, z + 2.2, 2.6, 2.72, wc, 1, 1, 0, b('trim'));
        for (const dz of [-2.05, 2.05]) for (const dx of [-0.8, 0.8]) b('metal').box(x + dx - 0.04, z + dz - 0.04, x + dx + 0.04, z + dz + 0.04, 0.15, 2.6, mc, 1, 1);
        const gx = x + s * 0.82; b('glassP').box(Math.min(gx, gx + s * 0.04), z - 2.05, Math.max(gx, gx + s * 0.04), z + 2.05, 0.3, 2.55, white, 1, 1);
        for (const dz of [-2.05, 2.05]) b('glassP').box(x - 0.8, z + dz - 0.02, x + 0.8, z + dz + 0.02, 0.3, 2.55, white, 1, 1);
        b('trim').box(Math.min(x + s * 0.3, x + s * 0.7), z - 1.4, Math.max(x + s * 0.3, x + s * 0.7), z + 1.4, 0.44, 0.5, C('#9aa0a8'), 1, 1, 0, b('trim'));
        b('lobby').box(Math.min(gx + s * 0.05, gx + s * 0.1), z - 1.95, Math.max(gx + s * 0.05, gx + s * 0.1), z - 0.6, 0.5, 2.3, white, 1.4, 1.8, R());   // lit ad panel
      }
      // fire hydrants, steel bollards at the verge edge, street-name signs on the lamp posts
      for (let z = 20 + R() * 8; z < CL - 4; z += R.range(38, 52)) { const x = s * 24.1, hc = C(R.pick(['#c8202a', '#e2b21c'])), cap = C('#d8d8d4');
        b('metal').addGeo(xf(new THREE.CylinderGeometry(0.12, 0.14, 0.55, 10), x, 0.42, z), hc); b('metal').addGeo(xf(new THREE.SphereGeometry(0.13, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), x, 0.7, z), cap);
        for (const d of [-1, 1]) b('metal').addGeo(xf(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 8), x, 0.5, z + d * 0.14, Math.PI / 2), hc);
        b('metal').addGeo(xf(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 10), x, 0.17, z), hc); }
      for (let z = 2; z < CL; z += 3.2) { if (Math.abs(((z - 12) % 24 + 24) % 24) < 1.6) continue; b('metal').addGeo(xf(new THREE.CylinderGeometry(0.065, 0.075, 0.85, 6), s * 23.48, 0.57, z), C('#b8bcc4')); b('trim').addGeo(xf(new THREE.CylinderGeometry(0.068, 0.068, 0.05, 6), s * 23.48, 0.84, z), C('#2a2b30')); }
      for (let z = 12; z < CL; z += 48) { const x = s * 23.8; b('trim').addGeo(xf(new THREE.BoxGeometry(0.04, 0.22, 0.92), x + s * 0.02, 3.15, z + 0.5), C('#eef2ee')); b('trim').addGeo(xf(new THREE.BoxGeometry(0.048, 0.18, 0.86), x + s * 0.02, 3.15, z + 0.5), C('#1d6b3a')); }
      // pavement café: round tables, chairs and parasols in front of the shops
      if (kind[0] === 'c' || kind === 'g2') for (let z = 18 + R() * 10; z < CL - 10; z += R.range(26, 40)) {
        const pc = C(R.pick(['#f4f1ea', '#c8323c', '#1f8a8a', '#f2b632', '#2a3a6a'])), mc = C('#2b2d32');
        for (const dz of [-1.6, 1.6]) { const x = s * R.range(29.4, 30.1), zz = z + dz;
          b('metal').addGeo(xf(new THREE.CylinderGeometry(0.035, 0.035, 2.3, 6), x, 1.3, zz), mc);
          b('trim').addGeo(xf(new THREE.ConeGeometry(1.25, 0.42, 10, 1, true), x, 2.45, zz), pc); b('trim').addGeo(flipGeo(xf(new THREE.ConeGeometry(1.25, 0.42, 10, 1, true), x, 2.445, zz)), pc.clone().multiplyScalar(0.62));
          b('metal').addGeo(xf(new THREE.CylinderGeometry(0.38, 0.38, 0.04, 12), x, 0.9, zz), C('#d8d8d4')); b('metal').addGeo(xf(new THREE.CylinderGeometry(0.03, 0.05, 0.75, 6), x, 0.53, zz), mc);
          for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + 0.5, cx = x + Math.cos(a) * 0.68, cz = zz + Math.sin(a) * 0.68; b('trim').addGeo(xf(new THREE.BoxGeometry(0.4, 0.05, 0.4), cx, 0.6, cz, 0, -a), C('#8a6446')); b('trim').addGeo(xf(new THREE.BoxGeometry(0.05, 0.42, 0.4), cx + Math.cos(a) * 0.2, 0.82, cz + Math.sin(a) * 0.2, 0, -a), C('#8a6446')); b('metal').addGeo(xf(new THREE.CylinderGeometry(0.02, 0.02, 0.58, 4), cx, 0.3, cz), mc); }
        }
      }
    }
    // overhead sign gantry spanning both carriageways
    if (kind[0] === 'g') {
      const z = CL / 2, mt = b('metal'), gc = C('#9a9ea8');
      for (const x of [-(WALL + 0.9), WALL + 0.9]) mt.box(x - 0.3, z - 0.3, x + 0.3, z + 0.3, 0, 8.2, gc, 1, 1);
      mt.box(-0.25, z - 0.25, 0.25, z + 0.25, 0.86, 8.2, gc, 1, 1);
      for (const y of [7.0, 8.0]) for (const dz of [-0.45, 0.45]) mt.box(-(WALL + 1.2), z + dz - 0.1, WALL + 1.2, z + dz + 0.1, y, y + 0.2, gc, 1, 1);
      const cells = [[0, 0], [1, 0], [0, 1], [1, 1]], first = R.int(0, 3);
      [-14.2, -7.6].forEach((cx, i) => { const [ux, uy] = cells[(first + i) % 4]; signPanel(b('gantry'), cx, 8.9, z - 0.7, 6.2, 3.1, Math.PI, ux, uy); mt.box(cx - 3.1, z - 0.62, cx + 3.1, z - 0.5, 7.35, 10.45, C('#5a5e66'), 1, 1); });
      [7.6, 14.2].forEach((cx, i) => { const [ux, uy] = cells[(first + 2 + i) % 4]; signPanel(b('gantry'), cx, 8.9, z + 0.7, 6.2, 3.1, 0, ux, uy); mt.box(cx - 3.1, z + 0.5, cx + 3.1, z + 0.62, 7.35, 10.45, C('#5a5e66'), 1, 1); });
      for (const x of [-12, -4, 4, 12]) b('lampHead').addGeo(xf(new THREE.BoxGeometry(0.5, 0.15, 0.3), x, 7.0, z + (x < 0 ? -1.2 : 1.2)), white);
    }
    // ---- buildings ----
    const tints = { hwglass: ['#ffffff', '#e8ecff', '#f2e8ff', '#e2f2ff', '#ffeef4', '#d8dcff'], condo: ['#ffffff', '#eef6ff', '#f4f0ff', '#e6f4f2'], glass: ['#b9c9ff', '#a8b6f2', '#c4d6ff', '#cfc2ff', '#bfe4f4', '#ffffff', '#9fb0e6'], office: ['#ffffff', '#eef0f2', '#d6dbe2', '#cdd5ec', '#e4e0da'], deco: ['#ffc7d9', '#bff0e3', '#fff0a8', '#d8c8ff', '#ffd2b0', '#c8ecff'], resi: ['#f3e1cf', '#e8d6c4', '#dfe7ee', '#f0d9d2'] };
    const trimC = ['#d8d2cc', '#b9b3ae', '#9da3ab', '#e8e2dc'];
    const neonCols = ['#ff4fa3', '#45e8ff', '#b26bff', '#59ffd2', '#ffcf3f'];
    const bld = (s, near, z0, z1, xin, depth, h, kind) => {
      if (kind === 'round') return round(s, near, z0, z1, xin, depth, h);
      const diag = kind === 'diag'; if (diag || kind === 'glass') kind = 'hwglass';
      const condo = kind === 'condo';
      const mat = this.mats['f_' + kind], tw = mat.userData.tw, th = mat.userData.th, tint = C(R.pick(tints[kind]));
      let x0 = s < 0 ? -(xin + depth) : xin, x1 = s < 0 ? -xin : xin + depth, face = s < 0 ? x1 : x0; // face = road-facing wall x
      let y = 0.12, pod = false;
      const shop = near && kind !== 'hwglass' && R() < 0.7;
      if (near && !shop && R() < 0.85) { b('lobby').box(x0, z0, x1, z1, y, y + 6.0, white, 16, 6.0, R()); b('trim').box(x0 - 0.3, z0 - 0.3, x1 + 0.3, z1 + 0.3, y + 6.0, y + 6.5, C(R.pick(trimC)), 1, 1); const zc = (z0 + z1) / 2, cx0 = Math.min(face, face - s * 3.2), cx1 = Math.max(face, face - s * 3.2); b('trim').box(cx0, zc - 4, cx1, zc + 4, y + 4.3, y + 4.6, C('#2a2c32'), 1, 1, 0, b('trim')); for (const dz of [-3, -1, 1, 3]) b('lampHead').box((cx0 + cx1) / 2 - 0.15, zc + dz - 0.15, (cx0 + cx1) / 2 + 0.15, zc + dz + 0.15, y + 4.25, y + 4.3, white, 1, 1); y += 6.5; }
      if (shop) { b('f_shop').box(x0, z0, x1, z1, y, y + 5.6, white, 96, 6, Math.floor(R() * 12) / 12); b('trim').box(x0 - 0.35, z0 - 0.35, x1 + 0.35, z1 + 0.35, y + 5.6, y + 6.1, C(R.pick(trimC)), 1, 1); y += 6.1; }
      // parking podium under the taller towers, like real waterfront condos: open decks with white slab edges, aluminium
      // louvres and strip lights under each deck; the tower steps back above it
      if (near && !shop && h > 48 && kind !== 'deco' && kind !== 'resi' && R() < 0.6) {
        pod = true;
        const n = R.int(2, 4), lh = 3.0, pc = C(R.pick(['#ecebe6', '#dedad2', '#f4f2ee'])), tr = b('trim'), mt = b('metal'), lc = C('#a9b0b8'), out = -s;
        const xa = d => Math.min(face, face + out * d), xb = d => Math.max(face, face + out * d);
        tr.box(x0 + 0.7, z0 + 0.7, x1 - 0.7, z1 - 0.7, y, y + n * lh, C('#1e2026'), 1, 1);   // the dark decks behind the screens
        for (let k = 0; k < n; k++) {
          const yy = y + k * lh;
          tr.box(x0, z0, x1, z1, yy + lh - 0.42, yy + lh, pc, 1, 1, 0, tr);
          for (const fy of [0.75, 1.3, 1.85]) { mt.box(xa(0.18), z0 + 0.4, xb(0.18), z1 - 0.4, yy + fy, yy + fy + 0.1, lc, 1, 1); mt.box(x0 + 0.4, z0 - 0.18, x1 - 0.4, z0, yy + fy, yy + fy + 0.1, lc, 1, 1); }
          b('lampHead').box(Math.min(face - out * 0.95, face - out * 0.75), z0 + 1, Math.max(face - out * 0.95, face - out * 0.75), z1 - 1, yy + lh - 0.5, yy + lh - 0.42, white, 1, 1);
          b('lampHead').box(x0 + 1, z0 + 0.6, x1 - 1, z0 + 0.9, yy + lh - 0.5, yy + lh - 0.42, white, 1, 1);
        }
        for (let zz = z0 + 0.25; zz <= z1 - 0.2; zz += Math.max(5, (z1 - z0 - 0.5) / Math.max(1, Math.round((z1 - z0) / 7)))) tr.box(xa(0.3), zz - 0.25, xb(0.3), zz + 0.25, y, y + n * lh, pc, 1, 1);
        for (let xx = x0 + 0.25; xx <= x1 - 0.2; xx += Math.max(5, (x1 - x0 - 0.5) / Math.max(1, Math.round((x1 - x0) / 7)))) tr.box(xx - 0.25, z0 - 0.3, xx + 0.25, z0, y, y + n * lh, pc, 1, 1);
        b('roof').box(x0, z0, x1, z1, y + n * lh, y + n * lh + 0.01, white, 8, 8, 0, b('roof'), false);
        tr.box(x0, z0, x1, z1, y + n * lh, y + n * lh + 1.1, C('#d8d5ce'), 1, 1);   // parapet with glass rail feel
        y += n * lh;
        const ins = Math.min(3.5, (x1 - x0) * 0.12, (z1 - z0) * 0.12); x0 += ins; x1 -= ins; z0 += ins; z1 -= ins; face = s < 0 ? x1 : x0;
      }
      const set = !diag && !condo && h > 70 && R() < 0.6;
      const h1 = set ? (h - y) * 0.62 : h - y;
      const vo = R(), fh = { hwglass: 3.6, glass: 3.6, office: 3.6, resi: 3.0, deco: 3.5, condo: 3.2 }[kind] || 3.5;
      b('f_' + kind).box(x0, z0, x1, z1, y, y + h1, tint, tw, th, Math.floor(R() * 8) / 8, null, true, vo);
      const fy0 = Math.ceil((y + vo * th) / fh) * fh - vo * th;   // first floor line of the facade texture above y
      if (diag) diagrid(b('trim'), x0, z0, x1, z1, y, y + h1);
      // facade relief on the road-facing side (and a short return on the side faces): balconies, fins, floor bands
      if (xin < 100) {
        const out = -s, tr = b('trim'), xa = d => Math.min(face, face + out * d), xb = d => Math.max(face, face + out * d);
        const slab = (a0, b0, a1, b1, y0, y1, col) => { tr.box(a0, b0, a1, b1, y0, y1, col, 1, 1, 0, tr); tr.quad([a0, y0, b0], [a1, y0, b0], [a1, y0, b1], [a0, y0, b1], [0, -1, 0], [0, 0, 1, 1], col); };
        if (condo) {   // continuous white balcony slabs wrapping every floor, glass balustrades, slim white posts
          const sc = C(R.pick(['#fbfaf7', '#f2f0ec', '#ffffff'])), d = R.range(1.4, 2.1), gp = b('glassP');
          for (let yy = fy0 + (fy0 - y < 1 ? fh : 0); yy < y + h1 - 0.5; yy += fh) {
            slab(x0 - d, z0 - d, x1 + d, z1 + d, yy - 0.16, yy + 0.12, sc);
            gp.box(x0 - d + 0.05, z0 - d + 0.05, x1 + d - 0.05, z1 + d - 0.05, yy + 0.12, yy + 1.08, white, 1, 1);
            tr.box(x0 - d + 0.02, z0 - d + 0.02, x1 + d - 0.02, z1 + d - 0.02, yy + 1.06, yy + 1.12, sc, 1, 1);
          }
          for (const [px, pz] of [[x0 - d + 0.1, z0 - d + 0.1], [x1 + d - 0.1, z0 - d + 0.1], [x0 - d + 0.1, z1 + d - 0.1], [x1 + d - 0.1, z1 + d - 0.1]]) tr.box(px - 0.12, pz - 0.12, px + 0.12, pz + 0.12, y, y + h1, sc, 1, 1);
        } else if (kind === 'resi' || kind === 'deco') {
          const bc = C(kind === 'deco' ? R.pick(['#fff6ee', '#f4ece4']) : R.pick(['#f6f3ee', '#ece6dc', '#e2ddd6'])), rail = C('#d9dde2');
          for (let yy = fy0 + (fy0 - y < 1 ? fh : 0); yy < y + h1 - 1; yy += fh) { slab(xa(1.35), z0 + 0.3, xb(1.35), z1 - 0.3, yy - 0.14, yy + 0.12, bc); tr.box(xa(1.35), z0 + 0.3, xb(1.28), z1 - 0.3, yy + 0.95, yy + 1.02, rail, 1, 1); }
          for (let zz = z0 + 0.3; zz <= z1 - 0.2; zz += Math.max(4, (z1 - z0 - 0.6) / Math.max(1, Math.round((z1 - z0) / 7)))) tr.box(xa(1.35), zz - 0.1, xb(1.35), zz + 0.1, y + 2, y + h1 - 1, bc, 1, 1);
          // the face toward oncoming view (z0): balconies too, wrapping the corner
          for (let yy = fy0 + (fy0 - y < 1 ? fh : 0); yy < y + h1 - 1; yy += fh) { slab(x0 + 0.3, z0 - 1.35, x1 - 0.3, z0, yy - 0.14, yy + 0.12, bc); tr.box(x0 + 0.3, z0 - 1.35, x1 - 0.3, z0 - 1.28, yy + 0.95, yy + 1.02, rail, 1, 1); }
          for (let xx = x0 + 0.3; xx <= x1 - 0.2; xx += Math.max(4, (x1 - x0 - 0.6) / Math.max(1, Math.round((x1 - x0) / 7)))) tr.box(xx - 0.1, z0 - 1.35, xx + 0.1, z0, y + 2, y + h1 - 1, bc, 1, 1);
        } else {
          const gl = kind === 'hwglass', fc = C(gl ? R.pick(['#eef1f4', '#dfe5ea', '#c9d2da']) : R.pick(['#b4b8be', '#d8d4cc', '#8e949c'])), step = gl ? 3 : 4;
          for (let zz = z0 + step / 2; zz < z1; zz += step) tr.box(xa(0.45), zz - 0.11, xb(0.45), zz + 0.11, y, y + h1, fc, 1, 1);
          for (let yy = fy0 + fh * 4; yy < y + h1 - 2; yy += fh * 4) slab(xa(0.3), z0, xb(0.3), z1, yy - 0.18, yy + 0.18, fc);
          tr.box(xa(0.5), z0 - 0.1, xb(0.5), z0 + 0.25, y, y + h1, fc, 1, 1); tr.box(xa(0.5), z1 - 0.25, xb(0.5), z1 + 0.1, y, y + h1, fc, 1, 1);
          for (let xx = x0 + step / 2; xx < x1; xx += step) tr.box(xx - 0.11, z0 - 0.45, xx + 0.11, z0, y, y + h1, fc, 1, 1);   // fins on the z0 face too
          for (let yy = fy0 + fh * 4; yy < y + h1 - 2; yy += fh * 4) slab(x0, z0 - 0.3, x1, z0, yy - 0.18, yy + 0.18, fc);
        }
      }
      let tx0 = x0, tx1 = x1, tz0 = z0, tz1 = z1, top = y + h1;
      if (set) { const ins = Math.min(depth, z1 - z0) * 0.16; tx0 += ins; tx1 -= ins; tz0 += ins; tz1 -= ins; b('trim').box(x0 - 0.3, z0 - 0.3, x1 + 0.3, z1 + 0.3, top, top + 0.5, C(R.pick(trimC)), 1, 1); b('f_' + kind).box(tx0, tz0, tx1, tz1, top + 0.5, h, tint, tw, th, 0.37, null, true, R()); top = h; }
      b('roof').box(tx0, tz0, tx1, tz1, top, top + 0.01, white, 8, 8, 0, b('roof'), false);
      b('trim').box(tx0, tz0, tx1, tz1, top, top + 1.0, C(R.pick(trimC)), 1, 1);
      const col = C(R.pick(neonCols));
      // neon: roof outline, corner strips, facade sign, blade sign, rooftop sign / billboard
      if (R() < 0.55) { const ne = b('neon'), c2 = col.clone().multiplyScalar(0.55); for (const [a0, a1, b0, b1] of [[tx0, tx1, tz0 - 0.08, tz0 + 0.08], [tx0, tx1, tz1 - 0.08, tz1 + 0.08], [tx0 - 0.08, tx0 + 0.08, tz0, tz1], [tx1 - 0.08, tx1 + 0.08, tz0, tz1]]) ne.box(a0, b0, a1, b1, top + 1.0, top + 1.2, c2, 1, 1); }
      if (R() < 0.35) { const c2 = col.clone().multiplyScalar(0.5), fx = face - s * 0.06; for (const zz of [z0 + 0.1, z1 - 0.1]) b('neon').box(fx - 0.06, zz - 0.06, fx + 0.06, zz + 0.06, y, y + h1, c2, 1, 1); }
      if (shop && R() < 0.85) { const i = R.int(0, 7), w = Math.min(11, (z1 - z0) * 0.8), zc = (z0 + z1) / 2; wideSign(b('nsign'), face - s * 0.3, 8.4, zc, w, w * 0.25, s, i); }
      if (near && !pod && R() < 0.5) { const i = R.int(0, 7), xa = face - s * 0.4, xb = face - s * 2.6; bladeSign(b('nsign'), Math.max(xa, xb), Math.min(xa, xb), 7.5, 7.5 + Math.min(14, h1 * 0.5), z0 + 1.5, i); b('metal').box(Math.min(xa, face) - 0.02, z0 + 1.25, Math.max(xa, face) + 0.02, z0 + 1.75, 7.5, 7.5 + Math.min(14, h1 * 0.5), C('#2a2a30'), 1, 1); }
      const sr = R();
      if (top > 34 && top < 150 && sr < 0.22) { // big white name letters on the roof, angled toward the traffic
        const w = Math.min(30, (tz1 - tz0) * 1.1), yaw = Math.PI + s * 0.45, cx = (tx0 + tx1) / 2 + s * 2, cz = tz0 + 2, i = R.int(0, 3);
        panel(b('letters'), cx, top + 1.4 + w / 16, cz, w, w / 8, yaw, [0, 1 - (i + 1) / 4, 1, 1 - i / 4]);
        for (const dx of [-0.3, 0.3]) b('metal').box(cx - 0.12 + dx * w, cz - 0.12, cx + 0.12 + dx * w, cz + 0.12, top, top + 1.5, C('#333'), 1, 1);
      } else if (top > 30 && sr < 0.55) {
        const w = Math.min(20, (tz1 - tz0) * 0.9), hh = w * 0.25, yaw = Math.PI + s * 0.45, cx = (tx0 + tx1) / 2 + s * 2, cz = tz0 + 2;
        if (R() < 0.6) panel(b('nsign'), cx, top + 1.2 + hh / 2 + 0.6, cz, w, hh, yaw, wideUV(R.int(0, 7)));
        else { const cell = R.int(0, 3); panel(b('ads'), cx, top + 1.2 + w * 0.25 + 0.6, cz, w, w * 0.5, yaw, [(cell % 2) * 0.5, 1 - (cell >> 1) * 0.5 - 0.5, (cell % 2) * 0.5 + 0.5, 1 - (cell >> 1) * 0.5]); }
        b('metal').box(cx - 0.2, cz - 0.2, cx + 0.2, cz + 0.2, top, top + 1.4, C('#333'), 1, 1);
      }
      const rw = tx1 - tx0, rd = tz1 - tz0, rcx = (tx0 + tx1) / 2, rcz = (tz0 + tz1) / 2;
      if (rw > 10 && rd > 10 && R() < 0.7) { const pw = rw * R.range(0.3, 0.5), pd = rd * R.range(0.3, 0.5), px0 = tx0 + 2 + R() * (rw - pw - 4), pz0 = tz0 + 2 + R() * (rd - pd - 4); b('trim').box(px0, pz0, px0 + pw, pz0 + pd, top, top + R.range(2.5, 4.5), C('#8d8a88'), 1, 1, 0, b('roof')); }
      for (let u = 0, n = R.int(1, 4); u < n && rw > 7 && rd > 7; u++) { const ux = tx0 + 1.5 + R() * (rw - 5), uz = tz0 + 1.5 + R() * (rd - 5), us = R.range(1.4, 3); b('metal').box(ux, uz, ux + us, uz + us * R.range(0.6, 1.4), top, top + R.range(0.9, 2), C('#a8acb2'), 1, 1, 0, b('metal')); }
      if ((kind === 'resi' || kind === 'deco') && rw > 8 && R() < 0.5) { const wx = tx0 + 3 + R() * (rw - 6), wz = tz0 + 3 + R() * (rd - 6); b('metal').addGeo(xf(new THREE.CylinderGeometry(1.5, 1.5, 3.2, 12), wx, top + 3.4, wz), C('#6e5d4c')); b('metal').addGeo(xf(new THREE.ConeGeometry(1.6, 1, 12), wx, top + 5.5, wz), C('#5a4c40')); for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('metal').box(wx + dx - 0.08, wz + dz - 0.08, wx + dx + 0.08, wz + dz + 0.08, top, top + 1.8, C('#444'), 1, 1); }
      if (top > 45 && (kind === 'hwglass' || kind === 'office') && R() < 0.55) { const cc = C(R.pick(['#e8f0ff', '#9fe8ff', '#ffd9a0', '#c8b0ff'])).multiplyScalar(0.3), e = 0.06; for (const [a0, a1, b0, b1] of [[tx0 - e, tx1 + e, tz0 - e - 0.05, tz0 - e], [tx0 - e, tx1 + e, tz1 + e, tz1 + e + 0.05], [tx0 - e - 0.05, tx0 - e, tz0, tz1], [tx1 + e, tx1 + e + 0.05, tz0, tz1]]) b('neon').box(a0, b0, a1, b1, top - 1.6, top - 0.2, cc, 1, 1); }
      if (kind === 'hwglass' && top > 64 && R() < 0.6) {   // lit crown: LED lines up the corners of the top floors and a ring of light under the parapet
        const cc = C(R.pick(['#e8f0ff', '#9fe8ff', '#ffd9a0', '#ff9fe0', '#b8a8ff'])).multiplyScalar(0.5), ch = R.range(9, 18), e = 0.05;
        for (const [cx, cz] of [[tx0, tz0], [tx1, tz0], [tx0, tz1], [tx1, tz1]]) b('neon').box(cx - 0.1, cz - 0.1, cx + 0.1, cz + 0.1, top - ch, top + 1.0, cc, 1, 1);
        for (const [a0, a1, b0, b1] of [[tx0 - e, tx1 + e, tz0 - e - 0.06, tz0 - e], [tx0 - e - 0.06, tx0 - e, tz0, tz1], [tx1 + e, tx1 + e + 0.06, tz0, tz1]]) b('neon').box(a0, b0, a1, b1, top - ch, top - ch + 0.14, cc.clone().multiplyScalar(0.8), 1, 1);
      }
      if (top > 125 && R() < 0.55) { const sh2 = R.range(12, 28); b('metal').addGeo(xf(new THREE.CylinderGeometry(0.12, 0.55, sh2, 6), rcx, top + 1 + sh2 / 2, rcz), C('#c8ccd4')); b('beacon').box(rcx - 0.3, rcz - 0.3, rcx + 0.3, rcz + 0.3, top + 1 + sh2, top + 1.6 + sh2, white, 1, 1); }
      if (top > 70) for (const [bx, bz] of [[tx0, tz0], [tx1, tz0], [tx0, tz1], [tx1, tz1]]) b('beacon').box(bx - 0.22, bz - 0.22, bx + 0.22, bz + 0.22, top + 1.0, top + 1.45, white, 1, 1);
    };
    // curved residential / glass tower with white balcony bands
    const round = (s, near, z0, z1, xin, depth, h) => {
      const r = Math.min(depth, z1 - z0) / 2, cx = s * (xin + r), cz = (z0 + z1) / 2, seg = 28;
      const kind = R() < 0.6 ? 'condo' : 'hwglass', mat = this.mats['f_' + kind], tw = mat.userData.tw, th = mat.userData.th, tint = C(R.pick(tints[kind]));
      const cyl = (rad, y0, y1, buf, utile, vtile, voff, col, open = true) => {
        const g = new THREE.CylinderGeometry(rad, rad, y1 - y0, seg, 1, open), uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.PI * 2 * rad / utile, (y0 + uv.getY(i) * (y1 - y0)) / vtile + voff);
        buf.addGeo(xf(g, cx, (y0 + y1) / 2, cz), col);
      };
      let y = 0.12;
      if (near) { cyl(r + 0.4, y, y + 6, b('lobby'), 16, 6, -y / 6, white); cyl(r + 1.2, y + 6, y + 6.5, b('trim'), 1, 1, 0, C('#e8e4de'), false); y += 6.5; }
      const vo = R(); cyl(r, y, h, b('f_' + kind), tw, th, vo, tint);
      if (kind === 'condo') for (let yy = Math.ceil((y + vo * th) / 3.2) * 3.2 - vo * th + 3.2; yy < h - 1; yy += 3.2) { const sg = new THREE.CylinderGeometry(r + 1.5, r + 1.5, 0.28, seg, 1, false); b('trim').addGeo(xf(sg, cx, yy, cz), C('#f8f6f2')); cyl(r + 1.45, yy + 0.14, yy + 1.05, b('glassP'), 1, 1, 0, white); }
      else for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; b('trim').addGeo(xf(new THREE.BoxGeometry(0.3, h - y, 0.5), cx + Math.cos(a) * (r + 0.15), (y + h) / 2, cz + Math.sin(a) * (r + 0.15), 0, -a, 0), C('#eef0f2')); }
      cyl(r + 0.3, h, h + 1.2, b('trim'), 1, 1, 0, C('#e6e2dc'), false);
      b('roof').addGeo(xf(new THREE.CircleGeometry(r + 0.3, seg), cx, h + 0.02, cz, -Math.PI / 2), white);
      cyl(r + 0.36, h + 0.3, h + 0.9, b('neon'), 1, 1, 0, C(R.pick(['#ffd9a0', '#9fe8ff', '#ff9fd0'])).multiplyScalar(0.35));
      if (h > 120) b('beacon').box(cx - 0.3, cz - 0.3, cx + 0.3, cz + 0.3, h + 1.2, h + 1.8, white, 1, 1);
    };
    const transit = kind[0] === 't', gapOK = (z0, z1) => !transit || z1 < CL / 2 - 11 || z0 > CL / 2 + 11;
    for (const s of [-1, 1]) {
      // front row (with shops / neon), skipped where the park + wheel is
      let z = R.range(0, 8);
      while (z < CL - 10) {
        const w = R.range(18, 40); if (z + w > CL - 1) break;
        if (!(park && s < 0) && gapOK(z, z + w)) { const tall = R() < 0.3; bld(s, true, z, z + w, 31, R.range(18, 32), tall ? R.range(70, 150) : R.range(18, 62), R.pick(['condo', 'glass', 'deco', 'condo', 'glass', 'round', 'condo', 'office', 'diag'])); }
        z += w + R.range(4, 12);
      }
      // far row: tall towers filling the skyline between the gaps
      z = R.range(0, 30);
      while (z < CL - 20) {
        const w = R.range(26, 44); if (z + w > CL) break;
        if (gapOK(z, z + w)) bld(s, false, z, z + w, R.range(122, 150), R.range(26, 40), R.range(110, 260), R.pick(['glass', 'condo', 'glass', 'round', 'diag']));
        z += w + R.range(8, 26);
      }
      // back row: towers for the skyline (glass, diagrid exoskeleton, curved)
      z = R.range(0, 20);
      while (z < CL - 16) {
        const w = R.range(24, 46); if (z + w > CL) break;
        if (gapOK(z, z + w)) bld(s, false, z, z + w, R.range(68, 92), R.range(24, 40), R.range(60, 210), R.pick(['glass', 'diag', 'condo', 'round', 'glass', 'diag', 'condo']));
        z += w + R.range(10, 30);
      }
    }
    if (transit) { // elevated transit line on a concrete viaduct, glazed with white mullions, crossing the highway
      const zc = CL / 2, X = 280, tr = b('trim');
      tr.box(-X, zc - 3.3, X, zc + 3.3, 9.0, 10.4, C('#d9d5ce'), 1, 1, 0, tr);
      tr.box(-X, zc - 2.1, X, zc + 2.1, 8.1, 9.0, C('#9c978f'), 1, 1);
      for (const x of [-250, -200, -150, -104, -62, -21.6, 21.6, 62, 104, 150, 200, 250]) { tr.box(x - 1.1, zc - 1.5, x + 1.1, zc + 1.5, 0, 8.1, C('#c8c3bb'), 1, 1); tr.box(x - 2.0, zc - 2.4, x + 2.0, zc + 2.4, 7.3, 8.1, C('#bdb8b0'), 1, 1); }
      for (const dz of [-3.25, 3.25]) b('neon').box(-X, zc + dz - 0.06, X, zc + dz + 0.06, 8.95, 9.12, C('#45e8ff').multiplyScalar(0.55), 1, 1);
      for (const dz of [-1.0, 1.0]) b('metal').box(-X, zc + dz - 0.35, X, zc + dz + 0.35, 10.4, 10.7, C('#5c5f66'), 1, 1);
      for (const dz of [-3.0, 3.0]) b('glassP').quad([-X, 10.4, zc + dz], [X, 10.4, zc + dz], [X, 15.0, zc + dz], [-X, 15.0, zc + dz], [0, 0, Math.sign(dz)], [0, 0, 1, 1], white);
      tr.box(-X, zc - 3.5, X, zc + 3.5, 15.0, 15.5, C('#f4f4f2'), 1, 1, 0, tr);
      for (let x = -X; x <= X; x += 6) for (const dz of [-3.05, 3.05]) tr.box(x - 0.14, zc + dz - 0.14, x + 0.14, zc + dz + 0.14, 10.4, 15.0, C('#f4f4f2'), 1, 1);
      for (const dz of [-3.1, 3.1]) tr.box(-X, zc + dz - 0.1, X, zc + dz + 0.1, 11.4, 11.55, C('#f4f4f2'), 1, 1);
      // a station sign facing the traffic
      { const i = R.int(0, 3); panel(b('letters'), 0, 13.1, zc - 3.7, 12, 1.5, Math.PI, [0, 1 - (i + 1) / 4, 1, 1 - i / 4]); }
    }
    if (park) { b('walk').flat(-110, 8, -30, CL - 8, 0.13, C('#6c6a78'), 8); for (let k = 0; k < 16; k++) b('palm').p.push({ x: R.range(-104, -36), z: R.range(12, CL - 12), ry: R() * 6, s: R.range(1, 1.4) }); }
    return this.finishVariant(B);
  }
  finishVariant(B) {
    const out = {};
    for (const k of Object.keys(B)) {
      if (k === 'palm') { const list = B[k].p, tr = [], lv = []; for (const p of list) { tr.push(xf(this.palmGeo.trunk.clone(), p.x, 0.12, p.z, 0, p.ry, 0, p.s, p.s, p.s)); lv.push(xf(this.palmGeo.leaf.clone(), p.x, 0.12, p.z, 0, p.ry, 0, p.s, p.s, p.s)); } if (list.length) { out.palmTrunk = merge(tr); out.palmLeaf = merge(lv); out.palmTrunkLo = merge(list.map(p => xf(this.palmGeoLo.trunk.clone(), p.x, 0.12, p.z, 0, p.ry, 0, p.s, p.s, p.s))); out.palmLeafLo = merge(list.map(p => xf(this.palmGeoLo.leaf.clone(), p.x, 0.12, p.z, 0, p.ry, 0, p.s, p.s, p.s))); } continue; }
      if (!B[k].empty) out[k] = B[k].build();
    }
    return out;
  }
  placeChunks(pz) {
    const first = Math.floor(pz / CL) - 1; let wheelOn = false, trainZ = 0;
    for (let i = 0; i < NCH; i++) {
      const idx = first + i, slot = this.slots[((idx % NCH) + NCH) % NCH];
      if (slot.idx !== idx) {
        slot.idx = idx; const v = this.variants[SEQ[((idx % SEQ.length) + SEQ.length) % SEQ.length]];
        for (const [k, m] of Object.entries(slot.meshes)) { const g = v[k]; m.visible = m.userData.has = !!g; if (g) m.geometry = g; }
        slot.g.position.set(HX, 0, idx * CL);
      }
      const kd = SEQ[((idx % SEQ.length) + SEQ.length) % SEQ.length];
      if (kd === 'p') { this.wheel.position.set(HX - 105, 31, idx * CL + CL / 2); wheelOn = true; }
      if (kd[0] === 't' && !trainZ && idx * CL + CL / 2 > pz - 40) trainZ = idx * CL + CL / 2;
    }
    this.wheel.visible = wheelOn;
    this.train.visible = !!trainZ; if (trainZ) this.train.position.z = trainZ;
    // golden hour: a share of the windows are already lit, like a real city at dusk
    { const F = this.city.mats.facades, fl = { glass: 0.34, hwglass: 0.42, condo: 0.3, office: 0.3, resi: 0.22, deco: 0.22 }; for (const k in fl) if (F[k] && F[k].emissiveIntensity < fl[k]) F[k].emissiveIntensity = fl[k]; }
    for (const pl of this.skyline) { pl.position.z = pz; pl.userData.tex.offset.x = pl.userData.dtex.offset.x = (pz / pl.userData.period) % 1 * (pl.rotation.y > 0 ? -1 : 1); }
  }

  // ------------------------------------------------------------ run state ----
  start(car) {
    this.build(); this.attractOn = false;
    this.group.visible = true; this.active = true;
    for (const s of this.slots) s.idx = -999;
    this.score = 0; this.disp = 0; this.combo = 0; this.comboT = 0; this.dist = 0; this.near = 0; this.close = 0; this.bestCombo = 0; this.top = 0; this.crashes = 0;
    this.nextKm = 1000; this.speedMs = [200, 250, 300, 350]; this.lastNear = -9; this.t = 0;
    this.slip = 0; this.sling = 0; this.draftCar = null; this.draftRun = 0; this.draftLast = -9; this.drafting = false; this.timeScale = 1; this.slowT = 0; this.hiT = 0;
    car.place(HX - LANES[1], 40, 0); car.body.vz = 25; car.body.speed = 25; car.headlights = true;
    this.placeChunks(40);
    // traffic
    this.cars.length = 0; this.opp.length = 0;
    for (let z = 90; z < 760; z += rand(14, 26)) { const lane = Math.floor(rand(0, 4)); if (lane === 1 && z < 240) continue; this.addCar(lane, 40 + z - 40 + rand(-4, 4)); }
    for (let z = -120; z < 1200; z += rand(26, 48)) this.addOpp(Math.floor(rand(0, 4)), z);
    document.body.classList.add('hwmode'); $('hw').hidden = false; $('hw-pops').innerHTML = '';
    this.best = 0; this.hudCache = {};
    this.introDone = false; this._shot = -1;
    { const d = document.getElementById('ic-driver'); if (d) d.textContent = plateText(); }
  }
  // menu backdrop: the player's car cruises the highway on autopilot, weaving through live traffic
  attract(car) {
    this.build(); this.stop(); this.attractOn = true; this.group.visible = true;
    for (const s of this.slots) s.idx = -999;
    this.dist = 0; this.t = 0; this.timeScale = 1; this.slowT = 0;
    const z0 = 300 + Math.random() * 2000;
    car.place(HX - LANES[1], z0, 0); car.body.vz = 27;
    this.at = { lane: 1, v: 27, lcT: 3 };
    this.placeChunks(z0);
    this.cars.length = 0; this.opp.length = 0;
    for (let z = z0 - 150; z < z0 + 760; z += rand(14, 24)) { const lane = Math.floor(rand(0, 4)); if (lane === 1 && Math.abs(z - z0) < 60) continue; this.addCar(lane, z + rand(-4, 4)); }
    for (let z = z0 - 120; z < z0 + 1200; z += rand(26, 48)) this.addOpp(Math.floor(rand(0, 4)), z);
  }
  attractStep(dt, car, night) {
    const b = car.body, A = this.at;
    // follow the lane: keep a gap to the car ahead, change lanes around slow traffic
    let gap = 1e9, lv = 0;
    for (const c of this.cars) { if (Math.abs(c.x - (HX - LANES[A.lane])) > 2.4) continue; const dz = c.z - b.z; if (dz > 0 && dz - (c.l + 4.6) / 2 < gap) { gap = dz - (c.l + 4.6) / 2; lv = c.v; } }
    A.lcT -= dt;
    if (A.lcT <= 0 && gap < 60) {
      for (const l of [A.lane - 1, A.lane + 1].filter(l => l >= 0 && l <= 3).sort(() => Math.random() - 0.5)) if (this.laneFree(l, b.z - 14, b.z + 40, -1e9, 0, null)) { A.lane = l; gap = 1e9; break; }
      A.lcT = rand(2.5, 5);
    }
    const tv = gap < 30 ? Math.min(33, lv + (gap - 14) * 0.3) : 33;
    A.v += clamp(tv - A.v, -6 * dt, 2.5 * dt);
    const tx = HX - LANES[A.lane], dx = clamp(tx - b.x, -3.2 * dt, 3.2 * dt);
    b.x += dx; b.z += A.v * dt; b.vx = dx / dt; b.vz = A.v; b.h += (Math.atan2(b.vx, A.v) - b.h) * Math.min(1, dt * 8);
    b.w = 0; b.speed = Math.hypot(b.vx, b.vz); b.vF = b.speed; b.vR = 0; b.steer = -dx / dt * 0.04; b.ax = 0; b.ay = 0; b.beta = 0; b.spin = 0; b.sliding = 0;
    b.gear = 4; b.rpm = 2600 + A.v * 40;
    car.headlights = night > 0.35;
    car.input = { throttle: 0.3, brake: 0, steer: 0, handbrake: false, boost: false };
    this.update(dt, car, false, night);
  }
  stop() {
    if (this.attractOn) { this.attractOn = false; if (this.group && !this.active) this.group.visible = false; }
    if (!this.active) return; this.active = false; this.timeScale = 1;
    if (this.group) this.group.visible = false;
    document.body.classList.remove('hwmode', 'slip'); $('hw').hidden = true; this.drafting = false; if (this.hudCache) this.hudCache.slip = false;
  }
  carDef(type) { const T = TRAFFIC_TYPES[type]; return { axF: T.l * 0.3, axR: -T.l * 0.3, L: T.l, W: T.w, mass: type === 'bus' ? 9000 : type === 'van' || type === 'pickup' ? 2300 : 1600, power: 100, vmax: 50, grip: 1, brake: 1, dur: 1, drive: 'RWD' }; }
  addCar(lane, z, type = pickType()) {
    if (type === 'bus' || type === 'van') lane = Math.max(lane, 2);
    const T = TRAFFIC_TYPES[type], a = { type, w: T.w, l: T.l, lane, x: HX - LANES[lane], z, h: 0, v: 0, vt: 0, hit: 0, rel: 1, lcT: rand(2, 8), blink: 0, bs: 0, brake: false };
    a.color = new THREE.Color(type === 'sport' ? pick(SPORT_COLS) : type === 'taxi' ? '#f2c014' : type === 'patrol' ? '#f4f4f6' : pickCol());
    a.body = new VehicleBody(this.carDef(type)); this.setSpeed(a); a.v = a.vt;
    this.cars.push(a); return a;
  }
  setSpeed(a) { const base = [31, 28, 25, 22][a.lane] + (this.dist || 0) / 4000; a.vt = (base + rand(-1.5, 1.5)) * (a.type === 'bus' ? 0.85 : 1); }
  addOpp(lane, z) { const type = pickType(), T = TRAFFIC_TYPES[type]; const o = { type, w: T.w, l: T.l, lane, x: HX + LANES[lane], z, h: Math.PI, v: [33, 30, 27, 24][lane] }; o.color = new THREE.Color(type === 'sport' ? pick(SPORT_COLS) : type === 'taxi' ? '#f2c014' : type === 'patrol' ? '#f4f4f6' : pickCol()); this.opp.push(o); return o; }
  laneFree(lane, z0, z1, px, pz, self) {
    const lx = HX - LANES[lane];
    if (Math.abs(px - lx) < 2.6 && pz > z0 && pz < z1) return false;
    for (const c of this.cars) if (c !== self && Math.abs(c.x - lx) < 2.6 && c.z > z0 && c.z < z1) return false;
    return true;
  }

  // Called every simulation step while the run is active. Returns impacts with the player.
  update(dt, car, driving, night) {
    const b = car.body, px = b.x, pz = b.z, hits = []; this.lodX = px; this.lodZ = pz;
    this.t += dt; this.passT = (this.passT || 0) - dt;
    if (driving) this.dist += Math.max(0, b.vz) * dt;
    this.top = Math.max(this.top, b.speed);
    // ---- same-direction traffic ----
    const want = Math.min(44, 26 + Math.floor(this.dist / 900) * 2);
    for (const a of this.cars) {
      if (a.hit) { // knocked: slide to a stop
        a.hit += dt; const f = Math.exp(-1.4 * dt); a.vx *= f; a.vz *= f; a.wr *= Math.exp(-2 * dt);
        a.x += a.vx * dt; a.z += a.vz * dt; a.h += a.wr * dt;
        const lim = R_OUT - a.w / 2, lo = R_IN + a.w / 2, d = HX - a.x;
        if (d > lim) { a.x = HX - lim; a.vx = Math.abs(a.vx) * 0.3; } if (d < lo) { a.x = HX - lo; a.vx = -Math.abs(a.vx) * 0.3; }
        a.v = Math.max(0, a.vz); a.brake = true; a.roll = (a.roll || 0) * 0.9; a.pitch = (a.pitch || 0) * 0.9; continue;
      }
      // leader (car or player) ahead in the same lane
      let gap = 1e9, lv = 0;
      for (const c of this.cars) { if (c === a || Math.abs(c.x - a.x) > 2.4) continue; const dz = c.z - a.z; if (dz > 0 && dz < gap + 1) { const g2 = dz - (a.l + c.l) / 2; if (g2 < gap) { gap = g2; lv = c.v; } } }
      if (Math.abs(px - a.x) < 2.3) { const dz = pz - a.z; if (dz > 0) { const g2 = dz - (a.l / 2 + car.def.L / 2); if (g2 < gap) { gap = g2; lv = Math.max(0, b.vz); } } }
      const safe = 7 + a.v * 1.0;
      let target = a.vt; if (gap < safe) target = Math.min(target, lv - (safe - gap) * 0.6);
      if (gap < 2.5) target = 0;
      const dv = target - a.v, acc = dv > 0 ? Math.min(dv, 2.6 * dt) : Math.max(dv, -9 * dt);
      a.brake = dv < -1.2 * dt * 10 || acc < -2.5 * dt; a.v = Math.max(0, a.v + acc);
      // lane changes around slower cars
      a.lcT -= dt;
      if (a.lcT <= 0 && gap < 45 && lv < a.vt - 2.5) {
        const opts = [a.lane - 1, a.lane + 1].filter(l => l >= (a.type === 'bus' || a.type === 'van' ? 2 : 0) && l <= 3).sort(() => Math.random() - 0.5);
        for (const l of opts) if (this.laneFree(l, a.z - 16 - Math.max(0, b.vz - a.v) * 1.6, a.z + 24, px, pz, a)) { a.blink = Math.sign(l - a.lane); a.bs = 2.6; a.lane = l; break; }
        a.lcT = rand(4, 9);
      }
      if (a.bs > 0) { a.bs -= dt; if (a.bs <= 0) a.blink = 0; }
      // lane changes follow a smooth S-curve (sideways speed eases in and out); the body leans into it and dips under braking
      const tx = HX - LANES[a.lane], latT = clamp((tx - a.x) * 1.3, -1.8, 1.8) * (a.bs > 2.0 ? 0.35 : 1), lat0 = a.lat || 0, idt = dt > 1e-4 ? 1 / dt : 0;
      a.lat = lat0 + (latT - lat0) * (1 - Math.exp(-4 * dt));
      a.x += a.lat * dt; a.z += a.v * dt; a.h = Math.atan2(a.lat, Math.max(4, a.v)) * 0.8;
      a.vx = a.lat; a.vz = a.v; a.wr = 0;
      const sk = 1 - Math.exp(-7 * dt);
      a.roll = (a.roll || 0) + (clamp((a.lat - lat0) * idt * 0.007, -0.03, 0.03) - (a.roll || 0)) * sk;
      a.pitch = (a.pitch || 0) + (clamp(-acc * idt * 0.0028, -0.008, 0.025) - (a.pitch || 0)) * sk;
    }
    // collisions with the player + near misses
    const pb = car.body, halfW = pb.halfW;
    let dc = null, dcz = 99;
    for (const a of this.cars) {
      const dz = a.z - pb.z, dx = a.x - pb.x;
      // slipstream: tucked in close behind a car in the same lane, at speed
      if (driving && this.active && !a.hit && pb.speed > 18 && dz > 5.2 && dz < 19 && Math.abs(dx) < 1.0 && pb.vz > a.v - 1 && dz < dcz) { dc = a; dcz = dz; }
      if (Math.abs(dz) < 9 && Math.abs(dx) < 5) {
        const tb = a.body; tb.x = a.x; tb.z = a.z; tb.h = a.h; tb.vx = a.vx; tb.vz = a.vz; tb.w = a.wr || 0;
        const r = collideBodies(pb, tb, 0.25);
        if (r) {
          a.touched = true; a.x = tb.x; a.z = tb.z;
          if (r.speed > 3 || a.hit) { a.vx = tb.vx; a.vz = tb.vz; a.wr = tb.w + (Math.random() - 0.5) * r.speed * 0.08; if (!a.hit) a.hit = 0.001; }
          if (r.speed > 2) hits.push(r);
        }
      }
      // near miss: the moment the player's centre passes the car's centre
      const rel = Math.sign(dz) || 1;
      if (this.active && a.rel !== rel && Math.abs(dx) < 7.5 && Math.abs(pb.vz - a.v) > 6 && this.passT <= 0) { // pass-by whoosh, panned to the car's side
        const rv = Math.abs(pb.vz - a.v); this.audio.passBy(clamp(rv / 55, 0.05, 0.22) * (1 - Math.abs(dx) / 9), clamp(dx / 4, -1, 1) * 0.8, a.type === 'bus' || a.type === 'van' || a.type === 'pickup'); this.passT = 0.07;
      }
      if (a.rel > 0 && rel < 0 && !a.hit && !a.touched && driving && pb.speed > 26 && pb.vz - a.v > 2.5) {
        const gap = Math.abs(dx) - (a.w / 2 + halfW);   // passing a car in the next lane at speed counts; really close is a close call
        if (a === this.draftCar && this.t - this.draftLast < 4 && this.draftRun > 0.8) this.slingshot(gap, pb, a);   // out of its slipstream and past
        else if (gap > 0 && gap < 1.85) this.nearMiss(gap, pb, a);
      }
      a.rel = rel;
    }
    this.draft(dt, dc, pb, car);
    // recycle
    let alive = 0;
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const a = this.cars[i];
      if (a.z < pz - 110 || (a.hit && a.hit > 7 && a.z < pz - 30) || a.z > pz + 1000) { this.cars.splice(i, 1); continue; }
      alive++;
    }
    for (let n = 0; alive < want && n < 6; n++) {
      const ahead = b.vz > 18 || Math.random() < 0.7, lane = Math.floor(rand(0, 4));
      const z = ahead ? pz + rand(420, 720) : pz - rand(130, 190);
      if (this.laneFree(lane, z - 30, z + 30, px, pz, null)) { const a = this.addCar(lane, z); a.rel = Math.sign(z - pz); alive++; }
    }
    // ---- oncoming traffic (other carriageway, visual) ----
    for (const o of this.opp) { o.z -= o.v * dt; if (o.z < pz - 140) { o.z = pz + rand(700, 1150); o.lane = Math.floor(rand(0, 4)); o.x = HX + LANES[o.lane]; o.v = [33, 30, 27, 24][o.lane] + rand(-0.4, 0.4); } }
    // ---- score ----
    if (driving) {
      const kmh = b.speed * KMH, hi = kmh > 200;
      if (b.speed > 25 && b.vz > 0) this.score += dt * b.speed * (hi ? 1.2 : 0.6) * (1 + Math.min(this.combo, 9) * 0.1);
      this.hiT = hi ? this.hiT + dt : 0;
      if (this.combo > 0) { this.comboT -= dt; if (this.comboT <= 0) { this.pop(`Combo ×${this.combo + 1} ended`, 'dim'); this.combo = 0; this.audio.blip(330, 0.06, 0.1); } }
      if (this.dist >= this.nextKm) { const k = Math.round(this.nextKm / 1000); this.nextKm += 1000; this.score += 500; this.pop(`${k} km  +500`, 'green'); this.audio.chime(true); }
      if (this.speedMs.length && kmh >= this.speedMs[0]) { const s = this.speedMs.shift(); this.score += s * 4; this.pop(`${this.units === 'kmh' ? s + ' km/h' : Math.round(s / 1.609) + ' mph'}!  +${s * 4}`, 'hot'); this.audio.whoosh(0.2); }
    }
    // slow motion after a crash
    if (this.slowT > 0) { // crash slow motion: glides in over a few frames, holds, then eases back out
      this.slowT -= dt / Math.max(this.timeScale, 0.05); const u = 0.9 - this.slowT, sIn = Math.min(1, u / 0.08), sOut = Math.min(1, Math.max(0, this.slowT) / 0.4);
      this.timeScale = lerp(1, 0.3, (sIn * sIn * (3 - 2 * sIn)) * (sOut * sOut * (3 - 2 * sOut))); if (this.slowT <= 0) { this.slowT = 0; this.timeScale = 1; } }
    this.placeChunks(pz);
    return hits;
  }
  // in a car's slipstream: nitro fills, points tick up, the air streams past; pull out and pass it for a slingshot
  draft(dt, dc, pb, car) {
    if (dc) {
      if (dc !== this.draftCar) { if (this.t - this.draftLast > 0.4) this.draftRun = 0; this.draftCar = dc; }
      this.draftRun += dt; this.draftLast = this.t;
    }
    const on = !!dc && this.draftRun > 0.45;
    if (on) {
      this.slip += dt;
      pb.nitro = Math.min(pb.nitroCap, pb.nitro + dt * 0.08);
      this.score += dt * 140 * (1 + Math.min(this.combo, 9) * 0.1);
      if (this.fx) for (let n = Math.floor(dt * 55 + Math.random()); n > 0; n--) {   // air streaming past the car
        const s = Math.random() < 0.5 ? -1 : 1, gy = car.model.group.position.y, k = 0.55 + Math.random() * 0.35;
        this.fx.sparks.emit(pb.x + s * (1.15 + Math.random() * 0.9), gy + 0.25 + Math.random() * 1.6, pb.z + Math.random() * 5, pb.vx, 0, pb.vz - 16 - Math.random() * 10, 0.36, 0.15, 0, k, 0.8, 0.9, 1, 0, 0);
      }
      if (!this.drafting) { this.pop('Slipstream', 'cyan'); this.audio.whoosh(0.08); }
    }
    this.drafting = on;
  }
  slingshot(gap, pb, a) {
    const close = gap > 0 && gap < 1.85;
    this.combo = Math.min(this.combo + 1, 19); this.comboT = 4.5; this.bestCombo = Math.max(this.bestCombo, this.combo + 1);
    const pts = (close ? 650 : 400) * (1 + Math.min(this.combo, 9));
    this.score += pts; this.sling++; if (close) this.near++; this.draftRun = 0; this.draftCar = null;
    pb.nitro = Math.min(pb.nitroCap, pb.nitro + 0.2);
    this.pop(`Slingshot! +${fmt(pts)}`, 'hot', true);
    this.audio.whoosh(0.24); this.audio.blip(620 + Math.min(this.combo, 12) * 70, 0.08, 0.09);
    const m = $('hw-mul'); m.classList.remove('bump'); void m.offsetWidth; m.classList.add('bump');
    if (this.rig) this.rig.kick = Math.min(1, (this.rig.kick || 0) + 0.7);
  }
  nearMiss(gap, pb, a) {
    const closeCall = gap < 0.75, thread = this.t - this.lastNear < 0.35;
    this.combo = Math.min(this.combo + 1, 19); this.comboT = 4.5; this.bestCombo = Math.max(this.bestCombo, this.combo + 1);
    const mul = 1 + Math.min(this.combo, 9);
    let pts = (closeCall ? 450 : 200) * mul; if (thread) pts *= 2;
    this.score += pts; this.near++; if (closeCall) this.close++; this.lastNear = this.t;
    pb.nitro = Math.min(pb.nitroCap, pb.nitro + (closeCall ? 0.2 : 0.12));
    this.pop(`${thread ? 'Threaded!' : closeCall ? 'Close call!' : 'Near miss'} +${fmt(pts)}`, closeCall || thread ? 'hot' : 'cyan', true);
    this.audio.whoosh(closeCall ? 0.22 : 0.14); this.audio.blip(520 + Math.min(this.combo, 12) * 70, 0.07, 0.08);
    const m = $('hw-mul'); m.classList.remove('bump'); void m.offsetWidth; m.classList.add('bump');
    if (this.rig) this.rig.kick = Math.min(1, (this.rig.kick || 0) + (closeCall ? 0.8 : 0.5));
  }
  crash(sp) {
    if (!this.active || sp < 5) return;
    this.crashes++;
    if (this.combo > 0) this.pop(`Crash!  combo lost`, 'red'); else this.pop('Crash!', 'red');
    this.combo = 0; this.comboT = 0;
    if (sp > 9) this.slowT = 0.9;
    const f = $('flash'); f.classList.add('red'); f.style.transition = 'none'; f.style.opacity = 0.45; requestAnimationFrame(() => { f.style.transition = 'opacity .7s'; f.style.opacity = 0; setTimeout(() => f.classList.remove('red'), 700); });
  }
  cruise(b) { b.h = 0; b.w = 0; b.vx = 0; b.vz = 25; b.speed = 25; b.vF = 25; b.vR = 0; b.steer = 0; b.beta = 0; b.x = HX - LANES[1]; }
  resetPlayer(car) { // put the car back in the nearest lane, facing forward
    const b = car.body, d = HX - b.x; let lane = 0, best = 1e9; LANES.forEach((l, i) => { if (Math.abs(l - d) < best) { best = Math.abs(l - d); lane = i; } });
    const nitro = b.nitro; car.place(HX - LANES[lane], b.z, 0); b.nitro = nitro; b.vz = 15; this.combo = 0;
    for (const a of this.cars) if (Math.abs(a.z - b.z) < 20 && Math.abs(a.x - b.x) < 3) a.z = b.z + 40 + Math.random() * 30;
  }
  pop(text, kind = '', big = false) {
    const box = $('hw-pops'), n = document.createElement('div'); n.className = 'hwpop ' + kind + (big ? ' big' : ''); n.textContent = text;
    box.appendChild(n); while (box.children.length > 4) box.firstChild.remove(); setTimeout(() => n.remove(), 1500);
  }

  // -------------------------------------------------------- per frame ----
  frame(dt, car, night, cam) {
    if (!this.built || !(this.active || this.attractOn)) return;
    // ferris wheel spin + colour chase, arch / cable glow
    this.wheel.userData.spin.rotation.x += dt * 0.09;
    { const T = this.train.userData; T.x += dt * 21 * T.dir; if (Math.abs(T.x) > 330) { T.dir *= -1; T.x = Math.sign(T.x) * 330; } this.train.position.x = HX + T.x; this.train.rotation.y = T.dir > 0 ? 0 : Math.PI; T.win.color.setRGB(0.55, 0.9, 1).multiplyScalar(lerp(0.35, 1.6, night)); }
    this.mats.letters.emissiveIntensity = lerp(0.25, 1.4, night);
    const L = this.wheel.userData.lights, t = performance.now() / 1000;
    L.forEach((m, i) => m.color.setHSL((t * 0.08 + i * 0.33) % 1, 0.85, 0.5).multiplyScalar(lerp(0.5, 1.25, night)));
    this.mats.cable.color.setRGB(0.5, 0.56, 0.78).multiplyScalar(lerp(0.5, 1.4, night));
    this.mats.arch.emissiveIntensity = lerp(0.05, 0.45, night);
    this.mats.gantry.emissiveIntensity = lerp(0.1, 0.4, night); this.mats.road.emissiveIntensity = lerp(0.04, 0.42, night); this.mats.road.roughness = lerp(0.72, 0.42, night); this.mats.pool.opacity = 0.22 * night; this.mats.lobby.emissiveIntensity = lerp(0.12, 0.8, night);
    { const on = (t % 1.5) < 0.22; this.mats.beacon.color.setRGB(on ? 4 : 0.3, on ? 0.06 : 0.01, on ? 0.05 : 0.01); } this.mats.streak.opacity = 0.42 * night;
    this.tmats.head.color.setScalar(lerp(0.9, 3.2, night)); this.tmats.plate.emissiveIntensity = lerp(0.7, 1.8, night);
    { const ph = (t * 1.6) % 1, on = ph < 0.12 || (ph > 0.2 && ph < 0.32); this.tmats.beacon.color.setScalar(on ? lerp(1, 1.6, night) : 0.12); }
    this.headFlare.material.opacity = lerp(0.15, 0.9, night); this.tailFlare.material.opacity = lerp(0.1, 0.75, night);
    this.headPool.material.opacity = 0.42 * night; this.tailPool.material.opacity = 0.5 * night;
    this.tmats.paint.envMapIntensity = lerp(1, 1.6, night); this.tmats.gloss.envMapIntensity = lerp(1, 1.5, night);
    { // street lights: the median lamps around the player light the road, the traffic and the barriers
      const on = night > 0.2 && this.lamps.length > 0, pz = car.z, m0 = Math.floor((pz - 24) / 48);
      this.lamps.forEach((L, i) => {
        L.visible = on; if (!on) return;
        const z = 24 + (m0 + i) * 48, dz = z - pz;   // the lamp just passed and the ones ahead (where the camera looks)
        L.position.set(HX, 10.8, z); L.intensity = 95 * night * sstep(-50, -22, dz) * sstep(175, 118, dz);
      });
    }
    { // per block: light palms and no hedges in the distance, night-only glow meshes skipped in daylight
      const pz = car.z, nightFx = night > 0.02, on = (m, c) => { m.visible = !!m.userData.has && c; };
      for (const sl of this.slots) {
        const M = sl.meshes, far = sl.idx * CL - pz > 330;
        on(M.palmLeaf, !far); on(M.palmTrunk, !far); on(M.palmLeafLo, far); on(M.palmTrunkLo, far); on(M.hedge, !far); on(M.pool, nightFx); on(M.streak, nightFx);
      }
    }
    for (const pl of this.skyline) { const want = night > 0.45 ? pl.userData.tex : pl.userData.dtex; if (pl.material.map !== want) { pl.material.map = want; pl.material.needsUpdate = true; } }
    this.render(night);
    if (this.active) this.hudUpdate(dt, car);
  }
  render(night) {
    const counts = this._counts || (this._counts = {}); for (const t in this.tmesh) counts[t] = 0; const lx = this.lodX ?? HX, lz = this.lodZ ?? 0;
    const farN = this._farN || (this._farN = {}); farN.car = farN.tall = farN.bus = 0;
    let hf = 0, tf = 0, bl = 0, hp = 0, tp = 0, sb = 0; const blinkOn = (performance.now() / 380 | 0) % 2 === 0;
    const tailN = _tailN.setRGB(0.62, 0.008, 0.016).multiplyScalar(lerp(1, 1.9, night)), tailB = _tailB, headC = _headC;   // kept below the tone-mapper's white-out so running lights stay red
    const put = (a) => {
      const dx = a.x - lx, dz = a.z - lz, d2 = dx * dx + dz * dz;
      _e.set(0, a.h, 0); _q.setFromEuler(_e);   // heading only (shadow, light pools)
      const pit = a.pitch || 0, lift = Math.abs(pit) * a.l * 0.3; _e.set(pit, a.h, a.roll || 0); _qb.setFromEuler(_e);   // body: heading + suspension pitch / roll
      if (d2 > FAR2) {   // far away: the simple shape
        const st = FAR_STYLE[a.type] || 'car', fm = this.far[st], j = farN[st]++;
        if (j < FAR_CAP) { _m.compose(_v.set(a.x, 0, a.z), _q, _s.set(a.w, FAR_H[a.type] || 1.5, a.l)); fm.setMatrixAt(j, _m); fm.setColorAt(j, a.color); _s.set(1, 1, 1); }
      } else {   // full detail near the player, the same design at low resolution beyond 60 m
        const key = d2 > 3600 && this.tmesh[a.type + '|lo'] ? a.type + '|lo' : a.type, set = this.tmesh[key], i = counts[key]++;
        if (i < this.cap) {
          _m.compose(_v.set(a.x, lift, a.z), _qb, _s);
          for (const k in set) set[k].setMatrixAt(i, _m);
          set.paint.setColorAt(i, a.color);
          if (set.tail) set.tail.setColorAt(i, a.brake ? tailB : tailN);
          if (set.head) set.head.setColorAt(i, headC);
        }
      }
      if (sb < 192) { _m.compose(_v.set(a.x, 0.03, a.z), _q, _s.set(a.w + 0.6, 1, a.l + 0.8)); this.shadowBlob.setMatrixAt(sb++, _m); _s.set(1, 1, 1); }
      if (night > 0.04 && d2 < 250000) {   // light spill on the road (heading still in _q)
        const fx0 = Math.sin(a.h), fz0 = Math.cos(a.h), bus = a.type === 'bus';
        if (hp < 128) { const d = a.l / 2 + 11.4; _m.compose(_v.set(a.x + fx0 * d, 0.05, a.z + fz0 * d), _q, _s.set(bus ? 10 : 8.6, 1, 23)); this.headPool.setMatrixAt(hp++, _m); }
        if (tp < 128) { const d = a.l / 2 + 1.5; _m.compose(_v.set(a.x - fx0 * d, 0.05, a.z - fz0 * d), _q, _s.set(bus ? 3.8 : 3.2, 1, a.brake ? 4.6 : 3.4)); this.tailPool.setMatrixAt(tp, _m); this.tailPool.setColorAt(tp++, a.brake ? _tb : _tn); }
        _s.set(1, 1, 1);
      }
      const fx = Math.sin(a.h), fz = Math.cos(a.h), rx = -fz, rz = fx;
      for (const sd of [-1, 1]) {
        const ox = rx * sd * (a.w / 2 - 0.32), oz = rz * sd * (a.w / 2 - 0.32);
        if (a.h === Math.PI && hf < 160) { _m.compose(_v.set(a.x + ox + fx * (a.l / 2 + 0.15), 0.68, a.z + oz + fz * (a.l / 2 + 0.15)), _q.identity(), _s.set(1.15, 0.7, 1)); this.headFlare.setMatrixAt(hf++, _m); }
        else if (a.h !== Math.PI && tf < 160) { _m.compose(_v.set(a.x + ox - fx * (a.l / 2 + 0.1), 0.82, a.z + oz - fz * (a.l / 2 + 0.1)), _q.identity(), _s.set(a.brake ? 1.5 : 0.9, a.brake ? 1.0 : 0.6, 1)); this.tailFlare.setMatrixAt(tf++, _m); }
        _s.set(1, 1, 1);
      }
      if (a.blink && blinkOn && bl < 62) for (const end of [-1, 1]) { const o = a.blink * (a.w / 2 - 0.1); _m.compose(_v.set(a.x + rx * o + fx * end * (a.l / 2 + 0.02), 0.75, a.z + rz * o + fz * end * (a.l / 2 + 0.02)), _q.identity(), _s); this.blink.setMatrixAt(bl++, _m); }
    };
    for (const a of this.cars) put(a);
    for (const o of this.opp) put(o);
    // only meshes with cars in them are drawn, and only the used part of each instance buffer is uploaded
    for (const t in this.tmesh) { const set = this.tmesh[t], n = Math.min(this.cap, counts[t]); for (const k in set) instUpload(set[k], n); }
    for (const st in this.far) instUpload(this.far[st], Math.min(FAR_CAP, farN[st]));
    instUpload(this.headFlare, hf); instUpload(this.tailFlare, tf); instUpload(this.blink, bl); instUpload(this.headPool, hp); instUpload(this.tailPool, tp); instUpload(this.shadowBlob, sb);
    this.shadowBlob.material.opacity = lerp(0.6, 0.45, night);
  }
  hudUpdate(dt, car) {
    this.disp = this.disp + (this.score - this.disp) * (1 - Math.exp(-dt * 8));
    const set = (id, v) => { if (this.hudCache[id] !== v) { this.hudCache[id] = v; $(id).textContent = v; } };
    set('hw-pts', fmt(Math.round(this.disp)));
    const mul = 1 + Math.min(this.combo, 9);
    set('hw-mul', '×' + mul);
    $('hw-combo').classList.toggle('on', this.combo > 0);
    $('hw-bar').style.transform = `scaleX(${this.combo > 0 ? clamp(this.comboT / 4.5, 0, 1).toFixed(3) : 0})`;
    const km = this.dist / 1000;
    set('hw-dist', this.units === 'kmh' ? km.toFixed(2) + ' km' : (km / 1.609).toFixed(2) + ' mi');
    set('hw-best', this.bestScore ? 'Best ' + fmt(this.bestScore) : '');
    { const ZN = ['Bayfront', 'Midtown', 'Harbor Bridge', 'Palm Heights', 'Solara Beach', 'Downtown'], ci = Math.floor(car.body.z / CL), k = Math.floor(((ci % SEQ.length) + SEQ.length) % SEQ.length / 5) % ZN.length, zn = ZN[SEQ[((ci % SEQ.length) + SEQ.length) % SEQ.length][0] === 'w' || SEQ[((ci % SEQ.length) + SEQ.length) % SEQ.length] === 'a' ? 2 : k];
      if (this.hudCache.zone !== zn) { this.hudCache.zone = zn; $('hw-zname').textContent = zn; const el = $('hw-zone'); el.classList.remove('new'); void el.offsetWidth; el.classList.add('new'); } }
    $('hw-hi').classList.toggle('on', this.hiT > 0.2);
    $('hw-slip').classList.toggle('on', !!this.drafting);
    const sl = !!this.drafting && !(this.game && this.game.paused);   // the air lines stop under the pause menu
    if (this.hudCache.slip !== sl) { this.hudCache.slip = sl; document.body.classList.toggle('slip', sl); }
  }
  results() {
    const units = this.units === 'kmh';
    return {
      score: Math.round(this.score),
      lines: [
        ['Distance', units ? (this.dist / 1000).toFixed(2) + ' km' : (this.dist / 1609).toFixed(2) + ' mi'],
        ['Top speed', units ? Math.round(this.top * KMH) + ' km/h' : Math.round(this.top * MPH) + ' mph'],
        ['Near misses', this.near + (this.close ? ` (${this.close} close calls)` : '')],
        ['Best combo', '×' + Math.max(1, Math.min(this.bestCombo, 10))],
        ...(this.slip > 0.5 || this.sling ? [['Slipstream', Math.round(this.slip) + ' s' + (this.sling ? ` · ${this.sling} slingshot${this.sling > 1 ? 's' : ''}` : '')]] : []),
        ['Crashes', this.crashes]
      ]
    };
  }
  // camera fly-around during the countdown: starts low in front of the car, ends in the chase position
  // 3-2-1 cutscene: three cinematic shots (front wheel close-up, rear light bar + plate, sweeping crane)
  // that land exactly on the chase camera for GO
  introCam(cam, car, k) {
    const b = car.body, gy = car.model.group.position.y, h = b.h, fx = Math.sin(h), fz = Math.cos(h);
    const at = (ang, r, y) => cam.position.set(b.x - Math.sin(h + ang) * r, gy + y, b.z - Math.cos(h + ang) * r);
    const look = (d, y) => cam.lookAt(b.x + fx * d, gy + y, b.z + fz * d);
    const fov = f => { if (Math.abs(cam.fov - f) > 0.01) { cam.fov = f; cam.updateProjectionMatrix(); } };
    const shot = Math.min(2, Math.floor(k * 3)), p = k * 3 - shot, e = p * p * (3 - 2 * p);
    if (shot === 0) { at(Math.PI - 0.7 + p * 0.35, lerp(6.4, 5.5, e), lerp(0.55, 0.7, p)); look(0.9, 0.55); fov(38); }
    else if (shot === 1) { at(-0.5 + p * 0.32, lerp(5.6, 4.5, e), lerp(0.7, 0.85, p)); look(-1.6, 0.62); fov(40); }
    else { const L = this.rig && this.rig.liftFor ? this.rig.liftFor(car, false) : 0;   // tall cars: the chase camera sits higher
      at(lerp(1.35, 0, e), lerp(8, 4.85 + L * 1.1, e), lerp(4.6, 1.52 + L, e)); look(lerp(0, 11, e), lerp(0.8, 0.95 + L * 0.45, e)); fov(lerp(50, 58 + clamp(b.speed / 70, 0, 1) * 13, e)); }
    if (shot !== this._shot) { this._shot = shot; const f = document.getElementById('flash'); if (f && shot > 0) { f.style.transition = 'none'; f.style.opacity = 0.35; requestAnimationFrame(() => { f.style.transition = 'opacity .35s'; f.style.opacity = 0; }); } }
  }

}

// ---------------------------------------------------------------- helpers ----
function beam(buf, ax, ay, az, bx, by, bz, t) {
  const a = new THREE.Vector3(ax, ay, az), d = new THREE.Vector3(bx - ax, by - ay, bz - az), len = d.length();
  const g = new THREE.BoxGeometry(t, t, len); g.applyMatrix4(new THREE.Matrix4().compose(a.addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize()), new THREE.Vector3(1, 1, 1)));
  buf.addGeo(g, C('#ffffff'));
}
// textured quad centred at (cx,cy,cz) facing direction yaw (normal = (sin yaw, 0, cos yaw)); uvs = [u0,v0,u1,v1]
function panel(buf, cx, cy, cz, w, h, yaw, uvs) {
  const nx = Math.sin(yaw), nz = Math.cos(yaw), rx = nz, rz = -nx, hw = w / 2, hh = h / 2;
  buf.quad([cx - rx * hw, cy - hh, cz - rz * hw], [cx + rx * hw, cy - hh, cz + rz * hw], [cx + rx * hw, cy + hh, cz + rz * hw], [cx - rx * hw, cy + hh, cz - rz * hw], [nx, 0, nz], uvs, C('#ffffff'));
}
const wideUV = i => { const u0 = (i % 2) * 0.5, v1 = 1 - (512 + (i >> 1) * 128) / 1024; return [u0, v1 - 0.125, u0 + 0.5, v1]; };
function wideSign(buf, x, y, zc, w, h, s, i) { panel(buf, x, y, zc, w, h, s < 0 ? Math.PI / 2 : -Math.PI / 2, wideUV(i)); }
function bladeSign(buf, xmax, xmin, y0, y1, z, i) { buf.quad([xmax, y0, z], [xmin, y0, z], [xmin, y1, z], [xmax, y1, z], [0, 0, -1], [i / 8, 0.5, (i + 1) / 8, 1], C('#ffffff')); }
function signPanel(buf, cx, cy, cz, w, h, yaw, ux, uy) { panel(buf, cx, cy, cz, w, h, yaw, [ux * 0.5, 1 - uy * 0.5 - 0.5, ux * 0.5 + 0.5, 1 - uy * 0.5]); }

// diagrid exoskeleton: white diagonal steel crossing each face of a glass tower
function diagrid(buf, x0, z0, x1, z1, ya, yb) {
  const o = 0.28, faces = [
    [u => [x0 + u, z0 - o], x1 - x0], [u => [x0 + u, z1 + o], x1 - x0],
    [u => [x0 - o, z0 + u], z1 - z0], [u => [x1 + o, z0 + u], z1 - z0]];
  for (const [P, W] of faces) {
    const nb = Math.max(1, Math.round(W / 15)), bw = W / nb, mh = Math.max(10, bw * 1.15);
    for (let y = ya; y < yb - 2; y += mh) {
      const y2 = Math.min(yb, y + mh);
      for (let k = 0; k < nb; k++) {
        const [ax, az] = P(k * bw), [bx, bz] = P((k + 1) * bw);
        beam(buf, ax, y, az, bx, y2, bz, 0.55); beam(buf, bx, y, bz, ax, y2, az, 0.55);
      }
      const [ax, az] = P(0), [bx, bz] = P(W); beam(buf, ax, y2, az, bx, y2, bz, 0.45);
    }
  }
}

// elevated transit train: 4 white cars with a lit teal window band (moves along x)
function trainMesh() {
  const body = [], win = [], dark = [];
  for (let k = 0; k < 4; k++) {
    const x = (k - 1.5) * 14.2;
    body.push(xf(new THREE.BoxGeometry(13.6, 2.6, 2.7), x, 12.35, 0));
    body.push(xf(new THREE.BoxGeometry(13.2, 0.5, 2.5), x, 13.85, 0));
    win.push(xf(new THREE.BoxGeometry(12.8, 0.95, 2.74), x, 12.75, 0));
    dark.push(xf(new THREE.BoxGeometry(12.6, 0.45, 2.3), x, 10.95, 0));
    for (const e of [-1, 1]) if (k === (e < 0 ? 0 : 3)) { const n = new THREE.CylinderGeometry(1.35, 1.35, 2.7, 16, 1, false, 0, Math.PI); n.rotateX(Math.PI / 2); n.rotateZ(e < 0 ? Math.PI / 2 : -Math.PI / 2); n.scale(1.6, 1, 1); body.push(xf(n, x + e * 6.8, 12.35, 0)); }
  }
  const g = new THREE.Group(), winM = new THREE.MeshBasicMaterial({ color: 0x8ce6ff });
  g.add(new THREE.Mesh(merge(body), new THREE.MeshStandardMaterial({ color: 0xf6f7f8, roughness: 0.25, metalness: 0.35 })));
  g.add(new THREE.Mesh(merge(win), winM));
  g.add(new THREE.Mesh(merge(dark), new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.7 })));
  g.userData = { x: -200, dir: 1, win: winM };
  return g;
}

const FAR2 = 180 * 180, FAR_CAP = 160;
const FAR_STYLE = { sport: 'car', sedan: 'car', hatch: 'car', taxi: 'car', patrol: 'car', suv: 'tall', van: 'tall', pickup: 'tall', bus: 'bus' };
const FAR_H = { sport: 1.3, sedan: 1.45, hatch: 1.48, taxi: 1.5, patrol: 1.55, suv: 1.75, van: 2.15, pickup: 1.9, bus: 3.15 };
// unit-sized car (x, z in -0.5..0.5, front toward +z, y 0..1), scaled to width / height / length per instance.
// Vertex colour 1 = paint (tinted per car), dark values = glass and tyres.
function farCarGeo(st) {
  const parts = [], add = (g, c, x, y, z) => parts.push(colorize(xf(g, x, y, z), new THREE.Color(c, c, c)));
  let wh, wl, wz;
  if (st === 'bus') {
    add(new THREE.BoxGeometry(1, 0.88, 1), 1, 0, 0.52, 0);
    add(new THREE.BoxGeometry(1.012, 0.3, 0.9), 0.06, 0, 0.66, -0.02);          // window band
    add(new THREE.BoxGeometry(0.94, 0.42, 1.006), 0.06, 0, 0.62, 0);            // windscreen / rear window
    wh = 0.3; wl = 0.085; wz = [0.33, -0.27];
  } else {
    const tall = st === 'tall', y0 = tall ? 0.11 : 0.085, y1 = 0.54, cl = tall ? 0.66 : 0.5, cz = tall ? -0.1 : -0.06;
    add(taper(1, y1 - y0, 1, 0.97, 0.96), 1, 0, (y0 + y1) / 2, 0);
    add(taper(0.86, 1 - y1, cl, 0.88, tall ? 0.9 : 0.64), 0.07, 0, (y1 + 1) / 2, cz);   // glasshouse
    add(taper(0.7, 0.03, cl * 0.5, 1, 1), 1, 0, 1.0, cz);                       // roof panel in body colour
    wh = tall ? 0.38 : 0.44; wl = tall ? 0.14 : 0.145; wz = [0.31, -0.3];
  }
  for (const z of wz) for (const x of [-0.45, 0.45]) add(new THREE.BoxGeometry(0.12, wh, wl), 0.04, x, wh / 2, z);
  return merge(parts);
}
const _tailN = new THREE.Color(), _tailB = new THREE.Color(2.6, 0.03, 0.05), _headC = new THREE.Color(1, 1, 1);
function instUpload(m, n) {
  m.count = n; m.visible = n > 0; if (!n) return;
  for (const a of [m.instanceMatrix, m.instanceColor]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
}
// soft rounded-rectangle shadow (black, alpha falls off toward the edges); u across the car, v along it
let _blob = null;
function blobTex() {
  if (_blob) return _blob;
  const W = 64, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data, ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = Math.abs((x + 0.5) / W - 0.5), v = Math.abs((y + 0.5) / H - 0.5), qx = u - 0.25, qy = v - 0.33;
    const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.1;
    const a = (1 - ss(-0.14, 0.12, sdf)) * (0.75 + 0.25 * (1 - ss(-0.2, 0, sdf))), i = (y * W + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = a * 255;
  }
  g.putImageData(img, 0, 0); _blob = new THREE.CanvasTexture(c); return _blob;
}
function palmGeometry(lo = false) {
  const trunk = [], leaves = []; let y = 0, x = 0;
  for (let i = 0; i < 7; i++) { const dx = 0.04 * (2 * i + 1), r0 = 0.28 - i * 0.017; trunk.push(xf(new THREE.CylinderGeometry(r0 - 0.017, r0, 1.32, lo ? 4 : 6, 1, true), x + dx / 2, y + 0.65, 0, 0, 0, -Math.atan2(dx, 1.3))); x += dx; y += 1.3; }
  if (!lo) for (let i = 0; i < 4; i++) trunk.push(xf(new THREE.IcosahedronGeometry(0.22, 0), x + Math.cos(i * 1.7) * 0.3, y - 0.35, Math.sin(i * 1.7) * 0.3));
  const nf = lo ? 9 : 12;
  for (let k = 0; k < nf; k++) { // textured fronds that arch up and droop at the tips
    const len = 5.0 + (k % 3) * 0.5, g = new THREE.PlaneGeometry(len, 2.3, lo ? 3 : 6, 2), p = g.attributes.position, up = 0.32 + (k % 4) * 0.1;
    for (let i = 0; i < p.count; i++) { const t = (p.getX(i) + len / 2) / len, L = t * len, wy = p.getY(i), wf = Math.min(1, t / 0.1) * (1 - t * 0.45); p.setXYZ(i, L, L * up - L * L * 0.105 - Math.abs(wy * wf) * 0.4, wy * wf); }
    g.computeVertexNormals(); leaves.push(xf(g, x, y, 0, 0, k / nf * Math.PI * 2 + (k % 2) * 0.22, 0));
  }
  return { trunk: merge(trunk), leaf: merge(leaves) };
}

// palm frond: central rib with leaflets, transparent between them (u along the frond, v across)
function frondTex() {
  return canvasTex(512, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#6c7a3a'; g.lineWidth = 4; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    for (let x = 14; x < w - 6; x += 6) {
      const t = x / w, L = 60 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.5) + 4;
      for (const sd of [-1, 1]) {
        const gr = 70 + Math.random() * 50 | 0, c = `rgb(${38 + Math.random() * 30 | 0},${gr + 40},${30 + Math.random() * 20 | 0})`;
        g.strokeStyle = c; g.lineWidth = 3.2 * (1 - t * 0.5);
        g.beginPath(); g.moveTo(x, h / 2); g.quadraticCurveTo(x + L * 0.25, h / 2 + sd * L * 0.6, x + L * 0.55, h / 2 + sd * L); g.stroke();
      }
    }
  }, { repeat: false });
}

function ferrisWheel() {
  const g = new THREE.Group(), wheel = new THREE.Group(), R = 26, n = 24;
  const steel = new THREE.MeshStandardMaterial({ color: 0xe8e8ee, roughness: 0.4, metalness: 0.5 });
  wheel.add(new THREE.Mesh(merge([
    xf(new THREE.TorusGeometry(R, 0.45, 8, 96), 0, 0, 1.2), xf(new THREE.TorusGeometry(R, 0.45, 8, 96), 0, 0, -1.2),
    ...Array.from({ length: n }, (_, k) => xf(new THREE.CylinderGeometry(0.12, 0.12, R * 2, 5), 0, 0, 1.2, 0, 0, k / n * Math.PI)),
    ...Array.from({ length: n }, (_, k) => xf(new THREE.CylinderGeometry(0.12, 0.12, R * 2, 5), 0, 0, -1.2, 0, 0, k / n * Math.PI)),
    new THREE.CylinderGeometry(1.4, 1.4, 3.4, 16).rotateX(Math.PI / 2)
  ]), steel));
  const lights = [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ color: 0xffffff }));
  wheel.add(new THREE.Mesh(xf(new THREE.TorusGeometry(R + 0.7, 0.22, 6, 128), 0, 0, 1.25), lights[0]));
  wheel.add(new THREE.Mesh(xf(new THREE.TorusGeometry(R * 0.62, 0.16, 6, 96), 0, 0, 1.25), lights[1]));
  wheel.add(new THREE.Mesh(merge(Array.from({ length: n }, (_, k) => xf(new THREE.CylinderGeometry(0.1, 0.1, R * 2, 4), 0, 0, 1.4, 0, 0, k / n * Math.PI))), lights[2]));
  const cabs = merge(Array.from({ length: n }, (_, k) => { const a = k / n * Math.PI * 2; return xf(new THREE.BoxGeometry(2.4, 2.6, 2.6), Math.cos(a) * R, Math.sin(a) * R - 1.8, 0); }));
  wheel.add(new THREE.Mesh(cabs, new THREE.MeshStandardMaterial({ color: 0xfff2e0, emissive: 0xffc890, emissiveIntensity: 0.45, roughness: 0.5 })));
  wheel.rotation.y = Math.PI / 2; // wheel plane parallel to the road
  const spin = new THREE.Group(); spin.add(wheel); g.add(spin);
  for (const s of [-1, 1]) g.add(new THREE.Mesh(xf(new THREE.CylinderGeometry(0.6, 0.9, 34, 8), 0, -15, s * 8, s * 0.42, 0, 0), steel));
  g.userData = { lights, spin };
  return g;
}

function skylineTex(seed, far, day = false) {
  const R = makeRng(seed);
  const t = canvasTex(2048, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    let x = 0;
    while (x < w) {
      const bw = R.range(26, 110), bh = R.range(far ? 120 : 70, far ? 470 : 360), top = h - bh;
      if (day) { // hazy sunset silhouettes: warm pink-lilac, lit on the sun side, a few glowing windows
        const k = R() * 14 | 0, base = far ? [214 + k, 160 + k, 176 + k] : [178 + k, 128 + k, 150 + k];
        const gr = g.createLinearGradient(x, 0, x + bw, 0); gr.addColorStop(0, `rgb(${base[0] + 14},${base[1] + 8},${base[2] - 4})`); gr.addColorStop(1, `rgb(${base[0] - 18},${base[1] - 16},${base[2] - 6})`);
        g.fillStyle = gr; g.fillRect(x, top, bw, bh);
        for (let yy = top + 8; yy < h - 6; yy += far ? 8 : 10) { g.fillStyle = `rgba(255,255,255,${far ? 0.05 : 0.08})`; g.fillRect(x + 2, yy, bw - 4, 2); }
        for (let yy = top + 8; yy < h - 6; yy += far ? 9 : 12) for (let xx = x + 5; xx < x + bw - 5; xx += far ? 7 : 9) if (R() < 0.05) { g.fillStyle = `rgba(255,210,150,${0.4 + R() * 0.4})`; g.fillRect(xx, yy, far ? 3 : 4, far ? 4 : 6); }
        x += bw + R.range(-10, 14); continue;
      }
      g.fillStyle = far ? `rgb(${44 + R() * 14 | 0},${24 + R() * 10 | 0},${66 + R() * 16 | 0})` : `rgb(${22 + R() * 10 | 0},${14 + R() * 8 | 0},${38 + R() * 12 | 0})`;
      g.fillRect(x, top, bw, bh);
      if (R() < 0.3) { g.fillRect(x + bw / 2 - 2, top - 26, 4, 26); g.fillStyle = '#ff3040'; g.fillRect(x + bw / 2 - 3, top - 30, 6, 6); }
      // lit windows
      const cols = ['rgba(255,214,150,', 'rgba(170,220,255,', 'rgba(255,170,230,'];
      for (let yy = top + 8; yy < h - 6; yy += far ? 9 : 12) for (let xx = x + 5; xx < x + bw - 5; xx += far ? 7 : 9) if (R() < (far ? 0.22 : 0.3)) { g.fillStyle = R.pick(cols) + (0.5 + R() * 0.5) + ')'; g.fillRect(xx, yy, far ? 3 : 4, far ? 4 : 6); }
      if (R() < 0.18) { g.fillStyle = R.pick(['#ff4fa3', '#45e8ff', '#b26bff']); g.fillRect(x, top, bw, 3); }
      x += bw + R.range(-10, 14);
    }
  });
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

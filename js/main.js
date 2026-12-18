// Game engine: renderer, systems wiring, game state and the main loop.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { setAniso, clamp, lerp, rand, store } from './util.js';
import { buildCity } from './city.js';
import { Sky } from './sky.js';
import { Car } from './vehicle.js';
import { carById, TRAFFIC_GLB } from './carModels.js';
import { collideStatic, collideBodies } from './physics.js';
import { CameraRig, CAM_NAMES } from './camera.js';
import { Input } from './input.js';
import { nx, nearestNode, RH, LANE } from './world.js';
import { Signals, Traffic } from './traffic.js';
import { Police } from './police.js';
import { HUD } from './hud.js';
import { FX } from './fx.js';
import { Audio } from './audio.js';
import { Modes } from './modes.js';
import { UI } from './ui.js';
import { makeGradePass, patchFogTree, EnvProbe, makeRoadReflector, patchRoadMaterial, reflU, LAYER_DETAIL, LAYER_NOREFL } from './look.js';
import { Showroom } from './showroom.js';
import { BigMap } from './bigmap.js';
import { preloadGLB } from './glbCar.js';
import { Leaderboard } from './leaderboard.js';
import { Highway } from './highway.js';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import { loginGate } from './account.js';
import { Wreck, WRECK_STYLES } from './wreck.js';
import { setPlateText } from './plate.js';
import { PixelPass, PixelMaskPass, setPixelCarsOn, pixelCarsOn, setPixelFill, setPixelLight, keepPixelMark } from './pixelcars.js';
import { RearSprite } from './carSprites.js';
import { MenuScene } from './menuScene.js';

const $ = id => document.getElementById(id);
const loadStep = (p, t) => { $('loadbar').style.width = p + '%'; if (t) $('loadtext').textContent = t; };
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

// ---------- persistent profile + settings ----------
const DEFAULT_SETTINGS = { pixel: true, wreck: 'fireball', quality: 'auto', units: 'mph', weather: 'clear', time: 'sunset', traffic: 'normal', police: true, volume: 0.8, shake: true, fps: false, sens: 1, assist: 'grip', cam: 'normal' };
const settings = Object.assign({}, DEFAULT_SETTINGS, store('settings') || {});
setPixelCarsOn(settings.pixel);
// one-time: switch existing players to the new neon-night look (can be changed back in Settings)
if (!settings.v4) { settings.v4 = true; }
// one-time: golden-hour sunset look (like the highway video) and grip handling (no drifting) for everyone
if (!settings.v7) { settings.time = 'sunset'; settings.weather = 'clear'; settings.assist = 'grip'; settings.v7 = true; }
// sign in first: each driver has their own save, and their name goes on the number plate
const user = await loginGate();
setPlateText(user.name);
const PKEY = 'profile:' + user.id;
const profile = Object.assign({ cash: 5000, owned: ['vortex'], car: 'vortex', custom: {}, upgrades: {}, best: {} }, store(PKEY) || {});
profile.driver = user.name;
const saveProfile = () => store(PKEY, profile), saveSettings = () => store('settings', settings);
// one-time gift: $3,000,000 added to every save (new or existing)
// driver level: experience from Neon Highway runs (older saves start from their best run)
if (profile.xp == null) { profile.xp = Math.round(((profile.best && profile.best.highway) || 0) / 10); saveProfile(); }
if (!profile.gift3m) { profile.cash = (profile.cash || 0) + 3000000; profile.gift3m = true; saveProfile(); }
// one-time: everyone gets the Nova GT (real 3D model) and starts in it
if (!profile.gotNova) { if (!profile.owned.includes('nova')) profile.owned.unshift('nova'); profile.car = 'nova'; profile.gotNova = true; saveProfile(); }
// online leaderboard (connects in the background; shows this device's drivers until it can)
const leaderboard = new Leaderboard({ profile });

function pickQuality(renderer) {
  if (settings.quality !== 'auto') return settings.quality;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 820);
  if (mobile) return 'low';
  // pick a starting level from the graphics chip (adaptive resolution fine-tunes from there)
  try {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'), r = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    if (/SwiftShader|llvmpipe|softpipe|Basic Render/i.test(r)) return 'low';
    if (/Intel/i.test(r) && !/Iris\(R\) Xe|Iris Xe|Arc/i.test(r)) return 'medium';
  } catch (e) { /* unknown chip: keep high */ }
  return 'high';
}

async function boot() {
  loadStep(10, 'Starting the renderer…'); await nextFrame();
  // no MSAA on the canvas: the scene is drawn into the post-processing targets, so edges are smoothed by FXAA in the grade pass instead
  const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: false, powerPreference: 'high-performance' });
  const quality = pickQuality(renderer);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = quality !== 'low'; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  setAniso(Math.min(quality === 'low' ? 2 : 8, renderer.capabilities.getMaxAnisotropy()));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 3000);
  camera.layers.enable(LAYER_DETAIL); camera.layers.enable(LAYER_NOREFL);   // the main view draws every layer
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera); composer.addPass(renderPass);
  // pixel-art cars (pixelcars.js): the mask is read straight after the scene, the cells are drawn last. Needs the scene
  // drawn into a float target, since the car's marker is a negative alpha.
  const pixelMask = new PixelMaskPass(), pixelPass = new PixelPass(pixelMask), pixelOk = composer.renderTarget1.texture.type === THREE.HalfFloatType || composer.renderTarget1.texture.type === THREE.FloatType;
  if (pixelOk) composer.addPass(pixelMask);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.6, 0.88); if (quality !== 'low') composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = makeGradePass(); composer.addPass(grade);
  if (pixelOk) composer.addPass(pixelPass);
  const probe = quality === 'low' ? null : new EnvProbe(renderer, quality === 'high' ? 192 : 128);
  let pixelRatio = Math.min(devicePixelRatio, quality === 'high' ? 1.25 : quality === 'medium' ? 1 : 0.9);

  const carModels = preloadGLB('assets/car_nova.glb.js'), trafficModels = preloadGLB(TRAFFIC_GLB); // download the real car models while the city builds
  loadStep(25, 'Building Solara Bay…'); await nextFrame();
  const sky = new Sky(scene, renderer, quality);
  // sun lens flare (hidden automatically when buildings block the sun)
  let flare = null;
  if (quality !== 'low') {
    const tex = (draw) => { const c = document.createElement('canvas'); c.width = c.height = 128; draw(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
    const glow = tex(g => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,250,235,1)'); gr.addColorStop(0.12, 'rgba(255,220,170,.85)'); gr.addColorStop(0.4, 'rgba(255,150,110,.18)'); gr.addColorStop(1, 'rgba(255,120,120,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
    const ring = tex(g => { const gr = g.createRadialGradient(64, 64, 34, 64, 64, 60); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,200,230,.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
    const hex = tex(g => { g.fillStyle = 'rgba(255,190,150,.35)'; g.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; g.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56); } g.fill(); });
    flare = new Lensflare();
    flare.addElement(new LensflareElement(glow, 340, 0, new THREE.Color(1, 0.86, 0.72)));
    flare.addElement(new LensflareElement(ring, 160, 0.35, new THREE.Color(1, 0.7, 0.9)));
    flare.addElement(new LensflareElement(hex, 60, 0.6, new THREE.Color(0.9, 0.7, 1)));
    flare.addElement(new LensflareElement(hex, 90, 0.75, new THREE.Color(1, 0.8, 0.6)));
    flare.addElement(new LensflareElement(ring, 120, 1.0, new THREE.Color(0.7, 0.8, 1)));
    scene.add(flare);
  }
  const preCity = new Set(scene.children);
  const city = buildCity(scene, quality);
  const cityObjs = scene.children.filter(o => !preCity.has(o));   // the old free-roam city: not drawn (or even walked) while on the highway
  // glossy / wet road reflections (planar reflection of the city at reduced resolution)
  const reflScale = quality === 'high' ? 0.4 : quality === 'medium' ? 0.3 : 0;
  const reflector = reflScale ? makeRoadReflector(Math.round(innerWidth * reflScale), Math.round(innerHeight * reflScale), city.lod.map(l => l.mesh).concat(flare ? [flare] : [])) : null;
  if (reflector) scene.add(reflector);
  reflU.reflOn.value = reflector ? 1 : 0;
  for (const [m, k] of [[city.mats.road, 1], [city.mats.asphalt, 1], [city.mats.walk, 0.45], [city.mats.plaza, 0.6]]) if (m) patchRoadMaterial(m, k);
  loadStep(70, 'Spawning traffic…'); await nextFrame();
  await trafficModels;
  const signals = new Signals(city);
  const traffic = new Traffic(scene, city, signals, quality);
  const police = new Police(scene, traffic);
  const fx = new FX(scene, city);
  const hud = new HUD(city);
  const audio = new Audio();
  const input = new Input();
  const rig = new CameraRig(camera);
  const showroom = new Showroom(renderer, $('c'), quality); showroom.artEl = $('g-art');
  const bigmap = new BigMap(city);

  // ---------- game state ----------
  const game = {
    state: 'menu', mode: 'roam', assist: settings.assist, cash: profile.cash, target: null, route: null, paused: false,
    drift: { on: false, pts: 0, mul: 1, t: 0, end: 0, total: 0 }, nearT: 0, stats: {}, showFps: settings.fps, lightsAuto: true
  };
  let car = null;
  function spawnPlayer(id, x, z, h) {
    if (car) car.dispose();
    car = new Car(scene, carById(id), profile.custom[id] || {}, profile.upgrades[id] || {}, { player: true });
    car.place(x, z, h); fx.reset(); game.wrecked = false;
    keepPixelMark(car.model.group);   // its beams and nitro glow leave the pixel-car marker alone
    if (probe) for (const m of [car.model.paint, car.model.glass, car.model.rimMat]) { m.envMap = probe.texture; m.needsUpdate = true; }
    return car;
  }
  loadStep(88, 'Loading car models…'); await carModels;
  const START = { x: nx(6) - LANE[1], z: nx(4) + 30, h: 0 };
  spawnPlayer(profile.owned.includes(profile.car) ? profile.car : profile.owned[0] || 'nova', START.x, START.z, START.h);
  rig.snap(car);

  const modes = new Modes({ game, hud, audio, police, traffic, fx, scene, city, profile, saveProfile, getCar: () => car, sky, signals, rig });
  const highway = new Highway({ scene, city, quality, audio, hud, rig }); modes.highway = highway; highway.fx = fx; highway.game = game;
  const wreck = new Wreck(scene, fx, audio);
  const menuScene = new MenuScene(renderer);   // the pixel-art title screen (its own little 2D renderer)
  const menuEl = document.getElementById('menu'), menuSide = menuEl.querySelector('.menu-side'); menuScene.mount(menuEl);
  const rearSprite = new RearSprite(scene);   // picture-style rear art of the picture cars, seen from the chase camera
  modes.wreckHold = () => wreck.active && wreck.t < (wreck.style === 'shatter' ? 3.0 : 3.2);
  // GO!: launch with a nitro burst out of the exhausts
  modes.onGo = () => { if (highway.active) { car.boostK = 1; audio.boostKick(); audio.whoosh(0.2); rig.kick = 1; } };

  // ---------- environment (weather + time of day) ----------
  const env = { timeSpeed: 0, rainTarget: 0, cloudTarget: 0.25, dynT: 0 };
  function applyEnvironment(snap) {
    const t = settings.time;
    if (t === 'cycle') env.timeSpeed = 60; else { env.timeSpeed = 0; if (snap) sky.time = { sunset: 17.7, day: 12.5, morning: 8, neon: 20.4, night: 22.5 }[t] ?? 20.4; }
    const w = settings.weather;
    env.rainTarget = w === 'rain' ? 0.9 : w === 'storm' ? 1 : 0;
    if (w !== 'dynamic') env.cloudTarget = w === 'clear' ? 0.2 : w === 'cloudy' ? 0.75 : w === 'rain' ? 0.85 : 1;
    else env.dynT = 0;
    if (snap) { sky.cloud = env.cloudTarget; sky.rain = env.rainTarget; fx.wet = sky.rain > 0.2 ? 1 : 0; }
  }
  applyEnvironment(true);
  function updateEnvironment(dt) {
    if (settings.weather === 'dynamic') {
      env.dynT -= dt;
      if (env.dynT <= 0) { env.dynT = rand(60, 150); const r = Math.random(); env.cloudTarget = r < 0.4 ? 0.2 : r < 0.7 ? 0.65 : 0.92; env.rainTarget = env.cloudTarget > 0.8 ? rand(0.5, 1) : 0; }
    }
    sky.cloud = lerp(sky.cloud, env.cloudTarget, 1 - Math.exp(-dt * 0.15));
    sky.rain = lerp(sky.rain, env.rainTarget * clamp((sky.cloud - 0.5) / 0.3, 0, 1), 1 - Math.exp(-dt * 0.2));
    if (sky.rain < 0.01) sky.rain = 0;
  }

  // ---------- settings application ----------
  function applySettings() {
    setPixelCarsOn(settings.pixel);
    hud.units = settings.units; highway.units = settings.units; police.enabled = settings.police && modes.policeAllowed();
    traffic.target = { off: 0, light: 22, normal: 40, heavy: 58 }[settings.traffic] ?? 40;
    if (traffic.target === 0) traffic.clear();
    audio.setVolume(settings.volume); rig.shakeMul = settings.shake ? 1 : 0; rig.high = settings.cam === 'high'; game.showFps = settings.fps; game.assist = settings.assist;
    applyEnvironment(false);
  }
  applySettings();

  // ---------- input actions ----------
  input.on(a => {
    if (a === 'touch') document.body.classList.add('touch');
    audio.start();
    if (game.state !== 'drive' || game.paused) { ui.onKey(a); return; }
    if (a === 'camera') { rig.next(); hud.notify(CAM_NAMES[rig.mode], 'cyan'); }
    else if (a === 'lights') { car.headlights = !car.headlights; game.lightsAuto = false; audio.blip(car.headlights ? 1200 : 800, 0.06, 0.05); }
    else if (a === 'assist') { /* highway only: lane handling, no drift mode */ }
    else if (a === 'reset') { if (highway.active) { if (!modes.frozen) { highway.resetPlayer(car); rig.snap(car); hud.notify('Car reset', 'cyan'); } } else resetCar(); }
    else if (a === 'pause') ui.pause();
        else if (a === 'blur') ui.pause();
  });
  function resetCar() { // put the car back on the nearest road lane, upright and stopped
    const [i, j] = nearestNode(car.x, car.z), b = car.body;
    const ns = Math.abs(b.x - nx(i)) < Math.abs(b.z - nx(j));
    const dir = ns ? (Math.cos(b.h) >= 0 ? 1 : 3) : (Math.sin(b.h) >= 0 ? 0 : 2);
    let x = b.x, z = b.z;
    if (ns) { x = nx(i) + (dir === 1 ? -LANE[1] : LANE[1]); if (Math.abs(z - nx(j)) < RH + 6) z = nx(j) + (dir === 1 ? 14 : -14); }
    else { z = nx(j) + (dir === 0 ? LANE[1] : -LANE[1]); if (Math.abs(x - nx(i)) < RH + 6) x = nx(i) + (dir === 0 ? 14 : -14); }
    const h = [Math.PI / 2, 0, -Math.PI / 2, Math.PI][dir];
    for (const w of car.model.wheels) fx.skids.end('p' + w.side + w.front);
    const nitro = b.nitro; car.place(clamp(x, -660, 660), clamp(z, -660, 660), h); b.nitro = nitro; rig.snap(car); hud.notify('Car reset', 'cyan');
    game.wrecked = car.damage >= 100;
  }

  // ---------- damage / scoring helpers ----------
  function damage(sp, x, z, nxv = 0, nzv = 0) {
    if (sp < 3) return;
    fx.impact(x, z, 0.6, sp, nxv, nzv); audio.hit(sp); rig.bump(Math.min(1, sp / 22) * rig.shakeMul);
    if (sp < 4.5) return;
    const amt = (sp - 4) * 0.9 / car.body.armor;
    car.damage = Math.min(100, car.damage + amt);
    car.dent(x, z, sp * 0.008);
    if (game.drift.on && sp > 5) { game.drift.on = false; game.drift.pts = 0; hud.notify('Drift failed', 'red'); }
    modes.onCrash(sp);
    if (car.damage >= 100 && !game.wrecked) { game.wrecked = true; hud.notify(highway.active ? 'Wrecked!' : 'Vehicle wrecked — press R / repair in garage', 'red'); modes.onWrecked(); if (highway.active) { let l = 0, r = 0; for (const a of highway.cars) { if (Math.abs(a.z - car.z) > 35) continue; const w = a.type === 'bus' || a.type === 'van' ? 3 : 1; if (a.x > car.x) l += w; else r += w; } wreck.start(car, settings.wreck, rig, l <= r ? -1 : 1); highway.slowT = 0; highway.timeScale = 1; } }   // the wreck animation owns the slow motion
  }
  function award(n, why, kind = 'gold') { if (n <= 0) return; game.cash += n; profile.cash = game.cash; hud.notify(`${why} +$${n.toLocaleString('en-US')}`, kind); }
  game.award = award;
  function driftScore(dt) {
    const b = car.body, D = game.drift, ang = Math.abs(b.beta);
    const drifting = b.speed > 9 && ang > 0.22 && ang < 1.7 && b.vF > 0 && !b.reverse;
    if (drifting) {
      if (!D.on) { D.on = true; D.pts = 0; D.mul = 1; D.t = 0; }
      D.t += dt; D.end = 0; D.mul = Math.min(5, 1 + Math.floor(D.t / 1.6));
      D.pts += dt * b.speed * ang * 9 * D.mul;
      b.nitro = Math.min(b.nitroCap, b.nitro + dt * 0.06);
    } else if (D.on) {
      D.end += dt;
      if (D.end > 0.9) { D.on = false; const pts = Math.round(D.pts); if (pts > 150) { D.total += pts; game.stats.drift = (game.stats.drift || 0) + pts; award(Math.round(pts / 10), `Drift ${pts.toLocaleString('en-US')}`, 'gold'); modes.onDrift(pts); } }
    }
    hud.cls('drift', 'on', D.on && D.pts > 60);
    if (D.on) { hud.set('drift-pts', Math.round(D.pts).toLocaleString('en-US')); hud.set('drift-mul', 'Drift ×' + D.mul); }
  }
  function nearMiss(dt) {
    game.nearT -= dt; const b = car.body; if (b.speed < 22 || game.nearT > 0) return;
    const fx_ = Math.sin(b.h), fz = Math.cos(b.h);
    for (const a of traffic.cars) {
      if (a.wreck || a.nm) continue;
      const dx = a.x - b.x, dz = a.z - b.z; if (Math.abs(dx) > 8 || Math.abs(dz) > 8) continue;
      const along = dx * fx_ + dz * fz, lat = Math.abs(-dx * fz + dz * fx_) - (a.w / 2 + b.halfW);
      if (Math.abs(along) < 2.5 && lat > 0 && lat < 1.3) { a.nm = 1; game.nearT = 0.4; b.nitro = Math.min(b.nitroCap, b.nitro + 0.12); award(Math.round(30 + b.speed * 2), 'Near miss', 'cyan'); audio.whoosh(0.12); game.stats.near = (game.stats.near || 0) + 1; modes.onNear(); break; }
    }
  }

  // ---------- per-step simulation ----------
  const playerObs = { x: 0, z: 0, h: 0, l: 4.6, w: 2, v: 0, player: true };
  let interX = null, patrolT = 0, honkT = 0;
  function update(dt) {
    window.__g.simT = (window.__g.simT || 0) + dt;
    if (highway.attractOn) { highway.attractStep(dt, car, sky.night); car.sync(dt, sky.night); return; }   // menu backdrop: the car cruises the highway
    const driving = game.state === 'drive' && !modes.frozen;
    let inp = window.__g.auto || input.read(dt, settings.sens);
    if (wreck.active) inp = { throttle: 0, brake: 0.85, steer: 0, handbrake: false, boost: false };   // a wrecked car skids to a stop under the effect
    if (!driving || game.wrecked) inp = { throttle: 0, brake: game.state === 'drive' && !modes.frozen ? 0.6 : 0, steer: 0, handbrake: !driving, boost: false };
    const b = car.body;
    // nitro: drains while held, recharges slowly (and from drifts / near misses)
    b.boosting = !!inp.boost && inp.throttle > 0.1 && b.nitro > 0.02 && !b.reverse;
    if (b.boosting) { b.nitro = Math.max(0, b.nitro - dt * 0.22); if (!game.wasBoost) { audio.whoosh(0.18); audio.boostKick(); rig.kick = Math.min(1, (rig.kick || 0) + 0.35); } fx.boost(car); }
    else b.nitro = Math.min(b.nitroCap, b.nitro + dt * 0.018);
    game.wasBoost = b.boosting;
    if (highway.active) inp = { ...inp, brake: Math.max(inp.brake, inp.handbrake ? 1 : 0), handbrake: false };   // no handbrake slides on the highway
    car.input = inp;
    b.step(dt, inp, { assist: game.assist, gripMul: 1 - fx.wet * 0.18, arcade: highway.active });
    if (!Number.isFinite(b.x + b.z + b.vx + b.vz + b.w + b.h)) { b.reset(START.x, START.z, START.h); resetCar(); }
    const hit = collideStatic(b);
    if (hit.speed > 2) damage(hit.speed, hit.hit.x, hit.hit.z, hit.hit.nx, hit.hit.nz);
    if (highway.active) { // Neon Highway: its own traffic, scoring and rules
      if (modes.cd > 0 && game.state === 'drive') highway.cruise(b);   // rolling start during the countdown
      for (const r of highway.update(dt, car, driving && !game.wrecked, sky.night)) damage(r.speed, r.x, r.z);
      modes.update(dt);
      car.sync(dt, sky.night); fx.car(dt, car, 'p');
      if (game.lightsAuto) car.headlights = sky.night > 0.35 || sky.rain > 0.6;
      if (driving) { game.stats.top = Math.max(game.stats.top || 0, car.speed); game.stats.dist = (game.stats.dist || 0) + car.speed * dt; }
      return;
    }
    // traffic + signals
    signals.update(dt);
    Object.assign(playerObs, { x: car.x, z: car.z, h: car.h, v: car.speed, l: car.def.L, w: car.def.W });
    const obs = [playerObs]; for (const u of police.units) obs.push({ x: u.car.x, z: u.car.z, h: u.car.h, l: 4.9, w: 2, v: u.car.speed });
    traffic.update(dt, obs, sky.night, car.x, car.z);
    honkT -= dt;
    for (const a of traffic.cars) {
      if (a.honk > 1.2 && honkT <= 0 && Math.hypot(a.x - car.x, a.z - car.z) < 30) { audio.horn(0.07, 0.35); honkT = 3; a.honk = -3; }
      if (Math.abs(a.x - car.x) < 9 && Math.abs(a.z - car.z) < 9) {
        const tb = traffic.makeBody(a), r = collideBodies(b, tb, 0.25);
        if (r) {
          traffic.knock(a, tb);
          if (r.speed > 2) { damage(r.speed, r.x, r.z); if (!a.hitByPlayer) { a.hitByPlayer = 1; game.stats.hits = (game.stats.hits || 0) + 1; if (police.witness(car.x, car.z)) police.addHeat(a.type === 'patrol' ? 45 : 15, a.type === 'patrol' ? 'Rammed a patrol car' : 'Hit and run'); } }
        }
      }
      for (const u of police.units) if (Math.abs(a.x - u.car.x) < 9 && Math.abs(a.z - u.car.z) < 9) { const tb = traffic.makeBody(a); if (collideBodies(u.car.body, tb, 0.2)) traffic.knock(a, tb); }
    }
    // traffic violations
    const [ni, nj] = nearestNode(car.x, car.z), inX = Math.abs(car.x - nx(ni)) < RH && Math.abs(car.z - nx(nj)) < RH;
    if (driving && inX && interX !== ni * 100 + nj && car.speed > 6) {
      const k = Math.abs(b.vx) > Math.abs(b.vz) ? (b.vx > 0 ? 0 : 2) : (b.vz > 0 ? 1 : 3);
      if (signals.light(ni, nj, k) === 'R') { game.stats.reds = (game.stats.reds || 0) + 1; if (police.witness(car.x, car.z, 90)) police.addHeat(12, 'Ran a red light'); }
    }
    interX = inX ? ni * 100 + nj : null;
    patrolT -= dt;
    if (driving && car.speed > 33 && patrolT <= 0 && traffic.cars.some(c => c.type === 'patrol' && !c.wreck && Math.hypot(c.x - car.x, c.z - car.z) < 45)) { police.addHeat(police.level ? 10 : 12, 'Speeding'); patrolT = 4; }
    // police
    police.update(dt, car, null, game.mode, sky.night);
    for (const e of police.events) {
      if (e.type === 'ram') { damage(e.speed, e.x, e.z); if (e.speed > 6) police.addHeat(8, 'Assaulting an officer'); }
      else if (e.type === 'level') { hud.notify(e.reason ? e.reason + '!' : 'Wanted', 'red'); audio.blip(440, 0.1, 0.25, 'square'); }
      else if (e.type === 'evaded') { award(400 * e.level, 'Police evaded', 'cyan'); audio.chime(true); modes.onEvade(e.level); }
      else if (e.type === 'busted') modes.onBusted();
    }
    if (driving) { driftScore(dt); nearMiss(dt); }
    modes.update(dt);
    car.sync(dt, sky.night);
    fx.car(dt, car, 'p');
    for (const u of police.units) if (u.car.speed > 8) fx.car(dt, u.car, u);
    if (game.lightsAuto) car.headlights = sky.night > 0.35 || sky.rain > 0.6;
    if (driving) { game.stats.top = Math.max(game.stats.top || 0, car.speed); game.stats.dist = (game.stats.dist || 0) + car.speed * dt; }
  }

  // ---------- render loop ----------
  function resize() { const w = innerWidth, h = innerHeight; if (reflector) reflector.getRenderTarget().setSize(Math.round(w * reflScale * pixelRatio), Math.round(h * reflScale * pixelRatio)); renderer.setPixelRatio(pixelRatio); renderer.setSize(w, h, false); composer.setPixelRatio(pixelRatio); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); grade.uniforms.res.value.set(1 / Math.max(1, Math.round(w * pixelRatio)), 1 / Math.max(1, Math.round(h * pixelRatio))); }
  addEventListener('resize', resize); resize();
  let last = performance.now(), frames = 0, fpsT = 0, slowT = 0, fastT = 0, lowPerf = false; const maxRatio = pixelRatio; const _pp = new THREE.Vector3(); const propMeshes = city.lod.map(l => l.mesh).concat(reflector ? [reflector] : [], flare ? [flare] : []);
  const adapt = settings.quality === 'auto';
  function sirenInfo() {
    let best = null, bd = 1e9;
    for (const u of police.units) if (u.car.siren) { const d = Math.hypot(u.car.x - car.x, u.car.z - car.z); if (d < bd) { bd = d; best = u; } }
    if (!best) return { sirenDist: 1e9, sirenPan: 0, sirenClosing: 0 };
    const dx = best.car.x - car.x, dz = best.car.z - car.z, rx = -Math.cos(rig.yaw), rz = Math.sin(rig.yaw);
    const rvx = best.car.body.vx - car.body.vx, rvz = best.car.body.vz - car.body.vz;
    return { sirenDist: bd, sirenPan: -(dx * rx + dz * rz) / Math.max(bd, 1), sirenClosing: -(dx * rvx + dz * rvz) / Math.max(bd, 1) };
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000, rdt = Math.min(0.05, raw); last = now;
    // the title screen is pixel art drawn on its own canvas: the 3D world is not rendered behind it
    const pixMenu = game.state === 'menu' && !menuEl.hidden && !menuSide.hidden && !bigmap.open;
    if (!game.paused) {
      const steps = window.__g.simSteps || 1;   // test hook: several fixed updates per rendered frame
      const ts = (highway.active ? highway.timeScale : 1) * wreck.timeScale();   // slow motion after highway crashes / during the wreck animation
      if (!pixMenu) for (let i = 0; i < steps; i++) update((steps > 1 ? 1 / 30 : rdt) * ts);   // nothing 3D moves behind the pixel title screen
      else window.__g.simT = (window.__g.simT || 0) + rdt;
      wreck.update(rdt * ts, rdt);
      updateEnvironment(rdt);
      sky.time = (sky.time + rdt * env.timeSpeed / 3600 + 24) % 24;
      const gu = grade.uniforms;
      gu.time.value = (gu.time.value + rdt) % 100; gu.aspect.value = camera.aspect;
      if (pixMenu) menuScene.render(rdt);
      else if (game.state === 'garage') {   // studio showroom: the city is not rendered
        renderPass.scene = showroom.scene; renderPass.camera = showroom.cam;
        showroom.update(rdt, camera.aspect, ui.inspecting);
        gu.speed.value = 0; gu.night.value = 0;
      } else {
        renderPass.scene = scene; renderPass.camera = camera;
        rig.kick = Math.max(0, (rig.kick || 0) - rdt * 2.2);
        if (game.state === 'drive') {
          if (wreck.camera(camera, rdt)) { /* wreck cinematic owns the camera */ }
          else if (highway.active && modes.cd > 0.5 && !modes.result) highway.introCam(camera, car, clamp(1 - (modes.cd - 0.5) / 3, 0, 1));
          else { rig.hw = highway.active; if (highway.active && !highway.introDone) { highway.introDone = true; rig.snap(car); } rig.update(rdt, car, false, (car.body.boosting ? 9 : 0) + rig.kick * 5); }
        }
        else { if (rig._cock) { car.model.setCockpit(false); rig._cock = false; } ui.menuCamera(rdt, camera, car); }
        const cine = game.state === 'drive' && ((highway.active && modes.cd > 0.5 && !modes.result) || wreck.active);
        if (cine !== game.cine) { game.cine = cine; document.body.classList.toggle('cine', cine); }
        if (wreck.active !== game.wreckCls) { game.wreckCls = wreck.active; document.body.classList.toggle('wrecking', wreck.active); }   // also moves the results card aside (css)
        const onHw = highway.active || highway.attractOn;
        sky.sunYaw = onHw ? 0.42 : null;   // on the highway the low sun sits ahead, over the far end of the road
        if (onHw !== game.onHw) { game.onHw = onHw; traffic.setVisible(!onHw); for (const o of cityObjs) o.visible = !onHw; }
        // highway look: crisper air and a punchier grade so the towers read in detail
        gu.contrast.value = onHw ? 1.12 : 1.06; gu.sat.value = onHw ? 1.22 : 1.16;
        sky.update(rdt, camera.position, car.model.group.position, 0);
        scene.fog.near = sky.fogNear * (onHw ? 1.35 : 1); scene.fog.far = sky.fogFar * (onHw ? 1.3 : 1);
        if (flare) { flare.position.copy(camera.position).addScaledVector(sky.sunDir, 2000); flare.visible = sky.sunDir.y > -0.01 && sky.night < 0.4 && settings.weather !== 'rain' && settings.weather !== 'storm' && sky.cloud < 0.7; }
        if (reflector) { reflector.active = !onHw || sky.night > 0.3 || fx.wet > 0.1; reflU.reflOn.value = reflector.active && !lowPerf ? 1 : 0; if (lowPerf) reflector.active = false; }
        if (!onHw) city.updateLOD(camera.position.x, camera.position.z, quality === 'low' ? 0.7 : 1);
        fx.update(rdt, camera.position, sky, null, rdt * ts);   // particles share the slow motion
        if (highway.active || highway.attractOn) highway.frame(rdt, car, sky.night, camera);
        if (probe && !lowPerf) { _pp.set(car.x, car.model.group.position.y + 0.9, car.z); probe.update(scene, _pp, car.model.group, propMeshes, sky.dome, (quality === 'high' ? 1 : 2) * (onHw ? 2 : 1)); }
        const spd = game.state === 'drive' && rig.mode !== 'cinematic' ? clamp((car.speed - 24) / 45, 0, 1) * 0.8 + (car.body.boosting ? 0.35 : 0) : 0;
        gu.speed.value = lerp(gu.speed.value, spd * 0.6, 1 - Math.exp(-rdt * 4)); gu.night.value = sky.night; if (bloom) { bloom.strength = lerp(0.5, 0.85, sky.night); bloom.threshold = lerp(0.88, 0.78, sky.night); }
        reflU.reflWet.value = fx.wet; reflU.reflBase.value = reflU.reflOn.value ? (settings.weather === 'clear' || settings.weather === 'dynamic' ? 0.32 : 0.22) + 0.22 * sky.night : 0.1;
      }
      audio.update(rdt, { car, rain: game.state === 'garage' ? 0 : sky.rain, wet: fx.wet, inMenu: game.state !== 'drive', ...sirenInfo() });
    }
    // pixel-art cars: off from inside the car (cockpit view, showroom interior), where the glass turns see-through again
    if (pixMenu) { /* nothing 3D to draw */ }
    else if (game.state === 'garage') { const sm = showroom.model, inside = showroom.view === 'interior'; if (sm && sm.setGlassClear) sm.setGlassClear(inside || !pixelCarsOn()); pixelPass.update(sm, showroom.cam, !inside); setPixelFill(pixelPass.enabled ? 1 : 0); setPixelLight(0); }
    else {
      const cm = car.model, gu = grade.uniforms;
      const behind = game.state === 'drive' ? !rig._cock && rig.mode !== 'cinematic' : highway.attractOn;
      rearSprite.update(rdt, car, camera, { allow: pixelCarsOn() && behind && !wreck.active && !game.wrecked && !car.wreckReset, night: sky.night, expo: renderer.toneMappingExposure, con: gu.contrast.value, sat: gu.sat.value });
      pixelPass.cells = wreck.active && wreck.t > 2.5 ? 200 : 125;   // finer pixel art for the close look at the wreck, so its damage reads
      if (cm.setGlassClear) cm.setGlassClear(!!rig._cock || !pixelCarsOn()); pixelPass.update(cm, camera, !rig._cock && !rearSprite.hidden3d);
      setPixelFill(pixelPass.enabled ? 1 : 0); setPixelLight(sky.night);   // drawn in flat pixel-art colours from every side; the real light from inside the car
    }
    if (!bigmap.open && !pixMenu) composer.render();
    hud.noMap = highway.active;
    if (game.state === 'drive') hud.update(rdt, { car, game, police, sky, rig, traffic, fps: window.__g.stats.fps, showFps: game.showFps });
    if (raw < 1) { frames++; fpsT += raw; }   // a long gap (tab in the background) is not a slow frame
    if (fpsT > 1) {
      const fps = frames / fpsT; window.__g.stats.fps = fps; frames = 0; fpsT = 0;
      // adaptive resolution when the frame rate stays low
      if (adapt && game.state !== 'garage' && !window.__g.simSteps) {
        // react within a second or two: a big drop lowers the resolution at once, a small one after two slow seconds
        if (fps < 52) { slowT += fps < 36 ? 2 : 1; fastT = 0; } else if (fps > 58) { fastT++; slowT = 0; } else { slowT = 0; fastT = 0; }
        if (slowT >= 2) { slowT = 0; if (pixelRatio > 0.72) { pixelRatio = Math.max(0.66, pixelRatio - (fps < 36 ? 0.2 : 0.12)); resize(); } else if (!lowPerf) { lowPerf = true; if (bloom) bloom.enabled = false; } }
        if (fastT >= 6 && pixelRatio < maxRatio) { fastT = 0; pixelRatio = Math.min(maxRatio, pixelRatio + 0.1); resize(); }
      }
    }
  }

  // ---------- UI (menus, garage, settings, pause, results) ----------
  const ui = new UI({ menuScene, leaderboard, wreckStyles: WRECK_STYLES, showroom, bigmap, game, settings, profile, saveProfile, saveSettings, applySettings, applyEnvironment, audio, hud, input, modes, police, traffic, fx, rig, sky, scene, renderer, camera,
    getCar: () => car, spawnPlayer, resetCar, START, DEFAULT_SETTINGS });
  modes.ui = ui;
  window.__g = { get car() { return car; }, menuScene, rearSprite, leaderboard, damage, wreck, pixelPass, composer, highway, spawnPlayer, showroom, bigmap, reflector, hud, traffic, police, signals, rig, sky, city, input, game, renderer, scene, camera, fx, audio, modes, ui, settings, profile, stats: { fps: 60 } };

  loadStep(90, 'Compiling shaders…'); await nextFrame();
  traffic.fill(car.x, car.z);
  highway.build(); highway.group.visible = true;   // build the Neon Highway now and compile its shaders with the city's
  patchFogTree(scene);
  keepPixelMark(scene);   // glows drawn over a pixel car (street-light pools, flares, sparks) keep it pixel art
  try { await renderer.compileAsync(scene, camera); } catch (e) {}
  highway.group.visible = false;
  loadStep(100, 'Ready');
  $('loader').classList.add('done'); setTimeout(() => $('loader').remove(), 600);
  if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) document.body.classList.add('touch');
  input.bindTouch($('touch'));
  ui.showMenu();
  requestAnimationFrame(frame);
}
boot().catch(e => { console.error(e); const t = document.getElementById('loadtext'); if (t) t.textContent = 'Error: ' + e.message; });

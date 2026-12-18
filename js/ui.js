// Menus: main menu with cinematic background, game modes, settings, controls, garage (cars, paint, wheels, style, upgrades), pause and results.
import * as THREE from 'three';
import { CARS, CLASSES, carById } from './carModels.js';
import { EVENTS, POIS } from './modes.js';
import { setFinish } from './vehicle.js';
import { clamp, lerp, fmt, fmtTime } from './util.js';
import { currentUser, signOut } from './account.js';
import { drawLogo, paintIcons } from './pixelUI.js';
import { levelInfo } from './levels.js';
import { plateText } from './plate.js';

const $ = id => document.getElementById(id);
const PAINTS = ['#d0101e', '#ff5a1f', '#ffc21a', '#c6f23a', '#1fb35c', '#14b8c4', '#1d5fe0', '#6a2fd6', '#e83e9a', '#f4f4f6', '#9aa0a8', '#25272c', '#0b0b0d', '#7a1420', '#c8a46a', '#2a3b5c'];
const RIMS = ['#c9ccd1', '#1a1a1c', '#d4a83a', '#e8e8ea', '#d0101e', '#1d5fe0', '#3fd07a', '#6b6f76'];
const CALIPERS = ['#d11a1a', '#ffc21a', '#1d5fe0', '#3fd07a', '#e8e8ea', '#222222'];
const GLOWS = [null, '#ff2a6d', '#05d9e8', '#7b2fff', '#3fff6b', '#ffb000', '#ffffff'];
const TINTS = [[0.55, 'Light'], [0.75, 'Medium'], [0.86, 'Dark'], [0.95, 'Limo']];
const UPG = { engine: ['Engine', 'More power and top speed', 1500], tires: ['Tires', 'More grip in corners', 1000], nitro: ['Nitro', 'Bigger nitro tank', 1200], armor: ['Armor', 'Takes less damage', 1000] };
const RIM_STYLES = [['five', '5-spoke'], ['y5', 'Y-spoke'], ['split10', 'Split'], ['mesh', 'Mesh'], ['turbine', 'Turbine'], ['six', '6-spoke'], ['center', 'Centre-lock']];
const WINGS = [['none', 'None'], ['duck', 'Ducktail'], ['low', 'Lip'], ['trunk', 'Trunk'], ['high', 'Swan'], ['gt', 'GT wing'], ['hoop', 'Hoop'], ['bighoop', 'Tall hoop']];
const PART_NAMES = { body: 'Body shell', bumperF: 'Front bumper', bumperR: 'Rear bumper & diffuser', hood: 'Bonnet', deck: 'Engine cover / boot', canopy: 'Roof & glass', doorL: 'Left door', doorR: 'Right door', doorFL: 'Front left door', doorFR: 'Front right door', doorBL: 'Rear left door', doorBR: 'Rear right door',
  fenderFL: 'Front left wing', fenderFR: 'Front right wing', fenderRL: 'Rear left wing', fenderRR: 'Rear right wing', skirtL: 'Left side skirt', skirtR: 'Right side skirt', interior: 'Interior & seats', engine: 'Engine & gearbox', chassis: 'Chassis',
  wheelFL: 'Front left wheel', wheelFR: 'Front right wheel', wheelRL: 'Rear left wheel', wheelRR: 'Rear right wheel', suspFL: 'Front left suspension', suspFR: 'Front right suspension', suspRL: 'Rear left suspension', suspRR: 'Rear right suspension', brake: 'Brake disc & caliper' };
const SHOW = { x: 40, z: 362.5, h: Math.PI / 2 }; // showcase spot in the Midtown parking lot

export class UI {
  constructor(o) {
    Object.assign(this, o);
    this.panel = null; this.gSel = null; this.gTab = 'paint'; this.orbit = 0.6; this.drag = null; this.camT = 0; this.shot = 0;
    this.camPos = new THREE.Vector3(); this.camLook = new THREE.Vector3();
    // menu navigation
    document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => { this.audio.start(); this.click(); this.go(b.dataset.go); }));
    document.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { this.click(); this.pauseAction(b.dataset.p); }));
    document.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => { this.click(); this.resultAction(b.dataset.r); }));
    document.querySelectorAll('#garage [data-tab]').forEach(b => b.addEventListener('click', () => { this.click(); this.gTab = b.dataset.tab; this.renderGarage(); }));
    $('g-action').addEventListener('click', () => this.garageAction());
    $('g-inspect').addEventListener('click', () => { this.click(); this.openInspect(); });
    $('i-done').addEventListener('click', () => { this.click(); this.closeInspect(); });
    $('i-explode').addEventListener('click', () => { this.click(); this.showroom.setExplode(this.showroom.explodeTo === 0); this.updateExplodeBtn(); if (this.showroom.view === 'orbit') this.showroom.setView('orbit'); });
    document.querySelectorAll('#inspect [data-view]').forEach(b => b.addEventListener('click', () => { this.click(); this.setView(b.dataset.view); }));
    addEventListener('pointermove', e => { if (!e.target.closest || !e.target.closest('button, .i-bar, .i-legend')) this.partHover(e); });
    $('m-close').addEventListener('click', () => { this.click(); this.closeMap(); });
    $('poi-btn').addEventListener('click', () => this.modes.interact());
    $('pausebtn').addEventListener('click', () => this.pause());
    $('mn-switch').addEventListener('click', () => { this.click(); this.saveProfile(); signOut(); location.reload(); });
    // drag to rotate the car in the garage / menu
    const cv = $('c');
    cv.addEventListener('pointerdown', e => { if (this.game.state !== 'drive') this.drag = { x: e.clientX, o: this.orbit }; });
    addEventListener('pointermove', e => { if (this.drag) this.orbit = this.drag.o - (e.clientX - this.drag.x) * 0.008; });
    addEventListener('pointerup', () => { this.drag = null; });
    this.buildModes(); this.buildSettings();
    // pixel-art title screen: logo and icons, kept at a whole number of screen pixels per art pixel
    this.logo = drawLogo($('px-logo')); this.fitPixels(); addEventListener('resize', () => this.fitPixels());
    if (this.leaderboard) this.leaderboard.onChange = () => { $('mn-rank').textContent = this.leaderboard.badge(); };
  }
  click() { this.audio.blip(900, 0.05, 0.04); }
  fitPixels() {
    const dpr = window.devicePixelRatio || 1, port = innerWidth < innerHeight * 0.8, short = innerHeight < 620;
    const maxW = port ? innerWidth * 0.9 : Math.min(innerWidth * 0.4, 440), maxH = innerHeight * (port ? 0.2 : short ? 0.2 : 0.23);
    const k = Math.max(1, Math.floor(Math.min(maxW / this.logo.w, maxH / this.logo.h) * dpr)), cv = $('px-logo');
    cv.style.width = this.logo.w * k / dpr + 'px'; cv.style.height = this.logo.h * k / dpr + 'px';
    paintIcons($('menu'), Math.max(1, Math.round((innerHeight < 450 ? 1.5 : 2) * dpr)) / dpr);
  }

  // ---------- screens ----------
  hideAll() { for (const id of ['menu', 'garage', 'inspect', 'mapview', 'pause', 'result']) $(id).hidden = true; if (this.bigmap) this.bigmap.hide(); this.inspecting = false; for (const p of document.querySelectorAll('.panel')) p.hidden = true; this.panel = null; }
  showMenu() {
    this.hideAll(); this.game.state = 'menu'; this.game.paused = false; this.audio.suspend(false);
    this.hud.show(false); $('touch').hidden = true;
    this.modes.start('roam'); this.modes.frozen = true; this.police.clear(true);
    const car = this.getCar(); if (car.def.id !== this.profile.car || this.dirtyCar) { this.dirtyCar = false; this.spawnPlayer(this.profile.car, SHOW.x, SHOW.z, SHOW.h); } else car.place(SHOW.x, SHOW.z, SHOW.h);
    this.getCar().headlights = true;
    if (this.modes.highway) { this.modes.highway.attract(this.getCar()); this.shotT = 0; this.shotI = 0; this.hwOff = null; }   // the menu sits on the sunset highway
    $('menu').hidden = false; this.updateMenuFoot(); this.camT = 0;
    if (this.menuScene) this.menuScene.setCar(carById(this.profile.car), this.profile.custom[this.profile.car] || {}, plateText());
    setTimeout(() => { const b = document.querySelector('#menu-nav .primary'); if (b) b.focus({ preventScroll: true }); }, 50);
  }
  updateMenuFoot() {
    const d = carById(this.profile.car), best = (this.profile.best && this.profile.best.highway) || 0, lv = levelInfo(this.profile.xp);
    $('menu-car').textContent = d.name; $('menu-cash').textContent = '$' + fmt(this.game.cash); $('menu-best').textContent = fmt(best); $('menu-player').textContent = this.profile.driver || '';
    $('menu-level').textContent = 'LV. ' + lv.level; $('menu-xp').style.width = Math.round(lv.frac * 100) + '%';
    $('mn-lvl').title = `${fmt(lv.xp)} XP · ${lv.toNext ? fmt(lv.toNext) + ' XP to level ' + (lv.level + 1) : 'max level'}`;
    $('mn-hello').textContent = best > 0 && this.profile.driver ? `Welcome back, ${this.profile.driver}!` : 'Welcome to Ultimate City Drive!';
    if (this.leaderboard) $('mn-rank').textContent = this.leaderboard.badge();
  }
  go(where) {
    if (where === 'drive' || where === 'play') return this.startEvent('highway');
    if (where === 'highway') return this.startEvent('highway');
    if (where === 'garage') return this.openGarage('garage');
    if (where === 'vehicles') return this.openGarage('dealer');
    if (where === 'back') {
      if (this.game.state === 'garage') { if (this.inspecting) return this.closeInspect(); this.saveProfile(); this.showroom.leave(); return this.showMenu(); }
      if (this.fromPause) { this.fromPause = false; for (const p of document.querySelectorAll('.panel')) p.hidden = true; $('menu').hidden = true; $('pause').hidden = false; return; }
      for (const p of document.querySelectorAll('.panel')) p.hidden = true; this.panel = null; return;
    }
    for (const p of document.querySelectorAll('.panel')) p.hidden = true;
    const el = $('p-' + where); if (el) { el.hidden = false; this.panel = where; if (where === 'modes') this.buildModes(); if (where === 'settings') this.buildSettings(); if (where === 'board' && this.leaderboard) this.leaderboard.render(); const c = el.querySelector('.close'); if (c) c.focus({ preventScroll: true }); }
  }
  onKey(a) {
    if (!$('mapview').hidden) { if (a === 'pause' || a === 'map') this.closeMap(); return; }
    if (a === 'pause' && this.inspecting) return this.closeInspect();
    if (a === 'pause') {
      if (this.game.state === 'drive' && this.game.paused) { if (!$('pause').hidden) this.resume(); else this.go('back'); return; }
      if (this.panel || this.game.state === 'garage') this.go('back');
    } else if (a === 'confirm' && this.game.state === 'menu' && !this.panel && document.activeElement === document.body) this.startEvent('highway');
  }
  startEvent(id) {
    this.hideAll(); this.audio.start(); this.audio.suspend(false);
    const car = this.getCar();
    const fromGarage = this.game.state === 'garage';
    if (car.def.id !== this.profile.car || this.dirtyCar) { this.dirtyCar = false; this.spawnPlayer(this.profile.car, this.START.x, this.START.z, this.START.h); }
    if (id === 'roam') { const g = fromGarage ? this.garageExit() : this.START; this.getCar().place(g.x, g.z, g.h); }
    this.game.state = 'drive'; this.game.paused = false; this.game.lightsAuto = true;
    this.modes.start(id);
    this.police.enabled = this.settings.police && this.modes.policeAllowed() || this.modes.ev.type === 'chase';
    this.rig.snap(this.getCar());
    this.hud.show(true); $('touch').hidden = !document.body.classList.contains('touch');
    if (id === 'roam') this.hud.notify('Free roam — explore Solara Bay', 'cyan');
    this.saveProfile();
  }

  // ---------- pause / results ----------
  pause() {
    if (this.game.state !== 'drive' || this.game.paused || this.modes.result) return;
    this.game.paused = true; this.audio.suspend(true); this.input.clear();
    $('p-restart').hidden = !this.modes.active; $('p-endrun').hidden = this.modes.ev.type !== 'highway'; $('pause').hidden = false;
    setTimeout(() => document.querySelector('#pause .cta').focus({ preventScroll: true }), 30);
  }
  resume() { $('pause').hidden = true; for (const p of document.querySelectorAll('.panel')) p.hidden = true; $('menu').hidden = true; this.game.paused = false; this.audio.suspend(false); this.input.clear(); }
  pauseAction(a) {
    if (a === 'resume') this.resume();
    else if (a === 'restart') { this.resume(); this.modes.restart(); }
    else if (a === 'endrun') { this.resume(); this.modes.finish(true, 'Run over'); }
    else if (a === 'settings') { $('pause').hidden = true; $('menu').hidden = false; document.querySelector('#menu .menu-side').hidden = true; this.fromPause = true; this.go('settings'); }
    else if (a === 'menu') { this.resume(); document.querySelector('#menu .menu-side').hidden = false; this.showMenu(); }
    if (a !== 'settings') document.querySelector('#menu .menu-side').hidden = false;
  }
  showResult(r) {
    this.input.clear();
    $('r-title').textContent = r.title; $('r-big').textContent = r.big;
    $('r-big').style.color = ['#ffd34d', '#dfe6ee', '#e0a060', '#ffffff'][r.medal ?? 3];
    $('r-lines').innerHTML = r.lines.map(([k, v], i) => `<div style="animation-delay:${0.25 + i * 0.07}s"><span>${k}</span><b>${v}</b></div>`).join('');
    $('result').hidden = false; this.hud.show(false); $('touch').hidden = true;
    if (r.count != null) { // count the score up
      const el = $('r-big'), t0 = performance.now(), dur = 1300;
      const tick = () => { const k = Math.min(1, (performance.now() - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(r.count * e).toLocaleString('en-US'); if (k < 1 && !$('result').hidden) requestAnimationFrame(tick); };
      tick();
    }
    // highway runs go to the online leaderboard (the board keeps each account's best)
    const lb = this.leaderboard, line = $('r-lb'), tok = this._rtok = (this._rtok || 0) + 1;
    line.hidden = r.count == null || !lb; $('r-board').hidden = line.hidden;
    if (!line.hidden) {
      line.textContent = 'Posting to the leaderboard\u2026';
      lb.submit(r.count, this.getCar().def.id).then(res => {
        if (tok !== this._rtok) return;
        const rk = res.rank ? ' \u00b7 #' + res.rank : '';
        line.textContent = res.posted ? 'New leaderboard best' + (rk || ' (outside the top 50)')
          : res.reason === 'lower' ? (res.best != null ? 'Your leaderboard best: ' + fmt(res.best) + rk : 'Score some points to get on the leaderboard.')
          : res.reason === 'readonly' ? 'This account can view the leaderboard but can\u2019t post scores. Your best is kept on this device.'
          : res.reason === 'full' ? 'The leaderboard is full right now, so this run wasn\u2019t posted.'
          : res.reason === 'pending' ? 'Still connecting to the leaderboard. Your best on this device is posted once it connects.'
          : res.reason === 'offline' ? 'Online leaderboard unavailable here. Your best is kept on this device.'
          : 'Couldn\u2019t reach the leaderboard. Your best is kept on this device.';
      }).catch(() => { if (tok === this._rtok) line.textContent = 'Couldn\u2019t reach the leaderboard. Your best is kept on this device.'; });
    }
    setTimeout(() => document.querySelector('#result .cta').focus({ preventScroll: true }), 30);
  }
  resultAction(a) {
    $('result').hidden = true;
    if (a === 'again') this.startEvent(this.modes.ev.id);
    else if (a === 'board') { this.showMenu(); this.go('board'); }
    else this.showMenu();
  }

  // ---------- game modes panel ----------
  buildModes() {
    const list = $('mode-list'); if (!list) return; list.innerHTML = '';
    for (const ev of EVENTS) {
      const b = document.createElement('button'); b.className = 'card';
      const best = this.profile.best[ev.id];
      const bestTxt = best == null ? '' : ev.type === 'speed' ? `Best ${best} mph` : ev.type === 'drift' || ev.type === 'highway' ? `Best ${Math.round(best).toLocaleString('en-US')} pts` : `Best ${fmtTime(best)}`;
      b.innerHTML = `<span class="tag">${ev.tag}</span><b>${ev.name}</b><p>${ev.desc}</p>${bestTxt ? `<em>${bestTxt}</em>` : ev.medals ? `<em>Gold pays $3,000</em>` : ''}`;
      b.addEventListener('click', () => { this.click(); this.startEvent(ev.id); });
      list.appendChild(b);
    }
  }

  // ---------- settings ----------
  buildSettings() {
    const S = this.settings, box = $('settings-list'); box.innerHTML = '';
    const seg = (label, key, opts, after) => {
      const row = document.createElement('div'); row.className = 'setrow';
      row.innerHTML = `<label>${label}</label><div class="seg" role="radiogroup" aria-label="${label}"></div>`;
      const sg = row.querySelector('.seg');
      for (const [v, t] of opts) {
        const b = document.createElement('button'); b.textContent = t; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', S[key] === v);
        if (S[key] === v) b.classList.add('on');
        b.addEventListener('click', () => { this.click(); S[key] = v; this.saveSettings(); this.applySettings(); if (after) after(v); this.buildSettings(); });
        sg.appendChild(b);
      }
      box.appendChild(row);
    };
    const range = (label, key, min, max, step) => {
      const row = document.createElement('div'); row.className = 'setrow';
      row.innerHTML = `<label for="set-${key}">${label}</label><input id="set-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${S[key]}">`;
      row.querySelector('input').addEventListener('input', e => { S[key] = +e.target.value; this.saveSettings(); this.applySettings(); });
      box.appendChild(row);
    };
    seg('Graphics quality', 'quality', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], () => { this.qualityChanged = true; });
    if (this.qualityChanged) { const n = document.createElement('div'); n.className = 'setrow'; n.innerHTML = '<label>Quality changes apply after a restart</label>'; const b = document.createElement('button'); b.className = 'cta'; b.style.padding = '8px 18px'; b.style.minHeight = '40px'; b.style.fontSize = '15px'; b.textContent = 'Restart now'; b.addEventListener('click', () => { this.saveProfile(); location.reload(); }); n.appendChild(b); box.appendChild(n); }
    seg('Pixel-art cars', 'pixel', [[true, 'On'], [false, 'Off']]);
    seg('Wreck animation', 'wreck', this.wreckStyles);
    seg('Speed units', 'units', [['mph', 'MPH'], ['kmh', 'KM/H']]);
    seg('Weather', 'weather', [['clear', 'Clear'], ['cloudy', 'Cloudy'], ['rain', 'Rain'], ['storm', 'Storm'], ['dynamic', 'Dynamic']], () => this.applyEnvironment(false));
    seg('Time of day', 'time', [['morning', 'Morning'], ['day', 'Day'], ['sunset', 'Sunset'], ['neon', 'Neon night'], ['night', 'Late night'], ['cycle', 'Day/night cycle']], () => this.applyEnvironment(true));
    range('Master volume', 'volume', 0, 1, 0.05);
    range('Steering sensitivity', 'sens', 0.5, 1.6, 0.05);
    seg('Chase camera', 'cam', [['normal', 'Normal'], ['high', 'High (see further ahead)']]);
    seg('Camera shake', 'shake', [[true, 'On'], [false, 'Off']]);
    seg('Show FPS', 'fps', [[true, 'On'], [false, 'Off']]);
    const row = document.createElement('div'); row.className = 'setrow'; row.innerHTML = '<label>Reset this driver\'s progress (cars, cash, records)</label>';
    const rb = document.createElement('button'); rb.className = 'close'; rb.style.width = 'auto'; rb.style.padding = '0 14px'; rb.textContent = 'Reset';
    rb.addEventListener('click', () => { if (rb.dataset.sure) { try { localStorage.removeItem('ucd-profile:' + (currentUser() || {}).id); } catch (e) {} location.reload(); } else { rb.dataset.sure = 1; rb.textContent = 'Click again to confirm'; } });
    row.appendChild(rb); box.appendChild(row);
  }

  // ---------- garage / dealership (studio showroom) ----------
  openGarage(kind = 'garage') {
    this.hideAll(); this.gEntryPoi = null; this.game.paused = false; this.audio.suspend(false); this.police.clear(true); $('inspect').hidden = true; this.inspecting = false;
    this.game.state = 'garage'; this.gKind = kind; this.gFilter = 'all'; this.gTab = 'paint';
    const P = this.profile;
    this.gSel = kind === 'garage' ? (P.owned.includes(P.car) ? P.car : P.owned[0]) : (CARS.find(c => c.isNew && !P.owned.includes(c.id)) || CARS.find(c => !P.owned.includes(c.id)) || CARS[0]).id;
    this.dirtyCar = true; this.hud.show(false); $('touch').hidden = true; this.hud.poiPrompt(null);
    this.showroom.enter(carById(this.gSel), this.custom(this.gSel));
    $('g-title').textContent = kind === 'garage' ? 'Garage' : 'Vehicles · Dealership';
    $('garage').hidden = false; this.renderGarage();
  }
  preview(id) { this.showroom.setCar(carById(id), this.custom(id)); }
  custom(id) { return this.profile.custom[id] || (this.profile.custom[id] = {}); }
  upg(id) { return this.profile.upgrades[id] || (this.profile.upgrades[id] = { engine: 0, tires: 0, nitro: 0, armor: 0 }); }
  renderGarage() {
    const P = this.profile, id = this.gSel, def = carById(id), owned = P.owned.includes(id), u = this.upg(id), cu = this.custom(id);
    $('g-cash').textContent = '$' + fmt(this.game.cash);
    // class filter chips
    const fl = $('g-filter'); fl.innerHTML = '';
    for (const [k, t] of [['all', 'All'], ...CLASSES.map(c => [c.id, c.name])]) {
      const b = document.createElement('button'); b.textContent = t; b.className = this.gFilter === k ? 'on' : ''; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', this.gFilter === k);
      b.addEventListener('click', () => { this.click(); this.gFilter = k; const first = CARS.find(c => (k === 'all' || c.group === k) && (this.gKind !== 'garage' || P.owned.includes(c.id))); if (first && carById(this.gSel).group !== k && k !== 'all') { this.gSel = first.id; this.preview(first.id); } this.renderGarage(); }); fl.appendChild(b);
    }
    // car list grouped by class (garage: owned cars only)
    const list = $('g-list'); list.innerHTML = '';
    let shown = 0;
    for (const cl of CLASSES) {
      if (this.gFilter !== 'all' && this.gFilter !== cl.id) continue;
      const cars = CARS.filter(c => c.group === cl.id && (this.gKind !== 'garage' || P.owned.includes(c.id)));
      if (!cars.length) continue;
      const h = document.createElement('div'); h.className = 'g-sec'; h.textContent = cl.name; list.appendChild(h);
      for (const c of cars) {
        const b = document.createElement('button'); b.className = 'g-car' + (c.id === id ? ' sel' : '');
        const own = P.owned.includes(c.id);
        b.innerHTML = `<div><b>${c.name}${c.isNew ? '<i class="newtag">New</i>' : ''}</b><small>${c.cls}</small></div><span class="p ${own ? 'own' : this.game.cash < c.price ? 'lock' : ''}">${own ? (P.car === c.id ? 'Driving' : 'Owned') : '$' + fmt(c.price)}</span>`;
        b.addEventListener('click', () => { this.click(); this.gSel = c.id; this.preview(c.id); this.renderGarage(); });
        list.appendChild(b); shown++;
      }
    }
    if (!shown) list.innerHTML = '<p class="muted">No cars in this class yet — visit the dealership.</p>';
    // the picture's look (any body colour: the art is repainted) unless finish, rims, calipers, spoiler or underglow were changed
    const dst = def.st || {}, same = (a, b) => a === undefined || a === null || String(a).toLowerCase() === String(b).toLowerCase();
    this.showroom.artStock = !!def.art && same(cu.finish, 'gloss') && same(cu.rimStyle, dst.rims || 'five') && same(cu.rims, dst.rimColor || '#c9ccd1')
      && same(cu.caliper, dst.caliper || '#d11a1a') && same(cu.wing, dst.wing || 'none') && !cu.underglow;
    $('g-name').textContent = def.name; $('g-cls').textContent = `${def.cls} · ${def.drive}${def.ev ? ' · Electric' : ''}`;
    const e = def.engine || {}, kmh = Math.round(def.vmax * (1 + 0.035 * u.engine) * 3.6), mph = Math.round(def.vmax * (1 + 0.035 * u.engine) * 2.237);
    const z100 = Math.max(2.3, 0.9 + def.mass / (def.power * (1 + 0.1 * u.engine)) * 0.62 * (def.drive === 'AWD' ? 0.9 : 1));
    $('g-spec').innerHTML = [['Engine', e.note || (def.ev ? 'Electric' : 'V8')], ['Power', Math.round(def.power * 1.341 * (1 + 0.1 * u.engine)) + ' hp'], ['Weight', def.mass + ' kg'], ['Top speed', (this.settings.units === 'kmh' ? kmh + ' km/h' : mph + ' mph')], ['0–100', z100.toFixed(1) + ' s'], ['Drive', def.drive]].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('');
    // stats (bars relative to the best car in the catalogue)
    const maxV = 120, st = [
      ['Top speed', clamp(def.vmax * (1 + 0.035 * u.engine) / maxV, 0, 1)],
      ['Acceleration', clamp(def.power * (1 + 0.1 * u.engine) / def.mass / 0.55, 0, 1)],
      ['Handling', clamp((def.grip * (1 + 0.05 * u.tires) - 0.9) / 0.6, 0, 1)],
      ['Braking', clamp((def.brake - 0.9) / 0.48, 0, 1)],
      ['Durability', clamp(def.dur * (1 + 0.25 * u.armor) / 2.6, 0, 1)]
    ];
    $('g-stats').innerHTML = st.map(([k, v]) => `<div class="stat"><span>${k}</span><b><i style="width:${(clamp(v, 0.04, 1) * 100).toFixed(0)}%"></i></b></div>`).join('');
    document.querySelectorAll('#garage [data-tab]').forEach(b => { b.classList.toggle('on', b.dataset.tab === this.gTab); b.setAttribute('aria-selected', b.dataset.tab === this.gTab); });
    // tab content
    const tab = $('g-tab'); tab.innerHTML = '';
    const lockMsg = () => this.msg(`Buy the ${def.name} to customise it`);
    const sw = (title, colors, cur, apply, none) => {
      const h = document.createElement('div'); h.className = 'gl'; h.textContent = title; tab.appendChild(h);
      const box = document.createElement('div'); box.className = 'swatches'; tab.appendChild(box);
      for (const c of colors) {
        const b = document.createElement('button'); b.className = 'sw' + (c ? '' : ' none') + ((cur ?? null) === c ? ' on' : ''); if (c) b.style.background = c;
        b.setAttribute('aria-label', c || none || 'None');
        b.addEventListener('click', () => { if (!owned) return lockMsg(); this.click(); apply(c); this.saveProfile(); this.renderGarage(); });
        box.appendChild(b);
      }
    };
    const opts = (title, items, cur, apply) => {
      const h = document.createElement('div'); h.className = 'gl'; h.textContent = title; tab.appendChild(h);
      const box = document.createElement('div'); box.className = 'seg'; box.style.justifyContent = 'flex-start'; tab.appendChild(box);
      for (const [v, t] of items) { const b = document.createElement('button'); b.textContent = t; if (cur === v) b.classList.add('on'); b.addEventListener('click', () => { if (!owned) return lockMsg(); this.click(); apply(v); this.saveProfile(); this.renderGarage(); }); box.appendChild(b); }
    };
    const m = this.showroom.model, rebuild = () => { this.preview(id); };
    if (this.gTab === 'paint') {
      sw('Body colour', PAINTS, cu.paint || def.paint, c => { cu.paint = c; m.setPaint(c); });
      opts('Finish', [['gloss', 'Gloss'], ['metallic', 'Metallic'], ['matte', 'Matte'], ['chrome', 'Chrome']], cu.finish || 'gloss', f => { cu.finish = f; setFinish(m.paint, f); });
    } else if (this.gTab === 'wheels') {
      if (!def.glb) opts('Rim design', RIM_STYLES, cu.rimStyle || def.st.rims || 'five', v => { cu.rimStyle = v; rebuild(); });
      sw('Rim colour', RIMS, cu.rims || def.st.rimColor || '#c9ccd1', c => { cu.rims = c; m.setRims(c); });
      sw('Brake calipers', CALIPERS, cu.caliper || def.st.caliper || '#d11a1a', c => { cu.caliper = c; m.calMat.color.set(c); });
    } else if (this.gTab === 'aero') {
      opts('Rear spoiler', WINGS, cu.wing === undefined ? (def.st.wing || 'none') : cu.wing, v => { cu.wing = v; rebuild(); });
      const n = document.createElement('p'); n.className = 'muted'; n.style.fontSize = '13px'; n.textContent = 'Spoilers are cosmetic and fitted at no cost.'; tab.appendChild(n);
    } else if (this.gTab === 'style') {
      opts('Window tint', TINTS.map(([v, t]) => [v, t]), cu.tint ?? 0.8, v => { cu.tint = v; m.setTint(v); });
      sw('Underglow neon', GLOWS, cu.underglow ?? null, c => { cu.underglow = c; m.setUnderglow(c); }, 'No underglow');
    } else {
      for (const k of Object.keys(UPG)) {
        const [name, desc, base] = UPG[k], lv = u[k] || 0, cost = base * (lv + 1);
        const row = document.createElement('div'); row.className = 'upg';
        row.innerHTML = `<div><b>${name}</b><div class="muted" style="font-size:13px">${desc}</div><div class="lv">${[0, 1, 2].map(i => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</div></div>`;
        const b = document.createElement('button'); b.textContent = lv >= 3 ? 'Max' : '$' + fmt(cost); b.disabled = lv >= 3 || !owned;
        b.addEventListener('click', () => {
          if (this.game.cash < cost) return this.msg(`You need $${fmt(cost - this.game.cash)} more`);
          this.game.cash -= cost; P.cash = this.game.cash; u[k] = lv + 1; this.audio.chime(true); this.saveProfile(); this.renderGarage(); this.msg(`${name} upgraded to level ${lv + 1}`);
        });
        row.appendChild(b); tab.appendChild(row);
      }
      if (!owned) { const n = document.createElement('p'); n.className = 'muted'; n.textContent = 'Buy this car to upgrade it.'; tab.appendChild(n); }
    }
    // action button
    const a = $('g-action');
    if (!owned) { a.textContent = `Buy $${fmt(def.price)}`; a.disabled = false; }
    else if (P.car === id) { a.textContent = 'Drive'; a.disabled = false; }
    else { a.textContent = 'Select & drive'; a.disabled = false; }
  }
  msg(t) { $('g-msg').textContent = t; clearTimeout(this._mt); this._mt = setTimeout(() => { $('g-msg').textContent = ''; }, 2600); }
  garageAction() {
    const P = this.profile, id = this.gSel, def = carById(id);
    this.audio.start();
    if (!P.owned.includes(id)) {
      if (this.game.cash < def.price) { this.audio.blip(220, 0.08, 0.2, 'square'); return this.msg(`You need $${fmt(def.price - this.game.cash)} more — earn cash on highway runs`); }
      this.game.cash -= def.price; P.cash = this.game.cash; P.owned.push(id); this.audio.chime(true); this.msg(`${def.name} is yours!`); this.saveProfile(); this.renderGarage(); return;
    }
    P.car = id; this.saveProfile(); this.showroom.leave(); this.startEvent('highway');
  }
  // ---------- 3D inspection ----------
  openInspect() {
    this.inspecting = true; $('garage').hidden = true; $('inspect').hidden = false;
    $('i-name').textContent = carById(this.gSel).name; this.setView('orbit'); this.showroom.setExplode(false); this.updateExplodeBtn();
  }
  closeInspect() { this.inspecting = false; this.showroom.setExplode(false); this.showroom.setView('orbit'); $('inspect').hidden = true; $('i-part').hidden = true; $('i-legend').hidden = true; $('garage').hidden = false; this.renderGarage(); }
  setView(v) { this.showroom.setView(v); document.querySelectorAll('#inspect [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v)); }
  updateExplodeBtn() {
    const on = this.showroom.explodeTo > 0, b = $('i-explode'); b.textContent = on ? 'Assemble' : 'Exploded view'; b.classList.toggle('on', on);
    const lg = $('i-legend'); lg.hidden = !on;
    if (on) { const names = [...new Set(this.showroom.model.explode.map(e => PART_NAMES[e.name] || e.name))]; lg.innerHTML = '<h4>Components</h4>' + names.map(n => `<div><b>${n}</b></div>`).join(''); }
  }
  partHover(e) {
    if (!this.inspecting) return;
    const tip = $('i-part'), name = this.showroom.pick(e.clientX, e.clientY);
    if (!name) { tip.hidden = true; return; }
    tip.hidden = false; tip.textContent = PART_NAMES[name] || name; tip.style.left = e.clientX + 'px'; tip.style.top = e.clientY + 'px';
  }
  // ---------- map ----------
  openMap(fromDrive) {
    this.mapFrom = fromDrive ? 'drive' : 'menu';
    if (fromDrive) { this.game.paused = true; this.audio.suspend(true); this.hud.show(false); $('touch').hidden = true; }
    else this.hideAll();
    $('mapview').hidden = false;
    const ctx = { car: this.getCar(), pois: POIS, police: this.police, get waypoint() { return this.modes.waypoint; }, get route() { return this.modes.game.route; }, modes: this.modes,
      setWaypoint: p => { this.modes.setWaypoint(p); }, onPoi: p => { this.closeMap(); this.openPoi(p); } };
    this.bigmap.show(ctx);
  }
  closeMap() {
    $('mapview').hidden = true; this.bigmap.hide();
    if (this.mapFrom === 'drive') { this.game.paused = false; this.audio.suspend(false); this.hud.show(true); $('touch').hidden = !document.body.classList.contains('touch'); }
    else { $('menu').hidden = false; }
  }
  garageExit() { const p = this.gEntryPoi; this.gEntryPoi = null; return p ? { x: p.x, z: p.z, h: 0 } : this.START; }
  openPoi(p) {
    if (p.type === 'garage' || p.type === 'dealer') { this.openGarage(p.type); this.gEntryPoi = p; return; }
    if (this.game.state === 'menu') { $('menu').hidden = true; }
    this.startEvent(p.id);
  }

  // ---------- menu / garage camera ----------
  menuCamera(dt, cam, car) {
    this.camT += dt;
    const g = this.game, b = car.body;
    if (g.state === 'garage') {
      if (!this.drag) this.orbit += dt * 0.12;
      const r = innerWidth < 820 ? 8.4 : 7.2, y = 1.7;
      const wide = innerWidth > 820;
      this.camPos.set(b.x + Math.sin(this.orbit) * r, y, b.z + Math.cos(this.orbit) * r);
      this.camLook.set(b.x, innerWidth < 820 ? 1.6 : 0.7, b.z);
      cam.position.copy(this.camPos); cam.lookAt(this.camLook);
      if (wide) { // keep the car between the list (left) and the detail panel (right)
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion); cam.position.addScaledVector(right, 0.6); }
      cam.fov = 50; cam.updateProjectionMatrix();
      return;
    }
    // main menu on the highway: tracking shots that travel with the cruising car (start → end offsets per shot)
    if (this.modes.highway && this.modes.highway.attractOn) {
      const SH = [ // [start offset, end offset, look offset] in road space (x = left, y = up, z = ahead)
        [[0, 1.45, -6.4], [0.4, 1.3, -5.6], [0, 1.0, 14]],
        [[3.4, 0.8, 7.5], [2.0, 0.9, 4.6], [0, 0.65, 0]],
        [[5.5, 9, -16], [3, 6, -11], [0, 0.6, 14]],
        [[-3.6, 0.75, -6.5], [-4.2, 0.85, 0.5], [0, 0.7, 2.5]],
        [[0.8, 0.9, 14], [0.4, 1.2, 9], [0, 0.8, 0]]
      ];
      this.shotT = (this.shotT || 0) + dt; const DUR = 7;
      if (this.shotT > DUR) { this.shotT = 0; this.shotI = ((this.shotI || 0) + 1) % SH.length; }
      const [a, bb, l] = SH[this.shotI || 0], k = this.shotT / DUR, e = k * k * (3 - 2 * k);
      const o = [0, 1, 2].map(i => a[i] + (bb[i] - a[i]) * e);
      const gy = car.model.group.position.y;
      cam.position.set(b.x + o[0], gy + o[1], b.z + o[2]); this.camLook.set(b.x + l[0], gy + l[1], b.z + l[2]); cam.lookAt(this.camLook);
      if (innerWidth > 820) { const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), d = Math.hypot(o[0], o[1], o[2]); cam.position.addScaledVector(right, -Math.min(d, 9) * 0.26); }
      const f = this.shotI === 0 ? 58 : 46; if (cam.fov !== f) { cam.fov = f; cam.updateProjectionMatrix(); }
      return;
    }
    // main menu: slow cinematic shots around the parked car, framed to the right of the menu
    if (!this.drag) this.orbit += dt * 0.07;
    const shots = [[6.5, 1.2, 0.9], [9.5, 3.2, 0.9], [5, 0.7, 0.7]];
    const s = shots[Math.floor(this.camT / 12) % shots.length];
    const r = s[0], y = s[1];
    this.camPos.set(b.x + Math.sin(this.orbit) * r, y, b.z + Math.cos(this.orbit) * r);
    if (!this.base) this.base = this.camPos.clone();
    this.base.lerp(this.camPos, this.camT < 0.1 ? 1 : 1 - Math.exp(-dt * 2));
    this.camLook.set(b.x, s[2], b.z);
    cam.position.copy(this.base); cam.lookAt(this.camLook);
    if (innerWidth > 820) { const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion); cam.position.addScaledVector(right, -r * 0.28); }
    cam.fov = 48; cam.updateProjectionMatrix();
  }
}

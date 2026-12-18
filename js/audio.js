// Synthesised audio (Web Audio API): engine by RPM/throttle, tyre screech, wind, collisions, sirens, horns, rain, city ambience, nitro.
import { clamp, lerp } from './util.js';

export class Audio {
  constructor() { this.ctx = null; this.volume = 0.8; this.music = 0; this.ready = false; this.muted = false; }
  // Must be called from a user gesture.
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // noise buffer
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = nb.getChannelData(0);
    let last = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; d[i] = w; }
    this.noiseBuf = nb;
    const brown = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), bd = brown.getChannelData(0);
    for (let i = 0; i < bd.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = last * 3.5; }
    this.brownBuf = brown;
    const noise = (buf = nb) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
    const gain = (v = 0) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const filt = (type, f, q = 1) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    this.gain = gain; this.filt = filt; this.noise = noise;
    // engine: two detuned oscillators + sub + grit through a lowpass
    const eg = this.engGain = gain(0), ef = this.engFilt = filt('lowpass', 800, 2.5);
    const shaper = ctx.createWaveShaper(); const curve = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 2.4); } shaper.curve = curve;
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator(); this.o2.type = 'square';
    this.o3 = ctx.createOscillator(); this.o3.type = 'triangle';
    const g1 = this.g1 = gain(0.5), g2 = this.g2 = gain(0.22), g3 = this.g3 = gain(0.55);
    this.o1.connect(g1).connect(shaper); this.o2.connect(g2).connect(shaper); this.o3.connect(g3).connect(shaper);
    shaper.connect(ef).connect(eg).connect(this.master);
    this.o1.start(); this.o2.start(); this.o3.start();
    // turbo whistle + blow-off, supercharger whine, exhaust crackle (per-car amounts)
    this.turbo = ctx.createOscillator(); this.turbo.type = 'sine'; this.turboG = gain(0); this.turbo.connect(filt('bandpass', 3000, 2)).connect(this.turboG).connect(this.master); this.turbo.start();
    this.scO = ctx.createOscillator(); this.scO.type = 'triangle'; this.scG = gain(0); this.scO.connect(this.scG).connect(this.master); this.scO.start();
    this.spool = 0; this.lastThr = 0; this.lastShift = 0; this.popT = 0;
    // rumble: brown noise amplitude-modulated (gives a lumpy idle)
    this.rumbleG = gain(0); noise(brown).connect(filt('lowpass', 180)).connect(this.rumbleG).connect(this.master);
    // EV whine
    this.ev = ctx.createOscillator(); this.ev.type = 'sine'; this.evG = gain(0); this.ev.connect(this.evG).connect(this.master); this.ev.start();
    // tyres
    this.skidG = gain(0); this.skidF = filt('bandpass', 1500, 4); noise().connect(this.skidF).connect(this.skidG).connect(this.master);
    this.skidO = ctx.createOscillator(); this.skidO.type = 'sawtooth'; this.skidO.frequency.value = 720; this.skidOG = gain(0); this.skidO.connect(filt('bandpass', 900, 6)).connect(this.skidOG).connect(this.master); this.skidO.start();
    // road + wind
    this.windG = gain(0); this.windF = filt('lowpass', 500, 0.7); noise().connect(this.windF).connect(this.windG).connect(this.master);
    this.roadG = gain(0); noise(brown).connect(filt('lowpass', 420)).connect(this.roadG).connect(this.master);
    // rain + ambience
    this.rainG = gain(0); noise().connect(filt('highpass', 2400)).connect(filt('lowpass', 9000)).connect(this.rainG).connect(this.master);
    this.ambG = gain(0.05); noise(brown).connect(filt('bandpass', 260, 0.6)).connect(this.ambG).connect(this.master);
    // nitro hiss
    this.nitroG = gain(0); noise().connect(filt('bandpass', 3800, 1.4)).connect(this.nitroG).connect(this.master);
    // siren (wail) with a stereo-ish pan
    this.sir = ctx.createOscillator(); this.sir.type = 'square'; this.sirG = gain(0); this.sirF = filt('lowpass', 2200);
    this.sirP = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    this.sir.connect(this.sirF).connect(this.sirG); if (this.sirP) this.sirG.connect(this.sirP).connect(this.master); else this.sirG.connect(this.master);
    this.sir.start(); this.sirT = 0;
    this.ready = true; this.hornT = 0; this.ambT = 4;
  }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.05); }
  suspend(on) { if (!this.ctx) return; this.muted = on; this.master.gain.setTargetAtTime(on ? 0 : this.volume, this.ctx.currentTime, 0.08); }

  // s: {car, rain, sirenDist, sirenPan, wanted, boosting, inMenu}
  update(dt, s) {
    if (!this.ready) return;
    const t = this.ctx.currentTime, set = (p, v, tc = 0.05) => { if (Number.isFinite(v)) p.setTargetAtTime(v, t, tc); };
    const car = s.car, b = car.body, d = car.def, eng = d.engine || { base: 1, rough: 0.3 };
    const thr = car.input ? car.input.throttle : 0, idle = !!s.inMenu;
    if (d.ev) {
      set(this.engGain.gain, 0); set(this.rumbleG.gain, 0);
      set(this.turboG.gain, 0); set(this.scG.gain, 0); this.engId = null;
      set(this.ev.frequency, 180 + b.speed * 38); set(this.evG.gain, 0.03 + thr * 0.06 + b.speed * 0.0008);
    } else {
      const f = (b.rpm / 60) * 3 * eng.base; // firing frequency
      set(this.o1.frequency, f, 0.03); set(this.o2.frequency, f * 1.006, 0.03); set(this.o3.frequency, f * 0.5, 0.03);
      const load = idle ? 0.25 : 0.35 + thr * 0.65;
      set(this.engFilt.frequency, 300 + b.rpm * 0.32 * (0.5 + load) + (b.boosting ? 900 : 0), 0.05);
      set(this.engGain.gain, (0.06 + 0.1 * load) * (b.shiftT > 0 ? 0.35 : 1), 0.03);
      set(this.rumbleG.gain, 0.05 + eng.rough * 0.25 * (1 - clamp(b.rpm / 5000, 0, 1)), 0.1);
      set(this.evG.gain, 0);
      if (this.engId !== d.id) { // voice this car's engine
        this.engId = d.id; const m = eng.mix || [0.5, 0.22, 0.55];
        set(this.g1.gain, m[0], 0.1); set(this.g2.gain, m[1], 0.1); set(this.g3.gain, m[2], 0.1); set(this.engFilt.Q, eng.q || 2.5, 0.1);
      }
      // turbo spool follows load and rpm; lift-off gives a blow-off hiss and some exhaust crackle
      const tb = eng.turbo || 0, rn = clamp(b.rpm / 7000, 0, 1);
      this.spool += ((idle ? 0 : thr * rn) - this.spool) * Math.min(1, dt * (thr > this.spool ? 1.6 : 6));
      set(this.turbo.frequency, 1800 + this.spool * 4200, 0.05); set(this.turboG.gain, tb * this.spool * 0.045, 0.05);
      set(this.scO.frequency, b.rpm * 0.62 + 200, 0.03); set(this.scG.gain, (eng.sc || 0) * (0.012 + thr * 0.03) * rn, 0.05);
      const lift = this.lastThr > 0.6 && thr < 0.2 && b.rpm > 3800, shift = b.shiftT > 0 && this.lastShift <= 0;
      if (!idle && (lift || shift)) {
        if (tb > 0.3 && this.spool > 0.35) this.blowoff(tb * this.spool);
        this.popT = 0.25 + eng.rough * 0.5;
        if (shift) this.thunk();
      }
      if (this.popT > 0) { this.popT -= dt; if (Math.random() < dt * 22) this.pop(0.04 + eng.rough * 0.08); }
      this.lastThr = thr; this.lastShift = b.shiftT;
    }
    const slide = idle ? 0 : clamp(Math.max(b.sliding, b.spin * 0.8, car.input && car.input.handbrake && b.speed > 6 ? 0.7 : 0) * clamp(b.speed / 8, 0, 1), 0, 1);
    const surfOK = b.surf && (b.surf.kind === 'road' || b.surf.kind === 'walk' || b.surf.kind === 'lot');
    set(this.skidG.gain, surfOK ? slide * 0.22 * (1 - s.wet * 0.7) : 0, 0.04); set(this.skidOG.gain, surfOK ? slide * 0.05 * (1 - s.wet) : 0, 0.04);
    set(this.skidF.frequency, 1100 + slide * 900 + Math.sin(t * 13) * 120, 0.05);
    set(this.windG.gain, clamp(b.speed / 80, 0, 1) ** 2 * 0.22); set(this.windF.frequency, 300 + b.speed * 25);
    set(this.roadG.gain, clamp(b.speed / 40, 0, 1) * (s.wet ? 0.16 : 0.1) + (b.surf && b.surf.kind !== 'road' ? clamp(b.speed / 20, 0, 1) * 0.12 : 0));
    set(this.rainG.gain, s.rain * 0.16, 0.5);
    set(this.nitroG.gain, b.boosting ? 0.1 : 0, 0.05);
    // siren
    const sd = s.sirenDist;
    if (sd < 400) {
      this.sirT += dt; const wail = 650 + 450 * (0.5 + 0.5 * Math.sin(this.sirT * 2.2));
      const doppler = 1 + clamp(s.sirenClosing / 340, -0.2, 0.2);
      set(this.sir.frequency, wail * doppler, 0.02); set(this.sirG.gain, 0.12 * clamp(1 - sd / 400, 0, 1) ** 1.6, 0.1);
      if (this.sirP) set(this.sirP.pan, clamp(s.sirenPan, -0.8, 0.8), 0.1);
    } else set(this.sirG.gain, 0, 0.2);
    // occasional distant horn for city ambience
    this.ambT -= dt; set(this.ambG.gain, idle ? 0.04 : 0.06, 0.5);
    if (this.ambT < 0) { this.ambT = 6 + Math.random() * 14; this.horn(0.025 + Math.random() * 0.02, 0.25 + Math.random() * 0.3); }
  }
  // one-shots
  blowoff(v) {
    const ctx = this.ctx, t = ctx.currentTime, s = this.noise(), g = this.gain(0), f = this.filt('bandpass', 2600, 1.2);
    s.connect(f).connect(g).connect(this.master); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.09 * v, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    f.frequency.setValueAtTime(3400, t); f.frequency.exponentialRampToValueAtTime(1200, t + 0.4); s.stop(t + 0.5);
  }
  pop(v) {
    const ctx = this.ctx, t = ctx.currentTime, s = this.noise(this.brownBuf), g = this.gain(0), f = this.filt('lowpass', 900 + Math.random() * 900, 1);
    s.connect(f).connect(g).connect(this.master); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06); s.stop(t + 0.08);
  }
  thunk() {
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = this.gain(0);
    o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.08); o.connect(g).connect(this.master);
    g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1); o.start(t); o.stop(t + 0.12);
  }
  hit(strength) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, v = clamp(strength / 25, 0.05, 1);
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; const f = this.filt('lowpass', 900 + v * 2400), g = this.gain(0);
    src.connect(f).connect(g).connect(this.master); g.gain.setValueAtTime(0.6 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35 + v * 0.4); src.start(t, Math.random()); src.stop(t + 1);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.25); const og = this.gain(0);
    o.connect(og).connect(this.master); og.gain.setValueAtTime(0.5 * v, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.start(t); o.stop(t + 0.35);
    if (v > 0.35) { // glass tinkle
      for (let i = 0; i < 5; i++) { const q = ctx.createOscillator(); q.type = 'triangle'; q.frequency.value = 2500 + Math.random() * 3500; const qg = this.gain(0); q.connect(qg).connect(this.master); const st = t + 0.05 + Math.random() * 0.25; qg.gain.setValueAtTime(0.03 * v, st); qg.gain.exponentialRampToValueAtTime(0.0005, st + 0.15); q.start(st); q.stop(st + 0.2); }
    }
  }
  horn(vol = 0.08, dur = 0.4) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, g = this.gain(0), f = this.filt('lowpass', 1800);
    for (const fr of [392, 494]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = fr; o.connect(f); o.start(t); o.stop(t + dur + 0.05); }
    f.connect(g).connect(this.master); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.setValueAtTime(vol, t + dur - 0.05); g.gain.linearRampToValueAtTime(0, t + dur);
  }
  whoosh(vol = 0.15) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const f = this.filt('bandpass', 400, 1.2), g = this.gain(0); src.connect(f).connect(g).connect(this.master);
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(2500, t + 0.35);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); src.start(t, Math.random()); src.stop(t + 0.6);
  }
  // a car rushing past: band-passed noise that swells and drops in pitch (doppler), panned to its side
  passBy(vol = 0.12, pan = 0, big = false) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const f = this.filt('bandpass', 900, big ? 0.9 : 1.4), g = this.gain(0), d = big ? 0.75 : 0.5;
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    src.connect(f).connect(g); if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p).connect(this.master); } else g.connect(this.master);
    const f0 = big ? 900 : 1700; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f0 * 0.32, t + d);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + d * 0.35); g.gain.exponentialRampToValueAtTime(0.0008, t + d);
    src.start(t, Math.random() * 1.5); src.stop(t + d + 0.05);
    if (big) { const o = ctx.createOscillator(), og = this.gain(0); o.type = 'sawtooth'; o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(62, t + d); const lf = this.filt('lowpass', 260); o.connect(lf).connect(og).connect(p || this.master); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(vol * 0.5, t + d * 0.35); og.gain.exponentialRampToValueAtTime(0.0005, t + d); o.start(t); o.stop(t + d + 0.05); }
  }
  // nitro ignition: a deep thump + rising hiss
  boostKick() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), og = this.gain(0); o.type = 'sine'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.25); o.connect(og).connect(this.master); og.gain.setValueAtTime(0.35, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.start(t); o.stop(t + 0.32);
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; const f = this.filt('highpass', 1200, 0.7), g = this.gain(0); src.connect(f).connect(g).connect(this.master);
    f.frequency.setValueAtTime(800, t); f.frequency.exponentialRampToValueAtTime(5000, t + 0.6); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.1); g.gain.exponentialRampToValueAtTime(0.001, t + 0.7); src.start(t, Math.random()); src.stop(t + 0.75);
  }
  boom(big = 1) { // deep explosion: sub drop + noise burst with a long tail
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), og = this.gain(0); o.type = 'sine'; o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(28, t + 1.1); o.connect(og).connect(this.master); og.gain.setValueAtTime(0.6 * big, t); og.gain.exponentialRampToValueAtTime(0.001, t + 1.3); o.start(t); o.stop(t + 1.35);
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; const f = this.filt('lowpass', 2600, 0.6), g = this.gain(0); src.connect(f).connect(g).connect(this.master);
    f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(160, t + 1.6); g.gain.setValueAtTime(0.55 * big, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.8); src.start(t, Math.random()); src.stop(t + 1.85);
  }
  shatter() { // glassy tinkle burst
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    for (let i = 0; i < 9; i++) { const o = ctx.createOscillator(), g = this.gain(0), tt = t + i * 0.035 + Math.random() * 0.03; o.type = 'triangle'; o.frequency.value = 2400 + Math.random() * 3600; o.connect(g).connect(this.master); g.gain.setValueAtTime(0.05, tt); g.gain.exponentialRampToValueAtTime(0.0005, tt + 0.35); o.start(tt); o.stop(tt + 0.4); }
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; const f = this.filt('highpass', 3000, 0.8), g = this.gain(0); src.connect(f).connect(g).connect(this.master); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); src.start(t, Math.random()); src.stop(t + 0.55);
  }
  blip(freq = 880, vol = 0.12, dur = 0.12, type = 'triangle') {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = this.gain(0);
    o.type = type; o.frequency.value = freq; o.connect(g).connect(this.master); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.start(t); o.stop(t + dur + 0.02);
  }
  chime(up = true) { this.blip(up ? 660 : 520, 0.1, 0.12); setTimeout(() => this.blip(up ? 990 : 390, 0.1, 0.2), 90); }
}

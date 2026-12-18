// Visual effects: tyre marks, smoke, sparks, rain, wet roads and night-time city lighting.
import * as THREE from 'three';
import { clamp, lerp, rand } from './util.js';
import { surfaceAt } from './world.js';

// ---- particles (camera-facing points with per-particle size / alpha / colour / spin) ----
// Every curve is eased so nothing pops: puffs fade in over the first few frames, grow quickly then slow down,
// and fade out smoothly; they also fade away before they get close enough to fill the screen.
const smooth = x => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };
class Particles {
  constructor(scene, max, tex, additive, ramp = null, order = 5) {
    this.max = max; this.n = 0; this.i = 0; this.ramp = ramp;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.age = new Float32Array(max);
    this.size = new Float32Array(max); this.grow = new Float32Array(max); this.alpha = new Float32Array(max); this.a0 = new Float32Array(max);
    this.col = new Float32Array(max * 3); this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    this.rot = new Float32Array(max); this.spin = new Float32Array(max); this.seed = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('rot', new THREE.BufferAttribute(this.rot, 1));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, scale: { value: 600 }, shade: { value: additive ? 0 : 1 }, fogColor: { value: new THREE.Color() }, fogNear: { value: 100 }, fogFar: { value: 900 } },
      vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; attribute float rot; uniform float scale; varying float vA; varying vec3 vC; varying float vD; varying vec2 vR;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; float d = -mv.z; gl_PointSize = min(size * scale / max(0.5, d), 720.0);
          vA = alpha * smoothstep(0.35, 2.6, d); vC = color; vD = d; vR = vec2(cos(rot), sin(rot)); }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 fogColor; uniform float fogNear, fogFar, shade; varying float vA; varying vec3 vC; varying float vD; varying vec2 vR;
        void main(){ vec2 p = gl_PointCoord - 0.5; p = vec2(p.x * vR.x - p.y * vR.y, p.x * vR.y + p.y * vR.x) + 0.5;
          vec4 t = texture2D(map, p); float f = smoothstep(fogNear, fogFar, vD);
          vec3 c = vC * mix(1.0, mix(1.25, 0.62, gl_PointCoord.y), shade);   // smoke: sunlit top, shaded underside, so puffs read as volumes
          gl_FragColor = vec4(mix(c, fogColor, f), t.a * vA * (1.0 - f)); if (gl_FragColor.a < 0.003) discard; }`,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = order;
    scene.add(this.points);
  }
  emit(x, y, z, vx, vy, vz, life, size, grow, alpha, r, gC, b, drag = 1, grav = 0) {
    const i = this.i; this.i = (this.i + 1) % this.max; this.n = Math.min(this.max, this.n + 1);
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3); this.col.set([r, gC, b], i * 3);
    this.life[i] = life; this.age[i] = 0; this.size[i] = size; this.grow[i] = grow; this.a0[i] = alpha; this.alpha[i] = 0; this.drag[i] = drag; this.grav[i] = grav;
    this.rot[i] = Math.random() * 6.283; this.spin[i] = (Math.random() - 0.5) * 1.2; this.seed[i] = Math.random();
  }
  update(dt, fog) {
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) { this.alpha[i] = 0; continue; }
      this.age[i] += dt; const k = Math.min(1, this.age[i] / this.life[i]), d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt; this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.05) { this.pos[i * 3 + 1] = 0.05; this.vel[i * 3 + 1] *= -0.3; }
      this.size[i] += this.grow[i] * dt * 1.7 * (1 - k);      // billow out fast, then slow down
      this.rot[i] += this.spin[i] * dt * (1 - k * 0.7);
      this.alpha[i] = this.a0[i] * smooth(k / 0.09) * (1 - smooth((k - 0.28) / 0.72));
      if (this.ramp) this.ramp(k, this.seed[i], this.col, i * 3);
    }
    const a = this.geo.attributes; a.position.needsUpdate = a.size.needsUpdate = a.alpha.needsUpdate = a.color.needsUpdate = a.rot.needsUpdate = true;
    if (fog) { this.mat.uniforms.fogColor.value.copy(fog.color); this.mat.uniforms.fogNear.value = fog.near; this.mat.uniforms.fogFar.value = fog.far; }
  }
  clear() { this.n = 0; this.life.fill(0); this.alpha.fill(0); }
}

// ---- sparks: glowing streaks stretched along their velocity (motion blur that shortens in slow motion) ----
class Streaks {
  constructor(scene, max) {
    this.max = max; this.n = 0; this.i = 0; this.stretch = 0.03; this.time = 0;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.prm = new Float32Array(max * 4); // alpha, width, seed, twinkle
    this.life = new Float32Array(max); this.age = new Float32Array(max); this.a0 = new Float32Array(max); this.w0 = new Float32Array(max);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new THREE.InstancedBufferAttribute(this.pos, 3); this.aVel = new THREE.InstancedBufferAttribute(this.vel, 3);
    this.aCol = new THREE.InstancedBufferAttribute(this.col, 3); this.aPrm = new THREE.InstancedBufferAttribute(this.prm, 4);
    for (const a of [this.aPos, this.aVel, this.aCol, this.aPrm]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iVel', this.aVel); g.setAttribute('iCol', this.aCol); g.setAttribute('iPrm', this.aPrm);
    g.instanceCount = 0; this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { stretch: { value: 0.03 }, time: { value: 0 }, fogColor: { value: new THREE.Color() }, fogNear: { value: 100 }, fogFar: { value: 900 } },
      vertexShader: `attribute vec3 iPos; attribute vec3 iVel; attribute vec3 iCol; attribute vec4 iPrm; uniform float stretch; uniform float time;
        varying vec2 vUv; varying vec3 vC; varying float vA; varying float vD;
        void main(){
          float w = iPrm.y; vec4 a = modelViewMatrix * vec4(iPos, 1.0); vec4 b = modelViewMatrix * vec4(iPos - iVel * stretch, 1.0);
          vec2 d = b.xy - a.xy; float L = length(d); vec2 dir = L > 1e-5 ? d / L : vec2(0.0, -1.0);
          if (L < w) b.xy = a.xy + dir * w;                       // never shorter than it is wide: a round glint
          vec2 n = vec2(-dir.y, dir.x);
          vec4 p = mix(a - vec4(dir * w * 0.5, 0.0, 0.0), b, position.y); p.xy += n * position.x * w * 0.5;
          gl_Position = projectionMatrix * p;
          float tw = iPrm.w > 0.0 ? mix(1.0, 0.25 + 0.75 * abs(sin(time * 13.0 + iPrm.z * 60.0)), iPrm.w) : 1.0;
          vUv = vec2(position.x, position.y); vC = iCol; vA = iPrm.x * tw * smoothstep(0.25, 1.6, -a.z); vD = -a.z; }`,
      fragmentShader: `uniform vec3 fogColor; uniform float fogNear, fogFar; varying vec2 vUv; varying vec3 vC; varying float vA; varying float vD;
        void main(){ float across = exp(-vUv.x * vUv.x * 4.0) - 0.0183; float along = pow(1.0 - vUv.y, 1.4);
          float f = smoothstep(fogNear, fogFar, vD); float al = vA * across * along * (1.0 - f); if (al < 0.003) discard;
          gl_FragColor = vec4(mix(vC, fogColor, f) * (0.6 + 0.4 * along), al); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 7; scene.add(this.mesh);
  }
  // same signature as Particles.emit; size is the streak's width (m), tw makes it twinkle (glass glints)
  emit(x, y, z, vx, vy, vz, life, size, grow, alpha, r, gC, b, drag = 1, grav = 0, tw = 0) {
    const i = this.i; this.i = (this.i + 1) % this.max; this.n = Math.min(this.max, this.n + 1);
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3); this.col.set([r, gC, b], i * 3);
    const w = Math.max(0.018, size * 0.42);
    this.prm.set([0, w, Math.random(), tw], i * 4); this.w0[i] = w;
    this.life[i] = life; this.age[i] = 0; this.a0[i] = alpha; this.drag[i] = drag; this.grav[i] = grav;
  }
  update(dt, fog) {
    this.time += dt;
    // streak length follows the simulation step: long and fast at full speed, short glints in slow motion
    const want = clamp(dt * 2.1, 0.003, 0.04); this.stretch += (want - this.stretch) * 0.25;
    for (let i = 0; i < this.n; i++) {
      const p = i * 4;
      if (this.age[i] >= this.life[i]) { this.prm[p] = 0; this.prm[p + 1] = 0; continue; }
      this.age[i] += dt; const k = Math.min(1, this.age[i] / this.life[i]), d = Math.exp(-this.drag[i] * dt), o = i * 3;
      this.vel[o] *= d; this.vel[o + 1] = this.vel[o + 1] * d - this.grav[i] * dt; this.vel[o + 2] *= d;
      this.pos[o] += this.vel[o] * dt; this.pos[o + 1] += this.vel[o + 1] * dt; this.pos[o + 2] += this.vel[o + 2] * dt;
      if (this.pos[o + 1] < 0.03 && this.vel[o + 1] < 0) { this.pos[o + 1] = 0.03; this.vel[o + 1] *= -0.32; this.vel[o] *= 0.7; this.vel[o + 2] *= 0.7; }  // skitter along the road
      this.prm[p] = this.a0[i] * smooth(k / 0.04) * Math.pow(1 - k, 1.3);
      this.prm[p + 1] = this.w0[i] * (1 - k * 0.55);
    }
    this.geo.instanceCount = this.n;
    this.aPos.needsUpdate = this.aVel.needsUpdate = this.aCol.needsUpdate = this.aPrm.needsUpdate = true;
    const U = this.mat.uniforms; U.stretch.value = this.stretch; U.time.value = this.time;
    if (fog) { U.fogColor.value.copy(fog.color); U.fogNear.value = fog.near; U.fogFar.value = fog.far; }
  }
  clear() { this.n = 0; this.life.fill(0); this.prm.fill(0); this.geo.instanceCount = 0; }
}

// ---- debris: tumbling chunks / glass shards with gravity, bounce and a smooth shrink at the end ----
class Debris {
  constructor(scene, max, geo, mat, coloured) {
    this.max = max; this.i = 0; this.n = 0;
    this.mesh = new THREE.InstancedMesh(geo, mat, max); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.castShadow = false;
    if (coloured) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3); this.r = new Float32Array(max * 3); this.w = new Float32Array(max * 3); this.s = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.age = new Float32Array(max);
    scene.add(this.mesh);
  }
  emit(x, y, z, vx, vy, vz, sx, sy, sz, life, col) {
    const i = this.i; this.i = (this.i + 1) % this.max; this.n = Math.min(this.max, this.n + 1);
    this.p.set([x, y, z], i * 3); this.v.set([vx, vy, vz], i * 3); this.s.set([sx, sy, sz], i * 3);
    this.r.set([rand(0, 6.28), rand(0, 6.28), rand(0, 6.28)], i * 3); this.w.set([rand(-14, 14), rand(-10, 10), rand(-14, 14)], i * 3);
    this.life[i] = life; this.age[i] = 0;
    if (col && this.mesh.instanceColor) { this.mesh.instanceColor.setXYZ(i, col.r, col.g, col.b); this.mesh.instanceColor.needsUpdate = true; }
  }
  update(dt) {
    if (!this.n) return;
    for (let i = 0; i < this.n; i++) {
      const o = i * 3; let sc = 0;
      if (this.age[i] < this.life[i]) {
        this.age[i] += dt; const k = this.age[i] / this.life[i];
        this.v[o + 1] -= 9.8 * dt; const dd = Math.exp(-0.25 * dt); this.v[o] *= dd; this.v[o + 2] *= dd;
        for (let a = 0; a < 3; a++) { this.p[o + a] += this.v[o + a] * dt; this.r[o + a] += this.w[o + a] * dt; }
        const floor = this.s[o + 1] * 0.5 + 0.01;
        if (this.p[o + 1] < floor) { this.p[o + 1] = floor; if (this.v[o + 1] < 0) this.v[o + 1] *= -0.28; this.v[o] *= 0.6; this.v[o + 2] *= 0.6; for (let a = 0; a < 3; a++) this.w[o + a] *= 0.55; }
        sc = 1 - smooth((k - 0.75) / 0.25);
      }
      _e.set(this.r[o], this.r[o + 1], this.r[o + 2]); _q.setFromEuler(_e); _v.set(this.p[o], this.p[o + 1], this.p[o + 2]); _s.set(this.s[o] * sc + 1e-4, this.s[o + 1] * sc + 1e-4, this.s[o + 2] * sc + 1e-4);
      _m.compose(_v, _q, _s); this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() { this.n = 0; this.life.fill(0); this.mesh.count = 0; }
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();

// a soft, billowy puff (not a perfect disc), masked so its edges always fade to nothing
function puffTex(seed) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  let s = seed; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 22; i++) {
    const a = R() * 6.283, r = R() * 28, x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r, rad = 18 + R() * 26, gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  }
  g.globalCompositeOperation = 'destination-in';
  const m = g.createRadialGradient(64, 64, 14, 64, 64, 63); m.addColorStop(0, 'rgba(255,255,255,1)'); m.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = m; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
// fire colour over life: white-hot core -> amber -> deep orange -> ember red -> gone (additive, so dark = invisible)
function fireRamp(k, s, out, o) {
  let r, g, b;
  if (k < 0.12) { const u = k / 0.12; r = lerp(3.4, 2.9, u); g = lerp(2.7, 1.55, u); b = lerp(1.7, 0.42, u); }
  else if (k < 0.45) { const u = (k - 0.12) / 0.33; r = lerp(2.9, 1.7, u); g = lerp(1.55, 0.48, u); b = lerp(0.42, 0.07, u); }
  else { const u = (k - 0.45) / 0.55; r = lerp(1.7, 0.22, u); g = lerp(0.48, 0.035, u); b = lerp(0.07, 0.01, u); }
  const v = (0.82 + s * 0.36) * 0.62; out[o] = r * v; out[o + 1] = g * v; out[o + 2] = b * v;
}

// ---- tyre marks: ring buffer of quads ----
class Skids {
  constructor(scene, max = 1600) {
    this.max = max; this.i = 0;
    this.pos = new Float32Array(max * 6 * 3); this.al = new Float32Array(max * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('alpha', new THREE.BufferAttribute(this.al, 1));
    this.geo = g;
    const m = new THREE.ShaderMaterial({ vertexShader: `attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(0.03,0.03,0.035, vA); }`, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; scene.add(this.mesh);
    this.last = new Map();
  }
  add(key, x, z, y, dx, dz, w, a) { // continue the trail named `key` to (x,z)
    const L = this.last.get(key);
    this.last.set(key, { x, z, y });
    if (!L) return;
    const sx = x - L.x, sz = z - L.z, len = Math.hypot(sx, sz); if (len < 0.05 || len > 3) return;
    const nx = -sz / len * w / 2, nz = sx / len * w / 2, i = this.i; this.i = (this.i + 1) % this.max;
    const y0 = L.y + 0.025, y1 = y + 0.025;
    const v = [L.x + nx, y0, L.z + nz, L.x - nx, y0, L.z - nz, x - nx, y1, z - nz, L.x + nx, y0, L.z + nz, x - nx, y1, z - nz, x + nx, y1, z + nz];
    this.pos.set(v, i * 18); for (let k = 0; k < 6; k++) this.al[i * 6 + k] = a;
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.alpha.needsUpdate = true;
  }
  end(key) { this.last.delete(key); }
  clear() { this.pos.fill(0); this.al.fill(0); this.geo.attributes.position.needsUpdate = true; this.geo.attributes.alpha.needsUpdate = true; this.last.clear(); }
}

// ---- rain streaks around the camera ----
class Rain {
  constructor(scene, n = 2600) {
    this.n = n; this.pos = new Float32Array(n * 6); this.seed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { this.seed[i * 3] = rand(-40, 40); this.seed[i * 3 + 1] = rand(0, 30); this.seed[i * 3 + 2] = rand(-40, 40); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.mat = new THREE.LineBasicMaterial({ color: 0xaab8cc, transparent: true, opacity: 0, depthWrite: false });
    this.lines = new THREE.LineSegments(g, this.mat); this.lines.frustumCulled = false; scene.add(this.lines);
    this.t = 0;
  }
  update(dt, cam, amount, wind, night) {
    this.lines.visible = amount > 0.02; if (!this.lines.visible) return;
    this.mat.opacity = amount * lerp(0.42, 0.28, night); this.mat.color.setScalar(lerp(0.75, 0.45, night));
    this.t += dt; const fall = 26, n = Math.floor(this.n * clamp(amount, 0.15, 1));
    for (let i = 0; i < this.n; i++) {
      const o = i * 6;
      if (i >= n) { this.pos[o + 1] = this.pos[o + 4] = -100; continue; }
      const s = this.seed;
      let y = ((s[i * 3 + 1] - this.t * fall) % 30 + 30) % 30;
      const x = cam.x + (((s[i * 3] + this.t * wind - cam.x) % 80 + 120) % 80 - 40), z = cam.z + (((s[i * 3 + 2] - cam.z) % 80 + 120) % 80 - 40);
      y += cam.y - 12;
      this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z; this.pos[o + 3] = x - wind * 0.03; this.pos[o + 4] = y + 0.75; this.pos[o + 5] = z;
    }
    this.lines.geometry.attributes.position.needsUpdate = true;
  }
}

export class FX {
  constructor(scene, city) {
    this.scene = scene; this.city = city;
    const puff = puffTex(7);
    this.smoke = new Particles(scene, 460, puff, false, null, 5);
    this.fire = new Particles(scene, 220, puffTex(31), true, fireRamp, 6);
    this.sparks = new Streaks(scene, 420);
    this.chunks = new Debris(scene, 40, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.4 }), true);
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, -0.4, 0.5, 0, -0.5, 0.05, 0, 0.55]), 3)); tri.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    this.shards = new Debris(scene, 90, tri, new THREE.MeshStandardMaterial({ color: 0xe4f2ff, roughness: 0.08, metalness: 0.55, envMapIntensity: 2.2, emissive: 0x5f7088, side: THREE.DoubleSide }), false);
    this.skids = new Skids(scene);
    this.rain = new Rain(scene);
    this.wet = 0; this.splashT = 0; this.lum = 1;
    const M = city.mats;
    this.wetMats = [M.road, M.asphalt, M.walk, M.plaza].filter(Boolean).map(m => ({ m, r: m.roughness, c: m.color.clone(), e: m.envMapIntensity ?? 1 }));
  }
  reset() { this.smoke.clear(); this.fire.clear(); this.sparks.clear(); this.chunks.clear(); this.shards.clear(); this.skids.clear(); }

  // per car: tyre smoke & marks
  car(dt, car, key) {
    const b = car.body, m = car.model;
    if (b.speed < 1 && b.spin < 0.2) { for (const w of m.wheels) this.skids.end(key + w.side + w.front); return; }
    const c = Math.cos(b.h), s = Math.sin(b.h), L = this.lum;
    const surf = surfaceAt(b.x, b.z);
    const hard = car.input && car.input.brake > 0.7 && b.speed > 12 && !b.reverse;
    for (const w of m.wheels) {
      const slide = w.front ? (hard ? 0.6 : Math.abs(b.frontSlip || 0) > 0.25 ? 0.5 : 0) : Math.max(b.sliding, b.spin, car.input && car.input.handbrake && b.speed > 5 ? 0.8 : 0, hard ? 0.6 : 0);
      const id = key + w.side + w.front;
      // wheel contact point in world space (local +x is the car's left)
      const lx = w.x, lz = w.z, wx = b.x + lx * c + lz * s, wz = b.z - lx * s + lz * c;
      if (slide > 0.25 && surf.kind !== 'grass' && surf.kind !== 'sand') {
        this.skids.add(id, wx, wz, surf.h, 0, 0, car.def.ww || 0.3, clamp(slide, 0, 1) * 0.55);
        if (!w.front && Math.random() < dt * 40 * slide) {
          const g = (0.55 + Math.random() * 0.15) * L;
          this.smoke.emit(wx, 0.35, wz, b.vx * 0.15 + rand(-1, 1), rand(0.4, 1.2), b.vz * 0.15 + rand(-1, 1), rand(1.6, 2.8), 0.9, rand(1.8, 2.8), 0.26 * slide * (1 - this.wet * 0.6), g, g, g, 1.4, -0.25);
        }
      } else this.skids.end(id);
      // dust / spray on loose ground or in the rain
      if ((surf.kind === 'grass' || surf.kind === 'sand') && b.speed > 6 && Math.random() < dt * 20) this.smoke.emit(wx, 0.3, wz, rand(-1, 1), rand(0.5, 1.5), rand(-1, 1), 1.4, 0.8, 2.2, 0.35, (surf.kind === 'sand' ? 0.85 : 0.45) * L, (surf.kind === 'sand' ? 0.76 : 0.42) * L, (surf.kind === 'sand' ? 0.58 : 0.3) * L, 1.5);
      if (this.wet > 0.3 && b.speed > 10 && !w.front && Math.random() < dt * 22) this.smoke.emit(wx - s * 0.8, 0.2, wz - c * 0.8, b.vx * 0.5 + rand(-0.6, 0.6), rand(0.6, 1.4), b.vz * 0.5 + rand(-0.6, 0.6), 0.45, 0.35, 1.4, 0.1 * this.wet * clamp(b.speed / 30, 0, 1), 0.75 * L, 0.78 * L, 0.84 * L, 3);
    }
    // damage smoke from the engine bay
    if (car.damage > 55 && Math.random() < dt * (car.damage - 50) * 0.25) {
      const fx = s, fz = c, front = m.front - 0.6, k = car.damage > 80 ? 0.12 : 0.45;
      const vp = car.dmg && car.dmg.last ? car.dmg.ventPoint(this._vent || (this._vent = new THREE.Vector3())) : null;   // out of the crushed end
      this.smoke.emit(vp ? vp.x : b.x + fx * front, vp ? vp.y : 1.0, vp ? vp.z : b.z + fz * front, rand(-0.4, 0.4) + b.vx * 0.5, rand(1.2, 2.2), rand(-0.4, 0.4) + b.vz * 0.5, rand(1.5, 2.5), 0.6, 2.2, 0.45, k, k, k, 1.2, -0.3);
    }
  }
  impact(x, z, y, speed, nx = 0, nz = 0) {
    const n = Math.min(46, 6 + speed * 1.8);
    for (let i = 0; i < n; i++) this.sparks.emit(x, y, z, nx * rand(2, 7) + rand(-4.5, 4.5), rand(0.8, 5.5), nz * rand(2, 7) + rand(-4.5, 4.5), rand(0.3, 0.75), rand(0.08, 0.16), 0, 1, 3.4, 1.7, 0.55, 1.2, 9.8);
    if (speed > 8) for (let i = 0; i < 7; i++) this.smoke.emit(x + rand(-0.3, 0.3), y, z + rand(-0.3, 0.3), rand(-1, 1), rand(0.5, 1.5), rand(-1, 1), rand(1.2, 1.8), 0.7, 2, 0.3, 0.62, 0.6, 0.6, 1.5, -0.2);
  }
  boost() { /* the nitro look is the exhaust plume on the car itself (vehicle.js): nothing floats around it */ }

  // particles run on simulation time, so they slow down with the slow-motion
  simUpdate(dt) { const f = this.scene.fog; this.smoke.update(dt, f); this.fire.update(dt, f); this.sparks.update(dt, f); this.chunks.update(dt); this.shards.update(dt); }
  update(dt, camPos, sky, focus, simDt = dt) {
    this.lum = lerp(1, 0.22, sky.night) * (1 - sky.cloud * 0.25) * (1 - (sky.dusk || 0) * 0.25);
    this.simUpdate(simDt);
    this.rain.update(dt, camPos, sky.rain, 3 + sky.rain * 4, sky.night);
    // wet roads build up and dry slowly
    this.wet = clamp(this.wet + (sky.rain > 0.15 ? dt * 0.08 * sky.rain : -dt * 0.01), 0, 1);
    for (const w of this.wetMats) { w.m.roughness = lerp(w.r, 0.18, this.wet * 0.85); w.m.color.copy(w.c).multiplyScalar(1 - 0.35 * this.wet); w.m.envMapIntensity = lerp(w.e, 1.6, this.wet); }
    this.cityLights(Math.max(sky.night, (sky.dusk || 0) * 0.55));
  }
  cityLights(night) {
    if (this._night !== undefined && Math.abs(this._night - night) < 0.01) return; this._night = night;
    const M = this.city.mats;
    for (const k in M.facades) M.facades[k].emissiveIntensity = lerp(k === 'shop' ? 0.25 : 0.04, k === 'shop' ? 1.6 : k === 'glass' ? 0.72 : 0.62, night);
    if (M.lampHead) M.lampHead.emissiveIntensity = lerp(0.2, 3.2, night);
    if (M.pool) M.pool.opacity = night * 0.4;
    if (M.neon) M.neon.color.setScalar(lerp(0.7, 2.6, night));
    if (M.nsign) M.nsign.color.setScalar(lerp(0.85, 2.3, night));
    if (M.ads) M.ads.emissiveIntensity = lerp(0.55, 1.5, night);
    if (this.city.wheelLights) this.city.wheelLights.color.setRGB(1, 0.48, 0.78).multiplyScalar(lerp(0.6, 3, night));
  }
}

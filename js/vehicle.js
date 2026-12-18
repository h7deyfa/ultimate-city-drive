// A drivable car: physics body + detailed model + suspension, lights, damage, nitro flames.
import * as THREE from 'three';
import { buildCar } from './carModels.js';
import { VehicleBody } from './physics.js';
import { clamp, damp, lerp, beamTex } from './util.js';
import { patchFogTree } from './look.js';
import { markPixelCar } from './pixelcars.js';
import { CarDamage } from './damage.js';

export const FINISHES = { gloss: { metalness: 0.55, roughness: 0.28, clearcoat: 1, cr: 0.06 }, metallic: { metalness: 0.85, roughness: 0.32, clearcoat: 1, cr: 0.1 }, matte: { metalness: 0.15, roughness: 0.75, clearcoat: 0, cr: 0.5 }, chrome: { metalness: 1, roughness: 0.08, clearcoat: 1, cr: 0.03 } };
export function setFinish(m, f) { const F = FINISHES[f] || FINISHES.gloss; m.metalness = F.metalness; m.roughness = F.roughness; m.clearcoat = F.clearcoat; m.clearcoatRoughness = F.cr; }
export class Car {
  constructor(scene, def, custom = {}, upgrades = {}, { player = false } = {}) {
    this.scene = scene; this.def = def; this.player = player;
    this.model = buildCar(def, custom, { lite: !player });
    setFinish(this.model.paint, custom.finish);
    patchFogTree(this.model.group); scene.add(this.model.group);
    if (player && def.pixel) markPixelCar(this.model);   // drawn as 3D pixel art (see pixelcars.js)
    if (player) this.dmg = new CarDamage(this);   // bent metal, scraped paint, cracked glass (see damage.js)
    // performance: only the big pieces cast shadows (small trim, badges, lights and interior bits are skipped)
    this.model.group.traverse(o => { if (o.isMesh && o.castShadow && o.geometry && o.geometry.attributes.position) { const n = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; if (n < 2500) o.castShadow = false; } });
    this.body = new VehicleBody(def, upgrades);
    this.damage = 0; this.headlights = false; this.braking = false;
    this.susp = { pitch: 0, roll: 0, heave: 0, vp: 0, vr: 0, vh: 0, y: 0 };
    this.wheelRot = 0;
    const bm = this.model.bodyMesh.geometry.attributes.position;
    this.orig = bm.array.slice();
    if (player) {
      // a narrow, soft-edged cone aimed down the road: it lights the cars ahead and the far road, while the road
      // right at the bumper stays in the soft edge (no blown-out patch)
      const spot = new THREE.SpotLight(0xfff3e2, 0, 170, 0.21, 0.85, 1.25);
      spot.position.set(0, 0.85, this.model.front - 0.2); spot.target.position.set(0, 0.45, 34);
      this.model.group.add(spot, spot.target); this.spot = spot;
      // headlights you can see: a bright fan of light on the road ahead and two soft beams of light in the night air
      const bb = new THREE.Box3().setFromObject(this.model.body), lx = Math.max(0.45, bb.max.x - 0.32), front = this.model.front;
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).rotateY(Math.PI), new THREE.MeshBasicMaterial({ map: beamTex(), color: new THREE.Color(1, 0.94, 0.84), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 }));
      pool.scale.set(12.5, 1, 34); pool.position.set(0, 0.06, front + 0.2 + 17); pool.renderOrder = 2; pool.frustumCulled = false;
      const beamMat = new THREE.ShaderMaterial({
        uniforms: { op: { value: 0 }, col: { value: new THREE.Color(1, 0.93, 0.8) } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
        // like real headlight beams in night air: seen from the side or the front, invisible when looking along them
        // from behind the car (where real beams can't be seen either), and never as a wall of light right at the lens
        vertexShader: `varying float vA; varying vec3 vN; varying vec3 vP; varying vec3 vAx; void main(){ vA = uv.y; vec4 wp = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vP = wp.xyz; vAx = normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz); gl_Position = projectionMatrix * wp; }`,
        fragmentShader: `uniform float op; uniform vec3 col; varying float vA; varying vec3 vN; varying vec3 vP; varying vec3 vAx;
          void main(){ vec3 vd = normalize(vP); float a = dot(vd, normalize(vAx)), dist = length(vP);
            float along = smoothstep(0.0, 0.16, vA) * pow(1.0 - vA, 2.0), edge = pow(abs(dot(normalize(vN), -vd)), 1.6);
            float vis = (1.0 - smoothstep(0.45, 0.8, a)) * (1.0 - 0.7 * smoothstep(0.55, 0.95, -a)) * smoothstep(2.0, 6.0, dist);
            gl_FragColor = vec4(col * along * edge * vis * op, 1.0); }`
      });
      const cone = new THREE.CylinderGeometry(0.09, 2.6, 26, 20, 1, true); cone.translate(0, -13, 0); cone.rotateX(-Math.PI / 2);   // apex at the lamp (z = 0), opening forward to z = 26
      { const uv = cone.attributes.uv, pos = cone.attributes.position; for (let i = 0; i < uv.count; i++) uv.setY(i, clamp(pos.getZ(i) / 26, 0, 1)); }
      this.beams = new THREE.Group();
      for (const sd of [-1, 1]) { const m = new THREE.Mesh(cone, beamMat); m.position.set(sd * lx, 0.68, front - 0.25); m.rotation.set(0.035, sd * 0.04, 0); m.frustumCulled = false; m.renderOrder = 3; this.beams.add(m); }
      this.beams.add(pool); this.beams.visible = false; this.model.group.add(this.beams); this.beamPool = pool; this.beamMat = beamMat; this.beamK = 0;
      // nitro: a clean, plume-shaped afterburner out of each exhaust tip — violet-blue sheath, white-hot core and
      // three soft shock diamonds. Alpha fades along the plume, so there are no hard edges anywhere.
      const fade = (() => { const c = document.createElement('canvas'); c.width = 8; c.height = 128; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 128, 0, 0); gr.addColorStop(0, '#fff'); gr.addColorStop(0.2, '#d8d8d8'); gr.addColorStop(0.62, '#4a4a4a'); gr.addColorStop(1, '#000'); g.fillStyle = gr; g.fillRect(0, 0, 8, 128); return new THREE.CanvasTexture(c); })();
      const plume = (r0, swell, n = 18) => { const pts = []; for (let j = 0; j <= n; j++) { const y = j / n, u = Math.min(1, y / 0.13), r = (r0 + (1 - r0) * u * u * (3 - 2 * u) * swell) * Math.pow(1 - y, 0.85); pts.push(new THREE.Vector2(Math.max(r, 0.0005), y)); } const g = new THREE.LatheGeometry(pts, 24); g.rotateX(-Math.PI / 2); return g; };
      const fg = plume(0.7, 1), cg = plume(0.85, 0.6);
      const add = c => new THREE.MeshBasicMaterial({ color: c, alphaMap: fade, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
      const fm = add(new THREE.Color(0.3, 0.42, 1.9)), cm = add(new THREE.Color(1.35, 1.6, 2.9));
      const dm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.75, 3.0), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const dg = new THREE.SphereGeometry(1, 12, 8);
      const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(150,175,255,.45)'); gr.addColorStop(1, 'rgba(60,80,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
      const gm = new THREE.SpriteMaterial({ map: glowTex, color: 0xa8bcff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false });
      this.flameMats = { fm, cm, gm, dm }; this.boostK = 0;
      const oval = this.model.design === null ? 1.3 : 1;   // the Nova's tips are oval
      this.flames = this.model.exhausts.map(p => {
        const f = new THREE.Group(), o = new THREE.Mesh(fg, fm), c = new THREE.Mesh(cg, cm), s = new THREE.Sprite(gm);
        const d = [0, 1, 2].map(j => { const m = new THREE.Mesh(dg, dm); m.userData.j = j; f.add(m); return m; });
        s.position.z = -0.015; f.add(o, c, s); f.userData = { o, c, s, d }; f.position.copy(p); f.scale.x = oval; f.visible = false; this.model.body.add(f); return f;
      });
    }
    this.sync(0);
  }
  place(x, z, h) { this.body.reset(x, z, h); this.susp = { pitch: 0, roll: 0, heave: 0, vp: 0, vr: 0, vh: 0, y: this.body.surf.h }; this.sync(0); }
  get x() { return this.body.x; } get z() { return this.body.z; } get h() { return this.body.h; }
  get speed() { return this.body.speed; }

  // Visual update: transforms, wheels, suspension, lights.
  sync(dt, night = 0) {
    const b = this.body, g = this.model.group, S = this.susp;
    const groundY = b.surf ? b.surf.h : 0;
    S.y = dt ? damp(S.y, groundY, 14, dt) : groundY;
    g.position.set(b.x, S.y, b.z); g.rotation.y = b.h;
    if (dt) {
      // spring-damper suspension driven by accelerations
      const k = (this.def.susp && this.def.susp.k) || 60, c = (this.def.susp && this.def.susp.c) || 9, soft = 60 / k;
      const tp = clamp(-b.ax * 0.0065 * soft, -0.08, 0.08), tr = clamp(-b.ay * 0.0075 * soft, -0.09, 0.09);
      S.vp += ((tp - S.pitch) * k - S.vp * c) * dt; S.pitch += S.vp * dt;
      S.vr += ((tr - S.roll) * k - S.vr * c) * dt; S.roll += S.vr * dt;
      // road texture: a gentle, continuous heave/pitch shimmer that grows with speed
      this.rt = (this.rt || 0) + dt * (0.6 + b.speed * 0.05); const rs = clamp(b.speed / 60, 0, 1) * (b.airborne ? 0 : 1);
      const ht = (Math.sin(this.rt * 9.1) * 0.6 + Math.sin(this.rt * 15.7 + 1.1) * 0.4) * 0.006 * rs;
      S.vh += ((ht - S.heave) * 90 - S.vh * 10) * dt; S.heave += S.vh * dt;
    }
    const body = this.model.body;
    body.rotation.set(S.pitch, 0, S.roll); body.position.y = S.heave + 0.02;
    this.wheelRot += (b.vF / this.def.wr) * dt;
    for (const w of this.model.wheels) {
      w.spin.rotation.x = this.wheelRot * (w.front ? 1 : 1 + b.spin * 1.5);
      if (w.front) w.pivot.rotation.y = -b.steer * 1.0;
      w.pivot.position.y = this.def.wr + (w.front ? -S.pitch : S.pitch) * 0.8 * Math.abs(w.z) * 0.5;
    }
    // lights
    const m = this.model;
    this.braking = !b.reverse ? (this.input && this.input.brake > 0.1) : (this.input && this.input.throttle > 0.1);
    m.tail.emissiveIntensity = this.braking ? 4 : (this.headlights || night > 0.3 ? 1.8 : 0.75);
    if (m.led) m.led.emissiveIntensity = this.braking ? 3.2 : (this.headlights || night > 0.3 ? 1.7 : 1.0);
    m.brake.visible = this.braking;
    m.rev.emissiveIntensity = b.reverse ? 3 : 0;
    m.head.emissiveIntensity = this.headlights ? 3.4 : 0.8;
    if (this.dmg && this.dmg.U.dmgOn.value) this.dmg.frame(performance.now() / 1000);   // smashed lamps, bent wheel
    if (this.spot) {
      // lamps fade up like real LEDs; the beam in the air only shows when it is dark
      this.beamK = dt ? this.beamK + ((this.headlights ? 1 : 0) - this.beamK) * (1 - Math.exp(-dt * 9)) : (this.headlights ? 1 : 0);
      const k = this.beamK, wreck = !!this.wreckReset;
      this.spot.intensity = k * (90 + 170 * night);
      this.beams.visible = k > 0.01 && !wreck;
      this.beamPool.material.opacity = k * lerp(0.1, 0.72, night);
      this.beamMat.uniforms.op.value = k * 0.06 * night;
    }
    if (m.lightbar) { const on = this.siren; const ph = (performance.now() / 120 | 0) % 4; m.lightbar.r.visible = on ? ph < 2 : true; m.lightbar.b.visible = on ? ph >= 2 : true; m.lightbar.red.color.setScalar(0).setRGB(on ? 3 : 0.4, 0.06, 0.1); m.lightbar.blue.color.setRGB(0.05, 0.2, on ? 3 : 0.4); }
    if (this.flames) { // smooth envelope: the plume grows out of the nozzle, breathes gently, then draws back in
      const tgt = b.boosting ? 1 : 0; this.boostK += (tgt - this.boostK) * (1 - Math.exp(-(tgt ? 10 : 5.5) * (dt || 0.016)));
      const k = this.boostK, t = performance.now() / 1000, vis = k > 0.012, sp = clamp(b.speed / 80, 0, 1), FM = this.flameMats, ke = k * k * (3 - 2 * k);
      FM.fm.opacity = 0.62 * ke; FM.cm.opacity = 0.9 * Math.min(1, ke * 1.3); FM.gm.opacity = 0.7 * ke; FM.dm.opacity = 0.55 * ke;
      if (this.model.exInner) this.model.exInner.color.setRGB(0.02 + 0.3 * ke, 0.02 + 0.42 * ke, 0.02 + 1.9 * ke);   // the tips glow blue inside
      this.flames.forEach((f, i) => {
        f.visible = vis; if (!vis) return;
        const br = 1 + Math.sin(t * 23 + i * 1.7) * 0.035 + Math.sin(t * 41.3 + i * 0.9) * 0.025, len = (0.3 + 0.7 * ke) * br * (0.9 + sp * 0.4);
        const U = f.userData, R = 0.082 * (0.8 + 0.2 * ke);
        U.o.scale.set(R, R, 0.95 * len); U.c.scale.set(R * 0.5, R * 0.5, 0.5 * len * (0.97 + Math.sin(t * 53 + i) * 0.03));
        U.s.scale.setScalar((0.16 + 0.15 * ke) * (0.97 + Math.sin(t * 31 + i * 2) * 0.03));
        for (const m of U.d) { const j = m.userData.j, z = -(0.09 + j * 0.105) * len, rr = R * (0.36 - j * 0.07); m.position.set(0, 0, z); m.scale.set(rr, rr, rr * 1.9); }
      });
    }
  }

  // Dent the body around a world-space hit point.
  dent(px, pz, amount) {
    if (this.dmg) return this.dmg.hit(px, pz, clamp(amount / 0.24, 0, 1));
    const b = this.body, dx = px - b.x, dz = pz - b.z, c = Math.cos(b.h), s = Math.sin(b.h);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    const pos = this.model.bodyMesh.geometry.attributes.position, a = pos.array, rad = 1.1, amt = clamp(amount, 0, 0.18);
    for (let i = 0; i < pos.count; i++) {
      const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2], d = Math.hypot(x - lx, z - lz);
      if (d > rad) continue;
      const f = (1 - d / rad) * amt, len = Math.hypot(x, z) || 1;
      a[i * 3] -= x / len * f; a[i * 3 + 2] -= z / len * f; a[i * 3 + 1] -= f * 0.3 * (y > 0.6 ? 1 : 0);
    }
    pos.needsUpdate = true; this.model.bodyMesh.geometry.computeVertexNormals();
  }
  repair() { if (this.wreckReset) this.wreckReset(); if (this.dmg) this.dmg.repair(); const pos = this.model.bodyMesh.geometry.attributes.position; pos.array.set(this.orig); pos.needsUpdate = true; this.model.bodyMesh.geometry.computeVertexNormals(); this.damage = 0; }
  dispose() { if (this.dmg) this.dmg.repair(); this.scene.remove(this.model.group); this.model.dispose(); }   // repair first: the originals get disposed, not the bent copies
}

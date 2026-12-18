// Picture-style rear sprite for the five picture cars. From the chase camera the car is drawn as hand-made pixel
// art of its rear, the same style as the picture (see rearArt.js), instead of the 3D model. It has three frames
// (straight, nose left, nose right), the player's name on the plate, tail lamps that glow and brighten on the
// brakes, nitro flames out of the drawn tips, night shading, and the body moves on its suspension over planted
// tyres. Any other view (cockpit, cinematic, the wreck, side or front shots) shows the 3D model; the two dissolve
// into each other.
import * as THREE from 'three';
import { REAR_ART } from './rearArt.js';
import { plateTexture } from './plate.js';

const SC = 4;   // the colour atlas is built at 4x so the plate name stays sharp
const imgs = new Map();
function loadImg(id) {
  if (!imgs.has(id)) { const im = new Image(); im.src = `assets/art/${id}_rear.png`; imgs.set(id, im); }
  return imgs.get(id);
}
export function hasRearArt(def) { return !!(def && def.art && REAR_ART[def.id]); }
export function preloadRearArt(def) { if (hasRearArt(def)) loadImg(def.id); }

// three's ACES fit, undone: the sprite then reaches the screen in the art's own colours
const mIn = new THREE.Matrix3().set(0.59719, 0.35458, 0.04823, 0.07600, 0.90834, 0.01566, 0.02840, 0.13383, 0.83777).invert();
const mOut = new THREE.Matrix3().set(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602).invert();

const vert = `uniform vec2 bodyOff; uniform float bodyRoll; varying vec2 vUv; varying float vY;
  void main(){
    vUv = uv; vec3 p = position; vY = p.y;
    // the body rides on its springs; the tyres stay on the road
    float w = smoothstep(0.1, 0.4, p.y), a = bodyRoll * w, c = cos(a), s = sin(a);
    vec2 q = p.xy - vec2(0.0, 0.4); p.xy = vec2(c * q.x - s * q.y, s * q.x + c * q.y) + vec2(0.0, 0.4) + bodyOff * w;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const frag = `uniform sampler2D map, lmap; uniform float frame, fade, glow, brake, expo, con, sat, night; uniform vec3 amb; uniform mat3 mIn, mOut;
  varying vec2 vUv; varying float vY;
  float bayer(vec2 p){ vec2 f = mod(floor(p), 4.0); float i = f.x + f.y * 4.0;
    return (i == 0.0 ? 0.0 : i == 1.0 ? 8.0 : i == 2.0 ? 2.0 : i == 3.0 ? 10.0 : i == 4.0 ? 12.0 : i == 5.0 ? 4.0 : i == 6.0 ? 14.0 : i == 7.0 ? 6.0 :
            i == 8.0 ? 3.0 : i == 9.0 ? 11.0 : i == 10.0 ? 1.0 : i == 11.0 ? 9.0 : i == 12.0 ? 15.0 : i == 13.0 ? 7.0 : i == 14.0 ? 13.0 : 5.0) / 16.0 + 0.03; }
  vec3 s2l(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  vec3 invFit(vec3 y){ vec3 A = 1.0 - 0.983729 * y, B = 0.0245786 - 0.432951 * y, C = -(0.000090537 + 0.238081 * y); return (-B + sqrt(B * B - 4.0 * A * C)) / (2.0 * A); }
  void main(){
    vec2 uv = vec2((frame + vUv.x) / 3.0, vUv.y);
    vec4 t = texture2D(map, uv);
    if (t.a < 0.5 || fade < bayer(gl_FragCoord.xy)) discard;
    float L = texture2D(lmap, uv).r;
    // undo the grade that runs after tone mapping (contrast, saturation, warm/cool tint) ...
    vec3 d = (t.rgb - 0.5) / con + 0.5;
    float l = dot(d, vec3(0.2126, 0.7152, 0.0722));
    d = l + (d - l) / sat;
    vec3 shT = mix(vec3(0.96, 0.95, 1.06), vec3(0.92, 0.95, 1.08), night), hiT = mix(vec3(1.06, 1.0, 0.93), vec3(1.0, 0.98, 1.02), night);
    d /= mix(shT, hiT, smoothstep(0.1, 0.75, l));
    // the lamps: a little dimmer while cruising, bright and hot when braking
    d = mix(d, d * mix(0.82, 1.08, brake) + vec3(0.06, 0.0, 0.0) * brake, L);
    // ... then the tone mapping, so the art's own colours reach the screen (whites held just under the glow threshold)
    d = clamp(d, 0.0, 0.9);   // (near white the inverse curve runs off to huge values that would flood the bloom)
    vec3 lin = max(mIn * invFit(clamp(mOut * s2l(d), 0.0, 1.0)), 0.0) * 0.6 / expo;
    // light: the scene's light level on the body (night), the lamps glow on their own
    gl_FragColor = vec4(lin * mix(amb, vec3(1.0), L) + lin * L * (glow + brake * 1.1), 1.0);
  }`;

export class RearSprite {
  constructor(scene) {
    this.scene = scene; this.k = 0; this.frame = 0; this.def = null; this.on = false; this.hidden3d = false;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, lmap: { value: null }, frame: { value: 0 }, fade: { value: 0 }, glow: { value: 0.15 }, brake: { value: 0 }, expo: { value: 1.05 }, con: { value: 1.12 }, sat: { value: 1.22 }, night: { value: 0 },
        amb: { value: new THREE.Color(1, 1, 1) }, mIn: { value: mIn }, mOut: { value: mOut }, bodyOff: { value: new THREE.Vector2() }, bodyRoll: { value: 0 } },
      vertexShader: vert, fragmentShader: frag, fog: false
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, 16), this.mat);
    this.mesh.visible = false; this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.holder = new THREE.Group();   // carries the nitro flames while the 3D body is hidden
    this._v = new THREE.Vector3(); this._d = new THREE.Vector3();
  }
  // build the textures for a car (colour frames at 4x with the plate name drawn in, and the lamp mask)
  setCar(def) {
    if (this.def === def && this.ready) return;
    this.def = def; this.ready = false; this.art = hasRearArt(def) ? REAR_ART[def.id] : null;
    if (!this.art) return;
    const im = loadImg(def.id), A = this.art;
    const build = () => {
      if (this.def !== def) return;
      const W = A.w * 3, H = A.h;
      const c = document.createElement('canvas'); c.width = W * SC; c.height = H * SC;
      const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(im, 0, 0, W, H, 0, 0, W * SC, H * SC);
      const l = document.createElement('canvas'); l.width = W; l.height = H;
      l.getContext('2d').drawImage(im, 0, H, W, H, 0, 0, W, H);
      if (this.mat.uniforms.map.value) this.mat.uniforms.map.value.dispose();
      if (this.mat.uniforms.lmap.value) this.mat.uniforms.lmap.value.dispose();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
      const lt = new THREE.CanvasTexture(l); lt.colorSpace = THREE.NoColorSpace; lt.magFilter = THREE.NearestFilter; lt.minFilter = THREE.NearestFilter; lt.generateMipmaps = false;
      this.canvas = c; this.mat.uniforms.map.value = t; this.mat.uniforms.lmap.value = lt; this.plateV = -1;
      this.mesh.geometry.dispose();
      const gw = A.w * A.mpp, gh = A.h * A.mpp, geo = new THREE.PlaneGeometry(gw, gh, 1, 16);
      geo.translate(0, gh / 2 - (A.h - A.ground) * A.mpp, 0);   // origin: the road under the middle of the car
      this.mesh.geometry = geo; this.ready = true; this.drawPlate();
    };
    if (im.complete && im.naturalWidth) build(); else im.addEventListener('load', build, { once: true });
  }
  // the player's plate (name) drawn into each frame's plate rectangle; redrawn when the name changes
  drawPlate() {
    const pt = plateTexture(); if (!this.ready || this.plateV === pt.version) return;
    this.plateV = pt.version;
    const g = this.canvas.getContext('2d'), A = this.art; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    A.plate.forEach(([x, y, w, h], i) => g.drawImage(pt.image, (i * A.w + x) * SC, y * SC, w * SC, h * SC));
    this.mat.uniforms.map.value.needsUpdate = true;
  }
  // per frame: decide sprite vs 3D, place the sprite, pick the frame, light it, and carry the flames
  update(dt, car, camera, { allow, night = 0, expo = 1.05, con = 1.12, sat = 1.22 }) {
    const m = car.model, b = car.body, A = this.art;
    if (this.def !== car.def) this.setCar(car.def);
    let want = false, rel = 0;
    if (allow && this.ready && this.def === car.def) {
      const g = m.group.position, dx = g.x - camera.position.x, dz = g.z - camera.position.z, hd = Math.hypot(dx, dz);
      rel = Math.atan2(Math.sin(b.h - Math.atan2(dx, dz)), Math.cos(b.h - Math.atan2(dx, dz)));   // car heading against the line of sight
      const el = Math.atan2(camera.position.y - g.y - 0.9, Math.max(0.1, hd));
      want = hd > 1.5 && hd < 40 && Math.abs(rel) < 0.32 && el < 0.42 && el > -0.2;
    }
    // a camera sweeping into or out of the view dissolves between sprite and model; a cut (a new shot, another
    // camera, the wreck) swaps at once
    const rp = this._rp || (this._rp = new THREE.Vector3()), cp = this._v.subVectors(camera.position, m.group.position);
    const cut = !dt || rp.distanceTo(cp) > 2.5; rp.copy(cp);
    this.k = !allow ? 0 : cut ? (want ? 1 : 0) : THREE.MathUtils.clamp(this.k + (want ? 1 : -1) * dt * 8, 0, 1);
    const show = this.k > 0.001 && this.ready && this.def === car.def;
    this.mesh.visible = show;
    this.set3D(car, !(show && this.k >= 1));
    this.on = show;
    if (!show) return;
    this.drawPlate();
    // frame: lean frames as the car turns against the camera (with a little hysteresis)
    this.rel = rel; const th = this.frame === 0 ? 0.07 : 0.035;
    this.frame = rel > th ? 1 : rel < -th ? 2 : 0;
    const U = this.mat.uniforms; U.frame.value = this.frame; U.fade.value = this.k;
    // place: upright, square to the view, at the tail of the car
    const S = car.susp, h = b.h, rz = m.rear - 0.05;
    this.mesh.position.set(b.x + Math.sin(h) * rz, m.group.position.y, b.z + Math.cos(h) * rz);
    const cf = camera.getWorldDirection(this._d); this.mesh.rotation.set(0, Math.atan2(-cf.x, -cf.z), 0);
    // suspension: heave and pitch lift the body, roll tilts it (seen from behind)
    const off = THREE.MathUtils.clamp(S.heave + 0.02 - S.pitch * m.rear * 0.45, -0.05, 0.06);
    U.bodyOff.value.set(0, off); U.bodyRoll.value = -S.roll * 0.7;
    // light
    U.expo.value = expo; U.con.value = con; U.sat.value = sat; U.night.value = night;
    U.glow.value = car.headlights || night > 0.3 ? 0.45 : 0.1;
    U.brake.value += ((car.braking ? 1 : 0) - U.brake.value) * (1 - Math.exp(-(dt || 0.016) * 18));
    U.amb.value.setRGB(1, 1, 1).lerp(_nightAmb, night);
    // flames out of the drawn tips
    if (car.flames && this.hidden3d) {
      this.holder.position.copy(m.body.position); this.holder.rotation.copy(m.body.rotation);
      this.mesh.updateMatrixWorld(); this.holder.updateMatrixWorld();
      const tips = A.tips[this.frame], mpp = A.mpp;
      car.flames.forEach((f, i) => {
        const tp = tips[i % tips.length]; if (!tp) return;
        const ly = (A.ground - tp[1]) * mpp, w = THREE.MathUtils.smoothstep(ly, 0.1, 0.4), lx = (tp[0] - A.w / 2) * mpp;
        const a = U.bodyRoll.value * w, c = Math.cos(a), s = Math.sin(a), qx = lx, qy = ly - 0.4;
        this._v.set(c * qx - s * qy, s * qx + c * qy + 0.4 + off * w, 0.04).applyMatrix4(this.mesh.matrixWorld);
        this.holder.worldToLocal(this._v); f.position.copy(this._v);
        if (f.userData.s) f.userData.s.scale.multiplyScalar(0.6);   // a smaller glow: it sits in front of the drawn bumper
      });
    }
  }
  // hide or show the 3D car; the flames move to a holder that follows the body while it is hidden
  set3D(car, on) {
    const m = car.model;
    if (on === !this.hidden3d && this.carRef === car) return;
    if (this.carRef && this.carRef !== car) this.restore(this.carRef);
    this.carRef = car;
    if (on) { this.restore(car); return; }
    m.body.visible = false; for (const w of m.wheels) w.pivot.visible = false;
    m.group.add(this.holder); if (car.flames) for (const f of car.flames) this.holder.add(f);
    this.hidden3d = true;
  }
  restore(car) {
    const m = car.model;
    m.body.visible = true; for (const w of m.wheels) w.pivot.visible = true;
    if (car.flames) car.flames.forEach((f, i) => { m.body.add(f); f.position.copy(m.exhausts[i]); });
    if (this.holder.parent) this.holder.parent.remove(this.holder);
    this.hidden3d = false;
  }
  hide(car) { this.k = 0; this.mesh.visible = false; this.on = false; if (car) this.set3D(car, true); }
}
const _nightAmb = new THREE.Color(0.34, 0.37, 0.52);

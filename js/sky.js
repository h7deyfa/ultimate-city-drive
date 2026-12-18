// Sky dome with clouds, sun/moon, day-night cycle, weather-driven lighting and fog.
import * as THREE from 'three';
import { clamp, lerp, sstep } from './util.js';
import { fogU } from './look.js';

const KEYS = [ // by sun elevation
  { e: -0.35, top: '#070722', mid: '#1c1648', hor: '#5a2a74', sun: '#8aa0ff', fog: '#262446', hemiS: '#8c92c8', hemiG: '#2c2630', hemi: 0.95, sunI: 0.25 }, // night city: deep blue-violet sky, warm city glow on the horizon; bright enough to read the cars
  { e: -0.1, top: '#16104a', mid: '#3e2276', hor: '#c04a86', sun: '#ff7a8a', fog: '#4a2a60', hemiS: '#8a80b4', hemiG: '#2a2230', hemi: 0.9, sunI: 0.35 },
  { e: 0.0, top: '#2a2a78', mid: '#c05a9a', hor: '#ff8a5a', sun: '#ffa060', fog: '#c07a98', hemiS: '#ffb8b0', hemiG: '#5a4058', hemi: 1.25, sunI: 2.4 },
  { e: 0.12, top: '#3a3f9e', mid: '#d47aa8', hor: '#ffb27a', sun: '#ffc488', fog: '#d895a4', hemiS: '#ffd6c8', hemiG: '#6a5060', hemi: 1.3, sunI: 3.1 },
  { e: 0.26, top: '#3a62b8', mid: '#9a9ed0', hor: '#ffd2a8', sun: '#ffe2b8', fog: '#d6bcc0', hemiS: '#ffe8d8', hemiG: '#6a5a58', hemi: 1.3, sunI: 3.2 },
  { e: 0.45, top: '#2d6bd4', mid: '#6aa2e2', hor: '#cfe2f2', sun: '#fff6e8', fog: '#c6d6e4', hemiS: '#dfeeff', hemiG: '#5a5048', hemi: 1.1, sunI: 3.2 }
];
const toC = o => { const r = {}; for (const k in o) r[k] = typeof o[k] === 'string' ? new THREE.Color(o[k]) : o[k]; return r; };
const PAL = KEYS.map(toC);
const _Y = new THREE.Vector3(0, 1, 0), _f = new THREE.Vector3();

export class Sky {
  constructor(scene, renderer, quality) {
    this.scene = scene; this.renderer = renderer;
    this.time = 17.7; this.cloud = 0.25; this.rain = 0; this.night = 0;
    this.u = { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunCol: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, moonDir: { value: new THREE.Vector3() }, cloud: { value: 0.3 }, cloudVis: { value: 0.3 }, t: { value: 0 }, night: { value: 0 } };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top, mid, hor, sunCol, sunDir, moonDir; uniform float cloud, cloudVis, t, night; varying vec3 vP;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*n2(p); p*=2.03; a*=0.5; } return s; }
      void main(){ vec3 d = normalize(vP); float h = d.y;
        vec3 c = mix(hor, mid, smoothstep(-0.02, 0.25, h)); c = mix(c, top, smoothstep(0.2, 0.85, h));
        float s = max(dot(d, sunDir), 0.0);
        c += sunCol * (pow(s, 1800.0) * 10.0 * step(0.0, sunDir.y + 0.03) + pow(s, 60.0) * 0.6 + pow(s, 8.0) * 0.35 + pow(s, 2.0) * 0.12 * (1.0 - night));
        float mo = max(dot(d, moonDir), 0.0); c += vec3(0.9, 0.95, 1.0) * pow(mo, 2500.0) * 3.0 * night;
        if (h > 0.0) {
          vec2 uv = d.xz / (h + 0.1) * 1.5 + vec2(t * 0.004, t * 0.0015);
          uv *= vec2(0.55, 1.35);
          float n = fbm(uv * 1.3);
          vec2 sd2 = normalize(sunDir.xz + 1e-4) * vec2(0.55, 1.35);
          float n2 = fbm(uv * 1.3 + sd2 * 0.18);
          float cv = cloudVis;
          float cov = smoothstep(1.0 - cv * 0.85 - 0.22, 1.0 - cv * 0.85 + 0.18, n);
          float lit = clamp(0.55 + (n - n2) * 4.0, 0.0, 1.0);
          float glow = pow(s, 4.0);
          vec3 shade = mix(mid, top, 0.35) * 0.75;
          vec3 bright = mix(hor * 1.15, sunCol * 1.6, 0.4 + 0.6 * glow) + vec3(0.12);
          vec3 cc = mix(shade, bright, lit) * (1.0 - 0.5 * cloud) + sunCol * glow * 0.6 * (1.0 - cov);
          cc = mix(cc, vec3(0.06, 0.06, 0.1), night * 0.85);
          c = mix(c, cc, cov * smoothstep(0.0, 0.1, h) * 0.92);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(2400, 32, 16), this.mat); this.dome.renderOrder = -2; this.dome.frustumCulled = false;
    scene.add(this.dome);
    // stars
    const sg = new THREE.BufferGeometry(), a = [];
    for (let i = 0; i < 1200; i++) { const t = Math.random() * 6.28, y = 0.05 + Math.random() * 0.95, r = Math.sqrt(1 - y * y); a.push(Math.cos(t) * r * 2200, y * 2200, Math.sin(t) * r * 2200); }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.stars = new THREE.Points(sg, this.starMat); this.stars.frustumCulled = false; scene.add(this.stars);
    // lights
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.castShadow = quality !== 'low';
    const sm = quality === 'high' ? 2048 : 1024; this.sun.shadow.mapSize.set(sm, sm);
    Object.assign(this.sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 400 });
    this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);
    // night fill: a soft cool light from over the camera's shoulder, so cars and the road ahead never sink into black
    this.fill = new THREE.DirectionalLight(0xcfd6ff, 0); scene.add(this.fill, this.fill.target);
    scene.fog = new THREE.Fog(0xffffff, 150, 900);
    this.fogNear = 150; this.fogFar = 900;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene(); this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), this.mat));
    // after dark the reflections hold the city, not just the sky: a ring of lit windows and neon on the horizon,
    // a row of overhead street lamps and dark asphalt below, so paint and glass pick up real light streaks
    { const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 128; const g = cv.getContext('2d');
      g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 128);
      const gr = g.createLinearGradient(0, 40, 0, 128); gr.addColorStop(0, 'rgba(255,170,120,0)'); gr.addColorStop(1, 'rgba(255,170,120,.35)'); g.fillStyle = gr; g.fillRect(0, 40, 1024, 88);
      for (let x = 0; x < 1024;) { const w = 14 + Math.random() * 40, top = 20 + Math.random() * 70; for (let k = 0; k < w * (128 - top) / 22; k++) { const v = Math.random(); g.fillStyle = v < 0.55 ? '#ffc890' : v < 0.85 ? '#dfe8ff' : v < 0.93 ? '#ff5ab4' : '#5af0ff'; g.globalAlpha = 0.5 + Math.random() * 0.5; g.fillRect(x + Math.random() * w, top + Math.random() * (128 - top), 2, 2.5); } x += w + 2 + Math.random() * 10; }
      g.globalAlpha = 1; const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping;
      const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false };
      this.envCity = new THREE.Mesh(new THREE.CylinderGeometry(95, 95, 26, 48, 1, true), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, ...add })); this.envCity.position.y = 6;
      const lamps = new THREE.Group(), lg = new THREE.PlaneGeometry(9, 3).rotateX(Math.PI / 2), lm = new THREE.MeshBasicMaterial({ color: 0xffd7a8, side: THREE.DoubleSide, ...add });
      for (let k = -3; k <= 3; k++) { const m = new THREE.Mesh(lg, lm); m.position.set(0, 55, k * 26); lamps.add(m); } this.envLamps = lamps;
      this.envGround = new THREE.Mesh(new THREE.CircleGeometry(99, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, depthTest: false, fog: false })); this.envGround.position.y = -9; this.envGround.renderOrder = 1;
      this.envCity.renderOrder = 2; lamps.children.forEach(m => m.renderOrder = 2);
      this.envScene.add(this.envGround, this.envCity, lamps); }
    this.envT = 0; this.lastEnv = '';
    this.update(0, new THREE.Vector3(), new THREE.Vector3());
  }
  setQuality(q) { this.sun.castShadow = q !== 'low'; }
  update(dt, cam, focus, timeSpeed = 0) {
    this.time = (this.time + dt * timeSpeed / 3600 + 24) % 24;
    const ph = (this.time - 6) / 12 * Math.PI;
    const sd = new THREE.Vector3(Math.cos(ph), Math.sin(ph) * 0.92, 0.38).normalize();
    if (this.sunYaw != null) sd.applyAxisAngle(_Y, this.sunYaw - Math.atan2(sd.x, sd.z));   // place the sun at a chosen compass direction
    const e = sd.y;
    // palette interpolation
    let i = 0; while (i < PAL.length - 2 && e > PAL[i + 1].e) i++;
    const A = PAL[i], B = PAL[i + 1], t = clamp((e - A.e) / (B.e - A.e), 0, 1);
    const mix = k => new THREE.Color().lerpColors(A[k], B[k], t);
    const grey = new THREE.Color(0x8a8f99), cl = this.cloud, rn = this.rain;
    const desat = c => c.lerp(grey.clone().multiplyScalar(0.35 + 0.65 * clamp(e + 0.3, 0, 1)), cl * 0.65);
    this.u.top.value.copy(desat(mix('top'))); this.u.mid.value.copy(desat(mix('mid'))); this.u.hor.value.copy(desat(mix('hor')));
    this.u.sunCol.value.copy(mix('sun')).multiplyScalar(1 - cl * 0.6);
    this.u.sunDir.value.copy(sd); this.u.moonDir.value.copy(sd).multiplyScalar(-1).setY(Math.abs(sd.y) * 0.8 + 0.2).normalize();
    this.u.cloud.value = cl; this.u.cloudVis.value = Math.min(1, cl + 0.28 * sstep(0.3, 0.05, e) * (1 - cl)); this.u.t.value += dt * (1 + rn * 3) * 60;
    this.night = sstep(0.04, -0.12, e); this.u.night.value = this.night; this.dusk = sstep(0.24, 0.0, e) * (1 - this.night);
    this.starMat.opacity = this.night * (1 - cl);
    const fog = desat(mix('fog'));
    this.scene.fog.color.copy(fog);
    this.fogNear = lerp(160, 40, rn); this.fogFar = lerp(950, 380, rn) * (1 - cl * 0.15);
    this.scene.fog.near = this.fogNear; this.scene.fog.far = this.fogFar;
    this.hemi.color.copy(mix('hemiS')).lerp(grey, cl * 0.5); this.hemi.groundColor.copy(mix('hemiG'));
    this.hemi.intensity = lerp(A.hemi, B.hemi, t) * (1 - rn * 0.25);
    // the key light is the sun by day and the moon by night
    const useMoon = e < -0.02, ld = useMoon ? this.u.moonDir.value : sd;
    this.sun.color.copy(useMoon ? new THREE.Color(0xb4c2ff) : mix('sun'));
    this.sun.intensity = (useMoon ? 0.85 : lerp(A.sunI, B.sunI, t) * sstep(-0.02, 0.05, e)) * (1 - cl * 0.7);
    { const back = _f.copy(focus).sub(cam); back.y = 0; if (back.lengthSq() < 1e-4) back.set(0, 0, 1); back.normalize();
      this.fill.position.copy(cam).addScaledVector(back, -18).setY(cam.y + 40); this.fill.target.position.copy(focus); this.fill.intensity = 0.45 * this.night; }
    this.sun.position.copy(focus).addScaledVector(ld, 200); this.sun.target.position.copy(focus);
    this.dome.position.copy(cam); this.stars.position.copy(cam);
    this.sunDir = sd;
    this.renderer.toneMappingExposure = lerp(1.05, 1.42, this.night);
    // atmosphere: fog glows toward the sun
    fogU.fogSunDir.value.copy(sd);
    fogU.fogSunCol.value.copy(this.u.hor.value).lerp(this.u.sunCol.value, 0.35).multiplyScalar(1.05).lerp(fog, clamp(this.night + cl * 0.6, 0, 1));
    fogU.fogHaze.value = 1 - rn * 0.3;
    // environment reflections: refresh when the sky has changed enough
    this.envT -= dt;
    const key = Math.round(e * 30) + '|' + Math.round(cl * 8) + '|' + Math.round(rn * 4);
    if (key !== this.lastEnv && this.envT <= 0) { this.lastEnv = key; this.envT = 1.5; if (this.envRT) this.envRT.dispose();
      { const n = this.night * (1 - cl * 0.5); this.envCity.visible = this.envLamps.visible = this.envGround.visible = n > 0.02;
        this.envCity.material.color.setScalar(2.2 * n); this.envLamps.children[0].material.color.setRGB(1, 0.84, 0.66).multiplyScalar(5 * n); this.envGround.material.color.setRGB(0.05, 0.045, 0.055).multiplyScalar(n).lerp(this.u.hor.value, 1 - n); } this.envRT = this.pmrem.fromScene(this.envScene, 0.02); this.scene.environment = this.envRT.texture; this.scene.environmentIntensity = lerp(0.9, 0.75, this.night) * (1 - cl * 0.3); }
  }
}

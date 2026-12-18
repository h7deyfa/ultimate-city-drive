// Look: colour grading / vignette / speed blur pass, sun-tinted atmospheric fog, live reflection probe for the player car.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// render layers: 0 = everything, 1 = small detail only the main camera draws, 2 = also in the car's reflection probe (not the road reflection)
export const LAYER_DETAIL = 1, LAYER_NOREFL = 2;

// ---------- grading pass (runs after OutputPass, on display-referred colour) ----------
export function makeGradePass() {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, speed: { value: 0 }, time: { value: 0 }, night: { value: 0 }, warm: { value: 1 },
      sat: { value: 1.16 }, contrast: { value: 1.06 }, vig: { value: 0.32 }, aspect: { value: 1.7 },
      res: { value: new THREE.Vector2(1 / 1280, 1 / 720) }, aa: { value: 1 }
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float speed, time, night, warm, sat, contrast, vig, aspect, aa; uniform vec2 res; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      // FXAA (edge-directed anti-aliasing): smooths the stair-steps on building edges, railings and car outlines
      vec3 fxaa(vec2 uv){
        vec3 cM = texture2D(tDiffuse, uv).rgb;
        vec3 L = vec3(0.299, 0.587, 0.114);
        float lNW = dot(texture2D(tDiffuse, uv + vec2(-1.0, -1.0) * res).rgb, L), lNE = dot(texture2D(tDiffuse, uv + vec2(1.0, -1.0) * res).rgb, L);
        float lSW = dot(texture2D(tDiffuse, uv + vec2(-1.0, 1.0) * res).rgb, L), lSE = dot(texture2D(tDiffuse, uv + vec2(1.0, 1.0) * res).rgb, L), lM = dot(cM, L);
        float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
        if (lMax - lMin < max(0.0312, lMax * 0.125)) return cM;
        vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
        float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0), rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + red);
        dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * res;
        vec3 cA = 0.5 * (texture2D(tDiffuse, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tDiffuse, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
        vec3 cB = cA * 0.5 + 0.25 * (texture2D(tDiffuse, uv - dir * 0.5).rgb + texture2D(tDiffuse, uv + dir * 0.5).rgb);
        float lB = dot(cB, L);
        return (lB < lMin || lB > lMax) ? cA : cB;
      }
      void main(){
        vec2 c = vUv - vec2(0.5, 0.56); float r = length(c * vec2(aspect, 1.0));
        // radial speed blur, strongest at the edges, centre stays sharp
        float k = speed * smoothstep(0.18, 0.75, r) * 0.055;
        // keep the player's car (bottom centre) sharp
        k *= 1.0 - (1.0 - smoothstep(0.16, 0.34, abs(vUv.x - 0.5) * aspect)) * (1.0 - smoothstep(0.36, 0.5, vUv.y));
        vec3 col = aa > 0.5 ? fxaa(vUv) : texture2D(tDiffuse, vUv).rgb;
        if (k > 0.0005) {
          vec3 acc = col; float wsum = 1.0;
          for (int i = 1; i < 7; i++) { float t = float(i) / 6.0; vec2 o = c * k * t; acc += texture2D(tDiffuse, vUv - o).rgb; wsum += 1.0; }
          col = acc / wsum;
          // slight chromatic fringe at speed
          float ca = k * 0.25; col.r = mix(col.r, texture2D(tDiffuse, vUv - c * ca).r, 0.6); col.b = mix(col.b, texture2D(tDiffuse, vUv + c * ca).b, 0.6);
        }
        // grade: warm highlights, cool/purple shadows (sunset film look), saturation, contrast
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        vec3 shadowTint = mix(vec3(0.96, 0.95, 1.06), vec3(0.92, 0.95, 1.08), night);
        vec3 hiTint = mix(vec3(1.06, 1.0, 0.93), vec3(1.0, 0.98, 1.02), night);
        col *= mix(shadowTint, hiTint, smoothstep(0.1, 0.75, l)) * warm + (1.0 - warm);
        col = mix(vec3(l), col, sat);
        col = (col - 0.5) * contrast + 0.5;
        // vignette + grain
        col *= 1.0 - vig * smoothstep(0.45, 1.15, r);
        col += (h(vUv * 913.0 + time) - 0.5) * 0.018;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`
  });
  return pass;
}

// ---------- sun-tinted, height-thinned fog for built-in materials ----------
export const fogU = { fogSunDir: { value: new THREE.Vector3(0, 0.2, -1) }, fogSunCol: { value: new THREE.Color(1, 0.6, 0.4) }, fogHaze: { value: 1 } };
const FOG_V = `#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vec4 fogWP = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    fogWP = batchingMatrix * fogWP;
  #endif
  #ifdef USE_INSTANCING
    fogWP = instanceMatrix * fogWP;
  #endif
  vFogWP = ( modelMatrix * fogWP ).xyz;
#endif`;
const FOG_F = `#ifdef USE_FOG
  vec3 fogV = normalize( vFogWP - cameraPosition );
  float fogSun = pow( max( dot( fogV, fogSunDir ), 0.0 ), 5.0 );
  float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  fogFactor = max( fogFactor, fogHaze * ( 1.0 - exp( - vFogDepth * 0.0016 ) ) * 0.55 );
  fogFactor *= mix( 1.0, 0.6, clamp( vFogWP.y / 220.0, 0.0, 1.0 ) );
  vec3 fogC = mix( fogColor, fogSunCol, fogSun );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogC, fogFactor );
#endif`;
export function fogShader(shader) { onBC(shader); }
function onBC(shader) {
  Object.assign(shader.uniforms, fogU);
  shader.vertexShader = shader.vertexShader.replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\n#ifdef USE_FOG\nvarying vec3 vFogWP;\n#endif').replace('#include <fog_vertex>', FOG_V);
  shader.fragmentShader = shader.fragmentShader.replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n#ifdef USE_FOG\nvarying vec3 vFogWP; uniform vec3 fogSunDir; uniform vec3 fogSunCol; uniform float fogHaze;\n#endif').replace('#include <fog_fragment>', FOG_F);
}
export function patchFog(m) {
  if (!m || m.userData.fogPatched || m.fog === false || m.isShaderMaterial || m.isPointsMaterial || m.isSpriteMaterial || m.isLineBasicMaterial) return;
  if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return; // has its own hook
  m.userData.fogPatched = true; m.onBeforeCompile = onBC; m.customProgramCacheKey = () => 'sunfog'; m.needsUpdate = true;
}
export function patchFogTree(obj) { obj.traverse(o => { if (o.material) for (const m of [].concat(o.material)) patchFog(m); }); }

// ---------- live reflections for the player car (one cube face per frame) ----------
export class EnvProbe {
  constructor(renderer, size = 128) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cam = new THREE.CubeCamera(0.5, 700, this.rt); this.n = 0;
    for (const c of this.cam.children) c.layers.enable(LAYER_NOREFL);   // solid surfaces yes, small detail (palms, far traffic, decals) no
    this.face = 0; this.ready = false; this.target = null;
  }
  get texture() { return this.rt.texture; }
  update(scene, pos, hide, props, dome, every = 1) {
    if (this.ready && (this.n++ % every)) return;
    const r = this.renderer, cam = this.cam;
    if (cam.coordinateSystem !== r.coordinateSystem) { cam.coordinateSystem = r.coordinateSystem; cam.updateCoordinateSystem(); }
    cam.position.copy(pos); cam.updateMatrixWorld(true);
    const prevRT = r.getRenderTarget(), prevAuto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    if (hide) hide.visible = false;
    const vis = props ? props.map(o => o.visible) : null; if (props) for (const o of props) o.visible = false;
    const ds = dome ? dome.scale.x : 1; if (dome) dome.scale.setScalar(0.25);
    const faces = this.ready ? 1 : 6;
    for (let i = 0; i < faces; i++) { r.setRenderTarget(this.rt, this.face); r.render(scene, cam.children[this.face]); this.face = (this.face + 1) % 6; }
    if (hide) hide.visible = true;
    if (props) props.forEach((o, i) => { o.visible = vis[i]; });
    if (dome) dome.scale.setScalar(ds);
    r.setRenderTarget(prevRT); r.shadowMap.autoUpdate = prevAuto;
    if (this.face === 0 || !this.ready) this.rt.texture.needsPMREMUpdate = true;
    this.ready = true;
  }
  dispose() { this.rt.dispose(); }
}

// ---------- wet / glossy road reflections ----------
// A planar reflection of the city (reduced resolution, rendered once per frame) sampled by the road, sidewalk
// and plaza shaders with fresnel, puddle masks and a small blur. Wetness comes from rain; a damp "after rain"
// base level keeps sunset streets glossy.
import { Reflector } from 'three/addons/objects/Reflector.js';
export const reflU = { tRefl: { value: null }, reflMat: { value: new THREE.Matrix4() }, reflWet: { value: 0 }, reflBase: { value: 0.35 }, tPuddle: { value: null }, reflOn: { value: 1 } };
function puddleTex() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i++) { const x = rnd() * 256, y = rnd() * 256, r = 8 + rnd() * 38; for (const [dx, dy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]]) { const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2); } }
  const img = g.getImageData(0, 0, 256, 256), d = img.data; for (let i = 0; i < d.length; i += 4) { d[i + 1] = rnd() * 255; d[i + 2] = rnd() * 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
export function makeRoadReflector(w, h, hideList) {
  const r = new Reflector(new THREE.PlaneGeometry(4200, 4200), { textureWidth: w, textureHeight: h, clipBias: 0.02, multisample: 0 });
  r.rotation.x = -Math.PI / 2; r.position.y = 0.01; r.renderOrder = -10; r.frustumCulled = false;
  r.material.colorWrite = false; r.material.depthWrite = false; r.material.depthTest = false;
  const orig = r.onBeforeRender; r.active = true;
  r.onBeforeRender = function (rend, sc, cam) {
    if (!r.active || cam.isCubeCamera || cam.parent && cam.parent.isCubeCamera) return;
    const vis = hideList.map(m => m.visible); for (const m of hideList) m.visible = false;
    const tex = reflU.tRefl.value, on = reflU.reflOn.value; reflU.tRefl.value = null; reflU.reflOn.value = 0; // no feedback loop
    orig.call(this, rend, sc, cam);
    reflU.tRefl.value = tex; reflU.reflOn.value = on;
    hideList.forEach((m, i) => { m.visible = vis[i]; });
  };
  reflU.tRefl.value = r.getRenderTarget().texture; reflU.reflMat.value = r.material.uniforms.textureMatrix.value;
  if (!reflU.tPuddle.value) reflU.tPuddle.value = puddleTex();
  return r;
}
export function patchRoadMaterial(m, strength = 1) {
  if (!reflU.tPuddle.value) reflU.tPuddle.value = puddleTex();
  m.userData.fogPatched = true; m.customProgramCacheKey = () => 'wetroad' + strength;
  m.onBeforeCompile = shader => {
    onBC(shader); Object.assign(shader.uniforms, reflU);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 reflMat; varying vec4 vReflUv; varying vec2 vPudUv;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  { vec4 rwp = modelMatrix * vec4( transformed, 1.0 ); vReflUv = reflMat * rwp; vPudUv = rwp.xz / 21.0; }');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tRefl; uniform sampler2D tPuddle; uniform float reflWet; uniform float reflBase; uniform float reflOn; varying vec4 vReflUv; varying vec2 vPudUv;')
      .replace('#include <opaque_fragment>', `
  {
    vec3 pz = texture2D( tPuddle, vPudUv ).rgb;
    float pud = smoothstep( 0.18, 0.5, pz.r );
    float wetA = clamp( reflWet * ( 0.6 + 0.4 * pud ) + reflBase * ( 0.35 + 0.65 * pud ), 0.0, 1.0 ) * ${strength.toFixed(2)};
    float ndv = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
    float fres = 0.03 + 0.97 * pow( 1.0 - ndv, 4.0 );
    vec2 ruv = vReflUv.xy / vReflUv.w;
    vec2 ofs = ( texture2D( tPuddle, vPudUv * 4.7 ).gb - 0.5 ) * mix( 0.016, 0.003, pud );
    vec3 rc = texture2D( tRefl, ruv + ofs ).rgb * 0.4 + texture2D( tRefl, ruv - ofs * 1.7 + vec2( 0.0, 0.003 ) ).rgb * 0.3 + texture2D( tRefl, ruv + vec2( ofs.y, -ofs.x ) * 2.3 - vec2( 0.0, 0.006 ) ).rgb * 0.3;
    float k = wetA * mix( fres, 1.0, 0.12 ) * reflOn;
    outgoingLight = outgoingLight * ( 1.0 - 0.45 * wetA ) + rc * k;
  }
  #include <opaque_fragment>`);
  };
  m.needsUpdate = true;
}

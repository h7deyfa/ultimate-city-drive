// 3D pixel-art cars. A pixel car's materials shade it in flat pixel-art bands and write a marker (a negative value) into
// the alpha channel of the scene render. A mask pass reads that marker straight after the scene is drawn; the pixel pass
// at the end of the chain redraws every screen cell whose centre shows the car as one chunky pixel in a few stepped
// shades, with a dark one-pixel outline. Everything else stays as it was. Depth testing already happened in the scene
// render, so traffic in front of the car still covers it.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

let on = true;
const PIXU = { value: 1 };   // shared by every pixel-car material: the setting switches the look without a rebuild
const PIXA = { value: 1 };  // strength of the pixel-art shading (vs the scene's own light): 1 = all pixel art
const PIXL = { value: new THREE.Color(1, 1, 1) };   // the light level on the drawn colours (dims and cools at night, like the rear art)
const NIGHT_AMB = new THREE.Color(0.4, 0.43, 0.6);
export const setPixelFill = v => { PIXA.value = v; };
export const setPixelLight = night => { PIXL.value.setRGB(1, 1, 1).lerp(NIGHT_AMB, THREE.MathUtils.clamp(night, 0, 1)); };
export const pixelCarsOn = () => on;
export const setPixelCarsOn = v => { on = !!v; PIXU.value = on ? 1 : 0; };

// Mark a built car model as a pixel car: its own surfaces write the marker. The car's own materials are patched in
// place (so paint, rim and tint changes still apply); materials shared with other cars are cloned first. The ground
// planes under the car (shadow blob, underglow) and anything added later (beams, flames) are left alone. Call after any
// other shader patches (fog), since the marker is chained after them.
export const PIX_A = -1.0;
// pixel-art shading for lit surfaces: a fixed soft key light from above and slightly behind the viewer, in view space (so the car always shows
// a lit top, mid sides and a shadowed bottom, like hand-made pixel art), blended with the scene's own light; the pass
// then quantizes it into a few flat bands
const TOON = `
	if (pixOn > 0.5) {
		vec3 pxL = normalize(vec3(0.1, 0.85, 0.5)), pxV = normalize(vViewPosition);
		float pxD = max(dot(normal, pxL), 0.0), pxU = normal.y * 0.5 + 0.5;
		float pxK = floor((0.15 + 0.55 * pxD + 0.3 * pxU * pxU) * 5.0 + 0.5) / 5.0;   // cel bands: clean shapes that follow the body
		float pxS = step(0.4, pow(max(dot(reflect(-pxV, normal), pxL), 0.0), 24.0)) * 0.5 * (1.0 - roughnessFactor);
		float pxM = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
#ifdef PX_PAINT
		vec3 pxA = diffuseColor.rgb * 0.92 + 0.03;
#else
		vec3 pxA = diffuseColor.rgb * 0.92 + 0.03 + 0.07 * metalnessFactor * (1.0 - smoothstep(0.04, 0.2, pxM));   // dark metal (rims, trim) reads as grey, like drawn chrome
#endif
		// a pixel-art ramp: shadow bands deepen and cool, lit tops lift toward white (painted highlights), so the
		// top, side and lower body read as separate tones even on fully saturated paint
		float pxL2 = dot(pxA, vec3(0.2126, 0.7152, 0.0722));
		vec3 pxC = pxA * max(pxK, 0.12) * 1.05;
		pxC = mix(pxC, pxC * vec3(0.8, 0.88, 1.12), (1.0 - pxK) * 0.6);
#ifndef PX_GLASS
		pxC = mix(pxC, vec3(1.0), max(pxK - 0.8, 0.0) * (0.15 + pxL2));
#endif
		// drawn colours only (no reflections, no soft scene light): the lamps keep their own glow
		outgoingLight = mix(outgoingLight, (pxC + pxS) * pixAmb + totalEmissiveRadiance, pixFill);
	}
`;   // the marker: no ordinary surface or blend ever writes a negative alpha
export function markPixelCar(model) {
  const done = new Map(), skip = new Set();
  for (const o of model.group.children) if (o.isMesh && o.geometry && o.geometry.type === 'PlaneGeometry') skip.add(o);
  const patch = m => {
    const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey();
    m.onBeforeCompile = function (sh, r) {
      prev.call(this, sh, r); sh.uniforms.pixOn = PIXU; sh.uniforms.pixFill = PIXA; sh.uniforms.pixAmb = PIXL;
      sh.fragmentShader = 'uniform float pixOn;\nuniform float pixFill;\nuniform vec3 pixAmb;\n' + sh.fragmentShader
        .replace('#include <opaque_fragment>', (m.isMeshBasicMaterial ? '' : TOON) + '\t#include <opaque_fragment>')
        .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tif (pixOn > 0.5) gl_FragColor.a = ' + PIX_A.toFixed(1) + ';');
    };
    m.customProgramCacheKey = () => prevKey + '|pixmark';
    if (m === model.glass) m.defines = { ...(m.defines || {}), PX_GLASS: 1 };   // glass keeps its own sheen, no painted highlight
    if (m === model.paint || m === model.accent) m.defines = { ...(m.defines || {}), PX_PAINT: 1 };   // metallic paint keeps its true depth
    m.userData.pixelMark = true; m.needsUpdate = true;
  };
  const mark = m => {
    if (!m || !m.isMaterial) return m;
    if (done.has(m)) return done.get(m);
    let out = m;
    // see-through parts keep their own blending (the marker would change how they blend); cut-outs become solid
    if (m.transparent && !(m.alphaTest > 0) && m !== model.glass) { done.set(m, m); return m; }
    if (m.userData.shared) {
      out = m.clone(); out.userData = { ...m.userData, shared: false };
      out.onBeforeCompile = m.onBeforeCompile; const k = m.customProgramCacheKey(); out.customProgramCacheKey = () => k;
    }
    if (out.alphaTest > 0) out.transparent = false;
    patch(out); done.set(m, out); return out;
  };
  model.group.traverse(o => { if (o.isMesh && o.material && !skip.has(o)) o.material = Array.isArray(o.material) ? o.material.map(mark) : mark(o.material); });
  // solid dark glass, like the picture; see-through again from inside the car or with the setting off (main.js)
  const g = model.glass, clear = g && { color: g.color.clone(), metalness: g.metalness, roughness: g.roughness, envMapIntensity: g.envMapIntensity };
  const solid = { color: new THREE.Color(0x232b38), metalness: 0.1, roughness: 0.14, envMapIntensity: 1.7 };   // slate glass with a soft sheen
  model.setGlassClear = v => {
    if (!g || g.transparent === !!v) return;
    const k = v ? clear : solid; g.color.copy(k.color); g.metalness = k.metalness; g.roughness = k.roughness; g.envMapIntensity = k.envMapIntensity;
    g.transparent = !!v; g.depthWrite = !v; g.needsUpdate = true;
  };
  model.setGlassClear(!on);
  model.pixel = true;
  return model;
}

// Glows drawn with additive blending (light beams, nitro flames, street-light pools, lens flares, sparks) would add
// to the car's alpha marker and switch those cells back to the smooth render. Blend their colour the same way but
// leave the alpha alone. Run over a scene (or a car) once its glows exist.
const KEEP = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
export function keepPixelMark(root) {
  root.traverse(o => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || m.blending !== THREE.AdditiveBlending) continue;
      Object.assign(m, KEEP, { blendSrc: m.premultipliedAlpha ? THREE.OneFactor : THREE.SrcAlphaFactor }); m.userData.additive = true;
    }
  });
}

const VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

// 1) right after the scene is drawn: which screen pixels show a pixel car (r) and which show plain scene (g)
export class PixelMaskPass extends Pass {
  constructor() {
    super(); this.needsSwap = false; this.enabled = false;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.material = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null } }, vertexShader: VS, depthTest: false, depthWrite: false,
      // the car's marker is a negative alpha; faint see-through things drawn over it only raise it a little
      fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { float a = texture2D(tDiffuse, vUv).a; gl_FragColor = vec4(1.0 - step(-0.25, a), step(0.9, a), 0.0, 1.0); }' });
    this.quad = new FullScreenQuad(this.material);
  }
  setSize(w, h) { this.rt.setSize(w, h); }
  render(renderer, writeBuffer, readBuffer) { this.material.uniforms.tDiffuse.value = readBuffer.texture; renderer.setRenderTarget(this.rt); this.quad.render(renderer); }
  dispose() { this.rt.dispose(); this.material.dispose(); this.quad.dispose(); }
}

// 2) at the very end (after bloom, tone mapping, grade and edge smoothing): every screen cell whose centre is the car
// becomes one flat colour, quantized into a few shades, and the car gets a dark one-cell outline. Done last so the
// cells stay crisp.
const shader = {
  uniforms: { tDiffuse: { value: null }, tMask: { value: null }, res: { value: new THREE.Vector2(1, 1) }, cell: { value: 4 }, off: { value: new THREE.Vector2() }, levels: { value: 0 }, sat: { value: 1.0 } },
  vertexShader: VS,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform sampler2D tMask; uniform vec2 res; uniform float cell; uniform vec2 off; uniform float levels; uniform float sat;
    varying vec2 vUv;
    vec2 cuv(vec2 c) { return clamp(((c + 0.5) * cell + off) / res, 0.0, 1.0); }
    // optional extra quantizing (off by default: the car's materials already shade in flat bands, and quantizing here
    // again would flicker with the film grain wherever a band sits on a step)
    vec3 poster(vec3 c) {
      vec3 o = c;
      if (levels > 0.5) { float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4); o = c * (max(floor(l * levels + 0.5), 0.35) / levels / l); }
      float g = dot(o, vec3(0.2126, 0.7152, 0.0722));
      return clamp(mix(vec3(g), o, sat), 0.0, 1.0);
    }
    void main() {
      vec2 p = vUv * res, c = floor((p - off) / cell);
      vec4 m = texture2D(tMask, cuv(c)), base = texture2D(tDiffuse, vUv);
      if (m.r > 0.5) {
        // four taps inside the cell (car pixels only). Pixel art has no in-between colours, so a cell that straddles two
        // colours takes the one most of it shows (not a blend); the taps of that colour are averaged, which keeps the
        // film grain from speckling it
        vec3 t0, t1, t2, t3; float k0, k1, k2, k3;
        vec2 q0 = clamp(((c + vec2(0.3, 0.3)) * cell + off) / res, 0.0, 1.0), q1 = clamp(((c + vec2(0.7, 0.3)) * cell + off) / res, 0.0, 1.0);
        vec2 q2 = clamp(((c + vec2(0.3, 0.7)) * cell + off) / res, 0.0, 1.0), q3 = clamp(((c + vec2(0.7, 0.7)) * cell + off) / res, 0.0, 1.0);
        t0 = texture2D(tDiffuse, q0).rgb; k0 = step(0.5, texture2D(tMask, q0).r);
        t1 = texture2D(tDiffuse, q1).rgb; k1 = step(0.5, texture2D(tMask, q1).r);
        t2 = texture2D(tDiffuse, q2).rgb; k2 = step(0.5, texture2D(tMask, q2).r);
        t3 = texture2D(tDiffuse, q3).rgb; k3 = step(0.5, texture2D(tMask, q3).r);
        float w = k0 + k1 + k2 + k3;
        vec3 avg = w > 0.5 ? (t0 * k0 + t1 * k1 + t2 * k2 + t3 * k3) / w : texture2D(tDiffuse, cuv(c)).rgb;
        // the tap nearest the average (ties go to the earlier tap, so the choice is steady from frame to frame)
        float d0 = k0 > 0.5 ? distance(t0, avg) : 9.0, d1 = k1 > 0.5 ? distance(t1, avg) + 0.04 : 9.0;
        float d2 = k2 > 0.5 ? distance(t2, avg) + 0.08 : 9.0, d3 = k3 > 0.5 ? distance(t3, avg) + 0.12 : 9.0;
        vec3 pk = t0; float dm = d0;
        if (d1 < dm) { pk = t1; dm = d1; } if (d2 < dm) { pk = t2; dm = d2; } if (d3 < dm) { pk = t3; dm = d3; }
        float a0 = k0 * step(distance(t0, pk), 0.14), a1 = k1 * step(distance(t1, pk), 0.14), a2 = k2 * step(distance(t2, pk), 0.14), a3 = k3 * step(distance(t3, pk), 0.14);
        float aw = a0 + a1 + a2 + a3;
        vec3 col = w > 0.5 && aw > 0.5 ? (t0 * a0 + t1 * a1 + t2 * a2 + t3 * a3) / aw : avg;
        gl_FragColor = vec4(poster(col), 1.0); return;
      }
      if (m.g > 0.5) {
        float n = texture2D(tMask, cuv(c + vec2(1.0, 0.0))).r + texture2D(tMask, cuv(c - vec2(1.0, 0.0))).r + texture2D(tMask, cuv(c + vec2(0.0, 1.0))).r + texture2D(tMask, cuv(c - vec2(0.0, 1.0))).r;
        if (n > 0.5) { gl_FragColor = vec4(mix(base.rgb, vec3(0.02, 0.02, 0.035), 0.88), 1.0); return; }
      }
      gl_FragColor = vec4(base.rgb, 1.0);
    }`
};

export class PixelPass extends Pass {
  constructor(mask) {
    super();
    this.mask = mask;
    this.material = new THREE.ShaderMaterial({ ...shader, uniforms: THREE.UniformsUtils.clone(shader.uniforms), depthTest: false, depthWrite: false });
    this.material.uniforms.tMask.value = mask.rt.texture;
    this.quad = new FullScreenQuad(this.material);
    this.enabled = false; this.cellPx = 0; this.cells = 125;
    this._v = new THREE.Vector3(); this._s = new THREE.Sphere();
  }
  setSize(w, h) { this.material.uniforms.res.value.set(w, h); }
  // per frame: which car (if any) is drawn as pixel art, and from which camera
  update(model, camera, use) {
    this.enabled = this.mask.enabled = !!(use && on && model && model.pixel && model.group.visible);
    if (!this.enabled) return;
    const u = this.material.uniforms, res = u.res.value;
    // size the pixels from how big the car is on screen, so it reads as roughly the same pixel art close up or far away
    // (from the car's own size: its bounding box would also count hidden flames and light beams)
    const df = model.def, h = model.roofY || 1.3, sph = this._s;
    model.group.updateWorldMatrix(true, false);   // this frame's position (the matrix is otherwise only refreshed at render)
    sph.center.set(0, h / 2, 0).applyMatrix4(model.group.matrixWorld); sph.radius = 0.5 * Math.hypot(df.L, df.W, h);
    const d = Math.max(0.5, camera.position.distanceTo(sph.center)), px = sph.radius / (d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) * res.y;
    const raw = THREE.MathUtils.clamp(px / this.cells, Math.max(2, res.y / 420), Math.max(3, res.y / 70));
    if (!this.cellPx || Math.abs(raw - this.cellPx) > 0.75) this.cellPx = Math.max(2, Math.round(raw));
    u.cell.value = this.cellPx;
    // pin the pixel grid to the car so its pixels don't crawl as it moves across the screen
    this._v.copy(sph.center).project(camera);
    const ax = (this._v.x * 0.5 + 0.5) * res.x, ay = (this._v.y * 0.5 + 0.5) * res.y, cpx = this.cellPx;
    u.off.value.set(((ax % cpx) + cpx) % cpx, ((ay % cpx) + cpx) % cpx);
  }
  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.quad.render(renderer);
  }
  dispose() { this.material.dispose(); this.quad.dispose(); }
}

// Crash damage on the player's car: bent metal, scraped paint, cracked glass, broken lamps, a bent wheel.
// The body meshes are deformed in the car's own space (every crash dents where it hit, a wreck crumples the
// struck end, buckles the bonnet, crushes the roof in a roll) and the paint and glass get a damage shader:
// paint chipped to primer and bare metal in scrape streaks, dark creases, road grime, char and embers after a
// fire, and spider-web cracks in the glass nearest the hit. Everything goes back on repair().
import * as THREE from 'three';

const MAXI = 6, MAXG = 3;

// ---- value noise (CPU side, for the bent metal) ----
function hash3(x, y, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const a = hash3(xi, yi, zi), b = hash3(xi + 1, yi, zi), c = hash3(xi, yi + 1, zi), d = hash3(xi + 1, yi + 1, zi);
  const e = hash3(xi, yi, zi + 1), f = hash3(xi + 1, yi, zi + 1), g = hash3(xi, yi + 1, zi + 1), k = hash3(xi + 1, yi + 1, zi + 1);
  const x1 = a + (b - a) * u, x2 = c + (d - c) * u, x3 = e + (f - e) * u, x4 = g + (k - g) * u;
  const y1 = x1 + (x2 - x1) * v, y2 = x3 + (x4 - x3) * v; return y1 + (y2 - y1) * w;
}
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---- GLSL ----
const GL_NOISE = `
varying vec3 vDmgP;
uniform float dmgOn;
float dmH(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float dmN(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(dmH(i), dmH(i + vec3(1.0, 0.0, 0.0)), f.x), mix(dmH(i + vec3(0.0, 1.0, 0.0)), dmH(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(dmH(i + vec3(0.0, 0.0, 1.0)), dmH(i + vec3(1.0, 0.0, 1.0)), f.x), mix(dmH(i + vec3(0.0, 1.0, 1.0)), dmH(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z); }
float dmF(vec3 p){ return 0.5 * dmN(p) + 0.25 * dmN(p * 2.03 + 3.1) + 0.125 * dmN(p * 4.01 + 7.7); }
`;
const GL_VERT_HEAD = 'uniform mat4 dmgInv;\nvarying vec3 vDmgP;\n';
const GL_VERT = '\n\tvDmgP = (dmgInv * modelMatrix * vec4(transformed, 1.0)).xyz;';

// paint: chips to primer and bare metal in streaks where it was hit, creases, grime, char
const GL_PAINT_HEAD = GL_NOISE + `
uniform vec4 dmgImp[${MAXI}]; uniform vec4 dmgDir[${MAXI}];
uniform float dmgWear, dmgBurn, dmgEmber, dmgLow, dmgTime; uniform vec3 dmgHot;
`;
const GL_PAINT_COLOR = `
	float dmK = 0.0, dmPrim = 0.0, dmBare = 0.0, dmChar = 0.0, dmCrease = 0.0, dmScuff = 0.0;
	if (dmgOn > 0.5) {
		vec3 dp = vDmgP;
		float n1 = dmF(dp * 9.0), n2 = dmN(dp * 23.0), nf = dmF(dp * 13.0 + 4.0);
		for (int i = 0; i < ${MAXI}; i++) {
			vec4 c = dmgImp[i], d = dmgDir[i];
			if (d.w <= 0.0) continue;
			float fi = float(i);
			float r = length((dp - c.xyz) * vec3(1.0, 1.35, 1.0)) / c.w;
			float m = (1.0 - smoothstep(0.3, 1.0, r + (n1 - 0.5) * 0.7)) * d.w;
			dmK = max(dmK, m);
			// scratches run the way the car slid: fine across, long along
			float along = dot(dp, d.xyz), across = dp.y + dot(dp, normalize(cross(d.xyz, vec3(0.0, 1.0, 0.0)) + 1e-4));
			float brk = smoothstep(0.35, 0.6, dmN(vec3(along * 3.0, across * 6.0, fi * 5.0)));
			float sc = smoothstep(0.8, 0.88, dmN(vec3(along * 2.2 + fi * 7.3, across * 85.0, fi * 3.1))) * brk * smoothstep(0.08, 0.5, m);
			float gouge = smoothstep(0.74, 0.84, dmN(vec3(along * 1.2 + fi * 2.9, across * 24.0, fi * 1.7))) * smoothstep(0.45, 0.85, m);
			// paint flakes off in ragged patches inside the hit, primer showing round the bare metal
			dmScuff = max(dmScuff, m);
			dmPrim = max(dmPrim, max(smoothstep(0.47, 0.54, nf) * smoothstep(0.3, 0.8, m), sc * 0.85));
			dmBare = max(dmBare, max(smoothstep(0.56, 0.63, nf) * smoothstep(0.5, 0.95, m), gouge));
			// a few dark wrinkles where the panel folded, and black rubber smeared along the scrape
			float wr = 1.0 - smoothstep(0.0, 0.03, abs(dmN(dp * vec3(3.2, 7.0, 3.2) + fi * 3.7) - 0.5));
			float rub = smoothstep(0.76, 0.86, dmN(vec3(along * 0.9, across * 13.0, 7.0 + fi))) * smoothstep(0.2, 0.6, m);
			dmCrease = max(dmCrease, max(wr * smoothstep(0.4, 0.9, m) * 0.75, rub * 0.7));
		}
		// small chips and scratches spread over the body as the damage builds up
		float chip = smoothstep(0.89, 0.94, n2) * dmgWear;
		dmPrim = max(dmPrim, chip * 0.8);
		vec3 primer = vec3(0.3, 0.31, 0.3), bare = vec3(0.42, 0.43, 0.45);
		// scuffed paint goes dull and dirty where it was hit
		diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.72 + vec3(0.03, 0.028, 0.025), smoothstep(0.05, 0.6, dmScuff) * (0.45 + 0.55 * n1));
		diffuseColor.rgb = mix(diffuseColor.rgb, primer, dmPrim);
		diffuseColor.rgb = mix(diffuseColor.rgb, bare, dmBare);
		diffuseColor.rgb *= 1.0 - dmCrease * 0.75;
		// road grime low on the body
		float low = 1.0 - smoothstep(dmgLow, dmgLow + 0.55, dp.y);
		diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.11, 0.09), low * dmgWear * (0.25 + 0.45 * dmN(dp * 6.0)));
		// fire: charred paint, blistered patches, embers
		if (dmgBurn > 0.0) {
			float b = dmF(dp * 2.6 + 11.0);
			float near = 1.0 - smoothstep(0.6, 2.8, length(dp - dmgHot));
			dmChar = smoothstep(0.5, 0.62, b + near * 0.28) * min(1.0, dmgBurn * 1.2);
			float blister = smoothstep(0.7, 0.8, dmN(dp * 31.0)) * smoothstep(0.1, 0.5, dmChar) * (1.0 - smoothstep(0.6, 0.95, dmChar));
			diffuseColor.rgb *= 1.0 - 0.25 * dmgBurn;
			diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.028), dmChar);
			diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.27, 0.22), blister * 0.6);
		}
	}
`;
const GL_PAINT_ROUGH = `
	if (dmgOn > 0.5) {
		roughnessFactor = mix(roughnessFactor, 0.7, smoothstep(0.05, 0.6, dmScuff) * 0.7);
		roughnessFactor = mix(roughnessFactor, 0.85, dmPrim); roughnessFactor = mix(roughnessFactor, 0.55, dmBare); roughnessFactor = mix(roughnessFactor, 0.95, dmChar);
		metalnessFactor = mix(metalnessFactor, 0.05, max(dmPrim, dmChar)); metalnessFactor = mix(metalnessFactor, 0.5, dmBare);
	}
`;
const GL_PAINT_NORMAL = `
	if (dmgOn > 0.5 && dmK > 0.01) {
		vec3 q = vDmgP * 19.0;
		normal = normalize(normal + (vec3(dmN(q), dmN(q + 5.3), dmN(q + 9.1)) - 0.5) * (dmK * 0.24 + dmChar * 0.22));
	}
`;
const GL_PAINT_EMIT = `
	if (dmgOn > 0.5 && dmgEmber > 0.0) {
		float fl = dmN(vDmgP * 14.0 + vec3(0.0, dmgTime * 0.7, 0.0));
		totalEmissiveRadiance += vec3(1.0, 0.3, 0.04) * smoothstep(0.88, 0.96, fl) * smoothstep(0.7, 0.95, dmChar) * dmgEmber * 1.4;
	}
`;
const GL_PAINT_COAT = `
	#ifdef USE_CLEARCOAT
		material.clearcoat *= 1.0 - max(max(dmPrim, dmBare), dmChar);
	#endif
`;

// glass: spider-web cracks round each impact, and crazing all over when it shatters
const GL_GLASS_HEAD = GL_NOISE + `
uniform vec4 dmgGc[${MAXG}]; uniform vec3 dmgGt1[${MAXG}]; uniform vec3 dmgGt2[${MAXG}];
uniform float dmgShatter, dmgBurn;
// distance to the nearest edge of a cell pattern: the broken pieces of safety glass
float dmCell(vec3 x) { vec3 i = floor(x), f = fract(x); float d1 = 8.0, d2 = 8.0;
  for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) for (int c = -1; c <= 1; c++) {
    vec3 g = vec3(float(a), float(b), float(c)), o = vec3(dmH(i + g), dmH(i + g + 17.1), dmH(i + g + 31.7));
    vec3 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1); }
`;
const GL_GLASS_COLOR = `
	float dmCr = 0.0, dmFr = 0.0;
	if (dmgOn > 0.5) {
		for (int i = 0; i < ${MAXG}; i++) {
			vec4 c = dmgGc[i];
			if (c.w <= 0.0) continue;
			vec3 q = vDmgP - c.xyz;
			vec2 u = vec2(dot(q, dmgGt1[i]), dot(q, dmgGt2[i]));
			float r = length(u), a = atan(u.y, u.x);
			float K = 13.0, w = dmN(vec3(r * 5.0, a * 1.5, float(i) * 4.0));
			float ang = (a / 6.2832 + 0.5) * K + (w - 0.5) * 0.9;
			float dRay = abs(fract(ang) - 0.5) * 6.2832 * r / K;
			float reach = 1.0 - smoothstep(0.35, 1.0, r / c.w + (dmN(vec3(a * 2.0, 1.0, float(i))) - 0.5) * 0.5);
			float ray = (1.0 - smoothstep(0.009, 0.018, dRay)) * reach;
			float rc = abs(fract(r * 6.5 + w * 0.7) - 0.5) / 6.5;
			float ring = (1.0 - smoothstep(0.006, 0.014, rc)) * (1.0 - smoothstep(0.15, 0.75, r / c.w)) * step(0.42, dmN(vec3(floor(ang), r * 6.5, 2.0)));
			float core = 1.0 - smoothstep(0.03, 0.13, r);
			dmCr = max(dmCr, max(max(ray, ring), core));
			dmFr = max(dmFr, (1.0 - smoothstep(0.0, 0.45, r / c.w)) * 0.7);
		}
		if (dmgShatter > 0.0) {
			float e = dmCell(vDmgP * 7.0), e2 = dmCell(vDmgP * 16.0 + 5.0);
			dmCr = max(dmCr, max(1.0 - smoothstep(0.03, 0.075, e), (1.0 - smoothstep(0.03, 0.07, e2)) * 0.45) * dmgShatter * 0.85);
			dmFr = max(dmFr, dmgShatter * 0.35);
		}
		diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.68, 0.74), dmFr * 0.5);
		diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), dmCr * 0.9);
		diffuseColor.rgb *= 1.0 - dmgBurn * 0.7;
		diffuseColor.a = max(diffuseColor.a, max(dmCr, dmFr));
	}
`;
const GL_GLASS_ROUGH = `
	if (dmgOn > 0.5) { roughnessFactor = mix(roughnessFactor, 0.6, max(dmFr * 0.6, dmCr)); }
`;

function patchMaterial(m, kind, U, body) {
  if (!m || m.userData.dmgPatched) return;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey ? m.customProgramCacheKey() : '';
  m.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    Object.assign(sh.uniforms, U);
    sh.vertexShader = GL_VERT_HEAD + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + GL_VERT);
    let f = sh.fragmentShader;
    if (kind === 'paint') {
      f = GL_PAINT_HEAD + f;
      f = f.replace('#include <color_fragment>', '#include <color_fragment>' + GL_PAINT_COLOR)
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>' + GL_PAINT_ROUGH)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + GL_PAINT_NORMAL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + GL_PAINT_EMIT)
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>' + GL_PAINT_COAT);
    } else {
      f = GL_GLASS_HEAD + f;
      f = f.replace('#include <color_fragment>', '#include <color_fragment>' + GL_GLASS_COLOR)
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>' + GL_GLASS_ROUGH);
    }
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => prevKey + '|dmg-' + kind;
  // the car's own frame for the damage pattern, kept up to date for every pass that draws it
  const prevBR = m.onBeforeRender;
  m.onBeforeRender = function (...a) { if (prevBR) prevBR.apply(this, a); if (U.dmgOn.value > 0.5) U.dmgInv.value.copy(body.matrixWorld).invert(); };
  m.userData.dmgPatched = true; m.needsUpdate = true;
}

export class CarDamage {
  constructor(car) {
    this.car = car; this.model = car.model;
    const v4 = n => Array.from({ length: n }, () => new THREE.Vector4()), v3 = n => Array.from({ length: n }, () => new THREE.Vector3());
    this.U = {
      dmgOn: { value: 0 }, dmgInv: { value: new THREE.Matrix4() }, dmgImp: { value: v4(MAXI) }, dmgDir: { value: v4(MAXI) },
      dmgWear: { value: 0 }, dmgBurn: { value: 0 }, dmgHot: { value: new THREE.Vector3() }, dmgEmber: { value: 0 }, dmgLow: { value: 0 }, dmgTime: { value: 0 },
      dmgGc: { value: v4(MAXG) }, dmgGt1: { value: v3(MAXG) }, dmgGt2: { value: v3(MAXG) }, dmgShatter: { value: 0 },
    };
    const m = this.model;
    for (const mt of [m.paint, m.accent]) patchMaterial(mt, 'paint', this.U, m.body);
    patchMaterial(m.glass, 'glass', this.U, m.body);
    this.meshes = null; this.imp = []; this.gi = 0; this.bent = null; this.lampsOut = { front: false, rear: false }; this.last = null; this.wrecked = false;
  }

  // the meshes that bend: everything on the body but glows, flames, lamp flares and the wheels
  collect() {
    if (this.meshes) return;
    const m = this.model, skip = new Set();
    for (const w of m.wheels || []) w.pivot.traverse(o => skip.add(o));
    m.group.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(m.body.matrixWorld).invert(), B = new THREE.Box3(), gB = new THREE.Box3(), v = new THREE.Vector3();
    this.meshes = []; const glassPts = [];
    m.body.traverse(o => {
      if (!o.isMesh || skip.has(o) || !o.geometry || !o.geometry.attributes.position) return;
      const mt = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!mt || mt.blending === THREE.AdditiveBlending || mt.userData.additive || (mt.visible === false) || (o === m.bodyMesh && !o.visible)) return;
      if (mt.transparent && mt.depthWrite === false && mt !== m.glass) return;
      if (o.geometry.attributes.position.count < 4) return;
      const toBody = inv.clone().multiply(o.matrixWorld), fromBody = toBody.clone().invert();
      const isGlass = (Array.isArray(o.material) ? o.material : [o.material]).includes(m.glass);
      const e = { mesh: o, geo0: o.geometry, work: null, toBody, fromBody, lin: new THREE.Matrix3().setFromMatrix4(fromBody), glass: isGlass };
      this.meshes.push(e);
      const p = o.geometry.attributes.position, step = Math.max(1, Math.floor(p.count / 1500));
      for (let i = 0; i < p.count; i += step) {
        v.fromBufferAttribute(p, i).applyMatrix4(toBody);
        if (isGlass) { gB.expandByPoint(v); if (glassPts.length < 6000) glassPts.push(v.clone()); }
        else if (!(o.userData && o.userData.part === 'interior')) B.expandByPoint(v);
      }
    });
    if (B.isEmpty()) B.set(new THREE.Vector3(-0.9, 0.1, m.rear || -2.2), new THREE.Vector3(0.9, m.roofY || 1.3, m.front || 2.2));
    this.B = B; this.gB = gB.isEmpty() ? null : gB; this.glassPts = glassPts;
    this.U.dmgLow.value = B.min.y;
  }

  // a private copy of each geometry the first time it bends (the originals can be shared with other cars)
  work(e) {
    if (e.work) return e.work;
    const g0 = e.geo0, g = new THREE.BufferGeometry(), p0 = g0.attributes.position, n = p0.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = p0.getX(i); arr[i * 3 + 1] = p0.getY(i); arr[i * 3 + 2] = p0.getZ(i); }
    // deep copies: the copy is thrown away on repair, and its buffers must not be the original's
    if (g0.index) g.setIndex(g0.index.clone());
    for (const k in g0.attributes) if (k !== 'position') g.setAttribute(k, g0.attributes[k].clone());
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    for (const gr of g0.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
    if (!g.attributes.normal) g.computeVertexNormals();
    // the original normals and face normals: bent faces tilt their corners' normals by the same amount,
    // so untouched panels stay perfectly smooth and only the bent metal shows its creases
    const na = g.attributes.normal, n0 = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { n0[i * 3] = na.getX(i); n0[i * 3 + 1] = na.getY(i); n0[i * 3 + 2] = na.getZ(i); }
    if (!(na.array instanceof Float32Array) || na.isInterleavedBufferAttribute || na.normalized) g.setAttribute('normal', new THREE.BufferAttribute(n0.slice(), 3));
    e.n0 = n0; e.f0 = this.faceNormals(g); e.work = g; e.mesh.geometry = g; return g;
  }
  faceNormals(g, out = null, mv = null) {
    const a = g.attributes.position.array, idx = g.index ? g.index.array : null, tn = (idx ? idx.length : a.length / 3) / 3 | 0;
    out = out || new Float32Array(tn * 3);
    for (let t = 0; t < tn; t++) {
      const v0 = idx ? idx[t * 3] : t * 3, v1 = idx ? idx[t * 3 + 1] : t * 3 + 1, v2 = idx ? idx[t * 3 + 2] : t * 3 + 2;
      if (mv && !(mv[v0] | mv[v1] | mv[v2])) continue;   // this face did not move
      const i0 = v0 * 3, i1 = v1 * 3, i2 = v2 * 3;
      const ux = a[i1] - a[i0], uy = a[i1 + 1] - a[i0 + 1], uz = a[i1 + 2] - a[i0 + 2], vx = a[i2] - a[i0], vy = a[i2 + 1] - a[i0 + 1], vz = a[i2 + 2] - a[i0 + 2];
      let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.sqrt(x * x + y * y + z * z) || 1;
      out[t * 3] = x / l; out[t * 3 + 1] = y / l; out[t * 3 + 2] = z / l;
    }
    return out;
  }
  renormal(e) {
    const g = e.work, f0 = e.f0, f1 = this.faceNormals(g, e.f1 || (e.f1 = f0.slice()), e.mv), idx = g.index ? g.index.array : null, n = g.attributes.position.count;
    const acc = new Float32Array(n * 3), cnt = new Uint16Array(n), tn = f1.length / 3;
    for (let t = 0; t < tn; t++) {
      const dx = f1[t * 3] - f0[t * 3], dy = f1[t * 3 + 1] - f0[t * 3 + 1], dz = f1[t * 3 + 2] - f0[t * 3 + 2];
      if (dx * dx + dy * dy + dz * dz < 1e-8) continue;
      for (let k = 0; k < 3; k++) { const v = idx ? idx[t * 3 + k] : t * 3 + k; acc[v * 3] += dx; acc[v * 3 + 1] += dy; acc[v * 3 + 2] += dz; cnt[v]++; }
    }
    const na = g.attributes.normal, o = na.array, n0 = e.n0;
    for (let v = 0; v < n; v++) {
      const c = cnt[v] || 1, x = n0[v * 3] + acc[v * 3] / c, y = n0[v * 3 + 1] + acc[v * 3 + 1] / c, z = n0[v * 3 + 2] + acc[v * 3 + 2] / c, l = Math.sqrt(x * x + y * y + z * z) || 1;
      o[v * 3] = x / l; o[v * 3 + 1] = y / l; o[v * 3 + 2] = z / l;
    }
    na.needsUpdate = true;
  }

  // move every vertex by fn(x, y, z, out) in the car's space (out = displacement to write)
  bend(fn, region, noGlass = false) {
    this.collect();
    const v = new THREE.Vector3(), d = [0, 0, 0], dv = new THREE.Vector3();
    for (const e of this.meshes) {
      if ((region && !this.touches(e, region)) || (noGlass && e.glass)) continue;
      const g = this.work(e), a = g.attributes.position.array, M = e.toBody.elements, L = e.lin;
      let moved = false; const mv = e.mv || (e.mv = new Uint8Array(a.length / 3)); mv.fill(0);
      for (let i = 0; i < a.length; i += 3) {
        const x = a[i], y = a[i + 1], z = a[i + 2];
        v.set(M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]);
        d[0] = d[1] = d[2] = 0;
        if (!fn(v.x, v.y, v.z, d)) continue;
        dv.set(d[0], d[1], d[2]).applyMatrix3(L);
        a[i] += dv.x; a[i + 1] += dv.y; a[i + 2] += dv.z; moved = true; mv[i / 3] = 1;
      }
      if (moved) { g.attributes.position.needsUpdate = true; this.renormal(e); g.computeBoundingSphere(); g.computeBoundingBox(); }
    }
  }
  touches(e, r) {   // quick reject: the mesh's box (in car space) against a sphere
    if (!e.box) { e.box = new THREE.Box3().setFromBufferAttribute(e.geo0.attributes.position).applyMatrix4(e.toBody); e.box.expandByScalar(0.6); }
    return e.box.distanceToPoint(r.c) <= r.r;
  }

  // where a world-space hit lands on the car: the nearest face, the point on it and the way in
  locate(wx, wz) {
    this.collect();
    const m = this.model, B = this.B; m.body.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(wx, m.body.matrixWorld.elements[13] + 0.5, wz).applyMatrix4(new THREE.Matrix4().copy(m.body.matrixWorld).invert());
    const L = B.max.z - B.min.z, W = B.max.x - B.min.x, H = B.max.y - B.min.y;
    const df = (B.max.z - p.z) / L, dr = (p.z - B.min.z) / L, dl = (p.x - B.min.x) / W * 0.55, dR = (B.max.x - p.x) / W * 0.55;
    const k = Math.min(df, dr, dl, dR);
    const face = k === df ? 'front' : k === dr ? 'rear' : k === dl ? 'left' : 'right';
    const y = B.min.y + H * 0.42, cx = Math.min(B.max.x - 0.15, Math.max(B.min.x + 0.15, p.x)), cz = Math.min(B.max.z - 0.3, Math.max(B.min.z + 0.3, p.z));
    const P = face === 'front' ? new THREE.Vector3(cx * 0.8, y, B.max.z) : face === 'rear' ? new THREE.Vector3(cx * 0.8, y, B.min.z) : face === 'left' ? new THREE.Vector3(B.min.x, y, cz) : new THREE.Vector3(B.max.x, y, cz);
    const n = face === 'front' ? new THREE.Vector3(0, 0, -1) : face === 'rear' ? new THREE.Vector3(0, 0, 1) : face === 'left' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(-1, 0, 0);
    const along = face === 'front' || face === 'rear' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    return { face, P, n, along };
  }

  // crumple: pushed in along n round P, wrinkled, folded like an accordion
  crumple(P, n, D, R, seed = 1) {
    const s = seed * 13.1, sq = 1.25;
    this.bend((x, y, z, d) => {
      const dx = x - P.x, dy = (y - P.y) * sq, dz = z - P.z, dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > R) return false;
      const k = 1 - dist / R, f = k * k * (3 - 2 * k);
      const g = f * (0.7 + 0.6 * vnoise(x * 2.6 + s, y * 2.6, z * 2.6));
      const inDepth = dx * n.x + dz * n.z;
      const cr = Math.min(D, 0.12) * f;   // creases: fine wrinkles, not spikes
      d[0] = n.x * D * g + (vnoise(x * 11 + s, y * 11, z * 11) - 0.5) * cr * 0.6;
      d[1] = (vnoise(x * 11, y * 11 + s, z * 11 + 3) - 0.5) * cr * 0.6 + Math.sin(inDepth * 24 + s) * cr * 0.35 - D * 0.12 * f;
      d[2] = n.z * D * g + (vnoise(x * 11 + 5, y * 11, z * 11 + s) - 0.5) * cr * 0.6;
      return true;
    }, { c: P, r: R });
  }
  // the bonnet (or boot lid) pushed up into a peak behind the crushed end
  buckle(end, lift) {
    const B = this.B, L = B.max.z - B.min.z, hw = (B.max.x - B.min.x) / 2, H = B.max.y - B.min.y;
    const z0 = end > 0 ? B.max.z : B.min.z, len = Math.min(1.5, L * 0.3), peak = z0 - end * len * 0.55;
    const yA = B.min.y + H * 0.38, yB = B.min.y + H * 0.58;
    this.bend((x, y, z, d) => {
      const u = (z - peak) * end / (len * 0.55);   // 0 at the peak, ±1 at the ends of the lid
      if (u < -1 || u > 1.15) return false;
      const tent = 1 - Math.abs(u) * (u > 0 ? 0.85 : 1), up = sstep(yA, yB, y);
      if (tent <= 0 || up <= 0) return false;
      const across = Math.cos(Math.min(1, Math.abs(x) / hw) * Math.PI / 2);
      d[1] = lift * tent * up * (0.35 + 0.65 * across) * (0.8 + 0.4 * vnoise(x * 4, y * 4, z * 4));
      return true;
    }, { c: new THREE.Vector3(0, yB, peak), r: len * 1.3 + hw });
  }
  // a barrel roll: the roof pressed down and over to one side
  roofCrush(side = 1, amt = 0.2) {
    const B = this.B, gy = this.gB ? this.gB.min.y : B.min.y + (B.max.y - B.min.y) * 0.62, top = B.max.y;
    this.bend((x, y, z, d) => {
      if (y < gy - 0.02) return false;
      const t = sstep(gy - 0.02, top, y), nz = vnoise(x * 3, y * 3, z * 3);
      d[1] = -amt * t * (0.75 + 0.5 * nz);
      d[0] = side * amt * 0.55 * t;
      d[2] = (vnoise(x * 8, y * 8, z * 8 + 2) - 0.5) * amt * 0.25 * t;
      return true;
    });
  }
  // heat: every panel warps a little
  warp(amt) {
    this.bend((x, y, z, d) => {
      d[0] = (vnoise(x * 2 + 7, y * 2, z * 2) - 0.5) * amt; d[1] = (vnoise(x * 2, y * 2 + 7, z * 2) - 0.5) * amt; d[2] = (vnoise(x * 2, y * 2, z * 2 + 7) - 0.5) * amt;
      return true;
    }, null, true);
  }

  // a scuffed / scraped patch for the paint shader (merges with one close by)
  mark(P, along, R, s) {
    let best = null;
    for (const q of this.imp) if (q.P.distanceTo(P) < Math.max(q.R, R) * 0.6) best = q;
    if (best) { best.s = Math.min(1, best.s + s * 0.6); best.R = Math.max(best.R, R); }
    else { this.imp.push({ P: P.clone(), along: along.clone(), R, s: Math.min(1, s) }); if (this.imp.length > MAXI) this.imp.sort((a, b) => b.s - a.s).length = MAXI; }
    this.sync();
  }
  sync() {
    const U = this.U;
    for (let i = 0; i < MAXI; i++) {
      const q = this.imp[i];
      if (q) { U.dmgImp.value[i].set(q.P.x, q.P.y, q.P.z, q.R); U.dmgDir.value[i].set(q.along.x, q.along.y, q.along.z, q.s); } else U.dmgDir.value[i].w = 0;
    }
    U.dmgOn.value = 1;
  }
  // a spider web in the glass nearest to a point
  crackNear(P, size = 0.45) {
    if (!this.glassPts.length || this.gi >= MAXG) return;
    let best = null, bd = 1e9; for (const q of this.glassPts) { const d = q.distanceToSquared(P); if (d < bd) { bd = d; best = q; } }
    if (!best) return;
    // the pane's plane from its points near the hit
    const near = this.glassPts.filter(q => q.distanceTo(best) < 0.35), c = new THREE.Vector3();
    for (const q of near) c.add(q); c.divideScalar(Math.max(1, near.length));
    let nrm = new THREE.Vector3(c.x - (this.B.min.x + this.B.max.x) / 2, c.y - this.B.min.y - (this.B.max.y - this.B.min.y) * 0.4, c.z - (this.B.min.z + this.B.max.z) / 2);
    const ax = Math.abs(nrm.x) / (this.B.max.x - this.B.min.x), az = Math.abs(nrm.z) / (this.B.max.z - this.B.min.z), ay = Math.abs(nrm.y) / (this.B.max.y - this.B.min.y);
    nrm = ax > az && ax > ay * 0.8 ? new THREE.Vector3(Math.sign(nrm.x), 0.25, 0) : az > ay * 0.6 ? new THREE.Vector3(0, 0.45, Math.sign(nrm.z)) : new THREE.Vector3(0, 1, 0);
    nrm.normalize();
    const t1 = Math.abs(nrm.x) > 0.8 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0); t1.sub(nrm.clone().multiplyScalar(t1.dot(nrm))).normalize();
    const t2 = new THREE.Vector3().crossVectors(nrm, t1).normalize();
    const i = this.gi++;
    this.U.dmgGc.value[i].set(best.x, best.y, best.z, size); this.U.dmgGt1.value[i].copy(t1); this.U.dmgGt2.value[i].copy(t2);
    this.U.dmgOn.value = 1;
  }

  // ---- what the game calls ----
  // every crash: a dent and a scrape where it hit (amount ~0..1)
  hit(wx, wz, amount) {
    if (amount <= 0.02) return;
    const h = this.locate(wx, wz); this.last = h;
    const D = 0.025 + 0.11 * amount, R = 0.45 + 0.45 * amount;
    this.crumple(h.P, h.n, D, R, this.imp.length + 1);
    this.mark(h.P.clone().addScaledVector(h.n, D * 0.5), h.along, R * 1.15, 0.35 + 0.6 * amount);
    this.U.dmgWear.value = Math.min(1, this.U.dmgWear.value + 0.08 + amount * 0.12);
    if (amount > 0.55) this.crackNear(h.P, 0.3 + amount * 0.2);
  }
  // the final crash: the struck end crumples hard; the wreck style adds the rest
  wreck(style) {
    if (this.wrecked) return; this.wrecked = true;
    this.collect();
    const h = this.last || this.locate(this.car.body.x + Math.sin(this.car.body.h) * 3, this.car.body.z + Math.cos(this.car.body.h) * 3), B = this.B;
    const endish = h.face === 'front' || h.face === 'rear', L = B.max.z - B.min.z;
    const D = endish ? Math.min(0.48, L * 0.1) : 0.26, R = endish ? Math.min(1.7, L * 0.36) : 1.25;
    this.crumple(h.P, h.n, D, R, 7);
    // a second, offset blow: real crashes are never symmetric
    const P2 = h.P.clone().add(endish ? new THREE.Vector3((Math.random() < 0.5 ? -1 : 1) * (B.max.x - B.min.x) * 0.32, 0.12, 0) : new THREE.Vector3(0, 0.1, (Math.random() < 0.5 ? -1 : 1) * 0.8));
    this.crumple(P2, h.n, D * 0.55, R * 0.6, 11);
    if (endish) this.buckle(h.face === 'front' ? 1 : -1, 0.14);
    this.mark(h.P.clone().addScaledVector(h.n, D * 0.6), h.along, R * 1.2, 1);
    this.mark(P2.clone().addScaledVector(h.n, D * 0.4), h.along, R * 0.8, 0.9);
    // scrapes down the side it slid along
    const side = h.face === 'left' ? -1 : h.face === 'right' ? 1 : (Math.random() < 0.5 ? -1 : 1);
    this.mark(new THREE.Vector3(side > 0 ? B.max.x : B.min.x, B.min.y + (B.max.y - B.min.y) * 0.35, (B.min.z + B.max.z) / 2 + (h.face === 'rear' ? -0.4 : 0.4)), new THREE.Vector3(0, 0, 1), 0.9, 0.75);
    this.U.dmgWear.value = 1;
    this.crackNear(h.P, 0.75);
    this.crackNear(new THREE.Vector3(side > 0 ? B.max.x : B.min.x, B.max.y - 0.3, (B.min.z + B.max.z) / 2), 0.45);
    if (style === 'roll') this.crackNear(new THREE.Vector3(0, B.max.y, h.face === 'rear' ? B.max.z : B.min.z), 0.6);
    if (style === 'fireball') { this.warp(0.01); this.U.dmgHot.value.copy(h.P); }
    if (style === 'shatter') this.U.dmgShatter.value = 1;
    // the lamps at the struck end are smashed; the wheel at that corner is bent
    if (h.face !== 'rear') this.lampsOut.front = true;
    if (h.face !== 'front') this.lampsOut.rear = true;
    const ws = this.model.wheels || [];
    const front = h.face !== 'rear', wside = h.face === 'left' ? -1 : h.face === 'right' ? 1 : Math.sign(h.P.x) || 1;
    const w = ws.find(q => q.front === front && Math.sign(q.x) === wside) || ws.find(q => q.front === front) || ws[0];
    if (w) this.bent = { w, camber: -wside * 0.24, toe: wside * 0.28, drop: 0.06 };
    this.style = style; this.face = h.face; this.side = side;
  }
  // a roll lands on the roof
  rollLanded(side) { this.roofCrush(side, 0.2); this.mark(new THREE.Vector3(0, this.B.max.y, (this.B.min.z + this.B.max.z) / 2), new THREE.Vector3(0, 0, 1), 1.4, 0.95); this.crackNear(new THREE.Vector3(0, this.B.max.y, this.B.max.z), 0.6); }
  // where smoke and steam come out: the crushed end, at bonnet height
  ventPoint(out) {
    this.collect(); const B = this.B, h = this.last;
    const rear = h && h.face === 'rear', z = rear ? B.min.z + 0.6 : B.max.z - 0.6;   // the burst radiator (or the tail that was hit)
    out.set(h && h.face === 'left' ? -0.35 : h && h.face === 'right' ? 0.35 : 0, B.min.y + (B.max.y - B.min.y) * 0.5, z);
    this.model.body.updateWorldMatrix(true, false); return out.applyMatrix4(this.model.body.matrixWorld);
  }
  // per frame (after the car has placed its wheels and lamps)
  frame(t) {
    this.U.dmgTime.value = t;
    const b = this.bent;
    if (b) { const p = b.w.pivot; p.rotation.z = b.camber; p.rotation.y = (b.w.front ? p.rotation.y : 0) + b.toe; p.position.y -= b.drop; }   // the car re-sets steer and height each frame
    const m = this.model;
    if (this.lampsOut.front && m.head) { m.head.emissiveIntensity = (Math.sin(t * 23) > 0.7 && Math.sin(t * 3.1) > 0.2) ? 0.9 : 0.05; }
    if (this.lampsOut.rear && m.tail) { m.tail.emissiveIntensity = 0.12; if (m.led) m.led.emissiveIntensity = 0.1; if (m.brake) m.brake.visible = false; }
  }
  repair() {
    if (this.meshes) for (const e of this.meshes) if (e.work) { e.mesh.geometry = e.geo0; e.work.dispose(); e.work = null; }
    if (this.bent) { this.bent.w.pivot.rotation.z = 0; if (!this.bent.w.front) this.bent.w.pivot.rotation.y = 0; this.bent = null; }
    this.imp = []; this.gi = 0; this.last = null; this.wrecked = false; this.lampsOut = { front: false, rear: false };
    const U = this.U; U.dmgOn.value = 0; U.dmgWear.value = 0; U.dmgBurn.value = 0; U.dmgEmber.value = 0; U.dmgShatter.value = 0;
    for (const v of U.dmgDir.value) v.w = 0; for (const v of U.dmgGc.value) v.w = 0;
  }
}

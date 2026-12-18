// Real 3D car model (glTF) support: loads a detailed, licensed car model once and turns a clone of it into the same
// interface the procedural builder returns (wheels that steer and spin, brake / head lights, paint, tint, underglow,
// exploded-view parts for the inspection mode).
// Model: "Car Concept" from the Khronos glTF Sample Assets, © 2024 Darmstadt Graphics Group GmbH, CC BY 4.0
// (based on a public-domain model by Unity Fan). Khronos logos were removed from the plate, steering wheel and tyres.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { carMaterials } from './carBuilder.js';
import { canvasTex } from './util.js';
import { plateTexture } from './plate.js';

const cache = new Map(), key = u => new URL(u, document.baseURI).href;
// start loading a model; resolves to the glTF scene (or null if it failed)
export function preloadGLB(url) {
  url = key(url);
  if (!cache.has(url)) {
    const rec = { scene: null, promise: null };
    const L = new GLTFLoader(); L.setMeshoptDecoder(MeshoptDecoder);
    // models ship as base64 JS modules (*.glb.js) so the page can be served as plain files; .glb also works
    const load = url.endsWith('.js') ? import(url).then(m => { const bin = atob(m.default), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i); return L.parseAsync(buf.buffer, ''); }) : L.loadAsync(url);
    rec.promise = load.then(g => { rec.scene = prepare(g.scene, !/_lod/.test(url)); return rec.scene; }).catch(e => { console.warn('car model failed to load', url, e); return null; });
    cache.set(url, rec);
  }
  return cache.get(url).promise;
}
export const glbLoaded = url => !!(cache.get(key(url)) && cache.get(key(url)).scene);

// one-time clean-up of the source scene
function prepare(scene, full = true) {
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material;
    // physical transmission would force an extra full-scene render every frame: swap for a cheap tinted glass
    if (m.name === 'Glass') o.material = Object.assign(new THREE.MeshPhysicalMaterial({ color: 0x0c131c, metalness: 0.1, roughness: 0.04, transparent: true, opacity: 0.8, clearcoat: 1, envMapIntensity: 1.4, side: THREE.DoubleSide }), { name: 'Glass' });
    if (m.name === 'Brakelight') { m.emissive.setRGB(1, 0.02, 0.02); }
    if (m.name === 'Headlight') { m.emissive.setRGB(0.85, 0.92, 1); }
    o.castShadow = true; o.receiveShadow = false;
  });
  // full-width LED tail-light bar that hugs the curved rear panel (found by ray casting the body from behind)
  const tl = scene.getObjectByName('BodyTaillights');
  if (tl && tl.material) {
    const rc = new THREE.Raycaster(), body = [], pts = [];
    scene.traverse(o => { if (o.isMesh && /^BodyRear|^BodyPanels|^BodyTaillightsPanels/.test(o.name)) body.push(o); });
    for (let x = -0.86; x <= 0.861; x += 0.04) {
      rc.set(new THREE.Vector3(x, 0.83, -5), new THREE.Vector3(0, 0, 1));
      const h = rc.intersectObjects(body, false)[0];
      if (h && h.point.z < -1.55) pts.push(h.point.clone().add(new THREE.Vector3(0, 0, -0.009)));
    }
    if (pts.length > 6) {
      const pos = [], idx = [], hh = 0.024;
      pts.forEach((p, i) => { pos.push(p.x, p.y - hh, p.z, p.x, p.y + hh, p.z); if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const bar = new THREE.Mesh(g, tl.material); bar.name = 'TailBar'; tl.attach(bar);
    }
  }
  if (full && tl) { const led = new THREE.MeshStandardMaterial({ name: 'NovaLED', color: 0x9a0010, emissive: new THREE.Color(0.85, 0.0, 0.025), emissiveIntensity: 1.0, roughness: 0.25 }); led.emissiveMap = ledTex(); led.map = led.emissiveMap; const bar = tl.getObjectByName('TailBar'); if (bar) bar.removeFromParent(); rearDetail(scene, led); }
  return scene;
}


// light-guide LED texture: a bright core line with softer edges, split into fine segments (reads as a premium LED strip)
function ledTex() {
  return canvasTex(512, 32, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#5a5a5a'); gr.addColorStop(0.32, '#cfcfcf'); gr.addColorStop(0.5, '#ffffff'); gr.addColorStop(0.68, '#cfcfcf'); gr.addColorStop(1, '#5a5a5a');
    g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.55)'; for (let x = 0; x < w; x += 8) g.fillRect(x, 0, 1.5, h);
  }, { repeat: false });
}
// 2x2 twill carbon weave
function carbonTex() {
  const t = canvasTex(64, 64, (g, w) => {
    g.fillStyle = '#0d0d10'; g.fillRect(0, 0, w, w);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const on = ((x + y) >> 1) % 2 === 0, gr = on ? g.createLinearGradient(x * 8, 0, x * 8 + 8, 0) : g.createLinearGradient(0, y * 8, 0, y * 8 + 8); gr.addColorStop(0, '#141419'); gr.addColorStop(0.5, '#2c2d34'); gr.addColorStop(1, '#141419'); g.fillStyle = gr; g.fillRect(x * 8 + 0.5, y * 8 + 0.5, 7, 7); }
  });
  t.repeat.set(6, 6); return t;
}

// Rear end detail (our own design): gloss-black light-bar housing, C-shaped lamp ends, chrome NOVA lettering, number plate
// with plate light, hex-mesh lower grille and diffuser fins. Each piece is ray-cast onto the curved rear panel.
function rearDetail(scene, lampMat) {
  const ms = []; scene.traverse(o => { if (o.isMesh && /^Body/.test(o.name) && !/Glass|Windshield|Taillight|Handl/.test(o.name)) ms.push(o); });
  const rc = new THREE.Raycaster(), dir = new THREE.Vector3(0, 0, 1), o = new THREE.Vector3();
  const hitZ = (x, y) => { rc.set(o.set(x, y, -5), dir); const h = rc.intersectObjects(ms, false)[0]; return h && h.point.z < -1.6 ? h.point.z : null; };
  // a surface-hugging patch: grid of ray hits from (x0,y0) to (x1,y1), pushed `off` metres out from the panel
  const patch = (x0, x1, y0, y1, off, nx, ny, mat, name) => {
    const pos = [], uv = [], idx = [], ok = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const x = x0 + (x1 - x0) * i / nx, y = y0 + (y1 - y0) * j / ny, z = hitZ(x, y);
      ok.push(z !== null); pos.push(x, y, (z ?? -1.9) - off); uv.push(1 - i / nx, j / ny);   // seen from behind: u runs right-to-left in x
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      if (ok[a] && ok[b] && ok[c] && ok[d]) idx.push(a, c, b, b, c, d);
    }
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.name = name; m.castShadow = false; scene.add(m); return m;
  };
  const band = new THREE.MeshPhysicalMaterial({ name: 'NovaBand', color: 0x050507, roughness: 0.12, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
  const hexTex = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#07070a'; g.fillRect(0, 0, w, h); g.strokeStyle = '#3a3c44'; g.lineWidth = 5;
    const r = 16, dx = r * Math.sqrt(3);
    for (let row = -1; row < 6; row++) for (let col = -1; col < 5; col++) {
      const cx = col * dx + (row % 2 ? dx / 2 : 0), cy = row * r * 1.5; g.beginPath();
      for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r); } g.closePath(); g.stroke();
    }
  });
  hexTex.repeat.set(9, 2.2);
  const hex = new THREE.MeshStandardMaterial({ name: 'NovaHex', map: hexTex, color: 0xffffff, roughness: 0.55, metalness: 0.6 });
  const badgeTex = canvasTex(512, 96, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'italic 800 80px "Chakra Petch", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if ('letterSpacing' in g) g.letterSpacing = '28px'; g.fillText('NOVA', w / 2 + 14, h / 2 + 4);
  }, { repeat: false });
  const badge = new THREE.MeshStandardMaterial({ name: 'NovaBadge', map: badgeTex, color: 0xe8ebf0, metalness: 0.8, roughness: 0.2, emissive: 0x3a3e46, emissiveMap: badgeTex, transparent: true, alphaTest: 0.45 });
  const plateTex = plateTexture();   // shows the driver's name
  const plate = new THREE.MeshStandardMaterial({ name: 'NovaPlate', map: plateTex, roughness: 0.45, metalness: 0.1 });
  const plateLight = new THREE.MeshStandardMaterial({ name: 'NovaPlateLight', color: 0x111111, emissive: 0xfff4e0, emissiveIntensity: 1.6 });
  const carbon = new THREE.MeshStandardMaterial({ name: 'NovaCarbon', map: carbonTex(), color: 0xffffff, roughness: 0.3, metalness: 0.45 });
  // light-bar housing and lamps
  patch(-0.9, 0.9, 0.745, 0.93, 0.005, 60, 5, band, 'RearBand');
  patch(-0.8, 0.8, 0.808, 0.852, 0.013, 60, 2, lampMat, 'RearLampBar');                    // full-width LED bar
  for (const sx of [-1, 1]) { patch(sx < 0 ? -0.89 : 0.8, sx < 0 ? -0.8 : 0.89, 0.765, 0.915, 0.013, 4, 6, lampMat, 'RearLampEnd'); patch(sx < 0 ? -0.8 : 0.6, sx < 0 ? -0.6 : 0.8, 0.765, 0.787, 0.013, 8, 1, lampMat, 'RearLampLow'); }
  // lettering, plate recess + plate + plate light
  patch(-0.19, 0.19, 0.64, 0.712, 0.012, 10, 2, badge, 'RearBadge');
  patch(-0.3, 0.3, 0.43, 0.6, 0.004, 12, 3, band, 'PlateRecess');
  patch(-0.26, 0.26, 0.455, 0.567, 0.01, 12, 2, plate, 'Plate');
  patch(-0.12, 0.12, 0.578, 0.59, 0.012, 4, 1, plateLight, 'PlateLight');
  // lower hex grille behind the exhausts
  patch(-0.68, 0.68, 0.2, 0.395, 0.005, 40, 4, hex, 'RearHex');
  // diffuser fins under the bumper
  for (const x of [-0.6, -0.36, -0.12, 0.12, 0.36, 0.6]) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.075, 0.34), carbon); f.position.set(x, 0.16, -1.76); f.rotation.x = -0.18; f.name = 'DiffuserFin'; scene.add(f);
  }
  const plane = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.012, 0.36), carbon); plane.position.set(0, 0.13, -1.74); plane.rotation.x = -0.18; plane.name = 'DiffuserPlane'; scene.add(plane);
  // centre rear fog / rain light set into the lower grille
  patch(-0.06, 0.06, 0.255, 0.325, 0.012, 3, 2, band, 'FogSurround');
  patch(-0.045, 0.045, 0.265, 0.315, 0.018, 3, 2, lampMat, 'RearFog');
  // parking sensors in the bumper either side of the plate
  const sensor = new THREE.MeshStandardMaterial({ name: 'NovaSensor', color: 0x2c2e33, roughness: 0.3, metalness: 0.6 });
  for (const x of [-0.66, -0.43, 0.43, 0.66]) { const z = hitZ(x, 0.5); if (z === null) continue; const r = new THREE.Mesh(new THREE.CircleGeometry(0.021, 14), band); r.rotation.y = Math.PI; r.position.set(x, 0.5, z - 0.004); r.name = 'ParkSensorRing'; scene.add(r); const d = new THREE.Mesh(new THREE.CircleGeometry(0.015, 14), sensor); d.rotation.y = Math.PI; d.position.set(x, 0.5, z - 0.007); d.name = 'ParkSensor'; scene.add(d); }
  // shark-fin antenna at the back of the roof panel
  { const roof = []; scene.traverse(o => { if (o.isMesh && /RoofPanel/.test(o.name)) roof.push(o); }); scene.updateMatrixWorld(true);
    let zr = null, yr = 0; const down = new THREE.Vector3(0, -1, 0);
    for (let z = -1.6; z < 1.2; z += 0.04) { rc.set(o.set(0, 3, z), down); const h = rc.intersectObjects(roof, false)[0]; if (h) { zr = z; yr = h.point.y; break; } }
    if (zr !== null) { const fz = zr + 0.2; rc.set(o.set(0, 3, fz), down); const h = rc.intersectObjects(roof, false)[0]; if (h) yr = h.point.y;
      const fin = new THREE.Shape(); fin.moveTo(0.11, 0); fin.quadraticCurveTo(0.0, 0.012, -0.07, 0.068); fin.quadraticCurveTo(-0.1, 0.078, -0.1, 0.04); fin.lineTo(-0.1, 0); fin.closePath();
      const fg = new THREE.ExtrudeGeometry(fin, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 2, curveSegments: 8 }); fg.translate(0, 0, -0.02); fg.rotateY(-Math.PI / 2);
      const m = new THREE.Mesh(fg, band); m.position.set(0, yr - 0.006, fz); m.name = 'SharkFin'; m.castShadow = true; scene.add(m); } }
  frontDetail(scene, ms, { hex, badgeTex, carbon, band });
  scene.updateMatrixWorld(true);
}

// Front end detail (our own design): lower intake with hex mesh, brake-cooling ducts, LED light blades under the
// headlights, small chrome lettering and a carbon splitter, ray-cast onto the nose the same way as the rear.
function frontDetail(scene, ms, M) {
  const rc = new THREE.Raycaster(), dir = new THREE.Vector3(0, 0, -1), o = new THREE.Vector3();
  const hitZ = (x, y) => { rc.set(o.set(x, y, 5), dir); const h = rc.intersectObjects(ms, false)[0]; return h && h.point.z > 1.7 ? h.point.z : null; };
  const patch = (x0, x1, y0, y1, off, nx, ny, mat, name) => {
    const pos = [], uv = [], idx = [], ok = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const x = x0 + (x1 - x0) * i / nx, y = y0 + (y1 - y0) * j / ny, z = hitZ(x, y);
      ok.push(z !== null); pos.push(x, y, (z ?? 2.3) + off); uv.push(i / nx, j / ny);
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; if (ok[a] && ok[b] && ok[c] && ok[d]) idx.push(a, b, c, b, d, c); }
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.name = name; m.castShadow = false; scene.add(m); return m;
  };
  const drl = new THREE.MeshStandardMaterial({ name: 'NovaDRL', color: 0xffffff, emissive: new THREE.Color(1.6, 1.7, 1.9), emissiveIntensity: 1, roughness: 0.2 });
  const hexF = M.hex.clone(); hexF.name = 'NovaHexF'; hexF.map = M.hex.map.clone(); hexF.map.repeat.set(8, 1.5); hexF.map.needsUpdate = true;
  // main intake: gloss-black frame, hex mesh inside
  patch(-0.66, 0.66, 0.15, 0.36, 0.004, 40, 4, M.band, 'FrontIntakeFrame');
  patch(-0.6, 0.6, 0.17, 0.34, 0.008, 40, 4, hexF, 'FrontIntake');
  // brake-cooling ducts at the corners
  for (const sx of [-1, 1]) { patch(sx < 0 ? -0.98 : 0.74, sx < 0 ? -0.74 : 0.98, 0.16, 0.38, 0.004, 10, 4, M.band, 'FrontDuctFrame'); patch(sx < 0 ? -0.95 : 0.77, sx < 0 ? -0.77 : 0.95, 0.18, 0.36, 0.008, 10, 4, hexF, 'FrontDuct'); }
  // LED light blades: an L at each outer corner, under the headlight
  for (const sx of [-1, 1]) { patch(sx < 0 ? -0.75 : 0.725, sx < 0 ? -0.725 : 0.75, 0.47, 0.605, 0.01, 2, 6, drl, 'DRL'); patch(sx < 0 ? -0.75 : 0.6, sx < 0 ? -0.6 : 0.75, 0.47, 0.486, 0.01, 8, 1, drl, 'DRL'); }
  // chrome lettering on the nose and a carbon splitter blade
  const bm = new THREE.MeshStandardMaterial({ name: 'NovaBadgeF', map: M.badgeTex, color: 0xe8ebf0, metalness: 0.8, roughness: 0.2, emissive: 0x3a3e46, emissiveMap: M.badgeTex, transparent: true, alphaTest: 0.45 });
  patch(-0.13, 0.13, 0.405, 0.452, 0.008, 8, 2, bm, 'FrontBadge');
  const zf = hitZ(0, 0.16) ?? 2.35, sp = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.018, 0.2), M.carbon); sp.position.set(0, 0.11, zf - 0.04); sp.name = 'Splitter'; scene.add(sp);
}

// copy a (possibly quantized / interleaved) glTF geometry into plain float attributes, always indexed
function toFloat(src) {
  const g = new THREE.BufferGeometry(), cnt = src.getAttribute('position').count;
  for (const [n, sz] of [['position', 3], ['normal', 3], ['uv', 2], ['uv1', 2]]) {
    const a = src.getAttribute(n); if (!a) continue;
    const arr = new Float32Array(cnt * sz);
    for (let i = 0; i < cnt; i++) { arr[i * sz] = a.getX(i); arr[i * sz + 1] = a.getY(i); if (sz === 3) arr[i * sz + 2] = a.getZ(i); }
    g.setAttribute(n, new THREE.BufferAttribute(arr, sz));
  }
  g.setIndex(src.index ? new THREE.BufferAttribute(Uint32Array.from(src.index.array), 1) : new THREE.BufferAttribute(Uint32Array.from({ length: cnt }, (_, i) => i), 1));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}
// merge every mesh under root into one geometry per material (in ref's space): ~100 draw calls become ~20
function mergeByMaterial(root, ref) {
  const inv = new THREE.Matrix4().copy(ref.matrixWorld).invert(), groups = new Map();
  root.traverse(o => {
    if (!o.isMesh) return;
    const g = toFloat(o.geometry); g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    if (o.matrixWorld.determinant() < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
    const n = o.material.name; if (!groups.has(n)) groups.set(n, []); groups.get(n).push(g);
  });
  const out = [];
  for (const [name, list] of groups) {
    const names = new Set(); for (const g of list) for (const k of Object.keys(g.attributes)) names.add(k);
    for (const g of list) for (const k of names) if (!g.getAttribute(k)) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * (k.startsWith('uv') ? 2 : 3)), k.startsWith('uv') ? 2 : 3));
    const geo = mergeGeometries(list, false); for (const g of list) g.dispose();
    if (geo) { geo.computeBoundingSphere(); out.push({ name, geo }); }
  }
  return out;
}

// traffic version: one merged geometry per traffic material slot (paint / glass / dark / tail / head / trim), centred,
// wheels on the ground. Built once from the reduced exterior-only model and drawn instanced by the traffic system.
const SLOTS = { paint: ['Paint 1 Carmine'], glass: ['Glass'], tail: ['Brakelight', 'Signallight'], head: ['Headlight'], trim: ['Mirror', 'Rim2'] };
export function glbTrafficGeos(url, far = false) {
  const rec = cache.get(key(url)); if (!rec || !rec.scene) return null; const ck = far ? 'trafficFar' : 'traffic'; if (rec[ck]) return rec[ck];
  const scene = rec.scene; scene.updateMatrixWorld(true);
  const bb = new THREE.Box3(); scene.traverse(o => { if (o.isMesh && /Tire/.test(o.material.name)) bb.expandByObject(o); });
  const all = new THREE.Box3().setFromObject(scene), y0 = bb.isEmpty() ? all.min.y : bb.min.y, cz = (all.min.z + all.max.z) / 2;
  const out = { paint: [], glass: [], dark: [], tail: [], head: [], trim: [] }, T = new THREE.Matrix4().makeTranslation(0, -y0, -cz);
  const wheels = [];
  scene.traverse(o => {
    if (!o.isMesh) return;
    const mn = o.material.name;
    // far version (distant traffic): plain wheels instead of spoked rims and treaded tyres, no mirrors -- a third of the triangles
    if (far && (/^Rim|^Tire|Mirror/.test(mn) || /Mirror/.test(o.name))) {
      if (mn === 'Tiretread') { const b = new THREE.Box3().setFromObject(o); wheels.push({ c: b.getCenter(new THREE.Vector3()).applyMatrix4(T), r: (b.max.y - b.min.y) / 2 }); }
      return;
    }
    const g = toFloat(o.geometry); for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(T, o.matrixWorld));
    const slot = Object.keys(SLOTS).find(k => SLOTS[k].includes(mn)) || 'dark'; out[slot].push(g);
  });
  for (const w of wheels) {
    const sd = Math.sign(w.c.x) || 1, ww = 0.26;
    const tyre = new THREE.CylinderGeometry(w.r, w.r, ww, 14, 1, false); tyre.rotateZ(Math.PI / 2); tyre.translate(w.c.x - sd * 0.02, w.c.y, w.c.z); out.dark.push(tyre);
    const rim = new THREE.CircleGeometry(w.r * 0.66, 12); rim.rotateY(sd * Math.PI / 2); rim.translate(w.c.x + sd * (ww / 2 - 0.015), w.c.y, w.c.z); out.trim.push(rim);
  }
  const res = rec[ck] = {};
  for (const [k, list] of Object.entries(out)) {
    for (const g of list) { if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a); }
    res[k] = list.length ? mergeGeometries(list, false) : new THREE.BufferGeometry(); list.forEach(g => g.dispose());
  }
  return res;
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// re-parent keeping the world transform
const attach = (parent, child) => { parent.attach(child); return child; };

export function buildGLBCar(def, opts = {}, build = {}) {
  const src = cache.get(key(def.glb)).scene, inspect = !!build.inspect, S = carMaterials();
  const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
  const car = src.clone(true);
  // per-car copies of every material (so paint changes in the garage don't leak into the car you drive)
  const mm = new Map(), own = [];
  car.traverse(o => { if (o.isMesh) { if (!mm.has(o.material)) { const c = o.material.clone(); mm.set(o.material, c); own.push(c); } o.material = mm.get(o.material); } });
  const byName = n => { let r = null; car.traverse(o => { if (!r && o.name === n) r = o; }); return r; };
  const mat = n => own.find(m => m.name === n) || new THREE.MeshStandardMaterial();
  const led = own.find(m => m.name === 'NovaLED') || null, paint = mat('Paint 1 Carmine'), accent = mat('Paint 2 Carmine'), glass = mat('Glass'), rimMat = mat('Rim1'), calMat = mat('Brake'), tail = mat('Brakelight'), head = mat('Headlight');
  paint.color.set(opts.paint || def.paint); paint.clearcoat = 1; paint.clearcoatRoughness = 0.04; paint.envMapIntensity = 1.3;
  accent.color.set(def.accent || '#1b1b1e');
  rimMat.color.set(opts.rims || def.st.rimColor || '#0b0b0c'); rimMat.metalness = 0.6; rimMat.roughness = 0.3;
  calMat.color.set(opts.caliper || def.st.caliper || '#d11a1a');
  glass.opacity = opts.tint ?? 0.8;
  head.emissiveIntensity = 1.2; tail.emissiveIntensity = 1.4;
  // put the model so the wheel centres sit at def.wr (the physics ride height)
  body.add(car); car.updateMatrixWorld(true);
  const wfl = byName('WheelFrontL'), wc = new THREE.Vector3(); wfl.getWorldPosition(wc);
  car.position.y += def.wr - wc.y; car.updateMatrixWorld(true);

  // ---- wheels: pivot (steer, suspension) > spin (roll) > tyre + rim + disc; the caliper steers but doesn't spin
  const wheels = [], holders = {};
  for (const [n, key, front, side] of [['WheelFrontL', 'wheelFL', true, 1], ['WheelFrontR', 'wheelFR', true, -1], ['WheelRearL', 'wheelRL', false, 1], ['WheelRearR', 'wheelRR', false, -1]]) {
    const w = byName(n), p = new THREE.Vector3(); w.getWorldPosition(p); group.worldToLocal(p);
    const pivot = new THREE.Group(); pivot.position.copy(p);
    const holder = new THREE.Group(); holder.userData.part = key; holders[key] = holder;
    holder.add(pivot); group.add(holder); group.updateMatrixWorld(true);
    const spin = new THREE.Group(); pivot.add(spin); spin.updateMatrixWorld(true);
    const pad = w.children.find(c => /BrakePad/.test(c.name));
    const brake = new THREE.Group(); pivot.add(brake); brake.updateMatrixWorld(true);
    if (inspect) { brake.userData.part = 'brake'; }
    if (pad) attach(brake, pad);
    attach(spin, w);
    wheels.push({ pivot, spin, front, side, z: p.z, x: p.x, brake });
  }

  // ---- extra parts the source model doesn't have: quad exhaust tips, rear wing, underglow, contact shadow
  const exhausts = [], zR = -1.93, zF = 2.41;
  const tipG = new THREE.CylinderGeometry(0.068, 0.062, 0.18, 24, 1, true); tipG.rotateX(Math.PI / 2); tipG.scale(1.35, 1, 1);
  const tipM = new THREE.MeshStandardMaterial({ color: 0x9a9ca2, metalness: 1, roughness: 0.25, side: THREE.DoubleSide }), innerM = new THREE.MeshBasicMaterial({ color: 0x050505 });
  own.push(tipM, innerM); innerM.userData.exInner = true;
  const exG = new THREE.Group(); exG.userData.part = 'exhaust';
  const capG = new THREE.CircleGeometry(0.058, 20); capG.scale(1.35, 1, 1);
  const ringG = new THREE.TorusGeometry(0.066, 0.008, 6, 28); ringG.scale(1.35, 1, 1);
  for (const x of [-0.42, 0.42]) {
    const t = new THREE.Mesh(tipG, tipM); t.position.set(x, def.wr - 0.07, zR + 0.06); exG.add(t);
    const ring = new THREE.Mesh(ringG, tipM); ring.position.set(x, def.wr - 0.07, zR - 0.03); exG.add(ring);
    const cap = new THREE.Mesh(capG, innerM); cap.rotation.y = Math.PI; cap.position.set(x, def.wr - 0.07, zR + 0.1); exG.add(cap);
    exhausts.push(V(x, def.wr - 0.07, zR - 0.02));
  }
  body.add(exG);
  const wingType = opts.wing !== undefined ? (opts.wing === 'none' ? null : opts.wing) : def.st.wing;
  let wing = null;
  if (wingType) {
    wing = new THREE.Group(); wing.userData.part = 'wing';
    const big = wingType === 'gt' || wingType === 'high';
    const span = big ? 1.72 : 1.5, wy = big ? (wingType === 'high' ? 1.4 : 1.2) : 1.02, wz = big ? -1.66 : -1.72, chord = big ? 0.34 : 0.16;
    const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.quadraticCurveTo(chord * 0.35, 0.06, chord, 0.025); sh.lineTo(chord, 0.005); sh.quadraticCurveTo(chord * 0.4, 0.0, 0, -0.012); sh.closePath();
    const fg = new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false, curveSegments: 10 }); fg.rotateY(Math.PI / 2); fg.translate(-span / 2, 0, chord / 2);
    const foil = new THREE.Mesh(fg, S.carbon); foil.position.set(0, wy, wz); foil.rotation.x = -0.12; wing.add(foil);
    if (big) {
      for (const sx of [-1, 1]) {
        const ep = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.2, chord + 0.12), S.carbon); ep.position.set(sx * span / 2, wy - 0.03, wz); wing.add(ep);
        const up = new THREE.Mesh(new THREE.BoxGeometry(0.03, wy - 0.95, 0.1), S.carbon); up.position.set(sx * 0.42, (wy + 0.95) / 2, wz + 0.06); up.rotation.x = 0.18; wing.add(up);
      }
    }
    body.add(wing);
  }
  const glowMat = new THREE.MeshBasicMaterial({ map: S.glow, color: opts.underglow || 0x000000, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: opts.underglow ? 0.9 : 0 });
  const ug = new THREE.Mesh(new THREE.PlaneGeometry(def.W + 1.6, def.L + 1.4), glowMat); ug.rotation.x = -Math.PI / 2; ug.position.y = 0.04; group.add(ug);
  const blobM = new THREE.MeshBasicMaterial({ map: S.glow, color: 0x000000, transparent: true, opacity: 0.75, depthWrite: false });
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(def.W + 0.5, def.L + 0.5), blobM); blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02; blob.renderOrder = -1; group.add(blob);
  own.push(glowMat, blobM);
  // brake-light boost and reverse light (the model has none): thin emissive bars inside the tail lamps
  const rev = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffffff, emissiveIntensity: 0 }); own.push(rev);
  const revM = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.01), rev); revM.position.set(0, def.wr + 0.02, zR + 0.03); body.add(revM);
  const brake = new THREE.Group(); brake.visible = false; body.add(brake);
  const tl = byName('BodyTaillights');
  if (tl) { const bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.03, 0.03).multiplyScalar(2.5), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }); own.push(bm); const glowT = new THREE.Mesh(tl.geometry, bm); tl.updateMatrixWorld(true); body.updateMatrixWorld(true); glowT.matrix.copy(body.matrixWorld).invert().multiply(tl.matrixWorld); glowT.matrix.decompose(glowT.position, glowT.quaternion, glowT.scale); glowT.scale.multiplyScalar(1.004); brake.add(glowT); }

  // driver's eye from the steering wheel position (left-hand drive)
  const sw = byName('InteriorSteeringCylinder') || byName('InteriorSteeringBase'), sp = new THREE.Vector3();
  if (sw) { sw.updateMatrixWorld(true); new THREE.Box3().setFromObject(sw).getCenter(sp); body.worldToLocal(sp); } else sp.set(0.38, 0.8, 0.5);
  const driverEye = V(sp.x, sp.y + 0.38, sp.z - 0.46); // centre seat (three-seat layout)
  const bb = new THREE.Box3().setFromObject(car), roofY = bb.max.y - group.position.y;

  // ---- exploded view: group the model's own parts into the same named components the procedural cars use
  const explode = [], parts = [];
  if (inspect) {
    const comp = (name, nodes, off, rot) => {
      const g = new THREE.Group(); g.userData.part = name; body.add(g); g.updateMatrixWorld(true);
      for (const n of nodes) { const o = typeof n === 'string' ? byName(n) : n; if (o && o.parent) attach(g, o); }
      if (g.children.length) { explode.push({ obj: g, name, off: V(...off), rot: rot ? new THREE.Euler(...rot) : null }); parts.push([name, g]); }
      return g;
    };
    const kids = n => { const o = byName(n); return o ? [...o.children] : []; };
    comp('hood', ['BodyHood'], [0, 0.55, 0.9], [-0.35, 0, 0]);
    comp('doorL', ['BodyDoorLColor1'], [0.9, 0.1, 0.1], [0, 0.5, 0]);
    comp('doorR', ['BodyDoorRColor1'], [-0.9, 0.1, 0.1], [0, -0.5, 0]);
    comp('canopy', ['BodyRoofPanel', 'BodyWindshield', 'BodyWindshieldGasket', 'BodyWindshieldWipers', 'BodyWindshieldWipersBase', 'BodyPillars', 'BodyRearwindow', 'BodyWindowsRearSides'], [0, 0.9, 0]);
    comp('bumperR', ['BodyRearPanelsColor1', 'BodyTaillightsPanels', 'BodyTaillights', 'BodyTurnsignalsRear', exG, wing].filter(Boolean), [0, 0.25, -1.0]);
    comp('interior', ['InteriorCage', 'InteriorDashMid', 'InteriorDashSides', 'InteriorFloor', 'InteriorFloormats', 'InteriorMid', 'InteriorPedalAccel', 'InteriorPedalAccelArm', 'InteriorPedalBrake', 'InteriorPedalBrakeArm', 'InteriorPillar', 'InteriorSeatsColor1', 'InteriorSeatsColor2', 'InteriorSeatsFrame1', 'InteriorSeatsFrame2', 'InteriorSteeringBase', 'InteriorSteeringCylinder', 'InteriorSteeringDash', 'InteriorSteeringDashColumn', 'InteriorSteeringHandleL', 'InteriorSteeringHandleR', 'InteriorRearHatch', 'InteriorRearPanels'], [0, 1.25, 0]);
    comp('engine', ['Engine'], [0, 0.6, 0.4]);
    comp('chassis', ['Axles', 'BodyUnderside_1'], [0, -0.35, 0]);
    // whatever is left on the root (main body shell)
    const rest = byName('BodyUnderside'); if (rest) { rest.userData.part = 'body'; }
    for (const [k, h] of Object.entries(holders)) { const sx = k.endsWith('L') ? 1 : -1, sz = k.includes('F') ? 1 : -1; explode.push({ obj: h, name: k, off: V(sx * 1.6, 0, sz * 0.45), rot: null }); }
    for (const w of wheels) explode.push({ obj: w.brake, name: 'brake', off: V(w.side * 0.55, 0, 0), rot: null });
  } else {
    // the tagged root covers body picking outside inspection too
    car.userData.part = 'body';
  }

  // driving / garage-preview builds: one mesh per material for the static body (geometry cached per car type)
  const mergedOwn = [];
  if (!inspect) {
    group.updateMatrixWorld(true);
    const rec = cache.get(key(def.glb)); rec.merged = rec.merged || {};
    const mg = rec.merged[def.id] || (rec.merged[def.id] = mergeByMaterial(car, body));
    body.remove(car);
    for (const { name, geo } of mg) { const m = new THREE.Mesh(geo, mat(name)); m.castShadow = name !== 'Glass'; m.userData.part = 'body'; body.add(m); mergedOwn.push(m); }
  }
  // dents: the real model keeps its shape (dummy mesh satisfies the damage code)
  const bodyMesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)), new THREE.MeshBasicMaterial({ visible: false }));
  bodyMesh.visible = false; body.add(bodyMesh);
  const ambientLed = mat('Dashboard');
  return {
    setCockpit() {}, real: true, engineZ: 1.9, interiorView: [[0, 0.99, 0.42], [0, 0.8, 2.6]],
    exInner: innerM, def, design: null, group, body, bodyMesh, led, paint, accent, glass, rimMat, head, tail, rev, brake, wheels, lightbar: null, exhausts, driverEye, glowMat, calMat, ambientLed,
    front: zF, rear: zR, roofY, explode, parts,
    setPaint(c) { paint.color.set(c); }, setRims(c) { rimMat.color.set(c); }, setTint(t) { glass.opacity = t; },
    setUnderglow(c) { if (c) { glowMat.color.set(c); glowMat.opacity = 0.9; } else glowMat.opacity = 0; },
    dispose() {
      // geometry is shared with the cached source model; only dispose what this car created
      for (const m of own) m.dispose();
      for (const o of [tipG, capG, ringG, ug.geometry, blob.geometry, revM.geometry, bodyMesh.geometry]) o.dispose();
      if (wing) wing.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
    }
  };
}

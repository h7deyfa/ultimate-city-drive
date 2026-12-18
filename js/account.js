// Player sign-in: a name and a simple password, kept only in this browser (localStorage). The password is never
// stored: only a salted, stretched SHA-256 hash. Each player gets their own save (cars, cash, records).
// This is a local profile lock for players sharing a device, not an online account.
const $ = id => document.getElementById(id);
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

// compact SHA-256 (works without a secure context, unlike crypto.subtle)
const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
function sha256(bytes) {
  const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
  const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), w = new Uint32Array(64);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10))) >>> 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32); for (let i = 0; i < 8; i++) new DataView(out.buffer).setUint32(i * 4, H[i]); return out;
}
const enc = s => new TextEncoder().encode(s), hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
export function hashPassword(pw, salt) {
  let h = sha256(enc(salt + ':' + pw));
  const st = enc(salt).slice(0, 32);
  for (let i = 0; i < 2000; i++) { const m = new Uint8Array(h.length + st.length); m.set(h); m.set(st, h.length); h = sha256(m); }
  return hex(h);
}
const newSalt = () => { const a = new Uint8Array(16); (globalThis.crypto && crypto.getRandomValues) ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.random() * 256; }); return hex(a); };

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{1,9}$/;
export const userId = name => name.trim().toLowerCase().replace(/\s+/g, ' ');
export const users = () => read('ucd-users', {});
export function currentUser() {
  const id = sessionStorage.getItem('ucd-session') || read('ucd-session', null), u = users();
  return id && u[id] ? { id, name: u[id].name } : null;
}
export function signOut() { try { sessionStorage.removeItem('ucd-session'); localStorage.removeItem('ucd-session'); } catch (e) {} }

// sign in or create a player; resolves { id, name } (errors are reported as { error })
export function submit(name, pw, remember) {
  name = name.trim().replace(/\s+/g, ' ');
  if (!NAME_RE.test(name)) return { error: 'Name: 2–10 letters or numbers (spaces, - and _ allowed).' };
  if (pw.length < 4) return { error: 'Password: at least 4 characters.' };
  const id = userId(name), all = users();
  if (all[id]) { if (hashPassword(pw, all[id].salt) !== all[id].hash) return { error: `Wrong password for ${all[id].name}.` }; }
  else {
    const salt = newSalt(); all[id] = { name, salt, hash: hashPassword(pw, salt), created: Date.now() };
    // the very first player on this device keeps the existing save
    if (Object.keys(all).length === 1) { const old = read('ucd-profile', null); if (old && !read('ucd-profile:' + id, null)) write('ucd-profile:' + id, old); }
    write('ucd-users', all);
  }
  try { sessionStorage.setItem('ucd-session', id); } catch (e) {}
  if (remember) write('ucd-session', id); else try { localStorage.removeItem('ucd-session'); } catch (e) {}
  write('ucd-last', all[id].name);
  return { id, name: all[id].name };
}

// show the sign-in card (over the loading screen) until a player signs in
export function loginGate(onName) {
  const cur = currentUser(); if (cur) return Promise.resolve(cur);
  return new Promise(resolve => {
    const box = $('login'), nameI = $('lg-name'), pwI = $('lg-pw'), btn = $('lg-go'), err = $('lg-err'), rem = $('lg-remember'), title = $('lg-title'), plate = $('lg-plate');
    box.hidden = false;
    nameI.value = read('ucd-last', '') || '';
    const refresh = () => {
      const n = nameI.value.trim(), known = !!users()[userId(n || '-')];
      title.textContent = known ? `Welcome back, ${users()[userId(n)].name}` : Object.keys(users()).length ? 'New driver' : 'Create your driver';
      btn.textContent = known ? 'Sign in' : 'Create & drive';
      plate.textContent = (n || 'YOUR NAME').toUpperCase(); err.textContent = '';
      if (onName) onName(n);
    };
    nameI.addEventListener('input', refresh); pwI.addEventListener('input', () => { err.textContent = ''; });
    $('lg-form').addEventListener('submit', e => {
      e.preventDefault();
      const r = submit(nameI.value, pwI.value, rem.checked);
      if (r.error) { err.textContent = r.error; box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); return; }
      box.hidden = true; resolve(r);
    });
    refresh(); setTimeout(() => (nameI.value ? pwI : nameI).focus(), 50);
  });
}

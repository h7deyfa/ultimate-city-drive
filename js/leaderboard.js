// Online leaderboard for Neon Highway runs.
// Each claude.ai account keeps one entry, scores/<account id>: its best run, the in-game driver name it was set
// with, the car and when. Everyone who can open the game reads the top 50 live. Only that account writes its own
// entry, and the artifact's owner can remove entries. When the shared database isn't available (opened outside
// claude.ai, signed out, or still connecting), the board shows the drivers saved on this device instead.
// Everything read from the database is other people's input: it is validated and only ever set with textContent.
import { CARS, carById } from './carModels.js';
import { users } from './account.js';
import { store, fmt } from './util.js';

const $ = id => document.getElementById(id);
const TOP = 50, MAX_SCORE = 1e8;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const cleanName = v => (typeof v === 'string' ? Array.from(v.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/\s+/g, ' ').trim()).slice(0, 16).join('').trim() : '') || 'Driver';
export const cleanScore = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < MAX_SCORE ? Math.floor(v) : null);
const carName = id => (typeof id === 'string' && CARS.some(c => c.id === id) ? carById(id).name : '');
const entry = (id, d) => { if (!d) return null; const score = cleanScore(d.score); return score == null ? null : { id, name: cleanName(d.name), score, car: carName(d.car), at: typeof d.at === 'number' && Number.isFinite(d.at) ? d.at : 0 }; };

export class Leaderboard {
  constructor({ profile }) {
    this.profile = profile;
    this.state = 'connecting';     // connecting | online | offline | lost
    this.slow = false; this.cached = false;
    this.rows = []; this.mine = null; this.mineReady = false;
    this.uid = null; this.canWrite = null; this.owner = false; this.db = null;
    this.tab = 'online'; this.armed = null; this.q = Promise.resolve();
    this.onChange = null;          // menu badge hook
    this.bind();
    this.timer = setTimeout(() => { if (this.state === 'connecting' || (this.state === 'online' && this.cached)) { this.slow = true; this.changed(); } }, 10000);
    this.connect();
  }

  // ---------- connection ----------
  async connect() {
    let C = null;
    for (let i = 0; i < 40 && !C; i++) { const c = window.claude; if (c && typeof c.use === 'function') C = c; else await sleep(250); }
    if (!C) return this.offline();
    let db = null, user = null;
    try { [db, user] = await Promise.all([C.use('db'), C.use('user')]); } catch (e) { db = null; }
    if (!db) return this.offline();
    this.db = db;
    if (user) {
      try { this.uid = await user.id(); } catch (e) { this.uid = null; }
      try { this.owner = !!(await user.isOwner()); } catch (e) { this.owner = false; }
      try { this.canWrite = this.uid ? await user.can('data.write') : false; } catch (e) { this.canWrite = null; }
    } else this.canWrite = false;
    if (!this.uid) this.canWrite = false;
    try {
      this.unTop = db.collection('scores').orderBy('score', 'desc').limit(TOP + 10).onSnapshot(s => this.gotTop(s), e => this.lost(e));
      if (this.uid) this.unMe = db.doc('scores/' + this.uid).onSnapshot(s => this.gotMine(s), () => { this.unMe = null; });
      else this.mineReady = true;
    } catch (e) { this.offline(); }
  }
  offline() { if (this.state !== 'online') { this.state = 'offline'; this.tab = 'device'; clearTimeout(this.timer); this.changed(); } }
  lost(e) { this.state = this.state === 'connecting' ? 'offline' : 'lost'; if (this.state === 'offline') this.tab = 'device'; clearTimeout(this.timer); this.changed(); void e; }
  gotTop(snap) {
    this.rows = snap.docs.map(d => entry(d.id, d.exists ? d.data() : null)).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, TOP);
    this.state = 'online'; this.cached = !!snap.metadata.fromCache;
    if (!this.cached) { this.slow = false; clearTimeout(this.timer); }
    this.changed();
  }
  gotMine(snap) {
    const m = snap.exists ? entry(snap.id, snap.data()) : null;
    if (snap.metadata.fromCache && !this.mineReady) { if (m) { this.mine = m; this.changed(); } return; }   // unconfirmed copy: show it, never act on it
    this.confirm(m); this.changed();
  }
  confirm(m) {
    this.mine = m;
    if (this.mineReady) return;
    this.mineReady = true;
    // first confirmed read: post this driver's existing personal best if it beats the account's entry
    const b = cleanScore(this.profile.best && this.profile.best.highway);
    if (b && (!m || b > m.score)) this.submit(b, this.profile.bestCar || null, this.profile.bestAt);
  }

  // ---------- posting ----------
  // resolves { posted, best, rank, reason }: reason is 'pending' | 'offline' | 'readonly' | 'lower' | 'full' | 'error'
  submit(score, car, at) { const p = this.q.then(() => this.post(score, car, at)); this.q = p.catch(() => {}); return p; }
  async post(score, car, at) {
    score = cleanScore(score);
    if (score == null || score <= 0) return { posted: false, reason: 'lower' };
    if (!this.db) return { posted: false, reason: this.state === 'connecting' ? 'pending' : 'offline' };   // pending: posted from this device's best once connected
    if (this.state === 'offline') return { posted: false, reason: 'offline' };
    if (!this.uid || this.canWrite === false) return { posted: false, reason: 'readonly' };
    // never overwrite before the account's current entry has been read from the store (not a cached copy)
    for (let i = 0; i < 40 && !this.mineReady && this.unMe; i++) await sleep(250);
    if (!this.mineReady) {
      try { const s = await this.db.doc('scores/' + this.uid).get(); if (s.metadata.fromCache) return { posted: false, reason: 'offline' }; this.confirm(s.exists ? entry(s.id, s.data()) : null); }
      catch (e) { return { posted: false, reason: 'offline' }; }
    }
    if (this.mine && score <= this.mine.score) return { posted: false, reason: 'lower', best: this.mine.score, rank: this.rankOf(this.mine.score, this.uid) };
    const body = { name: cleanName(this.profile.driver), score, car: carName(car) ? car : null, at: typeof at === 'number' && at > 0 ? at : Date.now() };
    const ref = this.db.doc('scores/' + this.uid);
    try { await ref.set(body).catch(async e => { if (!e || e.code !== 'unavailable') throw e; await sleep(600 + Math.random() * 900); return ref.set(body); }); }
    catch (e) {
      const code = e && e.code;
      if (code === 'invalid_argument' || code === 'not_granted') { this.canWrite = false; this.changed(); return { posted: false, reason: 'readonly' }; }
      if (code === 'quota_exceeded') return { posted: false, reason: 'full' };
      return { posted: false, reason: 'error' };
    }
    this.mine = entry(this.uid, body); this.changed();
    return { posted: true, best: score, rank: this.rankOf(score, this.uid) };
  }
  // rank among the delivered top 50 (null = outside it)
  rankOf(score, id) {
    const others = this.rows.filter(r => r.id !== id), above = others.filter(r => r.score > score).length;
    return above < TOP && (others.length < TOP || score >= others[others.length - 1].score) ? above + 1 : null;
  }
  // this account's entry: from its own listener, or from the top list if that listener isn't delivering
  myEntry() { return this.mine || (this.uid && this.rows.find(r => r.id === this.uid)) || null; }
  myRank() { const m = this.myEntry(); return this.state === 'online' && m ? this.rankOf(m.score, this.uid) : null; }
  async remove(id) {
    if (!this.owner || !this.db) return;
    try { await this.db.doc('scores/' + id).delete(); } catch (e) { this.note = 'Could not remove that entry. Try again.'; this.changed(); }
  }

  // ---------- this device ----------
  deviceRows() {
    const all = users(), out = [];
    for (const id of Object.keys(all)) {
      const p = store('profile:' + id) || {}, best = cleanScore(p.best && p.best.highway);
      if (best) out.push({ id: 'local:' + id, name: cleanName(all[id].name), score: best, car: carName(p.bestCar), me: all[id].name === this.profile.driver });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  // ---------- panel ----------
  bind() {
    for (const b of document.querySelectorAll('[data-lb]')) b.addEventListener('click', () => { this.tab = b.dataset.lb; this.armed = null; this.render(); });
    $('lb-list').addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('button.rm'); if (!b) return;
      const id = b.dataset.id;
      if (this.armed !== id) { this.armed = id; this.render(); return; }   // second press confirms
      this.armed = null; this.remove(id);
    });
  }
  changed() { this.render(); if (this.onChange) this.onChange(); }
  status() {
    const s = this.state;
    if (this.tab === 'device') return s === 'offline' ? 'The online leaderboard isn’t available here (open the game on claude.ai while signed in). Showing drivers on this device.' : 'Best Neon Highway runs by drivers signed in on this device.';
    if (s === 'connecting') return this.slow ? 'Can’t reach the online leaderboard yet. It will appear here once connected.' : 'Connecting to the online leaderboard…';
    if (s === 'offline') return 'The online leaderboard isn’t available here. Open the game on claude.ai while signed in.';
    if (s === 'lost') return 'Lost connection to the online leaderboard. These are the last results received.';
    if (this.cached) return this.slow ? 'Showing saved results: they may be out of date.' : 'Loading the latest results…';
    return 'Top ' + TOP + ' Neon Highway runs · updates live';
  }
  render() {
    if (!$('lb-list')) return;
    for (const b of document.querySelectorAll('[data-lb]')) { const on = b.dataset.lb === this.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
    $('lb-status').textContent = this.note || this.status(); this.note = null;
    const device = this.tab === 'device', rows = device ? this.deviceRows() : (this.state === 'online' || this.state === 'lost' ? this.rows : []);
    const list = $('lb-list'), own = !device && this.owner && this.state === 'online';
    list.classList.toggle('own', own); $('p-board').classList.toggle('lb-own', own); list.replaceChildren();
    rows.forEach((r, i) => {
      const me = device ? r.me : r.id === this.uid, li = el('li', 'lb-row' + (me ? ' me' : '') + (i < 3 ? ' p' + (i + 1) : ''));
      li.append(el('span', 'rk', String(i + 1)), el('span', 'nm', r.name), el('span', 'car', r.car || '—'), el('b', 'sc', fmt(r.score)));
      if (own) { const b = el('button', 'rm', this.armed === r.id ? 'Remove?' : '✕'); b.type = 'button'; b.dataset.id = r.id; b.setAttribute('aria-label', 'Remove ' + r.name + ' from the leaderboard'); if (this.armed === r.id) b.classList.add('armed'); li.append(b); }
      list.append(li);
    });
    if (!rows.length) list.append(el('li', 'lb-empty', device ? 'No finished runs on this device yet.' : this.state === 'online' ? 'No runs yet. Finish a Neon Highway run to be first on the board.' : ''));
    // your entry
    const me = $('lb-me');
    if (device) me.textContent = '';
    else if (this.state !== 'online') me.textContent = '';
    else if (this.canWrite === false) me.textContent = 'You can view the leaderboard, but this account can’t post scores. Your runs are kept on this device.';
    else if (this.myEntry()) { const rk = this.myRank(); me.textContent = 'Your best: ' + fmt(this.myEntry().score) + (rk ? ' · #' + rk : ' · outside the top ' + TOP); }
    else me.textContent = 'Not on the board yet. Finish a Neon Highway run to post your score.';
    me.hidden = !me.textContent;
    $('lb-own').hidden = !own;
  }
  // short badge for the menu button
  badge() {
    if (this.state !== 'online') return '';
    const rk = this.myRank(); return rk ? '#' + rk : '';
  }
}

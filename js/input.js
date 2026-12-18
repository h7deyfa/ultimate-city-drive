// Keyboard + touch input. Continuous axes in `state`, one-shot actions via onAction callbacks.
const KEYS = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  Space: 'hand', ShiftLeft: 'boost', ShiftRight: 'boost', KeyN: 'boost'
};
const ACTIONS = { KeyC: 'camera', KeyR: 'reset', KeyH: 'lights', Escape: 'pause', KeyP: 'pause', KeyT: 'assist', KeyM: 'map', KeyE: 'interact', Enter: 'confirm' };

export class Input {
  constructor() {
    this.state = { up: 0, down: 0, left: 0, right: 0, hand: 0, boost: 0 };
    this.handlers = []; this.steer = 0; this.touch = false;
    addEventListener('keydown', e => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      const k = KEYS[e.code]; if (k) { this.state[k] = 1; e.preventDefault(); }
      const a = ACTIONS[e.code]; if (a && !e.repeat) { this.fire(a); if (a !== 'confirm') e.preventDefault(); }
    });
    addEventListener('keyup', e => { const k = KEYS[e.code]; if (k) this.state[k] = 0; });
    addEventListener('blur', () => { for (const k in this.state) this.state[k] = 0; this.fire('blur'); });
  }
  on(fn) { this.handlers.push(fn); }
  fire(a) { for (const h of this.handlers) h(a); }
  bindTouch(root) {
    for (const b of root.querySelectorAll('[data-k]')) {
      const k = b.dataset.k;
      const on = e => { e.preventDefault(); this.touch = true; this.state[k] = 1; b.classList.add('on'); try { b.setPointerCapture(e.pointerId); } catch (_) {} this.fire('touch'); };
      const off = () => { this.state[k] = 0; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
    }
    for (const b of root.querySelectorAll('[data-a]')) b.addEventListener('pointerdown', e => { e.preventDefault(); this.fire(b.dataset.a); });
  }
  // Smoothed driving inputs (keyboard steering eases in so it isn't twitchy).
  read(dt, sens = 1) {
    const s = this.state, target = (s.right - s.left);
    const rate = (target === 0 ? 7 : 4.5) * sens;
    this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
    return { throttle: s.up, brake: s.down, steer: this.steer, handbrake: !!s.hand, boost: !!s.boost };
  }
  clear() { for (const k in this.state) this.state[k] = 0; this.steer = 0; }
}

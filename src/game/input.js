// Input: keyboard + mouse (pointer lock) + standard gamepad + on-screen touch controls, folded into one per-frame
// action state. The demo autopilot writes into `input.virtual`, which is merged the same way, so gameplay never knows
// who is playing. Owner: gameplay (P).
//
//   const input = new Input(canvas)
//   input.update(rawDt)      — once per frame BEFORE gameplay reads it (latches edges, polls the gamepad)
//   input.move               — Vector2, x = right, y = forward (camera-relative), |move| ≤ 1
//   input.look               — Vector2 radians this frame (x = turn right, y = look down)
//   input.zoom               — wheel steps this frame (+ = out)
//   input.b.<action>         — { down, pressed, released, held (s), pressT (real s) }
//      actions: light, heavy, block, dodge, sprint, lock, special, draw, pause, start, restart
//   input.endFrame()         — clears per-frame deltas (call after gameplay + camera read them)
//   input.requestLock() / input.locked / input.idle (real s since the last human input)
//   input.virtual.press(a) / .hold(a, on) / .setMove(x, y) / .setLook(dx, dy) / .clear()
//   input.touch.enabled / .hold(a, on) / .setMove(x, y) / .look(dx, dy) / .n / .clear()   — written by ui/touch.js;
//      human input like keys and pad. While enabled there is no pointer lock (touch has no cursor to capture).
//
// Defaults (CONTRACTS): WASD move · mouse look · LMB light (hold = assist / charge) · RMB block (press just before
// impact = parry) · Space dodge · Shift sprint · Q/Tab/MMB lock-on · E sword-qi · F draw/sheathe · Esc/P pause.
// Extras: C heavy, Enter start, R restart.
// Touch (ui/touch.js): left thumb-stick (past the rim = sprint) · right-side drag look · 斩 light (hold = assist / charge) ·
// 格 block (tap at impact = parry) · 闪 dodge · 气 sword-qi · 锁 lock-on · 剑 draw/sheathe · ‖ pause.
import * as THREE from 'three';

export const ACTIONS = ['light', 'heavy', 'block', 'dodge', 'sprint', 'lock', 'special', 'draw', 'pause', 'start', 'restart'];

const KEYMAP = {
  Space: 'dodge', ShiftLeft: 'sprint', ShiftRight: 'sprint', KeyQ: 'lock', Tab: 'lock', KeyE: 'special',
  KeyF: 'draw', Escape: 'pause', KeyP: 'pause', Enter: 'start', NumpadEnter: 'start', KeyR: 'restart', KeyC: 'heavy',
  KeyJ: 'light', KeyK: 'block', KeyL: 'dodge',
};
const MOVE_KEYS = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const MOUSE_MAP = ['light', 'lock', 'block']; // button 0, 1 (middle), 2
// standard gamepad mapping
const PAD_MAP = Object.entries({ dodge: [0], draw: [1], light: [2], heavy: [3, 7], lock: [4, 11], block: [5], special: [6], pause: [9], sprint: [10] });

const TOUCH_LOOK_RATE = 28;   // 1/s: a touch drag reaches the camera over a few frames (smooths 60 Hz touch sampling)

function makeButton() { return { down: false, pressed: false, released: false, held: 0, pressT: -1, _p: 0, _r: 0, _raw: false, _sources: new Set(), _pad: false, _padBlocked: false, _vd: false, _vp: 0, _td: false }; }

export class Input {
  constructor(canvas, { sensitivity = 0.0022, pointerLock = true } = {}) {
    this.canvas = canvas;
    this.pointerLock = pointerLock;
    this.move = new THREE.Vector2();
    this.look = new THREE.Vector2();
    this.zoom = 0;
    this.b = {};
    for (const a of ACTIONS) this.b[a] = makeButton();
    this.sens = sensitivity;
    this.padLookSpeed = 3.2;          // rad/s at full stick
    this.locked = false;
    this.real = 0;                    // real clock (s)
    this.lastHuman = 0;               // real time of the last human input (any)
    this.lastLookT = -99;             // real time of the last camera-look input
    this.anyPressed = false;          // any human key/button this frame (title "press any key")
    this._keys = new Set();
    this._mouseLook = new THREE.Vector2();
    this._wheel = 0;
    this._padMove = new THREE.Vector2();
    this._padLook = new THREE.Vector2();
    this._padMoveBlocked = this._padLookBlocked = false;
    this._any = 0;
    this.virtual = this._makeVirtual();
    this.touch = this._makeTouch();
    this._bind();
  }

  get idle() { return this.real - this.lastHuman; }
  get lookIdle() { return this.real - this.lastLookT; }

  _makeVirtual() {
    const self = this;
    return {
      active: false, move: new THREE.Vector2(), look: new THREE.Vector2(),
      press(a) { const b = self.b[a]; if (b) b._vp++; },
      hold(a, on) { const b = self.b[a]; if (!b) return; if (on && !b._vd) b._vp++; if (!on && b._vd) b._r++; b._vd = !!on; },
      setMove(x, y) { this.move.set(x, y); if (this.move.lengthSq() > 1) this.move.normalize(); },
      setLook(dx, dy) { this.look.set(dx, dy); },
      clear() { this.move.set(0, 0); this.look.set(0, 0); for (const a of ACTIONS) { if (self.b[a]._vd) self.b[a]._r++; self.b[a]._vd = false; } },
    };
  }

  // on-screen controls: a human source (edges count as key presses, look counts as mouse look)
  _makeTouch() {
    const self = this;
    return {
      enabled: false, n: 0, move: new THREE.Vector2(), _look: new THREE.Vector2(),
      hold(a, on) {
        const b = self.b[a]; if (!b) return;
        if (on && !b._td) { b._p++; self._any++; }
        if (!on && b._td) b._r++;
        b._td = !!on; self._human();
      },
      setMove(x, y) { this.move.set(x, y); if (this.move.lengthSq() > 1) this.move.normalize(); self._human(); },
      look(dx, dy) { this._look.x += dx; this._look.y += dy; self.lastLookT = self.real; self._human(); },
      clear() { this.move.set(0, 0); this._look.set(0, 0); for (const a of ACTIONS) { if (self.b[a]._td) self.b[a]._r++; self.b[a]._td = false; } },
    };
  }

  _human() { this.lastHuman = this.real; }

  _bind() {
    if (typeof window === 'undefined') return;
    const c = this.canvas;
    const onKey = (e, down) => {
      if (e.repeat && down) { if (e.code === 'Tab') e.preventDefault(); return; }
      const a = KEYMAP[e.code];
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (down) { this._keys.add(e.code); this._any++; } else this._keys.delete(e.code);
      if (a) this._edge(a, down, e.code);
      this._human();
    };
    this._onKeyDown = (e) => onKey(e, true);
    this._onKeyUp = (e) => onKey(e, false);
    this._onMouseDown = (e) => {
      const a = MOUSE_MAP[e.button];
      this._any++;
      if (a) this._edge(a, true, `mouse${e.button}`);
      this._human();
      c?.focus?.();
    };
    this._onMouseUp = (e) => { const a = MOUSE_MAP[e.button]; if (a) this._edge(a, false, `mouse${e.button}`); };
    this._onMouseMove = (e) => {
      if (!this.locked) return;
      this._mouseLook.x += e.movementX * this.sens;
      this._mouseLook.y += e.movementY * this.sens;
      if (e.movementX || e.movementY) { this.lastLookT = this.real; this._human(); }
    };
    this._onWheel = (e) => { e.preventDefault(); this._wheel += Math.sign(e.deltaY); this.lastLookT = this.real; this._human(); };
    this._onBlur = () => this.clear();
    this._onLock = () => { this.locked = document.pointerLockElement === c; if (!this.locked) this.onUnlock?.(); };
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    (c ?? window).addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('mousemove', this._onMouseMove);
    (c ?? window).addEventListener('wheel', this._onWheel, { passive: false });
    c?.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('pointerlockchange', this._onLock);
  }

  _edge(a, down, source = a) {
    const b = this.b[a];
    if (!b) return;
    if (down) {
      if (!b._sources.has(source)) b._p++;
      b._sources.add(source);
    } else {
      if (b._sources.delete(source) && !b._sources.size) b._r++;
    }
    b._raw = b._sources.size > 0;
  }

  /** Release everything (window blur, pause) so no key sticks. */
  clear() {
    this._keys.clear();
    this.touch.clear();
    this.virtual.clear();
    for (const a of ACTIONS) {
      const b = this.b[a], released = b.down;
      b._padBlocked ||= b._pad;
      b._sources.clear();
      b.down = b.pressed = b._raw = b._pad = b._vd = b._td = false;
      b.held = b._p = b._vp = 0; b.pressT = -1;
      b.released = released; b._r = released ? 1 : 0;
    }
    this.move.set(0, 0); this.look.set(0, 0); this._mouseLook.set(0, 0);
    this._padMoveBlocked ||= this._padMove.lengthSq() > 0;
    this._padLookBlocked ||= this._padLook.lengthSq() > 0;
    this._padMove.set(0, 0); this._padLook.set(0, 0);
    this.zoom = this._wheel = this._any = 0; this.anyPressed = false;
  }

  requestLock() {
    if (!this.pointerLock) return;
    const c = this.canvas;
    if (!c?.requestPointerLock || this.locked || this.touch.enabled) return;
    try {
      const p = c.requestPointerLock({ unadjustedMovement: true });
      if (p?.catch) p.catch(() => { try { c.requestPointerLock()?.catch?.(() => {}); } catch { /* unsupported */ } });
    } catch { /* headless / unsupported */ }
  }
  exitLock() { if (this.locked) document.exitPointerLock?.(); }

  _pollPad(rawDt) {
    this._padMove.set(0, 0); this._padLook.set(0, 0);
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null;
    let pad = null;
    if (pads) for (const p of pads) if (p && p.connected && p.mapping === 'standard') { pad = p; break; }
    const dz = (v) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
    let lx = dz(pad?.axes[0] ?? 0), ly = dz(pad?.axes[1] ?? 0), rx = dz(pad?.axes[2] ?? 0), ry = dz(pad?.axes[3] ?? 0);
    // Unlike key events, polling still sees controls held through pause/blur. Require a release before re-arming.
    if (this._padMoveBlocked) { this._padMoveBlocked = !!(lx || ly); lx = ly = 0; }
    if (this._padLookBlocked) { this._padLookBlocked = !!(rx || ry); rx = ry = 0; }
    this._padMove.set(lx, -ly);
    if (rx || ry) {
      // response curve: fine aim near the centre, fast turns at full deflection
      this._padLook.set(Math.sign(rx) * rx * rx, Math.sign(ry) * ry * ry).multiplyScalar(this.padLookSpeed * rawDt);
      this.lastLookT = this.real;
    }
    let active = !!(lx || ly || rx || ry);
    for (const [a, buttons] of PAD_MAP) {
      let down = false;
      for (const i of buttons) {
        const btn = pad?.buttons[i];
        if (btn && (btn.pressed || btn.value > 0.5)) { down = true; break; }
      }
      const b = this.b[a];
      if (b._padBlocked) { b._padBlocked = down; down = false; }
      if (down && !b._pad) { b._p++; this._any++; }
      if (!down && b._pad) b._r++;
      b._pad = down;
      active ||= down;
    }
    if (active) this._human();
  }

  update(rawDt) {
    this.real += rawDt;
    this._pollPad(rawDt);
    // movement: keys + pad + touch + virtual, clamped to the unit disc
    const T = this.touch;
    let mx = 0, my = 0;
    for (const k of this._keys) { const m = MOVE_KEYS[k]; if (m) { mx += m[0]; my += m[1]; } }
    mx += this._padMove.x + T.move.x; my += this._padMove.y + T.move.y;
    if (this.virtual.active) { mx += this.virtual.move.x; my += this.virtual.move.y; }
    this.move.set(mx, my);
    if (this.move.lengthSq() > 1) this.move.normalize();
    this.look.copy(this._mouseLook).add(this._padLook);
    if (T._look.x || T._look.y) {
      const k = 1 - Math.exp(-TOUCH_LOOK_RATE * rawDt);
      this.look.x += T._look.x * k; this.look.y += T._look.y * k;
      T._look.multiplyScalar(1 - k);
      if (T._look.lengthSq() < 1e-10) T._look.set(0, 0);
    }
    if (T.n > 0) this._human();          // a thumb resting on the stick or a held button is still playing
    if (this.virtual.active) this.look.add(this.virtual.look);
    this._mouseLook.set(0, 0);
    this.zoom = this._wheel; this._wheel = 0;
    this.anyPressed = this._any > 0; this._any = 0;
    for (const a of ACTIONS) {
      const b = this.b[a];
      const presses = b._p + b._vp;
      const nowDown = b._raw || b._pad || b._vd || b._td;
      b.pressed = presses > 0;
      b.released = !nowDown && (b._r > 0 || b.down);
      b.down = nowDown;
      if (b.pressed) { b.pressT = this.real; b.held = 0; }
      else if (b.down) b.held += rawDt;
      if (!b.down && !b.pressed) b.held = 0;
      b._p = 0; b._r = 0; b._vp = 0;
    }
  }

  endFrame() { this.look.set(0, 0); this.zoom = 0; }

  dispose() {
    if (typeof window === 'undefined') return;
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    (this.canvas ?? window).removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    (this.canvas ?? window).removeEventListener('wheel', this._onWheel);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('pointerlockchange', this._onLock);
  }
}

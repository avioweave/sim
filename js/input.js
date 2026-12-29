// Keyboard, gamepad and on-screen touch sticks -> one input state per frame.
// With AvioWeave Controls loaded (web/js/controls-bridge.js, `this.bridge`), keys, game controllers and USB flight
// hardware come from the player's Controls profile instead; touch sticks and the pointer/wheel camera stay here.
import { WheelClassifier } from './wheel.js';

export class Input {
  constructor(el) {
    this.keys = new Set();
    this.touch = { lx: 0, ly: 0, rx: 0, ry: 0, active: false };
    this.edges = new Set();
    this.scripted = null;   // tours override input
    this.bridge = null;     // ControlsBridge once AvioWeave Controls has loaded
    this.context = () => ({ vehicle: null, mode: null, dt: 1 / 60 });   // main.js tells the bridge what is driven
    addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      // a key an AvioWeave Controls action now stands for arrives through that action instead (so rebinding moves it)
      if (!this.keys.has(e.code) && !this.bridge?.owns(e.code)) this.edges.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F6', 'F7'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    // Pointer and wheel on the canvas. Every drag is accumulated twice over: as an orbit drag (dx/dy) and, in the
    // free view, sorted into pan (pdx/pdy: plain left-button or one-finger drag grabs the ground) or orbit (right
    // button, Ctrl/Option/Shift/Cmd held, or two fingers on a touch screen). Chase cameras orbit on any drag
    // (main.js adds pdx/pdy back in), so the vehicles behave as before.
    this.orbit = { dx: 0, dy: 0, pdx: 0, pdy: 0, px: 0, py: 0, zoom: 0, zx: 0, zy: 0, wx: 0, wy: 0, wz: 0 };
    this.scrollMode = 'auto';            // Settings: 'auto' | 'pan' | 'zoom' (what a two-finger swipe / wheel does)
    this.wheel = new WheelClassifier();
    const ptrs = new Map();              // pointerId -> {x, y, button, type}
    let pinchD = 0;
    const spread = () => { const t = [...ptrs.values()].filter((p) => p.type === 'touch'); return t.length >= 2 ? Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y) : 0; };
    el.addEventListener('contextmenu', (e) => e.preventDefault());   // right-drag / Ctrl-click orbits instead
    el.addEventListener('pointerdown', (e) => {
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, type: e.pointerType });
      pinchD = spread();
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      const ddx = e.clientX - p.x, ddy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      const touches = [...ptrs.values()].filter((q) => q.type === 'touch').length;
      if (touches >= 2) {                // two fingers: move together = orbit / tilt, spread = zoom
        this.orbit.dx += ddx / touches; this.orbit.dy += ddy / touches;
        const d = spread();
        if (pinchD > 0 && d > 0) { this.orbit.zoom += Math.log(pinchD / d); this.orbit.zx = e.clientX; this.orbit.zy = e.clientY; }
        pinchD = d;
        return;
      }
      const orbit = p.button === 2 || p.button === 1 || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
      if (orbit) { this.orbit.dx += ddx; this.orbit.dy += ddy; }
      else { this.orbit.pdx += ddx; this.orbit.pdy += ddy; this.orbit.px = e.clientX; this.orbit.py = e.clientY; }
    });
    const up = (e) => { ptrs.delete(e.pointerId); pinchD = spread(); };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = this.wheel.handle(e, performance.now(), this.scrollMode);
      this.lastWheel = r.kind;
      this.orbit.zoom += r.zoom;
      this.orbit.wx += r.panX; this.orbit.wy += r.panY; this.orbit.wz += r.zoomIfNoPan || 0;
      this.orbit.zx = e.clientX; this.orbit.zy = e.clientY;
    }, { passive: false });
  }

  bindStick(el, which) {
    const knob = el.querySelector('.knob');
    let id = null, cx = 0, cy = 0;
    const R = 50;
    const set = (x, y) => {
      const L = Math.hypot(x, y);
      if (L > R) { x *= R / L; y *= R / L; }
      knob.style.transform = `translate(${x}px, ${y}px)`;
      this.touch[which + 'x'] = x / R;
      this.touch[which + 'y'] = y / R;
    };
    el.addEventListener('pointerdown', (e) => {
      id = e.pointerId; el.setPointerCapture(id);
      const r = el.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2;
      set(e.clientX - cx, e.clientY - cy); this.touch.active = true; e.stopPropagation();
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e.clientX - cx, e.clientY - cy); });
    const end = (e) => { if (e.pointerId === id) { id = null; set(0, 0); } };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  pressed(code) {
    if (this.edges.has(code)) { this.edges.delete(code); return true; }
    return false;
  }

  state() {
    if (this.scripted) return this.scripted;
    if (this.bridge) return this.controlsState();
    const k = (c) => this.keys.has(c);
    let fwd = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
    let side = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    let yaw = (k('KeyE') ? 1 : 0) - (k('KeyQ') ? 1 : 0);
    let thr = (k('ShiftLeft') || k('ShiftRight') || k('KeyR') ? 1 : 0) - (k('ControlLeft') || k('ControlRight') || k('KeyF') ? 1 : 0);
    // free view zoom keys: R/F or +/- (Shift and Ctrl stay out of it: Shift-drag orbits, Ctrl is the pinch flag)
    let zoomKey = (k('KeyR') || k('Equal') || k('NumpadAdd') ? 1 : 0) - (k('KeyF') || k('Minus') || k('NumpadSubtract') ? 1 : 0);
    const brake = k('Space');
    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
      side += dz(p.axes[0] || 0);
      fwd += -dz(p.axes[1] || 0);
      this.orbit.dx += dz(p.axes[2] || 0) * 8;
      this.orbit.dy += dz(p.axes[3] || 0) * 8;
      const rt = p.buttons[7]?.value || 0, lt = p.buttons[6]?.value || 0;
      if (rt || lt) { fwd += rt - lt; thr += rt - lt; zoomKey += rt - lt; }
      if (p.buttons[0]?.pressed) this.edges.add('Space');
      break;
    }
    // touch sticks: left = drive/steer (or pitch/roll), right = throttle (y) + yaw (x)
    if (this.touch.active) {
      side += this.touch.lx;
      fwd += -this.touch.ly;
      yaw += this.touch.rx;
      thr += -this.touch.ry;
      zoomKey += -this.touch.ry;
    }
    fwd = Math.max(-1, Math.min(1, fwd));
    side = Math.max(-1, Math.min(1, side));
    return {
      throttle: fwd,            // car / train / canoe: forward-back
      steer: side,
      pitch: -fwd,              // plane: W / up pushes the nose down, S / down pulls up
      roll: side,
      yaw: Math.max(-1, Math.min(1, yaw)),
      throttleDelta: Math.max(-1, Math.min(1, thr)),
      brake,
      reverse: this.keys.has('KeyX'),
      zoomKey: Math.max(-1, Math.min(1, zoomKey)),   // free view: + zooms in
    };
  }

  /** The input state from AvioWeave Controls (one device poll per call: call once per step). */
  controlsState() {
    const ctx = this.context();
    this.bridge.setVehicle(ctx.vehicle?.kind || null, ctx.mode);
    const { inp, keys, look, zoomSteps } = this.bridge.step(ctx.vehicle, ctx.dt);
    for (const code of keys) this.edges.add(code);
    this.orbit.dx += look.x * 8;              // right stick / look keys orbit the chase camera, as the gamepad did
    this.orbit.dy -= look.y * 8;
    if (zoomSteps) this.orbit.zoom -= zoomSteps * 1.5 * ctx.dt;   // camera.zoom +1 = closer
    if (this.touch.active) {                  // touch sticks still work alongside
      inp.steer = Math.max(-1, Math.min(1, inp.steer + this.touch.lx));
      inp.roll = Math.max(-1, Math.min(1, inp.roll + this.touch.lx));
      const fwd = -this.touch.ly;
      inp.throttle = Math.max(-1, Math.min(1, inp.throttle + fwd));
      inp.pitch = Math.max(-1, Math.min(1, inp.pitch - fwd));
      inp.yaw = Math.max(-1, Math.min(1, inp.yaw + this.touch.rx));
      inp.throttleDelta = Math.max(-1, Math.min(1, inp.throttleDelta - this.touch.ry));
      inp.zoomKey = Math.max(-1, Math.min(1, inp.zoomKey - this.touch.ry));
    }
    return inp;
  }
}

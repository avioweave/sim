// DeviceHub: every connected input device (keyboard, mouse, game controllers, the AvioWeave device libraries,
// unknown HID joysticks) as one list of devices with named controls and a frame of current values.
import { applyCalibration } from '../curves.js';

const pad4 = (n) => (n == null ? '0000' : Number(n).toString(16).padStart(4, '0'));

/**
 * A device record, made by an adapter:
 *   { class, family, name, vendorId, productId, serial, source, controls: [{ id, kind, range, label }],
 *     read() -> frame of raw normalized values, handle (the library's own device object) }
 * The hub adds id, instance and pending encoder clicks.
 */
export class DeviceHub extends EventTarget {
  constructor({ store = null, adapters = [] } = {}) {
    super();
    this.store = store;
    this.adapters = new Map(adapters.map((a) => [a.family, a]));
    this.devices = new Map();
    this._captures = [];
    this.log = [];
  }

  /** Start every adapter: listeners, and reopening devices this site may already use (no choosers). */
  async start() {
    for (const a of this.adapters.values()) {
      try { await a.start?.(this); } catch (e) { this.note(`${a.label}: could not start (${e.message})`); }
    }
  }

  stop() { for (const a of this.adapters.values()) a.stop?.(); }

  /** Show a family's chooser (call from a click). Resolves with the new device records (may be empty). */
  async connect(family, opts) {
    const a = this.adapters.get(family);
    if (!a?.connect) throw new Error(`no adapter "${family}"`);
    const before = new Set(this.devices.keys());
    await a.connect(this, opts);
    return [...this.devices.values()].filter((d) => !before.has(d.id));
  }

  note(message) {
    this.log.push({ time: Date.now(), message });
    if (this.log.length > 200) this.log.shift();
    this.dispatchEvent(new CustomEvent('log', { detail: { message } }));
  }

  /** Adapters call this for each device that opens. Returns the record (with id). */
  add(rec) {
    for (const d of this.devices.values()) if (d.handle && d.handle === rec.handle) return d;
    const base = `${rec.class}/${pad4(rec.vendorId)}:${pad4(rec.productId)}`;
    let instance = rec.serial ? null : 1;
    if (!rec.serial) {
      const used = new Set([...this.devices.values()].filter((d) => d.id.startsWith(base + '/')).map((d) => d.instance));
      while (used.has(instance)) instance++;
    }
    const id = rec.fixedId || `${base}/${rec.serial ? String(rec.serial).replace(/[^A-Za-z0-9_.-]/g, '') : instance}`;
    const d = Object.assign(rec, { id, instance, pending: {}, taps: new Set() });
    this.devices.set(id, d);
    this.store?.rememberDevice?.(d);
    this.note(`${d.name} connected (${d.class}${d.source ? ', ' + d.source : ''})`);
    this.dispatchEvent(new CustomEvent('connect', { detail: { device: d } }));
    return d;
  }

  remove(recOrHandle) {
    for (const [id, d] of this.devices) {
      if (d === recOrHandle || d.handle === recOrHandle || id === recOrHandle) {
        this.devices.delete(id);
        this.note(`${d.name} disconnected`);
        this.dispatchEvent(new CustomEvent('disconnect', { detail: { device: d } }));
        return d;
      }
    }
    return null;
  }

  /** Encoder clicks and other one-shot counts: kept until the next frames() call. */
  bump(rec, control, delta = 1) {
    rec.pending[control] = (rec.pending[control] || 0) + delta;
    this.dispatchEvent(new CustomEvent('input', { detail: { device: rec, control } }));
  }

  /** A button pressed and released between two polls still counts as pressed for one poll. */
  tap(rec, control) {
    rec.taps?.add(control);
    this.dispatchEvent(new CustomEvent('input', { detail: { device: rec, control } }));
  }

  list() { return [...this.devices.values()]; }
  get(id) { return this.devices.get(id) || null; }

  /** Raw frame of one device (normalized, before the user's calibration). */
  rawFrame(d) {
    const f = { ...(d.read?.() || {}) };
    for (const [c, n] of Object.entries(d.pending)) f[c] = (f[c] || 0) + n;
    for (const c of d.taps || []) if (!(f[c] >= 0.5)) f[c] = 1;
    return f;
  }

  /**
   * Frames for the engine: each device's raw frame with the user's calibration applied to its axes, plus $ranges
   * and $tuned. Clears pending encoder clicks and settles waiting captures. Returns [{ device, frame, raw }].
   */
  frames() {
    const out = [];
    for (const d of this.devices.values()) {
      const raw = this.rawFrame(d);
      d.pending = {};
      d.taps?.clear();
      const cal = this.store?.calibrationOf?.(d.id) || {};
      const frame = { ...raw };
      const $ranges = {};
      const $tuned = new Set();
      for (const c of d.controls || []) {
        if (c.kind !== 'axis') continue;
        $ranges[c.id] = c.range || 'centered';
        const k = cal[c.id];
        if (k) {
          frame[c.id] = applyCalibration(raw[c.id] ?? 0, k, c.range || 'centered');
          if (k.deadzone || k.curve) $tuned.add(c.id);
        }
      }
      frame.$ranges = $ranges;
      frame.$tuned = $tuned;
      out.push({ device: d, frame, raw });
    }
    if (this._captures.length) this._checkCaptures(out);
    return out;
  }

  /**
   * "Press a button or move an axis": resolves with { device, control, kind, direction, value } for the first
   * clear change from now on, or null on timeout/cancel. Axes must move past `axisThreshold` from where they rest.
   * Options: { timeout (ms, default 10000), kinds: ['button','axis',...], devices: [ids], axisThreshold (0.5) }.
   * Returns a promise with .cancel().
   */
  capture({ timeout = 10000, kinds = null, devices = null, axisThreshold = 0.5 } = {}) {
    let done;
    const p = new Promise((resolve) => { done = resolve; });
    const c = { kinds, devices, axisThreshold, base: new Map(), resolve: (v) => { clearTimeout(c.timer); this._captures = this._captures.filter((x) => x !== c); done(v); } };
    for (const d of this.devices.values()) c.base.set(d.id, this.rawFrame(d));
    c.timer = timeout ? setTimeout(() => c.resolve(null), timeout) : null;
    this._captures.push(c);
    p.cancel = () => c.resolve(null);
    return p;
  }

  _checkCaptures(frames) {
    for (const c of [...this._captures]) {
      for (const { device: d, raw } of frames) {
        if (c.devices && !c.devices.includes(d.id)) continue;
        if (!c.base.has(d.id)) { c.base.set(d.id, raw); continue; }
        const base = c.base.get(d.id);
        const hit = this._changed(d, base, raw, c);
        if (hit) { c.resolve({ device: d, ...hit }); break; }
      }
    }
  }

  _changed(d, base, raw, c) {
    const want = (k) => !c.kinds || c.kinds.includes(k);
    for (const ctl of d.controls || []) {
      const v = raw[ctl.id], b = base[ctl.id];
      const kind = ctl.kind;
      if ((kind === 'key' || kind === 'button' || kind === 'wheel') && want('button') && v >= 0.5 && !(b >= 0.5)) return { control: ctl.id, kind: 'button', value: v };
      if (kind === 'axis' && want('axis') && typeof v === 'number' && typeof b === 'number' && Math.abs(v - b) >= c.axisThreshold) {
        return { control: ctl.id, kind: 'axis', direction: Math.sign(v - b), value: v, from: b, range: ctl.range || 'centered' };
      }
      if (kind === 'hat' && want('hat') && v && v !== 'center' && v !== b) return { control: ctl.id, kind: 'hat', value: v };
      if (kind === 'switch' && want('switch') && b !== undefined && v !== b) return { control: ctl.id, kind: 'switch', value: v };
      if (kind === 'select' && want('select') && b !== undefined && v !== b && v != null) return { control: ctl.id, kind: 'select', value: v };
      if (kind === 'encoder' && want('encoder') && v) return { control: ctl.id, kind: 'encoder', direction: Math.sign(v), value: v };
    }
    return null;
  }

  /** Feedback outputs (gear lights, annunciators, panel displays): every adapter takes what it understands. */
  applyOutputs(outputs) {
    for (const d of this.devices.values()) {
      const a = this.adapters.get(d.family);
      try { a?.output?.(d, outputs); } catch (e) { this.note(`${d.name}: output failed (${e.message})`); }
    }
  }
}

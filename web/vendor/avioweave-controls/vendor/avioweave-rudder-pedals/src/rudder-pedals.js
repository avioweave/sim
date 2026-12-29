// rudder-pedals.js - finds the pedals and keeps one PedalDevice per set plugged in.
//
//   const finder = new RudderPedals();
//   button.onclick = async () => {                     // browsers only show the chooser after a click
//     const pedals = await finder.connect();
//     pedals.addEventListener('change', (e) => console.log(e.detail.rudder, e.detail.leftBrake, e.detail.rightBrake));
//   };
//   finder.reconnect();                                // next visit: reopens pedals the site may already use
//   finder.useGamepad();                               // fallback without WebHID: the Gamepad API
//
// Events: 'connect' { device }, 'disconnect' { device }, 'error' { message },
//         'wrongdevice' { hidDevice, name, vendorId, productId, message, remembered }   (see "Only the pedals")
// Unplug and plug back in: the browser fires its own connect event for pedals the site was allowed to use, and
// they are reopened with no click (calibration options from the constructor apply again).
//
// Only the pedals. A browser remembers device permissions per web site, not per page: every AvioWeave demo lives on
// the same site, so a yoke or throttle allowed on another demo comes back from getDevices() and the browser's
// 'connect' event here too. This library opens only devices that are the pedals (USB 06A3:0763). Anything else is
// never opened or decoded: remembered ones are skipped (a 'wrongdevice' event with remembered: true), and one
// picked in the chooser (only possible with otherPedals: true) rejects connect() with a WrongDeviceError whose
// message says what it is and asks to Forget it and pick the pedals.

import { PedalDevice } from './pedal-device.js';
import { PEDALS_FILTERS, OTHER_PEDALS_FILTERS, isPedals, layoutProblems } from './descriptor.js';
import { rawFromGamepad, isPedalsGamepad, gamepadKey, gamepadAxisIndex } from './gamepad.js';
import { VERSION } from './index.js';      // used only inside the constructor, so the import cycle is harmless

export class RudderPedals extends EventTarget {
  /**
   * @param {object} o { calibration, axes (applied to every set that connects), otherPedals (true: the chooser
   *   also lists other joysticks, and one is accepted only if its report layout is exactly the pedals'; default
   *   false = only USB 06A3:0763 is listed and accepted), hid (default navigator.hid; tests pass a mock), gamepads (anything with getGamepads(); default navigator),
   *   gamepadMatch (function picking Gamepad API controllers; default: the pedals' ids or "rudder pedals"),
   *   keepReports (recent reports kept per set, 20) }
   */
  constructor(o = {}) {
    super();
    this.hid = o.hid !== undefined ? o.hid : (globalThis.navigator?.hid || null);
    this.gamepads = o.gamepads !== undefined ? o.gamepads : (globalThis.navigator?.getGamepads ? globalThis.navigator : null);
    this.otherPedals = !!o.otherPedals;
    this.filters = this.otherPedals ? [...PEDALS_FILTERS, ...OTHER_PEDALS_FILTERS] : [...PEDALS_FILTERS];
    this.gamepadMatch = o.gamepadMatch || isPedalsGamepad;
    this.options = { calibration: o.calibration, axes: o.axes, keepReports: o.keepReports, library: `AvioWeave Rudder Pedals ${VERSION}` };
    this.devices = [];
    this.opening = new Set();
    this._pads = new Map();
    if (this.hid) {
      this.hid.addEventListener('connect', (e) => {
        if (!this.accepts(e.device)) { this._wrong(e.device, true); return; }
        this._open(e.device).catch((err) => this._error(err.message));
      });
      this.hid.addEventListener('disconnect', (e) => { this.devices.find((d) => d.hidDevice === e.device)?.close(); });
    }
  }

  /** What this browser can do: { hid, gamepad, secure } (WebHID needs Chrome or Edge, over https or localhost). */
  static support() {
    return { hid: !!globalThis.navigator?.hid, gamepad: !!globalThis.navigator?.getGamepads, secure: globalThis.isSecureContext !== false };
  }

  /**
   * Is this WebHID device one this finder opens? The pedals (06A3:0763) always; with otherPedals, also a device
   * whose description is exactly the pedals' layout (7-bit X, 7-bit Y, 9-bit Rz in a 3-byte report).
   */
  accepts(hidDevice) {
    if (isPedals(hidDevice)) return true;
    return this.otherPedals && layoutProblems(hidDevice?.collections).length === 0;
  }

  /** The plain message for a device that is not the pedals. */
  static wrongDeviceMessage(hidDevice) {
    return `This is ${hidDevice?.productName ? `"${hidDevice.productName}"` : 'another device'}, not the rudder pedals. Click Forget and pick the pedals.`;
  }

  _wrong(hidDevice, remembered) {
    const hex = (n) => (n ?? 0).toString(16).padStart(4, '0');
    const detail = {
      hidDevice, remembered, name: hidDevice?.productName || '', vendorId: hidDevice?.vendorId, productId: hidDevice?.productId,
      id: `${hex(hidDevice?.vendorId)}:${hex(hidDevice?.productId)}`, message: RudderPedals.wrongDeviceMessage(hidDevice),
      forget: async () => { try { if (hidDevice?.opened) await hidDevice.close(); await hidDevice?.forget?.(); } catch { /* older browsers */ } },
    };
    this._emit('wrongdevice', detail);
    return detail;
  }

  _emit(type, detail) { const e = new Event(type); e.detail = detail; this.dispatchEvent(e); }
  _error(message) { this._emit('error', { message }); }
  _freeNumber() { let n = 1; while (this.devices.some((d) => d.number === n)) n++; return n; }
  _add(d) {
    d.addEventListener('disconnect', () => { this.devices = this.devices.filter((x) => x !== d); this._emit('disconnect', { device: d }); });
    this.devices.push(d);
    this._emit('connect', { device: d });
    return d;
  }

  /** Shows the browser's chooser (call it from a click). Resolves with the PedalDevice. */
  async connect() {
    if (!this.hid) throw new Error('This browser has no WebHID. Use Chrome or Edge on a computer, or useGamepad().');
    const picked = await this.hid.requestDevice({ filters: this.filters });
    if (!picked.length) throw new DOMException('No pedals were picked.', 'NotFoundError');
    const wrong = picked.filter((d) => !this.accepts(d));
    const right = picked.filter((d) => this.accepts(d));
    if (!right.length) {
      const w = this._wrong(wrong[0], false);
      const err = new Error(w.message); err.name = 'WrongDeviceError'; err.detail = w;
      throw err;
    }
    for (const d of wrong) this._wrong(d, false);
    picked.length = 0; picked.push(...right);
    const fresh = picked.filter((d) => !this.devices.some((x) => x.hidDevice === d));
    if (!fresh.length) return this.devices.find((x) => picked.includes(x.hidDevice));
    let first = null;
    for (const d of fresh) { const opened = await this._open(d); first = first || opened; }
    return first;
  }

  /**
   * Reopens every set of pedals the site is already allowed to use (no chooser, no click needed). Other remembered
   * devices (a yoke allowed on another AvioWeave demo, say) are skipped: never opened, one 'wrongdevice' event
   * each with remembered: true.
   */
  async reconnect() {
    if (!this.hid) return [];
    const out = [];
    for (const d of await this.hid.getDevices()) {
      if (!this.accepts(d)) { this._wrong(d, true); continue; }
      out.push(await this._open(d).catch((e) => { this._error(e.message); return null; }));
    }
    return out.filter(Boolean);
  }

  async _open(hidDevice) {
    if (!this.accepts(hidDevice)) throw new Error(RudderPedals.wrongDeviceMessage(hidDevice));
    const known = this.devices.find((d) => d.hidDevice === hidDevice);
    if (known || this.opening.has(hidDevice)) return known;
    this.opening.add(hidDevice);
    try {
      const number = this._freeNumber();
      const d = new PedalDevice({ ...this.options, hidDevice, number, id: `pedals ${number}` });
      await d.open();
      return this._add(d);
    } finally { this.opening.delete(hidDevice); }
  }

  /**
   * Fallback: watch the Gamepad API (no chooser, no description). The pedals show up as a 'connect' event after a
   * pedal first moves. Axis numbers are a guess (see gamepad.js). Call stopGamepad() to end it.
   */
  useGamepad({ intervalMs = 16 } = {}) {
    if (!this.gamepads) throw new Error('This browser has no Gamepad API.');
    if (this._padTimer) return;
    const poll = () => {
      const list = [...(this.gamepads.getGamepads() || [])];
      for (const [index, entry] of this._pads) {
        if (entry.device.closed || !list[index] || !this.gamepadMatch(list[index])) { this._pads.delete(index); entry.device.close(); }
      }
      list.forEach((gp, index) => {
        if (!gp || !this.gamepadMatch(gp)) return;
        let entry = this._pads.get(index);
        if (!entry) {
          const number = this._freeNumber();
          const d = new PedalDevice({ ...this.options, source: 'gamepad', gamepadId: gp.id, number, id: `pedals ${number} (game controller)` });
          d.gamepadIndex = index;
          const ix = gamepadAxisIndex(gp);
          d.log(`game controller: "${gp.id}", ${gp.axes.length} axes; reading X = axes[${ix.x}], Y = axes[${ix.y}], Rz = axes[${ix.rz}] (not confirmed)`);
          entry = { device: d, key: '' };
          this._pads.set(index, entry);
          this._add(d);
        }
        const key = gamepadKey(gp);
        if (key !== entry.key) { entry.key = key; entry.device.handleRaw(rawFromGamepad(gp)); }
      });
    };
    this._padTimer = setInterval(poll, intervalMs);
    poll();
  }

  stopGamepad() {
    clearInterval(this._padTimer); this._padTimer = null;
    for (const { device } of this._pads.values()) device.close();
    this._pads = new Map();
  }

  /** Disconnect one set and drop the browser's permission for it. */
  async forget(device) { await device.forget(); }

  /**
   * Disconnect every set and drop the browser's permission for every set of pedals (06A3:0763, or accepted with
   * otherPedals). Other devices the site is allowed to use (a yoke or throttle allowed on another AvioWeave demo)
   * are left alone, so those demos keep working.
   */
  async forgetAll() {
    for (const d of [...this.devices]) await d.forget();
    if (this.hid) for (const d of await this.hid.getDevices()) if (this.accepts(d)) await d.forget?.();
  }
}

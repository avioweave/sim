// controllers.js - finds game controllers and keeps one Controller per physical device.
//
//   const devices = new Controllers({ controls, mapping });
//   button.onclick = async () => { const d = await devices.connect(); d.addEventListener('lever', ...); };
//   devices.reconnect();     // on page load: reopens devices the site may already use, no clicks
//   devices.useGamepad();    // fallback without WebHID: the Gamepad API
//
// The chooser lists any USB game controller (Generic Desktop joystick, gamepad or multi-axis controller), plus any
// extra filters a device file adds (for example a board maker's vendor id): hobby-built devices often use a board
// maker's generic USB ids, which may differ between batches, so the usage filters stay in every chooser.
// connect({ any: true }) lists every HID device the browser allows, for a device that describes itself some other way.
//
// Shared origin: every AvioWeave demo runs on one web address, so the browser hands each page the devices allowed on
// ANY of them (a yoke, rudder pedals, a throttle quadrant ...). Those are game controllers too, so the chooser filter
// alone cannot tell them apart. reconnect(), plug-in events and forgetAll() therefore only touch devices picked on
// THIS library's chooser (remembered as vendor:product in localStorage under storageKey) or matching a device file's
// own vendor + product filter. Other demos' devices are never opened or forgotten.
//
// Events: 'connect' { device }, 'disconnect' { device }, 'error' { message }.
import { Controller } from './controller.js';
import { gamepadFrame, frameKey } from './gamepad.js';

// HID Usage Tables, Generic Desktop page: 0x04 Joystick, 0x05 Game Pad, 0x08 Multi-axis Controller
export const GAME_CONTROLLER_FILTERS = [{ usagePage: 0x01, usage: 0x04 }, { usagePage: 0x01, usage: 0x05 }, { usagePage: 0x01, usage: 0x08 }];

const hex4 = (n) => (n ?? 0).toString(16).padStart(4, '0');
/** How a picked HID device is remembered: 'vvvv:pppp' (vendor and product id in hex). */
export const deviceKey = (d) => `${hex4(d.vendorId)}:${hex4(d.productId)}`;

/** A storage with localStorage's getItem / setItem / removeItem that lives in memory (tests, pretend devices). */
export function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}
function browserStorage() {
  try { if (globalThis.localStorage) return globalThis.localStorage; } catch { /* blocked (privacy settings) */ }
  return memoryStorage();
}

export class Controllers extends EventTarget {
  /**
   * @param {object} o { controls, mapping, leverStep, library, name ('knob'), filters (extra WebHID filters, added
   *                   to the game controller ones), hid (default navigator.hid; tests pass a mock), gamepads
   *                   (default navigator; anything with getGamepads()), gamepadMatch (RegExp or function picking
   *                   which Gamepad API controllers to use; default every one), storageKey (where picked devices
   *                   are remembered; default 'avioweave-<name>:picked'), storage (default localStorage when hid is
   *                   navigator.hid, else memory, so pretend devices never land in localStorage) }
   */
  constructor(o = {}) {
    super();
    this.hid = o.hid !== undefined ? o.hid : (globalThis.navigator?.hid || null);
    this.gamepads = o.gamepads !== undefined ? o.gamepads : (globalThis.navigator?.getGamepads ? globalThis.navigator : null);
    this.name = o.name || 'device';
    this.filters = [...GAME_CONTROLLER_FILTERS, ...(o.filters || [])];
    this.idFilters = (o.filters || []).filter((f) => f.vendorId !== undefined && f.productId !== undefined);
    this.storageKey = o.storageKey || `avioweave-${this.name}:picked`;
    this.storage = o.storage || (this.hid && this.hid === globalThis.navigator?.hid ? browserStorage() : memoryStorage());
    this.gamepadMatch = o.gamepadMatch || null;
    this.options = { controls: o.controls, mapping: o.mapping, leverStep: o.leverStep, library: o.library };
    this.devices = [];
    this.opening = new Set();             // devices being opened right now (a plug-in event can race connect())
    if (this.hid) {
      // a device the site was allowed to use is plugged in again: open it without a click
      this.hid.addEventListener('connect', (e) => { if (!this.isOurs(e.device)) return; this._open(e.device).catch((err) => this._error(err.message)); });
      this.hid.addEventListener('disconnect', (e) => { this.devices.find((d) => d.hidDevice === e.device)?.close(); });
    }
  }

  /** What this browser can do: { hid, gamepad, secure } (WebHID needs Chrome or Edge, over https or localhost). */
  static support() {
    return { hid: !!globalThis.navigator?.hid, gamepad: !!globalThis.navigator?.getGamepads, secure: globalThis.isSecureContext !== false };
  }

  _emit(type, detail) { const e = new Event(type); e.detail = detail; this.dispatchEvent(e); }
  _error(message) { this._emit('error', { message }); }
  _freeNumber() { let n = 1; while (this.devices.some((d) => d.number === n)) n++; return n; }
  _add(d) {
    if (d.hidDevice) {
      const forget = d.forget.bind(d);
      d.forget = async () => { await forget(); await this._unremember(d.hidDevice); };
    }
    d.addEventListener('disconnect', () => { this.devices = this.devices.filter((x) => x !== d); this._emit('disconnect', { device: d }); });
    this.devices.push(d);
    this._emit('connect', { device: d });
    return d;
  }

  /** Shows the browser's chooser (call it from a click). Resolves with the new Controller. */
  async connect({ any = false } = {}) {
    if (!this.hid) throw new Error('This browser has no WebHID. Use Chrome or Edge on a computer, or useGamepad().');
    const picked = await this.hid.requestDevice({ filters: any ? [] : this.filters });
    if (!picked.length) throw new DOMException(`No ${this.name} was picked.`, 'NotFoundError');
    for (const d of picked) this._remember(d);
    const fresh = picked.filter((d) => !this.devices.some((x) => x.hidDevice === d));
    if (!fresh.length) throw new Error(`That ${this.name} is already connected.`);
    const opened = [];
    for (const d of fresh) opened.push(await this._open(d));
    return opened[0];
  }

  /** vendor:product keys of the devices picked on this library's chooser (see storageKey). */
  pickedKeys() {
    try { const v = JSON.parse(this.storage.getItem(this.storageKey) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
  }
  _savePicked(list) {
    try { if (list.length) this.storage.setItem(this.storageKey, JSON.stringify(list)); else this.storage.removeItem(this.storageKey); } catch { /* storage full or blocked */ }
  }
  _remember(hidDevice) { const k = deviceKey(hidDevice), list = this.pickedKeys(); if (!list.includes(k)) this._savePicked([...list, k]); }
  async _unremember(hidDevice) {
    const k = deviceKey(hidDevice);
    // another granted device with the same ids (a second unit) keeps the key
    if (this.hid && (await this.hid.getDevices()).some((x) => x !== hidDevice && deviceKey(x) === k)) return;
    this._savePicked(this.pickedKeys().filter((x) => x !== k));
  }

  /** True for a device this library may open on its own: picked on its chooser, or a device file's own ids. */
  isOurs(hidDevice) {
    if (!hidDevice) return false;
    if (this.idFilters.some((f) => f.vendorId === hidDevice.vendorId && f.productId === hidDevice.productId)) return true;
    return this.pickedKeys().includes(deviceKey(hidDevice));
  }

  /** The allowed devices that are this library's (getDevices() also returns other demos' devices on the same site). */
  async grantedDevices() { return this.hid ? (await this.hid.getDevices()).filter((d) => this.isOurs(d)) : []; }

  /** Reopens this library's devices the site is already allowed to use (no chooser, no click needed). */
  async reconnect() {
    if (!this.hid) return [];
    const out = [];
    for (const d of await this.grantedDevices()) out.push(await this._open(d).catch((e) => { this._error(e.message); return null; }));
    return out.filter(Boolean);
  }

  async _open(hidDevice) {
    const known = this.devices.find((d) => d.hidDevice === hidDevice);
    if (known || this.opening.has(hidDevice)) return known;
    this.opening.add(hidDevice);
    try {
      const number = this._freeNumber();
      const d = new Controller({ ...this.options, hidDevice, number, id: `${this.name} ${number}` });
      await d.open();
      return this._add(d);
    } finally { this.opening.delete(hidDevice); }
  }

  _matches(gp) {
    if (!gp) return false;
    if (!this.gamepadMatch) return true;
    return typeof this.gamepadMatch === 'function' ? this.gamepadMatch(gp) : this.gamepadMatch.test(gp.id);
  }

  /**
   * Fallback: watch the Gamepad API (no chooser, no HID description). A controller shows up as a 'connect' event
   * after the user first moves a control or presses a button. Call stopGamepad() to end it.
   */
  useGamepad({ intervalMs = 16 } = {}) {
    if (!this.gamepads) throw new Error('This browser has no Gamepad API.');
    if (this._padTimer) {
      for (const [index, entry] of this._pads) if (entry.device.closed) this._pads.delete(index);
      return;
    }
    this._pads = new Map();               // gamepad index -> { device, key }
    const poll = () => {
      const list = [...(this.gamepads.getGamepads() || [])];
      for (const [index, entry] of this._pads) {
        if (!this._matches(list[index])) { this._pads.delete(index); entry.device.close(); }
      }
      list.forEach((gp, index) => {
        if (!this._matches(gp)) return;
        let entry = this._pads.get(index);
        if (!entry) {
          const number = this._freeNumber();
          const d = new Controller({ ...this.options, number, id: `${this.name} ${number} (game controller)` });
          d.gamepadIndex = index; d.gamepadId = gp.id;
          d.log(`game controller: "${gp.id}", ${gp.axes.length} axes, ${gp.buttons.length} buttons, mapping "${gp.mapping}"`);
          entry = { device: d, key: '', hatAxes: new Set() };
          this._pads.set(index, entry);
          this._add(d);
        }
        if (entry.device.closed) return;
        const key = frameKey(gp);
        if (key !== entry.key) { entry.key = key; entry.device.handleFrame(gamepadFrame(gp, entry.hatAxes)); }
      });
    };
    this._padTimer = setInterval(poll, intervalMs);
    poll();
  }

  stopGamepad() {
    clearInterval(this._padTimer); this._padTimer = null;
    for (const { device } of this._pads?.values() || []) device.close();
    this._pads = new Map();
  }

  /** Disconnect one device and drop the browser's permission for it. */
  async forget(device) { await device.forget(); }

  /** Disconnect this library's devices and drop their permissions (other demos' devices stay allowed). */
  async forgetAll() {
    for (const d of [...this.devices]) await d.forget();
    for (const d of await this.grantedDevices()) { await d.forget?.(); await this._unremember(d); }
  }
}

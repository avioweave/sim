// hotas.js - finds the stick and the throttle and keeps one HotasPart per part.
//
//   const hotas = new Hotas();
//   button.onclick = async () => { const part = await hotas.connect(); part.addEventListener('axis', ...); };
//   hotas.reconnect();     // on page load: reopens parts the site may already use, no clicks
//   hotas.useGamepad();    // fallback without WebHID (Firefox, Safari)
//   hotas.stick, hotas.throttle   // the newest open part of each kind, or null
//
// Events: 'connect' { part }, 'disconnect' { part }, 'error' { message },
//         'wrongdevice' { hidDevice, message, remembered }
//
// Only our devices, only their controls. Every AvioWeave demo lives on the same web site, and a browser remembers
// device permissions per site, so getDevices() and the browser's 'connect' event also return devices allowed on
// other AvioWeave pages (a yoke, pedals, panels) or in the AvioWeave USB tester. This library:
//   - lists only the stick (0738:2221) and the throttle (0738:A221) in the chooser, and only their Joystick
//     collection (usage page 1, usage 4), so the throttle's vendor-defined settings interface can't be picked;
//   - opens a device only if it is one of those two AND has a Joystick collection (same rule for getDevices() and
//     plug-in events); anything else is never opened, decoded or forgotten;
//   - forgets only those devices (forget() / forgetAll()), so other pages keep their permissions.
// Nothing is ever sent to either part: no output report, no feature report.
import { VENDOR_ID, STICK_PRODUCT_ID, THROTTLE_PRODUCT_ID, DESKTOP_PAGE, JOYSTICK_USAGE, PARTS, hex4 } from './protocol.js';
import { HotasPart } from './hotas-part.js';
import { hasJoystickCollection } from './descriptors.js';
import { inputLayout } from './hid-layout.js';
import { stickCollections, throttleCollections } from './descriptors.js';
import { gamepadPart, gamepadFrame, frameKey } from './gamepad.js';

export const FILTERS = [
  { vendorId: VENDOR_ID, productId: STICK_PRODUCT_ID, usagePage: DESKTOP_PAGE, usage: JOYSTICK_USAGE },
  { vendorId: VENDOR_ID, productId: THROTTLE_PRODUCT_ID, usagePage: DESKTOP_PAGE, usage: JOYSTICK_USAGE },
];

/** 'stick', 'throttle' or null, by USB ids only. */
export function partOf(d) {
  if (!d || d.vendorId !== VENDOR_ID) return null;
  if (d.productId === STICK_PRODUCT_ID) return 'stick';
  if (d.productId === THROTTLE_PRODUCT_ID) return 'throttle';
  return null;
}
/** Is this the controls interface of the stick or the throttle (right ids AND a Joystick collection)? */
export const isHotasDevice = (d) => !!partOf(d) && hasJoystickCollection(d.collections);

/** The plain message for a device that is not the stick or throttle. */
export function wrongDeviceMessage(d) {
  const name = d?.productName || 'another device';
  const extra = partOf(d) ? ' (its settings interface, which has no controls)' : '';
  return `This is ${name} (${hex4(d?.vendorId)}:${hex4(d?.productId)})${extra}, not the stick or throttle. Pick the stick or throttle.`;
}

/** Thrown by connect() when the browser hands over a device that is not the stick or throttle. */
export class WrongDeviceError extends Error {
  constructor(device) { super(wrongDeviceMessage(device)); this.name = 'WrongDeviceError'; this.device = device; }
}

export class Hotas extends EventTarget {
  /**
   * @param {object} o { hid (default navigator.hid; tests pass a mock), gamepads (anything with getGamepads()),
   *   stick: { calibration, axes, labels, significantPercent, smoothing }, throttle: { same } (passed to each part) }
   */
  constructor(o = {}) {
    super();
    this.hid = o.hid !== undefined ? o.hid : (globalThis.navigator?.hid || null);
    this.gamepads = o.gamepads !== undefined ? o.gamepads : (globalThis.navigator?.getGamepads ? globalThis.navigator : null);
    // settleMs (both parts; default DEFAULT_SETTLE_MS): how long a button change must last to count (glitch filter)
    const shared = o.settleMs != null ? { settleMs: o.settleMs } : {};
    this.partOptions = { stick: { ...shared, ...(o.stick || {}) }, throttle: { ...shared, ...(o.throttle || {}) } };
    this.parts = [];
    this.opening = new Set();
    this._pads = new Map();
    if (this.hid) {
      this.hid.addEventListener('connect', (e) => {
        if (!isHotasDevice(e.device)) { this._wrong(e.device, true); return; }
        this._open(e.device).catch((err) => this._error(err.message));
      });
      this.hid.addEventListener('disconnect', (e) => { this.parts.find((p) => p.hidDevice === e.device)?.close(); });
    }
  }

  /** What this browser can do: { hid, gamepad, secure } (WebHID needs Chrome or Edge, over https or localhost). */
  static support() {
    return { hid: !!globalThis.navigator?.hid, gamepad: !!globalThis.navigator?.getGamepads, secure: globalThis.isSecureContext !== false };
  }

  get stick() { return this.parts.filter((p) => p.part === 'stick' && !p.closed).at(-1) || null; }
  get throttle() { return this.parts.filter((p) => p.part === 'throttle' && !p.closed).at(-1) || null; }

  _emit(type, detail) { const e = new Event(type); e.detail = detail; this.dispatchEvent(e); }
  _error(message) { this._emit('error', { message }); }
  _wrong(hidDevice, remembered) { this._emit('wrongdevice', { hidDevice, remembered, message: wrongDeviceMessage(hidDevice) }); }
  _number(part) { let n = 1; while (this.parts.some((p) => p.part === part && p.number === n && !p.closed)) n++; return n; }
  _add(p) {
    p.addEventListener('disconnect', () => { this.parts = this.parts.filter((x) => x !== p); this._emit('disconnect', { part: p }); });
    this.parts.push(p);
    this._emit('connect', { part: p });
    return p;
  }

  /** Shows the browser's chooser (call it from a click). Resolves with the first new part. */
  async connect() {
    if (!this.hid) throw new Error('This browser has no WebHID. Use Chrome or Edge on a computer, or useGamepad().');
    const picked = await this.hid.requestDevice({ filters: FILTERS });
    if (!picked.length) throw new DOMException('Nothing was picked.', 'NotFoundError');
    const right = picked.filter(isHotasDevice);
    for (const d of picked.filter((x) => !isHotasDevice(x))) if (right.length) this._wrong(d, false);
    if (!right.length) throw new WrongDeviceError(picked[0]);
    const fresh = right.filter((d) => !this.parts.some((p) => p.hidDevice === d));
    if (!fresh.length) return this.parts.find((p) => right.includes(p.hidDevice));
    let first = null;
    for (const d of fresh) { const p = await this._open(d); first = first || p; }
    return first;
  }

  /** Reopens every stick or throttle the site may already use. Other remembered devices are skipped, untouched. */
  async reconnect() {
    if (!this.hid) return [];
    const out = [];
    for (const d of await this.hid.getDevices()) {
      if (!isHotasDevice(d)) { this._wrong(d, true); continue; }
      out.push(await this._open(d).catch((e) => { this._error(e.message); return null; }));
    }
    return out.filter(Boolean);
  }

  async _open(device) {
    if (!isHotasDevice(device)) throw new WrongDeviceError(device);
    const known = this.parts.find((p) => p.hidDevice === device);
    if (known || this.opening.has(device)) return known;
    this.opening.add(device);
    try {
      const part = partOf(device), number = this._number(part);
      const p = new HotasPart({ ...this.partOptions[part], part, hidDevice: device, number, id: number > 1 ? `${part} ${number}` : part });
      await p.open();
      return this._add(p);
    } finally { this.opening.delete(device); }
  }

  /**
   * Fallback: watch the Gamepad API (no chooser). A part shows up as a 'connect' event after it is first moved
   * (a browser privacy rule). Both parts are read by axis name and button number (Chromium's usual axis order).
   */
  useGamepad({ intervalMs = 16 } = {}) {
    if (!this.gamepads) throw new Error('This browser has no Gamepad API.');
    if (this._padTimer) return;
    const poll = () => {
      const list = [...(this.gamepads.getGamepads() || [])];
      for (const [index, entry] of this._pads) {
        if (entry.part.closed || !list[index] || !gamepadPart(list[index])) { this._pads.delete(index); entry.part.close(); }
      }
      list.forEach((gp, index) => {
        const kind = gp && gamepadPart(gp);
        if (!kind) return;
        let entry = this._pads.get(index);
        if (!entry) {
          const layout = inputLayout(kind === 'stick' ? stickCollections() : throttleCollections());
          const number = this._number(kind);
          const p = new HotasPart({ ...this.partOptions[kind], part: kind, layout, layoutNote: 'game controller: axis numbers not confirmed', number, id: `${kind}${number > 1 ? ' ' + number : ''} (game controller)` });
          p.gamepadIndex = index;
          p.missingButtons = p.buttonNumbers.filter((n) => n > gp.buttons.length);   // Chrome shows at most 32
          p.gamepadId = gp.id;
          entry = { part: p, key: '' };
          this._pads.set(index, entry);
          this._add(p);
          p.log(`game controller "${gp.id}": ${gp.axes.length} axes, ${gp.buttons.length} buttons; axis numbers not confirmed`);
        }
        const key = frameKey(gp);
        if (key !== entry.key) { entry.key = key; entry.part.stats.reports++; entry.part.handleFrame(gamepadFrame(gp, entry.part.report)); }
      });
    };
    this._padTimer = setInterval(poll, intervalMs);
    poll();
  }

  stopGamepad() {
    clearInterval(this._padTimer); this._padTimer = null;
    for (const { part } of this._pads.values()) part.close();
    this._pads = new Map();
  }

  /** Disconnect one part and drop the browser's permission for it. */
  async forget(part) { await part.forget(); }

  /** Disconnect every part and forget every stick / throttle controls interface. Other devices are left alone. */
  async forgetAll() {
    for (const p of [...this.parts]) await p.forget();
    if (this.hid) for (const d of await this.hid.getDevices()) if (isHotasDevice(d)) await d.forget?.();
  }
}

export { PARTS };

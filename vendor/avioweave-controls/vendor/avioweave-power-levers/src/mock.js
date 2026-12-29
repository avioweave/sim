// mock.js - pretend game controllers, for tests and for trying a page without hardware.
//
// Each one imitates what the library sees from a real device: one HID device that describes its reports (the
// descriptor is passed in; the device files ship a MADE-UP one until the real one is read), sends an input report
// whenever something moves, and can pose as a game controller for the Gamepad API path.
//
//   const bus = createMockDevices(1, { collections, productName: 'Knob (mock)' });
//   const devices = new Controllers({ hid: bus.hid, gamepads: bus.gamepads, controls, mapping });
//   const d = await devices.connect();                   // the "chooser" hands out the mocks in order
//   bus.devices[0].press(1); bus.devices[0].axis('X', 0.8);
//
// The mock also counts feature-report calls (featureCalls). The library must never make any; the tests check it.
// opts.chatterMs > 0 makes it also repeat its current report every chatterMs while open, like a board that reports
// all the time even when nothing moves (the timer is unref'd in Node and stops on close or unplug).
import { inputLayout, encodeInputReport } from './hid-layout.js';
import { GAMEPAD_AXES, GAMEPAD_HAT_AXIS, DPAD_BUTTONS, hatAxisValue } from './gamepad.js';
import { hatIs } from './mapping.js';

const event = (type, props) => Object.assign(new Event(type), props);

function makeMock(opts, index) {
  const layout = inputLayout(opts.collections);
  const reportId = [...layout.keys()][0] ?? 0;
  const fields = layout.get(reportId)?.fields || [];
  const pressed = new Set();
  const axes = Object.fromEntries(fields.filter((f) => f.kind === 'axis').map((f) => [f.name, opts.startAxes?.[f.name] ?? 0]));
  const axisOrder = fields.filter((f) => f.kind === 'axis').map((f) => f.name);
  const hats = Object.fromEntries(fields.filter((f) => f.kind === 'hat').map((f) => [f.name, 'center']));
  let revealed = false;                                // the Gamepad API hides a controller until first input
  const counts = { featureCalls: 0, outputCalls: 0, opens: 0, sent: 0 };
  let chatter = null;

  const hidDevice = new EventTarget();
  const refuse = (what) => async () => { counts[what]++; throw new DOMException('mock: this device has no such report.', 'NotAllowedError'); };
  Object.assign(hidDevice, {
    vendorId: opts.vendorId ?? 0x2341, productId: opts.productId ?? 0x8036, productName: opts.productName || 'Game controller (mock)', opened: false,
    collections: opts.collections,
    async open() {
      counts.opens++;
      if (opts.failOpen) throw new DOMException('Failed to open the device.', 'NotAllowedError');
      this.opened = true;
      if (!opts.quietOnOpen) setTimeout(send, 0);
      if (opts.chatterMs > 0 && !chatter) { chatter = setInterval(() => { if (hidDevice.opened) { counts.sent++; send(); } }, opts.chatterMs); chatter.unref?.(); }
    },
    async close() { this.opened = false; clearInterval(chatter); chatter = null; },
    receiveFeatureReport: refuse('featureCalls'),
    sendFeatureReport: refuse('featureCalls'),
    sendReport: refuse('outputCalls'),
  });
  // opts.paddingBytes { byteIndex: bits }: OR these bits into every report (real boards may set padding bits)
  const bytes = () => {
    const u8 = encodeInputReport(layout, reportId, { buttons: pressed, axes, hats });
    for (const [i, bits] of Object.entries(opts.paddingBytes || {})) if (i < u8.length) u8[i] |= bits;
    return u8;
  };
  function send() {
    revealed = true;
    if (!hidDevice.opened) return;
    const u8 = bytes();
    hidDevice.dispatchEvent(event('inputreport', { device: hidDevice, reportId, data: new DataView(u8.buffer) }));
  }

  return {
    hidDevice, index, reportId,
    get counts() { return { ...counts }; },
    get bytes() { return bytes(); },
    get pressed() { return new Set(pressed); },
    get axes() { return { ...axes }; },
    get hats() { return { ...hats }; },
    axisOrder,
    press(n) { pressed.add(n); send(); },
    release(n) { pressed.delete(n); send(); },
    hold(n, on) { if (on) pressed.add(n); else pressed.delete(n); send(); },
    /** one report with the button pressed, then one without (how a knob click usually arrives) */
    click(n) { this.press(n); this.release(n); },
    /** move an axis by its HID name ('X', 'Rz', 'Slider' ...) to 0..1 */
    axis(name, value) {
      if (!(name in axes)) throw new Error(`mock: no axis ${name} in this descriptor`);
      axes[name] = Math.min(1, Math.max(0, value)); send();
    },
    /** move the axis at place i of the descriptor's axis order (0 = first) to 0..1 */
    axisAt(i, value) {
      if (!axisOrder[i]) throw new Error(`mock: no axis ${i} in this descriptor (it has ${axisOrder.length})`);
      this.axis(axisOrder[i], value);
    },
    /** push a hat switch ('up', 'down-left' ... or 'center'); name defaults to the first hat */
    hat(direction, name = Object.keys(hats)[0]) {
      if (!(name in hats)) throw new Error(`mock: no hat ${name} in this descriptor`);
      hats[name] = direction || 'center'; send();
    },
    /** send any raw input report bytes */
    raw(u8, id = reportId) { if (hidDevice.opened) hidDevice.dispatchEvent(event('inputreport', { device: hidDevice, reportId: id, data: new DataView(new Uint8Array(u8).buffer) })); },
    /**
     * This device as the Gamepad API would show it, or null before the first input. A hat shows up the way
     * opts.gamepadHat says: 'axis' (default; Chromium on macOS/Windows: axes[9], 9/7 when centered) or 'dpad'
     * ("standard" mapping, d-pad buttons 12-15).
     */
    asGamepad() {
      if (!revealed && !opts.revealed) return null;
      const nButtons = Math.max(0, ...fields.filter((f) => f.kind === 'button').map((f) => f.number));
      const hat = Object.values(hats)[0];
      const dpad = hat !== undefined && opts.gamepadHat === 'dpad';
      const buttons = Array.from({ length: dpad ? Math.max(16, nButtons) : nButtons }, (_, i) => ({ pressed: pressed.has(i + 1), value: pressed.has(i + 1) ? 1 : 0 }));
      if (dpad) for (const [dir, i] of Object.entries(DPAD_BUTTONS)) buttons[i] = { pressed: hatIs(hat, dir), value: hatIs(hat, dir) ? 1 : 0 };
      // Chromium on macOS and Windows: each axis at its usage's place (Rx = axes[3] ...), any extra axis (a second
      // Slider) in the first free place. opts.gamepadAxes = 'packed': the axes in descriptor order with no gaps.
      const ax = [];
      if (opts.gamepadAxes === 'packed') axisOrder.forEach((n) => ax.push(axes[n] * 2 - 1));
      else {
        const extra = [];
        for (const n of axisOrder) { const i = GAMEPAD_AXES.indexOf(n); if (i >= 0) ax[i] = axes[n] * 2 - 1; else extra.push(n); }
        for (const n of extra) { let i = 0; while (ax[i] !== undefined) i++; ax[i] = axes[n] * 2 - 1; }
        for (let i = 0; i < ax.length; i++) if (ax[i] === undefined) ax[i] = 0;
      }
      if (hat !== undefined && !dpad) { while (ax.length < GAMEPAD_HAT_AXIS) ax.push(0); ax.push(hatAxisValue(hat)); }
      return {
        id: `${hidDevice.productName} (Vendor: ${hidDevice.vendorId.toString(16).padStart(4, '0')} Product: ${hidDevice.productId.toString(16).padStart(4, '0')})`,
        index, connected: true, mapping: dpad ? 'standard' : '',
        buttons, axes: ax,
      };
    },
  };
}

/**
 * n pretend devices behind one pretend navigator.hid (and a pretend navigator.getGamepads()).
 * opts: { collections (required), each ([per-device opts]), vendorId, productId, productName, failOpen, quietOnOpen, startAxes, revealed,
 *         gamepadHat ('axis' | 'dpad'), gamepadAxes ('usage' default | 'packed'), chatterMs, paddingBytes }
 */
export function createMockDevices(n = 1, opts = {}) {
  // opts.each[i] overrides opts for device i (for example other ids, to stand for another demo's device)
  const mocks = Array.from({ length: n }, (_, i) => { const o = { ...opts, ...(opts.each?.[i] || {}) }; const m = makeMock(o, i); m.opts = o; return m; });
  const hid = new EventTarget();
  const granted = new Set();
  const requests = [];                                 // every requestDevice() call's options (tests read the filters)
  for (const m of mocks) {
    m.hidDevice.forget = async () => { await m.hidDevice.close(); granted.delete(m); };
    m.unplug = () => { m.hidDevice.close(); m.hidDevice.opened = false; m.gone = true; hid.dispatchEvent(event('disconnect', { device: m.hidDevice })); };
    m.plugIn = () => { m.gone = false; if (granted.has(m)) hid.dispatchEvent(event('connect', { device: m.hidDevice })); };
  }
  const listed = (m, filters) => !filters.length || filters.some((f) => {
    if (f.vendorId !== undefined && f.vendorId !== m.hidDevice.vendorId) return false;
    if (f.productId !== undefined && f.productId !== m.hidDevice.productId) return false;
    if (f.usagePage !== undefined) return (m.opts.collections || []).some((c) => c.usagePage === f.usagePage && (f.usage === undefined || c.usage === f.usage));
    return true;
  });
  let forced = null;
  hid.requestDevice = async (options) => {
    requests.push(options);
    if (forced !== null) { const m = mocks[forced]; forced = null; granted.add(m); return [m.hidDevice]; }
    const shown = mocks.filter((x) => listed(x, options.filters || []));
    const m = shown.find((x) => !granted.has(x)) || shown.find((x) => !x.hidDevice.opened);
    if (!m) return [];                                 // the user closed the chooser
    granted.add(m); return [m.hidDevice];
  };
  hid.getDevices = async () => mocks.filter((m) => granted.has(m)).map((m) => m.hidDevice);
  const gamepads = { getGamepads: () => mocks.map((m) => (m.gone ? null : m.asGamepad())) };
  // grant(i): allow device i without the chooser, as if it was picked on another page of the same site
  return { hid, gamepads, devices: mocks, requests, pickNext(i) { forced = i; }, grant(i) { granted.add(mocks[i]); } };
}

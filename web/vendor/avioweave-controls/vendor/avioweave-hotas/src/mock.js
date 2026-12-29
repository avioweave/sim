// mock.js - pretend devices, for tests and for trying the demo without hardware.
//
// Each pretend device imitates what the library sees from a real one: a HID device with a description
// (`collections`) and input reports built from it. The pretend stick carries the real stick's description; the
// pretend throttle carries the real throttle's joystick-interface description. There is also the
// throttle's vendor-defined settings interface (no controls) and, optionally, other devices (another AvioWeave
// page's yoke, say), so the tests can prove those are never opened, decoded or forgotten. Every pretend device
// counts the calls made to it, including sendReport / sendFeatureReport / receiveFeatureReport, which must stay 0.
//
//   const bus = createMockHotas({ others: [{ productName: 'Pretend yoke', vendorId: 0x1234, productId: 0x5678 }] });
//   const hotas = new Hotas({ hid: bus.hid, gamepads: bus.gamepads });
//   const stick = await hotas.connect();          // the pretend chooser hands out matching devices in order
//   bus.stick.set({ X: 0 }); bus.stick.press(1); bus.stick.hat('left');
import { VENDOR_ID, STICK_PRODUCT_ID, THROTTLE_PRODUCT_ID, HAT_DIRECTIONS, SLD_BUTTON } from './protocol.js';
import { modeButtons } from './throttle-controls.js';
import { stickCollections, throttleSettingsCollections, throttleCollections } from './descriptors.js';
import { inputLayout, encodeReport, AXIS_NAMES } from './hid-layout.js';
import { GAMEPAD_HAT_AXIS, GAMEPAD_BUTTON_CAP } from './gamepad.js';

const event = (type, props) => Object.assign(new Event(type), props);

function makeDevice(o, bus) {
  const counts = { open: 0, close: 0, forget: 0, sendReport: 0, sendFeatureReport: 0, receiveFeatureReport: 0, reports: 0 };
  const d = new EventTarget();
  Object.assign(d, {
    vendorId: o.vendorId, productId: o.productId, productName: o.productName, opened: false, collections: o.collections || [],
    async open() { counts.open++; if (o.failOpen) throw new DOMException('Failed to open the device.', 'NotAllowedError'); this.opened = true; if (o.reportOnOpen) setTimeout(() => m.send(), 0); },
    async close() { counts.close++; this.opened = false; },
    async forget() { counts.forget++; this.opened = false; bus.granted.delete(m); },
    async sendReport() { counts.sendReport++; },
    async sendFeatureReport() { counts.sendFeatureReport++; },
    async receiveFeatureReport() { counts.receiveFeatureReport++; return new DataView(new ArrayBuffer(64)); },
  });
  const layout = inputLayout(d.collections);
  const report = [...layout.values()][0];
  const reportId = [...layout.keys()][0] ?? 0;
  const raw = {}, hats = { Hat: 'center' }, buttons = new Set(o.held || []);
  for (const f of report?.fields || []) if (f.kind === 'axis') raw[f.name] = o.rest?.[f.name] ?? Math.round((f.min + f.max) / 2);
  let revealed = false;
  const m = {
    hidDevice: d, counts, layout, kind: o.kind,
    get raw() { return { ...raw }; },
    get buttons() { return new Set(buttons); },
    get bytes() { return report ? encodeReport(layout, reportId, { raw, hats, buttons }) : new Uint8Array(0); },
    send() {
      revealed = true;
      if (!d.opened || !report) return;
      counts.reports++;
      const u8 = this.bytes;
      d.dispatchEvent(event('inputreport', { device: d, reportId, data: new DataView(u8.buffer) }));
    },
    /** raw axis numbers by name, e.g. { X: 0, Rz: 4095 } (clamped to each axis's range) */
    set(values = {}) {
      for (const [k, v] of Object.entries(values)) {
        const f = report?.fields.find((x) => x.kind === 'axis' && x.name === k);
        if (!f) throw new Error(`mock ${o.kind}: no axis ${k}`);
        raw[k] = Math.max(f.min, Math.min(f.max, Math.round(v)));
      }
      this.send();
    },
    /** -1..1 (or 0..1 with lever: true) on an axis */
    setUnit(name, v, lever = false) {
      const f = report.fields.find((x) => x.kind === 'axis' && x.name === name);
      const u = lever ? Math.max(0, Math.min(1, v)) : (Math.max(-1, Math.min(1, v)) + 1) / 2;
      this.set({ [name]: f.min + u * (f.max - f.min) });
    },
    press(n) { buttons.add(n); this.send(); },
    release(n) { buttons.delete(n); this.send(); },
    click(n) { this.press(n); this.release(n); },
    /** throttle: turn the MODE knob ('M1' | 'M2' | 'S1'): exactly one of buttons 34-36 held */
    mode(position) { for (const [n, on] of Object.entries(modeButtons(position))) { if (on) buttons.add(Number(n)); else buttons.delete(Number(n)); } this.send(); },
    /** throttle: the SLD slide switch, 'right' (button 33 held) or 'left' */
    slide(side) { if (side === 'right') buttons.add(SLD_BUTTON); else buttons.delete(SLD_BUTTON); this.send(); },
    hat(direction) { if (direction !== 'center' && !HAT_DIRECTIONS.includes(direction)) throw new Error(`mock: unknown hat direction ${direction}`); hats.Hat = direction; this.send(); },
    get hatDirection() { return hats.Hat; },
    /** send any bytes as an input report */
    rawReport(u8, id = reportId) { if (d.opened) d.dispatchEvent(event('inputreport', { device: d, reportId: id, data: new DataView(new Uint8Array(u8).buffer) })); },
    /** as Chrome's Gamepad API would show it (axes by HID usage, hat on axes[9]); null before the first input */
    asGamepad() {
      if (!revealed || !report || o.noGamepad) return null;
      const axes = Array(10).fill(0);
      for (const f of report.fields.filter((x) => x.kind === 'axis')) {
        const i = AXIS_NAMES.indexOf(f.name);
        if (i >= 0) axes[i] = ((raw[f.name] - f.min) / (f.max - f.min)) * 2 - 1;
      }
      const h = HAT_DIRECTIONS.indexOf(hats.Hat);
      axes[GAMEPAD_HAT_AXIS] = h < 0 ? 9 / 7 : -1 + (2 * h) / 7;
      const count = Math.max(0, ...report.fields.filter((x) => x.kind === 'button').map((x) => x.number));
      const id = `${o.productName} (Vendor: ${o.vendorId.toString(16).padStart(4, '0')} Product: ${o.productId.toString(16).padStart(4, '0')})`;
      return { id, connected: true, mapping: '', axes, buttons: Array.from({ length: Math.min(count, GAMEPAD_BUTTON_CAP) }, (_, k) => ({ pressed: buttons.has(k + 1), value: buttons.has(k + 1) ? 1 : 0 })) };
    },
  };
  return m;
}

/**
 * Pretend devices behind one pretend navigator.hid and navigator.getGamepads().
 * opts: { stick (default true), throttle (default true), throttleSettings (default true), others: [{ productName,
 *   vendorId, productId, collections }], reportOnOpen (default false: like the pedals, send only on change),
 *   failOpen, stickOptions: {...}, throttleOptions: {...} }
 */
export function createMockHotas(opts = {}) {
  const bus = { granted: new Set() };
  const list = [];
  const add = (o) => { const m = makeDevice({ reportOnOpen: opts.reportOnOpen, failOpen: opts.failOpen, ...o }, bus); list.push(m); return m; };
  const stick = opts.stick === false ? null : add({ kind: 'stick', vendorId: VENDOR_ID, productId: STICK_PRODUCT_ID, productName: 'Pretend stick', collections: stickCollections(), ...(opts.stickOptions || {}) });
  const throttle = opts.throttle === false ? null : add({ kind: 'throttle', vendorId: VENDOR_ID, productId: THROTTLE_PRODUCT_ID, productName: 'Pretend throttle', collections: throttleCollections(), rest: { X: 1023, Y: 1023, Rx: 127, Ry: 127, Z: 0, Rz: 0, Dial: 0, Slider: 0 }, held: [34], ...(opts.throttleOptions || {}) });
  const throttleSettings = opts.throttleSettings === false ? null : add({ kind: 'throttle-settings', vendorId: VENDOR_ID, productId: THROTTLE_PRODUCT_ID, productName: 'Pretend throttle (settings interface)', collections: throttleSettingsCollections(), noGamepad: true });
  const others = (opts.others || []).map((o) => add({ kind: 'other', collections: [{ type: 1, usagePage: 1, usage: 4, inputReports: [{ reportId: 0, items: [{ usages: [0x00010030], reportSize: 8, reportCount: 1, logicalMinimum: 0, logicalMaximum: 255 }] }], outputReports: [], featureReports: [], children: [] }], ...o }));

  const hid = new EventTarget();
  const matches = (m, filters) => (filters || []).some((f) =>
    (f.vendorId == null || f.vendorId === m.hidDevice.vendorId) && (f.productId == null || f.productId === m.hidDevice.productId)
    && (f.usagePage == null || m.hidDevice.collections.some((c) => c.usagePage === f.usagePage && (f.usage == null || c.usage === f.usage))));
  // The real chooser shows only devices that match a filter and lets the user pick one. Here it hands out the first
  // matching one not granted yet (or not open). `pickOnly` pretends the browser handed over that device whatever
  // the filters say (to test the wrong-device path).
  hid.requestDevice = async ({ filters }) => {
    const m = api.pickOnly || list.find((x) => matches(x, filters) && !bus.granted.has(x) && !x.gone) || list.find((x) => matches(x, filters) && !x.hidDevice.opened && !x.gone);
    if (!m) return [];
    bus.granted.add(m); hid.lastFilters = filters;
    return [m.hidDevice];
  };
  hid.getDevices = async () => list.filter((m) => bus.granted.has(m) && !m.gone).map((m) => m.hidDevice);
  for (const m of list) {
    m.unplug = () => { m.hidDevice.opened = false; m.gone = true; hid.dispatchEvent(event('disconnect', { device: m.hidDevice })); };
    m.plugIn = () => { m.gone = false; if (bus.granted.has(m)) hid.dispatchEvent(event('connect', { device: m.hidDevice })); };
  }
  const api = {
    hid, devices: list, stick, throttle, throttleSettings, others, pickOnly: null,
    gamepads: { getGamepads: () => list.map((m) => (m.gone ? null : m.asGamepad())) },
    /** pretend the site was allowed to use this device before (on another visit, or on another AvioWeave page) */
    grant(m) { bus.granted.add(m); },
    granted: () => list.filter((m) => bus.granted.has(m)),
    /** total calls that would WRITE to a device (must stay 0) and opens of devices that are not ours */
    writes: () => list.reduce((n, m) => n + m.counts.sendReport + m.counts.sendFeatureReport + m.counts.receiveFeatureReport, 0),
  };
  return api;
}

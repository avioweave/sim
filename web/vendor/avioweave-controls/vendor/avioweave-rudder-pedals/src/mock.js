// mock.js - pretend rudder pedals for tests and for the demo's "Try without hardware". They behave like the real
// ones as far as the library can tell: the same USB ids, the same description (PEDALS_COLLECTIONS) and the same
// 3-byte reports, so pretend and real pedals go through exactly the same code.
//
//   const bus = createMockPedals();                   // bus.hid stands in for navigator.hid
//   const finder = new RudderPedals({ hid: bus.hid, gamepads: bus.gamepads });
//   const pedals = await finder.connect();            // the pretend chooser picks the pretend pedals
//   bus.devices[0].set({ rudder: 0.5, leftBrake: 1 }); // move them (through the default calibration and axes)
//   bus.devices[0].setRaw({ x: 0, y: 127, rz: 300 });  // or send raw numbers
//   bus.devices[0].unplug(); bus.devices[0].plug();    // test reconnecting
//
// Like the real pedals, the pretend ones send a report only when a number changes: nothing when opened, nothing
// while held still (seen on real pedals: every report carried a change). opts.reportOnOpen = true sends one report
// on open (tests that want numbers at once).

import { packReport } from './report.js';
import { PEDALS_COLLECTIONS, PEDALS_VENDOR_ID, PEDALS_PRODUCT_ID, PEDALS_PRODUCT_NAME } from './descriptor.js';
import { DEFAULT_CALIBRATION, DEFAULT_AXES, rawFor } from './calibration.js';
import { RAW_MAX } from './report.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * A pretend device that is NOT the pedals: a generic yoke-like joystick with another USB id and a 10-byte (80-bit)
 * report. Used to test that the library never opens or decodes anything but the pedals. (Made-up layout.)
 */
export const OTHER_JOYSTICK = Object.freeze({
  productName: 'Pretend Yoke', vendorId: 0x1234, productId: 0x5678, reportOnOpen: false,
  collections: [{
    usagePage: 0x01, usage: 0x04, type: 1, outputReports: [], featureReports: [], children: [],
    inputReports: [{ reportId: 0, items: [
      { usages: [0x00010030, 0x00010031], reportSize: 16, reportCount: 2, logicalMinimum: 0, logicalMaximum: 65535, isConstant: false },
      { usages: [], usageMinimum: 0x00090001, usageMaximum: 0x00090030, isRange: true, reportSize: 1, reportCount: 48, logicalMinimum: 0, logicalMaximum: 1, isConstant: false },
    ] }],
  }],
});

class MockHidDevice extends EventTarget {
  constructor(bus, n, o) {
    super();
    this.bus = bus;
    this.productName = o.productName || `${PEDALS_PRODUCT_NAME} (pretend${n > 1 ? ' ' + n : ''})`;
    this.vendorId = o.vendorId ?? PEDALS_VENDOR_ID;
    this.productId = o.productId ?? PEDALS_PRODUCT_ID;
    this.collections = clone(o.collections || PEDALS_COLLECTIONS);
    this.opened = false;
    this.plugged = true;
    this.raw = { x: 0, y: 0, rz: 256, ...(o.startRaw || {}) };   // feet off: brakes released, rudder centered
    this.reportOnOpen = o.reportOnOpen ?? false;
    this.calibration = o.calibration || DEFAULT_CALIBRATION;
    this.axes = o.axes || DEFAULT_AXES;
    this.counts = { open: 0, close: 0, reports: 0, sent: 0 };
  }
  async open() {
    if (!this.plugged) throw new DOMException('The pretend pedals are unplugged.', 'NotFoundError');
    this.opened = true; this.counts.open++;
    if (this.reportOnOpen) setTimeout(() => this._report(), 0);   // after the page has started listening
  }
  async close() { this.opened = false; this.counts.close++; }
  async forget() { this.opened = false; this.bus.granted.delete(this); }
  // The pedals have no output or feature report: anything that tries to write is a bug, so these throw.
  async sendReport() { this.counts.sent++; throw new DOMException('The pedals have no output report.', 'NotAllowedError'); }
  async sendFeatureReport() { this.counts.sent++; throw new DOMException('The pedals have no feature report.', 'NotAllowedError'); }
  async receiveFeatureReport() { this.counts.sent++; throw new DOMException('The pedals have no feature report.', 'NotAllowedError'); }

  _report() {
    if (!this.opened || !this.plugged) return;
    const bytes = packReport(this.raw);
    this.counts.reports++;
    const e = new Event('inputreport');
    Object.assign(e, { device: this, reportId: 0, data: new DataView(bytes.buffer) });
    this.dispatchEvent(e);
  }

  /** Send raw numbers (partial ok): setRaw({ rz: 300 }). Out-of-range numbers are clamped. */
  setRaw(patch = {}) {
    for (const k of Object.keys(RAW_MAX)) if (patch[k] !== undefined) this.raw[k] = Math.min(RAW_MAX[k], Math.max(0, Math.round(patch[k])));
    this._report();
    return { ...this.raw };
  }

  /** Move controls by value (partial ok): set({ rudder: -1, rightBrake: 0.5 }), through the default calibration. */
  set(values = {}) {
    const patch = {};
    for (const c of ['rudder', 'leftBrake', 'rightBrake']) if (values[c] !== undefined) patch[this.axes[c]] = rawFor(c, values[c], this.calibration);
    return this.setRaw(patch);
  }

  /** The cable comes out: the browser fires 'disconnect'. */
  unplug() {
    if (!this.plugged) return;
    this.plugged = false; this.opened = false;
    const e = new Event('disconnect'); e.device = this; this.bus.hid.dispatchEvent(e);
  }

  /** Plugged back in: the browser fires 'connect' (only for pedals the site was allowed to use). */
  plug() {
    if (this.plugged) return;
    this.plugged = true;
    if (this.bus.granted.has(this)) { const e = new Event('connect'); e.device = this; this.bus.hid.dispatchEvent(e); }
  }
}

/**
 * n pretend sets of pedals. Returns { hid, gamepads, devices, granted }:
 *   hid       stands in for navigator.hid: requestDevice({ filters }) picks every plugged set not yet allowed that
 *             matches a filter (opts.pick = false makes the chooser come back empty, like pressing Cancel),
 *             getDevices(), 'connect' / 'disconnect' events
 *   gamepads  stands in for navigator (getGamepads()): call bus.showGamepads(true) to list the sets as game
 *             controllers too, axes placed like Chromium on macOS / Windows (X = 0, Y = 1, Rz = 5); opts.packed
 *             places Rz at 2 like Linux
 * opts: { productName, startRaw, reportOnOpen, collections, vendorId, productId, granted (start allowed), packed }
 */
export function createMockPedals(n = 1, opts = {}) {
  const bus = { devices: [], granted: new Set(), gamepadsVisible: false, pickOnly: null };
  bus.hid = new EventTarget();
  bus.hid.requestDevice = async ({ filters = [] } = {}) => {
    if (opts.pick === false) return [];
    if (bus.pickOnly) { bus.granted.add(bus.pickOnly); return [bus.pickOnly]; }   // tests: what the user clicks
    const ok = (d) => !filters.length || filters.some((f) => (f.vendorId === undefined || f.vendorId === d.vendorId) && (f.productId === undefined || f.productId === d.productId)
      && (f.usagePage === undefined || d.collections.some((c) => c.usagePage === f.usagePage && (f.usage === undefined || c.usage === f.usage))));
    // like the real chooser: sets not yet allowed come first; if every set is already allowed, they are offered again
    const fresh = bus.devices.filter((d) => d.plugged && ok(d) && !bus.granted.has(d));
    const list = fresh.length ? fresh : bus.devices.filter((d) => d.plugged && ok(d));
    list.forEach((d) => bus.granted.add(d));
    return list;
  };
  bus.hid.getDevices = async () => bus.devices.filter((d) => d.plugged && bus.granted.has(d));
  for (let i = 1; i <= n; i++) bus.devices.push(new MockHidDevice(bus, i, opts));
  if (opts.granted) bus.devices.forEach((d) => bus.granted.add(d));
  /**
   * Add another pretend device, e.g. bus.addDevice(OTHER_JOYSTICK, { granted: true }) for a joystick the browser
   * remembers from another page of the same site. Returns the device.
   */
  bus.addDevice = (o = {}, { granted = false } = {}) => {
    const d = new MockHidDevice(bus, bus.devices.length + 1, o);
    bus.devices.push(d);
    if (granted) bus.granted.add(d);
    return d;
  };
  bus.showGamepads = (on = true) => { bus.gamepadsVisible = !!on; };
  bus.gamepads = {
    getGamepads: () => bus.devices.map((d, index) => {
      if (!bus.gamepadsVisible || !d.plugged) return null;
      const axis = (k) => d.raw[k] / RAW_MAX[k] * 2 - 1;
      const axes = opts.packed ? [axis('x'), axis('y'), axis('rz')] : [axis('x'), axis('y'), 0, 0, 0, axis('rz')];
      return { id: `${d.productName} (Vendor: 06a3 Product: 0763)`, index, connected: true, mapping: '', axes, buttons: [], timestamp: Date.now() };
    }),
  };
  return bus;
}

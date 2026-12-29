// mock.js - pretend multi panels, for tests and for trying a page without hardware.
//
// Each one imitates what the library sees from a real panel: one HID device that sends 3-byte input reports
// (the selector and ARM switch bits are in every report, like the real panel) and accepts 12-byte feature reports
// for the displays and lights.
//
//   const bus = createMockMultiPanels(2);
//   const panels = new MultiPanels({ hid: bus.hid });
//   const a = await panels.connect();            // the "chooser" hands out the panels in order
//   bus.panels[0].setMode('HDG'); bus.panels[0].turn(+3); bus.panels[0].click('AP');
//   bus.panels[0].shown  -> { top: '  360', bottom: '     ', leds: { AP: true, ... } }
import { VENDOR_ID, PRODUCT_ID, INPUTS, MODES, REPORT_BYTES, decodeReport } from './protocol.js';

const event = (type, props) => Object.assign(new Event(type), props);

// What Chrome shows in HIDDevice.collections for the real panel (read on the real panel, Dec 2026): input is 20
// one-bit switches + 4 bits; the feature report is 10 digit bytes, 8 light bits, then 5 bits + 3 bits.
const COLLECTIONS = [{
  usagePage: 0x0001, usage: 0x0000,
  inputReports: [{ reportId: 0, items: [{ reportSize: 1, reportCount: 20 }, { reportSize: 1, reportCount: 4 }] }],
  featureReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 10 }, { reportSize: 1, reportCount: 8 },
    { reportSize: 1, reportCount: 5 }, { reportSize: 1, reportCount: 3 }] }],
}];

function makeMock(opts, index) {
  const bytes = new Uint8Array(3);
  const set = ([byte, mask], on) => { if (on) bytes[byte] |= mask; else bytes[byte] &= ~mask; };
  set(INPUTS.MODE_ALT, true);                       // the selector always sits somewhere; start on ALT
  const reports = [];                               // every feature report the page sent, newest last

  const hidDevice = new EventTarget();
  Object.assign(hidDevice, {
    vendorId: VENDOR_ID, productId: PRODUCT_ID, productName: 'Multi panel (mock)', opened: false,
    collections: opts.noDescriptor ? [] : COLLECTIONS,
    async open() { if (opts.failOpen) throw new DOMException('Failed to open the device.', 'NotAllowedError'); this.opened = true; },
    async close() { this.opened = false; },
    // like the real panel: asking for feature report 0 answers with the 3 switch bytes (opts.noReadBack: no answer)
    ...(opts.noReadBack ? {} : { async receiveFeatureReport() {
      if (!this.opened) throw new DOMException('The device must be opened first.', 'InvalidStateError');
      return new DataView(bytes.slice().buffer);
    } }),
    async sendFeatureReport(reportId, data) {
      if (!this.opened) throw new DOMException('The device must be opened first.', 'InvalidStateError');
      if (opts.failFeature) throw new DOMException('Failed to write the feature report.', 'NotAllowedError');
      const u8 = new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength ?? data.length);
      reports.push({ reportId, bytes: u8.slice() });
      await new Promise((r) => setTimeout(r, opts.writeMs ?? 0));   // a real USB write takes a moment
    },
  });
  const send = () => {
    if (!hidDevice.opened) return;
    const u8 = bytes.slice();
    hidDevice.dispatchEvent(event('inputreport', { device: hidDevice, reportId: 0, data: new DataView(u8.buffer) }));
  };
  const pulse = (bit) => { set(bit, true); send(); set(bit, false); send(); };

  return {
    hidDevice, reports, index,
    get bytes() { return bytes.slice(); },
    /** what the real panel would light up from the last feature report (null before the first) */
    get shown() { const r = reports[reports.length - 1]; return r ? decodeReport(r.bytes) : null; },
    setMode(mode) { for (const m of MODES) set(INPUTS['MODE_' + m], m === mode); send(); },
    press(button) { set(INPUTS[button], true); send(); },
    release(button) { set(INPUTS[button], false); send(); },
    click(button) { this.press(button); this.release(button); },
    /** steps > 0 = clockwise; one report with the bit set, then one with it cleared, per click */
    turn(steps = 1) { for (let i = 0; i < Math.abs(steps); i++) pulse(steps > 0 ? INPUTS.KNOB_CW : INPUTS.KNOB_CCW); },
    /** steps > 0 = nose up */
    trim(steps = 1) { for (let i = 0; i < Math.abs(steps); i++) pulse(steps > 0 ? INPUTS.TRIM_UP : INPUTS.TRIM_DOWN); },
    autoThrottle(armed) { set(INPUTS.AUTO_THROTTLE, armed); send(); },
    /** 'up' | 'down' | 'center' (the lever springs back to center when let go) */
    flaps(position) { set(INPUTS.FLAPS_UP, position === 'up'); set(INPUTS.FLAPS_DOWN, position === 'down'); send(); },
    /** send any raw report, e.g. mock.raw([0x01, 0x00, 0x00]) */
    raw(arr) { bytes.set(arr.slice(0, 3)); send(); },
  };
}

/**
 * n pretend panels behind one pretend navigator.hid.
 * opts: { failOpen, failFeature, noStartState, noDescriptor, writeMs }
 */
export function createMockMultiPanels(n = 1, opts = {}) {
  const mocks = Array.from({ length: n }, (_, i) => makeMock(opts, i));
  const hid = new EventTarget();
  const granted = new Set();
  const ok = (filters) => filters?.some((f) => f.vendorId === VENDOR_ID && f.productId === PRODUCT_ID);
  for (const m of mocks) {
    m.hidDevice.forget = async () => { await m.hidDevice.close(); granted.delete(m); };
    m.unplug = () => { m.hidDevice.opened = false; hid.dispatchEvent(event('disconnect', { device: m.hidDevice })); };
    m.plugIn = () => { if (granted.has(m)) hid.dispatchEvent(event('connect', { device: m.hidDevice })); };
  }
  // The real chooser lets the user pick one device; here it hands out the first one not granted yet, or (like the
  // real chooser, which also lists panels allowed before) the first one that is not open.
  let forced = null;                                   // pickNext(i): the user picks this row in the chooser
  hid.requestDevice = async ({ filters }) => {
    if (forced !== null) { const m = mocks[forced]; forced = null; granted.add(m); return [m.hidDevice]; }
    const m = ok(filters) && (mocks.find((x) => !granted.has(x)) || mocks.find((x) => !x.hidDevice.opened));
    if (!m) return [];                                 // the user closed the chooser
    granted.add(m); return [m.hidDevice];
  };
  hid.getDevices = async () => mocks.filter((m) => granted.has(m)).map((m) => m.hidDevice);
  return { hid, panels: mocks, pickNext(i) { forced = i; } };
}

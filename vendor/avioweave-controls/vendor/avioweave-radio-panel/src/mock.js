// mock.js - pretend radio panels, for tests and for trying a page without hardware.
//
// Each one imitates what the library sees from a real panel: one HID device that sends 3-byte input reports
// (both selector positions are in every report, like the real panel) and accepts 22-byte feature reports for the
// four windows.
//
//   const bus = createMockRadioPanels(2);
//   const panels = new RadioPanels({ hid: bus.hid });
//   const a = await panels.connect();            // the "chooser" hands out the panels in order
//   bus.panels[0].setMode('top', 'NAV1'); bus.panels[0].turn('top', 'outer', +2); bus.panels[0].swap('top');
//   bus.panels[0].shown  -> { topActive: '110.50', topStandby: '115.90', bottomActive: ..., bottomStandby: ... }
import { VENDOR_ID, PRODUCT_ID, INPUTS, MODES, REPORT_BYTES, decodeReport } from './protocol.js';

const event = (type, props) => Object.assign(new Event(type), props);

// What Chrome would show in HIDDevice.collections: 3 input bytes and a 22-byte feature report, report id 0. This is
// a guess: no public source prints the radio panel's report descriptor, and it has not been read on a real panel
// yet (the demo's Display lab can show it). Only the sizes come from the sources.
// The real panel's report descriptor, as Chrome reports it (HIDDevice.collections), read from a real panel:
// input 24 one-bit switches; feature 20 digit bytes, then 14 one-bit fields, then 2 bits of padding.
const range = (page, lo, hi) => ({ isRange: true, usages: [], usageMinimum: (page << 16) | lo, usageMaximum: (page << 16) | hi });
const COLLECTIONS = [{
  usagePage: 0x0001, usage: 0x0000,
  inputReports: [{ reportId: 0, items: [{ reportSize: 1, reportCount: 24, ...range(9, 1, 24) }] }],
  featureReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 20, ...range(1, 1, 20) },
    { reportSize: 1, reportCount: 14, ...range(9, 1, 14) }, { reportSize: 2, reportCount: 1, isConstant: true, usages: [] }] }],
}];

const R = (row) => {
  if (row !== 'top' && row !== 'bottom') throw new RangeError(`row must be 'top' or 'bottom', not "${row}"`);
  return row.toUpperCase();
};

function makeMock(opts, index) {
  const bytes = new Uint8Array(3);
  const set = ([byte, mask], on) => { if (on) bytes[byte] |= mask; else bytes[byte] &= ~mask; };
  set(INPUTS.TOP_COM1, true); set(INPUTS.BOTTOM_NAV1, true);   // the selectors always sit somewhere
  const reports = [];                               // every feature report the page sent, newest last

  const hidDevice = new EventTarget();
  Object.assign(hidDevice, {
    vendorId: VENDOR_ID, productId: PRODUCT_ID, productName: 'Radio panel (mock)', opened: false,
    collections: opts.noDescriptor ? [] : COLLECTIONS,
    async open() { if (opts.failOpen) throw new DOMException('Failed to open the device.', 'NotAllowedError'); this.opened = true; },
    async close() { this.opened = false; },
    // Like the real panel: asking for feature report 0 answers with the 3 switch bytes (not the display). opts.noReadBack: no answer at all, opts.readBack: answer these bytes instead.
    ...(opts.noReadBack ? {} : { async receiveFeatureReport() {
      if (!this.opened) throw new DOMException('The device must be opened first.', 'InvalidStateError');
      return new DataView(Uint8Array.from(opts.readBack || bytes).buffer);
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

  return {
    hidDevice, reports, index,
    get bytes() { return bytes.slice(); },
    /** what the real panel would show from the last feature report (null before the first) */
    get shown() { const r = reports[reports.length - 1]; return r ? decodeReport(r.bytes) : null; },
    setMode(row, mode) { for (const m of MODES) set(INPUTS[`${R(row)}_${m}`], m === mode); send(); },
    press(row) { set(INPUTS[`${R(row)}_SWAP`], true); send(); },
    release(row) { set(INPUTS[`${R(row)}_SWAP`], false); send(); },
    swap(row) { this.press(row); this.release(row); },
    /**
     * ring 'inner' | 'outer', steps > 0 = clockwise. Per click: one report with the bit set, then one with it
     * cleared (SaitekBridge's description). With { singleReportKnobs: true } the bit is only set, never cleared,
     * like saitek-plugin-xplane's "1 message" description; the library must count both styles the same.
     */
    turn(row, ring, steps = 1) {
      const bit = INPUTS[`${R(row)}_${ring === 'outer' ? 'OUTER' : 'INNER'}_${steps > 0 ? 'CW' : 'CCW'}`];
      for (let i = 0; i < Math.abs(steps); i++) {
        if (opts.singleReportKnobs) { bytes[2] = 0; set(bit, true); send(); }
        else { set(bit, true); send(); set(bit, false); send(); }
      }
    },
    /** send any raw report, e.g. mock.raw([0x01, 0x02, 0x00]) */
    raw(arr) { bytes.set(arr.slice(0, 3)); send(); },
  };
}

/**
 * n pretend panels behind one pretend navigator.hid.
 * opts: { failOpen, failFeature, noDescriptor, noReadBack, readBack, writeMs, singleReportKnobs }
 */
export function createMockRadioPanels(n = 1, opts = {}) {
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

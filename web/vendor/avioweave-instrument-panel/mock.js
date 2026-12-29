// mock.js - pretend flight instrument panels, for tests and for trying a page without hardware.
//
// They imitate what the library sees from a real panel: a composite USB device whose HID interface the browser
// refuses to claim over WebUSB, a vendor interface with bulk endpoints, 44-byte replies that echo the request,
// and a separate HID device for the buttons and knobs.
//
//   const bus = createMockPanels(2);                 // two panels on one pretend USB bus
//   const panels = new FlightPanels({ usb: bus.usb, hid: bus.hid, minFrameMs: 0 });
//   const a = await panels.connect();                 // the "chooser" hands out the panels in order
//   bus.panels[0].press('S1'); bus.panels[1].turn('right', 2);
//   bus.panels[0].frames.length, bus.panels[0].leds[1], bus.panels[0].pixel(0, 0)
import { VENDOR_ID, PRODUCT_ID, W, H, HEADER_BYTES, IMAGE_BYTES, REQ, BITS, parseHeader, header } from './protocol.js';

// reply captured from a real panel after the init request (EasyNetDev Saitek-FIP README)
const INIT_REPLY = '00000000000000000000000001000000000000000000000a0000000000000000000000000000000200000000';
const fromHex = (s) => new Uint8Array(s.match(/../g).map((b) => parseInt(b, 16)));
const event = (type, props) => Object.assign(new Event(type), props);

const CONFIG = {
  configurationValue: 1,
  interfaces: [
    { interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 3, endpoints: [{ endpointNumber: 1, direction: 'in', type: 'interrupt', packetSize: 8 }] }] },
    { interfaceNumber: 1, alternates: [{ alternateSetting: 0, interfaceClass: 0xff, endpoints: [
      { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: 512 },   // high speed, like the real panel
      { endpointNumber: 2, direction: 'in', type: 'bulk', packetSize: 512 },
    ] }] },
  ],
};

// One pretend panel: a USB device (display + LEDs) and a HID device (buttons + knobs).
function makeMock(opts, serial) {
  const state = { frames: [], leds: {}, commands: [], cleared: 0, mask: 0 };
  let expectData = 0, replies = [], readers = [];
  const reply = (u8) => {
    if (opts.silent) return;                       // a panel that never answers (timeout tests)
    const r = readers.shift();
    if (r) r(u8); else replies.push(u8);
  };

  const usbDevice = {
    vendorId: VENDOR_ID, productId: PRODUCT_ID, serialNumber: serial, productName: 'Flight instrument panel (mock)',
    opened: false, configuration: null, configurations: [CONFIG], claimed: new Set(),
    async open() { if (opts.failOpen) throw new DOMException('Access denied.', 'SecurityError'); this.opened = true; },
    async close() { this.opened = false; this.claimed.clear(); readers.forEach((r) => r(null)); readers = []; },
    async selectConfiguration() { this.configuration = CONFIG; },
    async claimInterface(n) {
      const ifc = CONFIG.interfaces.find((i) => i.interfaceNumber === n);
      if (ifc.alternates[0].interfaceClass === 3) throw new DOMException('The requested interface implements a protected class.', 'SecurityError');
      if (opts.failClaim) throw new DOMException('Unable to claim interface.', 'NetworkError');
      this.claimed.add(n);
    },
    async releaseInterface(n) { this.claimed.delete(n); },
    async selectAlternateInterface() {},
    async transferOut(ep, data) {
      if (!this.claimed.has(1)) throw new DOMException('Endpoint not part of a claimed interface.', 'NotFoundError');
      const u8 = new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength ?? data.length);
      if (expectData) {                            // the picture that follows an image header
        if (u8.length !== expectData) throw new Error(`mock: expected ${expectData} image bytes, got ${u8.length}`);
        state.frames.push(u8.slice()); expectData = 0;
        reply(header(REQ.SET_IMAGE));
        return { status: 'ok', bytesWritten: u8.length };
      }
      if (u8.length !== HEADER_BYTES) throw new Error(`mock: expected a 44-byte header, got ${u8.length}`);
      const h = parseHeader(u8);
      state.commands.push(h);
      if (h.request === REQ.INIT) reply(fromHex(INIT_REPLY));
      else if (h.request === REQ.SET_IMAGE) { if (h.dataSize !== IMAGE_BYTES) throw new Error('mock: bad image size'); expectData = h.dataSize; }
      else { if (h.request === REQ.SET_LED) state.leds[h.param2] = !!h.param3; if (h.request === REQ.CLEAR_IMAGE) state.cleared++; reply(u8.slice()); }
      return { status: 'ok', bytesWritten: u8.length };
    },
    transferIn(ep, len) {
      if (!this.opened) return Promise.reject(new DOMException('The device was disconnected.', 'NotFoundError'));
      const wrap = (u8) => ({ status: 'ok', data: new DataView(u8.buffer, u8.byteOffset, Math.min(len, u8.byteLength)) });
      if (replies.length) return Promise.resolve(wrap(replies.shift()));
      return new Promise((res, rej) => readers.push((u8) => (u8 ? res(wrap(u8)) : rej(new DOMException('The transfer was cancelled.', 'AbortError')))));
    },
  };

  const hidDevice = new EventTarget();
  Object.assign(hidDevice, {
    vendorId: VENDOR_ID, productId: PRODUCT_ID, productName: 'Flight instrument panel (mock)', opened: false,
    collections: [{ usagePage: 0xff00, usage: 1 }],
    async open() { this.opened = true; }, async close() { this.opened = false; },
  });
  const send = () => {
    if (!hidDevice.opened) return;
    const u8 = new Uint8Array([(state.mask >> 8) & 0xff, state.mask & 0xff]);
    hidDevice.dispatchEvent(event('inputreport', { device: hidDevice, reportId: 0, data: new DataView(u8.buffer) }));
  };

  return {
    usbDevice, hidDevice, state,
    get frames() { return state.frames; }, get leds() { return state.leds; }, get commands() { return state.commands; },
    press(name) { state.mask |= BITS[name]; send(); },
    release(name) { state.mask &= ~BITS[name]; send(); },
    click(name) { this.press(name); this.release(name); },
    /** steps > 0 = clockwise. Each detent is one report with the bit set, then one with it cleared. */
    turn(knob, steps = 1) {
      const bit = BITS[`${knob.toUpperCase()}_${steps > 0 ? 'CW' : 'CCW'}`];
      for (let i = 0; i < Math.abs(steps); i++) { state.mask |= bit; send(); state.mask &= ~bit; send(); }
    },
    /** [r, g, b] at canvas position (x, y) of the last picture (assumes the default bottom-up BGR layout) */
    pixel(x, y, frame = state.frames[state.frames.length - 1]) {
      const i = ((H - 1 - y) * W + x) * 3;
      return [frame[i + 2], frame[i + 1], frame[i]];
    },
  };
}

/**
 * n pretend panels behind one pretend navigator.usb / navigator.hid.
 * opts: { serials: ['A1', ''], silent, failOpen, failClaim, blockHid, oneChooserPerClick }
 * An empty serial imitates a panel that reports no serial number.
 * oneChooserPerClick imitates Chrome refusing a second chooser after the first one used up the click: each
 * chooser needs bus.userClick() first (the demo calls it from its button handlers in ?mock=strict mode).
 */
export function createMockPanels(n = 1, opts = {}) {
  const mocks = Array.from({ length: n }, (_, i) => makeMock(opts, opts.serials ? opts.serials[i] : `MOCK${i + 1}`));
  const usb = new EventTarget(), hid = new EventTarget();
  const grantedUsb = new Set(), grantedHid = new Set();
  const ok = (filters) => filters?.some((f) => f.vendorId === VENDOR_ID && f.productId === PRODUCT_ID);
  let fresh = true;                                  // is there an unused click? (oneChooserPerClick only)
  const useClick = () => {
    if (!opts.oneChooserPerClick) return;
    if (!fresh) throw new DOMException('Must be handling a user gesture to show a permission request.', 'SecurityError');
    fresh = false;
  };
  // forget() drops the site's permission, like the real USBDevice.forget() / HIDDevice.forget()
  for (const x of mocks) {
    x.usbDevice.forget = async () => { await x.usbDevice.close(); grantedUsb.delete(x); };
    x.hidDevice.forget = async () => { await x.hidDevice.close(); grantedHid.delete(x); };
  }
  // The real chooser lets the user pick one device; here it hands out the first one not granted yet.
  usb.requestDevice = async ({ filters }) => {
    useClick();
    // (the real chooser also lists panels allowed before; here: one that is not open right now)
    const m = ok(filters) && (mocks.find((x) => !grantedUsb.has(x)) || mocks.find((x) => !x.usbDevice.opened));
    if (!m) throw new DOMException('No device selected.', 'NotFoundError');
    grantedUsb.add(m); return m.usbDevice;
  };
  usb.getDevices = async () => mocks.filter((m) => grantedUsb.has(m)).map((m) => m.usbDevice);
  hid.requestDevice = async ({ filters }) => {
    useClick();
    const m = !opts.blockHid && ok(filters) && mocks.find((x) => !grantedHid.has(x));
    if (!m) return [];
    grantedHid.add(m); return [m.hidDevice];
  };
  hid.getDevices = async () => mocks.filter((m) => grantedHid.has(m)).map((m) => m.hidDevice);
  for (const m of mocks) {
    m.unplug = () => {
      m.usbDevice.close();
      usb.dispatchEvent(event('disconnect', { device: m.usbDevice }));
      hid.dispatchEvent(event('disconnect', { device: m.hidDevice }));
    };
  }
  return { usb, hid, panels: mocks, userClick() { fresh = true; } };
}

/** Shortcut for one pretend panel: returns the panel's helpers plus .usb and .hid */
export function createMockPanel(opts = {}) {
  const bus = createMockPanels(1, opts);
  return Object.assign(bus.panels[0], { usb: bus.usb, hid: bus.hid, userClick: bus.userClick });
}

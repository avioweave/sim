// knobster-mock.js - a pretend Knobster V2 behind a pretend navigator.usb, for tests and the demo.
//
// It answers exactly as the real knob did in Chrome on macOS: silent until it gets a hello, then (about 4 ms later)
// one IN packet with the hello reply `0b ff 09 02 07 00 07 05 05 00 02 03` (channel 00 = 'A', 2 slots); it sends dial
// and button events only after the set-up round, one frame per IN packet, and the bytes after the count are stale
// junk left from the previous packet. Like the real USB objects, its fields are prototype getters (so
// JSON.stringify gives {} and the fields can't be assigned). Its serial number is a dummy, MOCK-0001.
import { FrameDecoder, KNOBSTER_USB_ID, DIAL_MAPPING, BUTTON_PIN, SETUP_PAYLOADS, hex } from './knobster.js';

/** The reply bytes seen on the real knob (count byte first). */
export const REAL_HELLO_REPLY_PACKET = Object.freeze([0x0b, 0xff, 0x09, 0x02, 0x07, 0x00, 0x07, 0x05, 0x05, 0x00, 0x02, 0x03]);

const domError = (name, message) => { const e = new Error(message); e.name = name; return e; };

class MockUSBEndpoint {
  #n; #dir;
  constructor(n, dir) { this.#n = n; this.#dir = dir; }
  get endpointNumber() { return this.#n; }
  get direction() { return this.#dir; }
  get type() { return 'bulk'; }
  get packetSize() { return 16; }
}
class MockUSBAlternateInterface {
  #eps = [new MockUSBEndpoint(3, 'in'), new MockUSBEndpoint(4, 'out')];
  get alternateSetting() { return 0; }
  get interfaceClass() { return 0xff; }
  get interfaceSubclass() { return 0xff; }
  get interfaceProtocol() { return 0xff; }
  get interfaceName() { return null; }
  get endpoints() { return [...this.#eps]; }
}
class MockUSBInterface {
  #alt = new MockUSBAlternateInterface(); #dev;
  constructor(dev) { this.#dev = dev; }
  get interfaceNumber() { return 0; }
  get alternate() { return this.#alt; }
  get alternates() { return [this.#alt]; }
  get claimed() { return this.#dev.claimedNow; }
}
class MockUSBConfiguration {
  #intf;
  constructor(dev) { this.#intf = new MockUSBInterface(dev); }
  get configurationValue() { return 1; }
  get configurationName() { return null; }
  get interfaces() { return [this.#intf]; }
}
class MockUSBInTransferResult {
  #data; #status;
  constructor(bytes, status = 'ok') { this.#data = new DataView(Uint8Array.from(bytes).buffer); this.#status = status; }
  get data() { return this.#data; }
  get status() { return this.#status; }
}
class MockUSBOutTransferResult {
  #n; #status;
  constructor(n, status = 'ok') { this.#n = n; this.#status = status; }
  get bytesWritten() { return this.#n; }
  get status() { return this.#status; }
}

/** A pretend Knobster V2 (USBDevice-like). */
export class MockKnobsterDevice {
  #opened = false; #config = null; #claimed = false; #cfg;
  constructor(o = {}) {
    this.#cfg = new MockUSBConfiguration(this);
    this.mock = {
      channel: o.channel ?? 0x00,
      slots: o.slots ?? 0x02,
      replyDelayMs: o.replyDelayMs ?? 4,
      ignoreHellos: o.ignoreHellos ?? 0,    // answer only after this many hellos (to test the resend)
      configured: false,
      setupSeen: new Set(),
      sent: [],                              // every OUT packet, as hex
      payloadsIn: [],                        // every payload the knob decoded from the computer
      counts: { hellos: 0, replies: 0, events: 0, dropped: 0, transfersIn: 0 },
      stale: Uint8Array.from([0x00, 0x00, 0x04, 0xec, 0x04, 0x00, 0xf0, 0x9f, 0xaa, 0x10, 0x3f, 0x00, 0x00, 0x00, 0x00, 0x00]),
    };
    this._queue = [];
    this._pending = [];
    this._decoder = new FrameDecoder();
  }
  get vendorId() { return KNOBSTER_USB_ID.vendorId; }
  get productId() { return KNOBSTER_USB_ID.productId; }
  get productName() { return 'Knobster (mock)'; }
  get manufacturerName() { return 'Sim Innovations B.V.'; }
  get serialNumber() { return 'MOCK-0001'; }
  get deviceClass() { return 0x00; }
  get deviceSubclass() { return 0x00; }
  get deviceProtocol() { return 0x00; }
  get usbVersionMajor() { return 2; }
  get usbVersionMinor() { return 0; }
  get usbVersionSubminor() { return 0; }
  get deviceVersionMajor() { return 1; }
  get deviceVersionMinor() { return 0; }
  get deviceVersionSubminor() { return 0; }
  get configurations() { return [this.#cfg]; }
  get configuration() { return this.#config; }
  get opened() { return this.#opened; }
  get claimedNow() { return this.#claimed; }

  async open() { if (this.unplugged) throw domError('NotFoundError', 'The device was disconnected.'); this.#opened = true; }
  async close() {
    this.#opened = false; this.#claimed = false;
    this.#rejectPending(domError('AbortError', 'The transfer was cancelled.'));
  }
  async selectConfiguration(v) {
    if (!this.#opened) throw domError('InvalidStateError', 'The device must be opened first.');
    if (v !== 1) throw domError('NotFoundError', 'The configuration value provided is not supported by the device.');
    this.#config = this.#cfg;
  }
  async claimInterface(n) {
    if (!this.#opened || !this.#config) throw domError('InvalidStateError', 'The device must be opened and configured first.');
    if (n !== 0) throw domError('NotFoundError', 'The interface number provided is not supported by the device in its current configuration.');
    this.#claimed = true;
  }
  async releaseInterface() { this.#claimed = false; }
  async clearHalt() {}

  /** Bulk IN: waits until the knob has a packet (as a real bulk read does). */
  transferIn(ep, length) {
    if (!this.#claimed) return Promise.reject(domError('InvalidStateError', 'The specified endpoint is not part of a claimed and selected alternate interface.'));
    if (ep !== 3) return Promise.reject(domError('NotFoundError', 'The specified endpoint number is out of range.'));
    this.mock.counts.transfersIn++;
    if (this._queue.length) return Promise.resolve(new MockUSBInTransferResult(this._queue.shift().slice(0, length)));
    return new Promise((resolve, reject) => this._pending.push({ resolve, reject, length }));
  }

  /** Bulk OUT: decodes the computer's frames and reacts like the real knob. */
  async transferOut(ep, data) {
    if (!this.#claimed) throw domError('InvalidStateError', 'The specified endpoint is not part of a claimed and selected alternate interface.');
    if (ep !== 4) throw domError('NotFoundError', 'The specified endpoint number is out of range.');
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data.buffer || data);
    this.mock.sent.push(hex(bytes));
    for (const p of this._decoder.pushPacket(bytes)) this.#receive(p);
    return new MockUSBOutTransferResult(bytes.length);
  }

  #receive(p) {
    const m = this.mock;
    m.payloadsIn.push(hex(p));
    if (p.length === 1 && p[0] === 0x01) {
      m.counts.hellos++;
      if (m.ignoreHellos > 0) { m.ignoreHellos--; return; }
      setTimeout(() => {
        const reply = [...REAL_HELLO_REPLY_PACKET];
        reply[5] = m.channel; reply[10] = m.slots;   // payload byte 2 = channel, byte 7 = slots
        m.counts.replies++;
        this._deliver(reply);
      }, m.replyDelayMs);
    } else if (p.length === 1 && p[0] === 0x16) {
      m.configured = false; m.setupSeen.clear();
    } else if (p[0] === 0x03 || p[0] === 0x04) {
      m.setupSeen.add(hex(p));
      m.configured = SETUP_PAYLOADS.every((s) => m.setupSeen.has(hex(s)));
    } else if (p.length === 2 && p[0] === 0x2a) {
      m.channel = p[1];
    }
  }

  /** Put one packet (count byte + stream bytes) on the IN pipe; the rest of the 16 bytes is stale junk. */
  _deliver(packet) {
    const buf = Uint8Array.from(this.mock.stale);
    buf.set(packet.slice(0, 16));
    this.mock.stale = buf;
    if (this._pending.length) { const w = this._pending.shift(); w.resolve(new MockUSBInTransferResult(buf.slice(0, w.length))); } else this._queue.push(buf);
  }
  #event(a, b) {
    if (!this.mock.configured || !this.#claimed) { this.mock.counts.dropped++; return false; }
    this.mock.counts.events++;
    this._deliver([0x04, 0xff, 0x02, a, b]);
    return true;
  }
  #rejectPending(e) { const p = this._pending; this._pending = []; for (const w of p) w.reject(e); this._queue = []; }

  /** Turn a dial: 'inner' / 'outer' (through DIAL_MAPPING) or a device number; steps > 0 = clockwise. */
  turn(dial, steps = 1) {
    const dev = typeof dial === 'number' ? dial : Number(Object.keys(DIAL_MAPPING).find((k) => DIAL_MAPPING[k] === dial));
    for (let i = 0; i < Math.abs(steps); i++) this.#event(steps > 0 ? 0x0b : 0x0c, dev);
  }
  press() { this.#event(0x0d, BUTTON_PIN); }
  release() { this.#event(0x0e, BUTTON_PIN); }
  click() { this.press(); this.release(); }
  unplugNow() { this.unplugged = true; this.#opened = false; this.#claimed = false; this.#rejectPending(domError('NotFoundError', 'The device was disconnected.')); }
}

/** A pretend navigator.usb with one pretend knob. */
export class MockUSB extends EventTarget {
  constructor(devices) { super(); this.devices = devices; this.granted = []; this.requests = []; this.cancelChooser = false; }
  async requestDevice(o = {}) {
    this.requests.push(o);
    if (!o || !Array.isArray(o.filters)) throw new TypeError("Failed to execute 'requestDevice' on 'USB': required member filters is undefined.");
    const ok = (d) => !o.filters.length || o.filters.some((f) => (f.vendorId == null || f.vendorId === d.vendorId) && (f.productId == null || f.productId === d.productId));
    const d = !this.cancelChooser && this.devices.find((x) => !x.unplugged && ok(x));
    if (!d) throw domError('NotFoundError', 'No device selected.');
    if (!this.granted.includes(d)) this.granted.push(d);
    return d;
  }
  async getDevices() { return this.granted.filter((d) => !d.unplugged); }
}

/** One pretend knob behind a pretend navigator.usb. Options: channel, slots, replyDelayMs, ignoreHellos. */
export function createMockKnobster(o = {}) {
  const device = new MockKnobsterDevice(o);
  const usb = new MockUSB([device]);
  return {
    usb, device,
    turn: (dial, steps) => device.turn(dial, steps),
    press: () => device.press(),
    release: () => device.release(),
    click: () => device.click(),
    get sent() { return device.mock.sent; },
    get counts() { return device.mock.counts; },
    unplug() {
      device.unplugNow();
      const e = new Event('disconnect'); e.device = device;
      usb.dispatchEvent(e);
    },
    plugIn() { device.unplugged = false; device.mock.configured = false; device.mock.setupSeen.clear(); },
  };
}

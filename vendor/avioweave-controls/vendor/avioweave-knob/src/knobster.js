// knobster.js - read a Sim Innovations Knobster V2 (USB 16d0:0e8a) over WebUSB.
//
// The Knobster is not a HID device: it has one vendor-specific interface with two 16-byte bulk endpoints, and it
// stays silent until the computer says hello and tells it which pins are dials and which pin is the button. The
// bytes come from docs/protocol.md (facts read from Sim Innovations' own libknobster, whose README says "There is no
// license in place. You can use this software as you please."). The start-up, the reply and the events were seen on
// a real Knobster V2 in Chrome on macOS; see docs/protocol.md for which rows are confirmed.
//
// Layers: each 16-byte USB packet = 1 count byte + up to 15 bytes of a byte stream (bytes after the count are stale
// junk). The stream is cut into frames: FF, length, payload, with any FF inside the payload sent twice.
//
// The device has two knobs stacked on the same center: a smaller top knob ('inner') that also pushes in as the
// button, and a larger bottom knob ('outer') under it.
import { VERSION } from './index.js';

export const KNOBSTER_USB_ID = Object.freeze({ vendorId: 0x16d0, productId: 0x0e8a });
export const KNOBSTER_FILTERS = [KNOBSTER_USB_ID];
/** Where the knob talks (seen on a real knob): configuration 1, interface 0, bulk IN endpoint 3, bulk OUT endpoint 4. */
export const KNOBSTER_USB = Object.freeze({ configuration: 1, interface: 0, endpointIn: 3, endpointOut: 4, packetSize: 16 });

// Which physical knob sends which dial number. Seen on a real Knobster V2 (Chrome on macOS): dial 0 (the maker's
// "minor") is the smaller top knob, the one that pushes in as the button; dial 1 ("major") is the larger bottom knob.
// 0B = clockwise and 0C = counter-clockwise for both. Everything else (events, values, demo) reads this table.
export const DIAL_MAPPING = Object.freeze({ 0: 'inner', 1: 'outer' });
/** The push button's pin number (the byte after 0D / 0E). */
export const BUTTON_PIN = 4;

export const MSG = Object.freeze({
  HELLO: 0x01, HELLO_REPLY: 0x02, PIN_SETUP: 0x03, DEVICE_SETUP: 0x04,
  TURN_CW: 0x0b, TURN_CCW: 0x0c, PRESS: 0x0d, RELEASE: 0x0e, RESET: 0x16, SET_CHANNEL: 0x2a,
});

export const HELLO = Object.freeze([0x01]);
export const RESET = Object.freeze([0x16]);
/** The set-up round after the hello reply, in the order sent (pins 1, 0, 2, 3 are dial pins, pin 4 the button, then the two dials). */
export const SETUP_PAYLOADS = Object.freeze([
  [0x03, 0x01, 0x04, 0x01, 0x02],
  [0x03, 0x00, 0x04, 0x01, 0x02],
  [0x03, 0x02, 0x04, 0x01, 0x02],
  [0x03, 0x03, 0x04, 0x01, 0x02],
  [0x03, 0x04, 0x05, 0x01, 0x32],
  [0x04, 0x00, 0x01, 0x02, 0x01, 0x00, 0x02],
  [0x04, 0x01, 0x01, 0x02, 0x02, 0x03, 0x02],
].map((p) => Object.freeze(p)));

/** Clears an unused dial slot n (sent only for slots 2 .. slots-1; the real knob reports 2 slots, so none). */
export const clearSlotPayload = (n) => [0x04, n & 0xff, 0x00, 0x00];
/** The full set-up round for a knob that reported `slots` dial slots. */
export function setupPayloads(slots = 2) {
  const out = SETUP_PAYLOADS.map((p) => [...p]);
  for (let n = 2; n < slots; n++) out.push(clearSlotPayload(n));
  return out;
}
/** Set-channel payload (channel 0 = 'A' .. 15 = 'P'). */
export function setChannelPayload(ch) {
  if (!Number.isInteger(ch) || ch < 0 || ch > 15) throw new RangeError('channel must be 0 (A) to 15 (P)');
  return [MSG.SET_CHANNEL, ch];
}

const LETTERS = 'ABCDEFGHIJKLMNOP';
/** 0 -> 'A' ... 15 -> 'P'; anything else -> '?'. */
export const channelLetter = (ch) => (Number.isInteger(ch) && LETTERS[ch]) || '?';
export const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');

/** One frame on the stream: FF, length (counting doubled FFs), payload with every FF doubled. */
export function encodeFrame(payload) {
  const body = [];
  for (const b of payload) { body.push(b & 0xff); if ((b & 0xff) === 0xff) body.push(0xff); }
  if (body.length >= 0xff) throw new RangeError('payload too long for one frame');
  return [0xff, body.length, ...body];
}

/** Cuts stream bytes into 16-byte OUT packets: count byte, up to 15 stream bytes, zero padding. */
export function streamPackets(stream, size = KNOBSTER_USB.packetSize) {
  const out = [];
  for (let i = 0; i < stream.length; i += size - 1) {
    const part = stream.slice(i, i + size - 1);
    const p = new Uint8Array(size);
    p[0] = part.length; p.set(part, 1);
    out.push(p);
  }
  return out;
}

/** The OUT packets for one payload. */
export const framePackets = (payload) => streamPackets(encodeFrame(payload));

/**
 * Joins IN packets into a stream and cuts it into frame payloads. Keeps partial frames between packets. Only the
 * first `count` bytes after the count byte are used; the rest of a packet is stale junk and is ignored.
 */
export class FrameDecoder {
  constructor() { this.buf = []; this.dropped = 0; }
  /** Feed one IN packet (count byte first). Returns the payloads completed by it. */
  pushPacket(packet) {
    const bytes = packet instanceof Uint8Array ? packet : Uint8Array.from(packet);
    if (!bytes.length) return [];
    const n = Math.min(bytes[0], bytes.length - 1);
    return this.pushStream(bytes.subarray(1, 1 + n));
  }
  /** Feed raw stream bytes. Returns completed payloads (doubled FFs already turned back into one). */
  pushStream(bytes) {
    for (const b of bytes) this.buf.push(b);
    const out = [];
    for (;;) {
      // find a frame start: FF followed by a byte that is not FF
      let i = 0;
      while (i < this.buf.length) {
        if (this.buf[i] !== 0xff) { i++; continue; }
        if (i + 1 >= this.buf.length) break;               // FF at the end: wait for the next byte
        if (this.buf[i + 1] === 0xff) { i += 2; continue; } // a doubled FF outside a frame: skip it
        break;
      }
      if (i) { this.dropped += Math.min(i, this.buf.length); this.buf.splice(0, i); }
      if (this.buf.length < 2) return out;
      const len = this.buf[1];
      if (this.buf.length < 2 + len) return out;           // wait for the rest of the frame
      const raw = this.buf.slice(2, 2 + len);
      const payload = [];
      let broken = -1;
      for (let k = 0; k < raw.length; k++) {
        if (raw[k] !== 0xff) { payload.push(raw[k]); continue; }
        if (raw[k + 1] === 0xff) { payload.push(0xff); k++; continue; }
        broken = k; break;                                  // a lone FF: a new frame starts there
      }
      if (broken >= 0) { this.dropped += 2 + broken; this.buf.splice(0, 2 + broken); continue; }
      this.buf.splice(0, 2 + len);
      out.push(payload);
    }
  }
  reset() { this.buf = []; }
}

/** The hello reply (id 02, 8 or 9 bytes): channel = byte 2, slots = byte 7, mode = byte 8 (missing = 1). Else null. */
export function parseHelloReply(p) {
  if (!p || p[0] !== MSG.HELLO_REPLY || (p.length !== 8 && p.length !== 9)) return null;
  return { channel: p[2], letter: channelLetter(p[2]), slots: p[7], mode: p.length === 9 ? p[8] : 1, bytes: [...p] };
}

/** Plain meaning of one payload from the knob. */
export function decodeMessage(p, dialMapping = DIAL_MAPPING) {
  const hello = parseHelloReply(p);
  if (hello) return { type: 'hello', ...hello };
  if (p.length === 2 && (p[0] === MSG.TURN_CW || p[0] === MSG.TURN_CCW)) {
    return { type: 'turn', device: p[1], dial: dialMapping[p[1]] ?? `dial ${p[1]}`, direction: p[0] === MSG.TURN_CW ? 1 : -1 };
  }
  if (p.length === 2 && (p[0] === MSG.PRESS || p[0] === MSG.RELEASE)) {
    return { type: p[0] === MSG.PRESS ? 'press' : 'release', pin: p[1] };
  }
  return { type: 'unknown', bytes: [...p] };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isKnobster = (d) => d && d.vendorId === KNOBSTER_USB_ID.vendorId && d.productId === KNOBSTER_USB_ID.productId;

/**
 * One Knobster over WebUSB.
 *
 *   const knob = new Knobster();
 *   button.onclick = async () => { await knob.connect(); };        // chooser, open, hello, set-up, then events
 *   knob.addEventListener('turn', (e) => e.detail);                // { dial: 'inner'|'outer', device: 0|1, direction: 1|-1 }
 *   knob.addEventListener('press', ...); knob.addEventListener('release', ...);
 *   knob.addEventListener('channel', (e) => e.detail.letter);     // 'A'..'P'
 *
 * Other events: 'status' {state, text}, 'hello' (the parsed reply), 'noreply' {attempt}, 'ready', 'raw' (every IN
 * packet with data), 'sent' (every OUT packet), 'message' (every decoded payload), 'error', 'disconnect'.
 */
export class Knobster extends EventTarget {
  constructor(o = {}) {
    super();
    this.usb = o.usb !== undefined ? o.usb : globalThis.navigator?.usb ?? null;
    this.dialMapping = o.dialMapping || DIAL_MAPPING;
    this.helloTimeoutMs = o.helloTimeoutMs ?? 3000;   // the maker's library waits 3000 ms, then says hello again
    this.helloTries = o.helloTries ?? Infinity;
    this.setupGapMs = o.setupGapMs ?? 20;             // gap between set-up lines (about 20 ms worked on the real knob)
    this.keepAliveMs = o.keepAliveMs ?? 100;          // the maker's library re-sends one set-up line every 100 ms
    this.emptyPollMs = o.emptyPollMs ?? 10;           // pause after an empty read, so a platform that returns at once doesn't spin
    this.device = null;
    this.state = 'closed';
    this.hello = null;
    this.channel = null;
    this.slots = null;
    this.values = { inner: 0, outer: 0, push: false };
    this.counts = { packetsIn: 0, packetsOut: 0, hellos: 0, keepAlives: 0, frames: 0 };
    this.rawLog = [];
    this.logLines = [];
    this._keepAlive = !!o.keepAlive;
    this._timer = null;
    this._waiters = [];
    this._sendChain = Promise.resolve();
    this._session = 0;
    this._onUsbDisconnect = (e) => { if (e.device && e.device === this.device) this._lost(new Error('The knob was unplugged.')); };
  }

  static support() {
    const n = globalThis.navigator;
    return { usb: !!n?.usb, secure: globalThis.isSecureContext !== false };
  }

  get letter() { return channelLetter(this.channel); }
  get opened() { return !!this.device && this.state !== 'closed'; }

  /**
   * Re-send the set-up lines, one every keepAliveMs, as the maker's library does. Off by default: on the real knob one
   * set-up round kept it reporting for several minutes with no repeats. Whether that holds across sleep is unknown.
   */
  get keepAlive() { return this._keepAlive; }
  set keepAlive(on) {
    this._keepAlive = !!on;
    if (this._keepAlive && this.state === 'ready') this._startKeepAlive();
    else this._stopKeepAlive();
  }

  /** Shows Chrome's chooser (only knobs with the Knobster's USB id), then opens the picked one. Needs a click. */
  async connect() {
    if (!this.usb) throw new Error('This browser has no WebUSB. Use Chrome or Edge on a computer, over https or localhost.');
    const device = await this.usb.requestDevice({ filters: KNOBSTER_FILTERS });
    return this.open(device);
  }

  /** Opens a knob the page was allowed before (no chooser, no click). Resolves null if there is none. */
  async reconnect() {
    if (!this.usb?.getDevices) return null;
    const device = (await this.usb.getDevices()).find(isKnobster);
    return device ? this.open(device) : null;
  }

  /**
   * Open, select configuration 1, claim interface 0, start reading, say hello, wait for the reply, send the set-up.
   * Every open (connect, reconnect, after an unplug) always redoes the hello and the set-up round: whether the knob
   * keeps its set-up across sleep or unplug is unknown.
   */
  async open(device) {
    if (this.device) await this.close();
    const session = ++this._session;
    this.device = device;
    this.hello = null; this.channel = null; this.slots = null;
    this.values = { inner: 0, outer: 0, push: false };
    this.decoder = new FrameDecoder();
    this._status('opening', 'Opening the knob');
    try {
      if (!device.opened) await device.open();
      await device.selectConfiguration(KNOBSTER_USB.configuration);
      await device.claimInterface(KNOBSTER_USB.interface);
    } catch (e) {
      this._log(`Could not open: ${e.message}`);
      try { if (device.opened) await device.close(); } catch { /* already closed */ }
      this.device = null;
      this._status('closed', 'Not connected');
      throw e;
    }
    this.usb?.addEventListener?.('disconnect', this._onUsbDisconnect);
    const id4 = (n) => (n >>> 0).toString(16).padStart(4, '0');
    this._log(`Opened ${device.productName || 'knob'} (${id4(device.vendorId)}:${id4(device.productId)}).`);
    this._readLoop(session);
    await this._startup(session);
    return this;
  }

  async _startup(session) {
    for (let attempt = 1; attempt <= this.helloTries; attempt++) {
      if (session !== this._session) throw abortError();
      this._status('waiting', attempt === 1 ? 'Saying hello' : `No answer yet, saying hello again (try ${attempt})`);
      const reply = this._waitFor('hello', this.helloTimeoutMs);
      this.counts.hellos++;
      await this._send(HELLO);
      const hello = await reply;
      if (session !== this._session) throw abortError();
      if (hello) {
        this._log(`Hello reply: ${hex(hello.bytes)} (channel ${hello.letter}, ${hello.slots} slots).`);
        await this._send(RESET);
        for (const p of setupPayloads(this.slots)) {
          await sleep(this.setupGapMs);
          if (session !== this._session) throw abortError();
          await this._send(p);
        }
        this._status('ready', `Connected, channel ${this.letter}`);
        this._emit('ready', { channel: this.channel, letter: this.letter, slots: this.slots });
        if (this._keepAlive) this._startKeepAlive();
        return;
      }
      this._log(`No hello reply within ${this.helloTimeoutMs} ms (try ${attempt}).`);
      this._emit('noreply', { attempt });
    }
    const e = new Error(`The knob did not answer the hello (${this.helloTries} tries).`);
    this._status('noreply', e.message);
    throw e;
  }

  _waitFor(type, ms) {
    return new Promise((resolve) => {
      const w = { type, resolve, timer: setTimeout(() => { this._waiters = this._waiters.filter((x) => x !== w); resolve(null); }, ms) };
      this._waiters.push(w);
    });
  }

  async _readLoop(session) {
    const { endpointIn, packetSize } = KNOBSTER_USB;
    while (session === this._session && this.device) {
      let r;
      try {
        r = await this.device.transferIn(endpointIn, packetSize);
      } catch (e) {
        if (session === this._session) this._lost(e);
        return;
      }
      if (session !== this._session) return;
      if (r.status === 'stall') { try { await this.device.clearHalt('in', endpointIn); } catch { /* next read reports it */ } continue; }
      const bytes = r.data ? new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength) : new Uint8Array(0);
      if (!bytes.length || !bytes[0]) { await sleep(this.emptyPollMs); continue; }
      this.counts.packetsIn++;
      const entry = { time: Date.now(), bytes: Uint8Array.from(bytes), count: Math.min(bytes[0], bytes.length - 1) };
      entry.hex = hex(entry.bytes);
      this.rawLog.push(entry); if (this.rawLog.length > 200) this.rawLog.shift();
      this._emit('raw', entry);
      for (const p of this.decoder.pushPacket(bytes)) this._handle(p);
    }
  }

  _handle(payload) {
    this.counts.frames++;
    const m = decodeMessage(payload, this.dialMapping);
    this._emit('message', { ...m, payload });
    if (m.type === 'hello') {
      const changed = m.channel !== this.channel;
      this.hello = m; this.channel = m.channel; this.slots = m.slots;
      this._emit('hello', m);
      if (changed) this._emit('channel', { channel: m.channel, letter: m.letter, from: 'knob' });
      for (const w of this._waiters.filter((x) => x.type === 'hello')) { clearTimeout(w.timer); w.resolve(m); }
      this._waiters = this._waiters.filter((x) => x.type !== 'hello');
    } else if (m.type === 'turn') {
      if (m.dial in this.values) this.values[m.dial] += m.direction;
      this._emit('turn', { dial: m.dial, device: m.device, direction: m.direction });
    } else if (m.type === 'press' || m.type === 'release') {
      if (m.pin === BUTTON_PIN) this.values.push = m.type === 'press';
      this._emit(m.type, { pin: m.pin, button: m.pin === BUTTON_PIN ? 'push' : `pin ${m.pin}` });
    } else {
      this._log(`Unknown message: ${hex(payload)}`);
    }
  }

  /** Queue one payload as OUT packets on endpoint 4 (sent in order). */
  _send(payload) {
    const device = this.device;
    const run = async () => {
      if (!device || this.device !== device) return;
      for (const packet of framePackets(payload)) {
        await device.transferOut(KNOBSTER_USB.endpointOut, packet);
        this.counts.packetsOut++;
        this._emit('sent', { time: Date.now(), bytes: packet, hex: hex(packet) });
      }
    };
    const p = this._sendChain.then(run);
    this._sendChain = p.catch(() => {});
    return p;
  }

  /** Ask the knob to use channel ch (0 = 'A' .. 15 = 'P'). Sends FF 02 2A ch once; the knob sends no confirmation. */
  async setChannel(ch) {
    const payload = setChannelPayload(ch);
    if (this.state !== 'ready') throw new Error('Connect the knob first.');
    await this._send(payload);
    this.channel = ch;
    this._log(`Asked for channel ${channelLetter(ch)}.`);
    this._emit('channel', { channel: ch, letter: channelLetter(ch), from: 'page' });
  }

  _startKeepAlive() {
    this._stopKeepAlive();
    let i = 0;
    this._timer = setInterval(() => {
      if (this.state !== 'ready') return;
      const list = setupPayloads(this.slots);
      this.counts.keepAlives++;
      this._send(list[i++ % list.length]).catch((e) => this._log(`Keep-alive failed: ${e.message}`));
    }, this.keepAliveMs);
    this._timer.unref?.();
  }
  _stopKeepAlive() { if (this._timer) clearInterval(this._timer); this._timer = null; }

  /** Say reset (as the maker's library does on close), release the interface and close the device. */
  async close() {
    const device = this.device;
    if (!device) return;
    const wasReady = this.state === 'ready';
    this._stopKeepAlive();
    if (wasReady) { try { await Promise.race([this._send(RESET), sleep(200)]); } catch { /* best effort */ } }
    this._session++;
    this._cancelWaiters();
    this.device = null;
    this.usb?.removeEventListener?.('disconnect', this._onUsbDisconnect);
    try { await device.releaseInterface(KNOBSTER_USB.interface); } catch { /* maybe gone */ }
    try { await device.close(); } catch { /* maybe gone */ }
    this._status('closed', 'Not connected');
    this._emit('disconnect', { reason: 'closed' });
  }

  _lost(e) {
    if (!this.device) return;
    const device = this.device;
    this._session++;
    this._stopKeepAlive();
    this._cancelWaiters();
    this.device = null;
    this.usb?.removeEventListener?.('disconnect', this._onUsbDisconnect);
    this._log(`Lost the knob: ${e.message}`);
    this._emit('error', { error: e });
    try { device.close?.().catch?.(() => {}); } catch { /* gone */ }
    this._status('closed', 'Lost the knob');
    this._emit('disconnect', { reason: 'lost', error: e });
  }

  _cancelWaiters() { for (const w of this._waiters) { clearTimeout(w.timer); w.resolve(null); } this._waiters = []; }

  _status(state, text) { this.state = state; this.statusText = text; this._emit('status', { state, text }); }
  _log(msg) {
    this.logLines.push(`${new Date().toISOString().slice(11, 23)} ${msg}`);
    if (this.logLines.length > 100) this.logLines.shift();
    this._emit('log', { message: msg });
  }
  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  /** Plain-text report for bug reports. Never includes the serial number. */
  diagnostics() {
    const d = this.device;
    return [
      `AvioWeave Knob ${VERSION} (Knobster over WebUSB)`,
      `state: ${this.state}${this.statusText ? ` (${this.statusText})` : ''}`,
      d ? `device: ${d.productName || '?'} by ${d.manufacturerName || '?'}, 0x${d.vendorId.toString(16).padStart(4, '0')}:0x${d.productId.toString(16).padStart(4, '0')}` : 'device: none',
      `hello reply: ${this.hello ? hex(this.hello.bytes) : 'none yet'}`,
      `channel: ${this.channel == null ? '-' : this.letter}, slots: ${this.slots ?? '-'}, keep-alive: ${this._keepAlive ? 'on' : 'off'}`,
      `dial mapping: dial 0 = ${this.dialMapping[0]}, dial 1 = ${this.dialMapping[1]}`,
      `counts: ${Object.entries(this.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`,
      `values: inner ${this.values.inner}, outer ${this.values.outer}, push ${this.values.push ? 'down' : 'up'}`,
      '== Last IN packets',
      ...this.rawLog.slice(-30).map((r) => `${new Date(r.time).toISOString().slice(11, 23)}  ${r.hex}`),
      '== Log',
      ...this.logLines.slice(-30),
    ].join('\n');
  }
}

function abortError() {
  const e = new Error('The connection was closed before the knob was ready.');
  e.name = 'AbortError';
  return e;
}

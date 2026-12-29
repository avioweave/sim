// panel.js - one flight instrument panel (USB 06A3:A2AE): its screen, its LEDs, its buttons and knobs.
//
// You normally don't create these yourself: FlightPanels (panels.js) finds the devices and hands you one
// FlightPanel per physical panel. Each panel has its own id, events and LEDs, so two panels never mix up.
//
// How the hardware is reached:
//   screen + LEDs   -> WebUSB, the panel's vendor-specific interface (commands and pictures on a bulk pipe)
//   buttons + knobs -> WebHID (browsers won't let WebUSB open HID interfaces, so this is a second, separate device)
//
// Events (a FlightPanel is an EventTarget):
//   'button'      detail { panel, control: 'S1'..'S6' | 'UP' | 'DOWN', pressed: true | false }
//   'knob'        detail { panel, knob: 'left' | 'right', delta: +1 clockwise | -1 }
//   'input'       detail { panel, mask, bytes, controls }   every raw report (handy for a button tester)
//   'disconnect'  detail { panel, part: 'display' | 'buttons' }
//   'log' / 'error'  detail { panel, message }
import { W, H, HEADER_BYTES, IMAGE_BYTES, initCmd, clearCmd, imageCmd, ledCmd, parseHeader, reportMask, decodeEdges, BITS, toHex, rgbaToPanel } from './protocol.js';

const REPLY_TIMEOUT_MS = 1500;
const BUTTONS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'UP', 'DOWN'];

function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what}: no reply from the panel within ${ms} ms`)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Cheap fingerprint of a picture, so an unchanged picture is not sent again (USB time is precious, see drawCanvas).
function frameHash(u8) {
  let h = 0x811c9dc5;
  for (let i = 0; i < u8.length; i += 7) { h ^= u8[i]; h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export class FlightPanel extends EventTarget {
  /**
   * @param {USBDevice} usbDevice  the panel's USB device (from navigator.usb)
   * @param {object} o  { id, minFrameMs = 200, flip = true, rgb = false, reverseKnobs = false }
   */
  constructor(usbDevice, o = {}) {
    super();
    this.usbDevice = usbDevice;
    this.id = o.id || usbDevice.serialNumber || '?';
    this.minFrameMs = o.minFrameMs ?? 200;   // a cautious default pace; the panel's real frame rate is not measured yet
    this.flip = o.flip ?? true;              // the panel wants rows bottom-up; set false if a panel shows it upside down
    this.rgb = !!o.rgb;                      // set true if red and blue come out swapped
    this.reverseKnobs = !!o.reverseKnobs;    // some panels report their knobs backwards
    this.hidDevice = null;
    this.prevMask = 0;
    this.epOut = null; this.epIn = null; this.iface = null; this.inSize = 64;
    this.waiters = []; this.queue = Promise.resolve();
    this.leds = new Map();
    this.frame = { pending: null, sending: false, lastHash: null, lastAt: -1e9, sent: 0, skipped: 0 };
    this.lastError = '';
    this.userData = {};                      // free space for the app (e.g. which gauge this panel shows)
    this._onReport = (e) => this.handleReport(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
  }

  get displayConnected() { return !!this.epOut; }
  get buttonsConnected() { return !!(this.hidDevice && this.hidDevice.opened); }
  get serialNumber() { return this.usbDevice.serialNumber || ''; }

  _emit(type, detail = {}) { const e = new Event(type); e.detail = { panel: this, ...detail }; this.dispatchEvent(e); }
  _log(message) { this._emit('log', { message }); }
  _fail(message) { this.lastError = message; this._emit('error', { message }); }

  // ---------------------------------------------------------------- opening the screen (WebUSB)
  async open() {
    const dev = this.usbDevice;
    try { await dev.open(); } catch (e) {
      throw new Error(`Could not open the panel (${e.message}). Unplug it, plug it back in and try again; quit any other program that drives it.`);
    }
    if (!dev.configuration) await dev.selectConfiguration(1);
    // The panel has two interfaces; the display is the vendor-specific one (class 0xFF).
    const ifc = dev.configuration.interfaces.find((i) => i.alternates.some((a) => a.interfaceClass === 0xff));
    if (!ifc) { await dev.close().catch(() => {}); throw new Error('No display interface found. Is this the flight instrument panel?'); }
    const alt = ifc.alternates.find((a) => a.interfaceClass === 0xff);
    try { await dev.claimInterface(ifc.interfaceNumber); } catch (e) {
      await dev.close().catch(() => {});
      throw new Error(`The browser could not claim the display interface (${e.message}). On Windows a vendor driver holds it (see README); elsewhere unplug and replug the panel.`);
    }
    if (alt.alternateSetting) await dev.selectAlternateInterface(ifc.interfaceNumber, alt.alternateSetting);
    const out = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
    const inn = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk');
    if (!out || !inn) throw new Error('The display interface is missing its bulk endpoints');
    this.iface = ifc.interfaceNumber; this.epOut = out.endpointNumber; this.epIn = inn.endpointNumber;
    this.inSize = Math.max(64, inn.packetSize || 64);
    this._log(`display open: serial "${this.serialNumber}", interface ${this.iface}, bulk OUT ${this.epOut} / IN ${this.epIn}`);
    this._startReader();
    // The vendor software sends an "init" request when a panel is plugged in. We do the same, but don't insist on
    // an answer: if none comes we log it and still try to show pictures.
    try { const r = await this.command(initCmd(), null, 'init'); this._log('init reply ' + toHex(r.raw)); } catch (e) { this._log('init: ' + e.message); }
    try { await this.command(clearCmd(), null, 'clear'); } catch (e) { this._log('clear: ' + e.message); }
    return this;
  }

  // Replies come back on the bulk IN pipe. One loop keeps a read waiting there and hands each reply to the command
  // that asked for it (replies repeat the request number). If one reply goes missing, only that command times out;
  // later replies still reach the right command.
  _startReader() {
    const myEndpoint = this.epIn;
    (async () => {
      while (this.epIn === myEndpoint && this.epIn !== null) {
        let res;
        try { res = await this.usbDevice.transferIn(this.epIn, this.inSize); } catch (e) {
          if (this.epIn !== null) this._dropDisplay('Display connection lost: ' + e.message);
          return;
        }
        const raw = res.data ? new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength) : new Uint8Array(0);
        if (raw.length < HEADER_BYTES) continue;
        const h = parseHeader(raw);
        const i = this.waiters.findIndex((w) => w.request === h.request);
        if (i >= 0) this.waiters.splice(i, 1)[0].resolve({ raw, h });
        else this._log('unexpected reply ' + toHex(raw));
      }
    })();
  }

  /** Low level: send a 44-byte header (plus data) and wait for its reply. Commands go one at a time, in order. */
  command(hdr, data = null, what = 'command') {
    const request = parseHeader(hdr).request;
    const run = async () => {
      if (!this.epOut) throw new Error('display not connected');
      let waiter;
      try {
        const reply = new Promise((resolve) => { waiter = { request, resolve }; this.waiters.push(waiter); });
        await this.usbDevice.transferOut(this.epOut, hdr);
        if (data) await this.usbDevice.transferOut(this.epOut, data);
        return await withTimeout(reply, REPLY_TIMEOUT_MS + (data ? 2000 : 0), what);
      } finally {
        const i = this.waiters.indexOf(waiter);
        if (i >= 0) this.waiters.splice(i, 1);
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch((e) => this._fail(`${what} failed: ${e.message}`));
    return p;
  }

  // ---------------------------------------------------------------- pictures
  /**
   * Show a 320 x 240 picture: pass a canvas, an OffscreenCanvas, a 2D context or ImageData.
   * Call it as often as you like (every animation frame is fine). The panel only gets a new picture when
   * the old one has arrived, at most every minFrameMs, and only if it changed. The newest picture always wins.
   * Returns true if the picture was queued.
   */
  drawCanvas(source) {
    if (!this.displayConnected) return false;
    const image = source.data ? source : (source.getImageData ? source : source.getContext('2d')).getImageData(0, 0, W, H);
    if (image.width !== W || image.height !== H) throw new Error(`picture must be ${W}x${H}, got ${image.width}x${image.height}`);
    const bytes = rgbaToPanel(image.data, new Uint8Array(IMAGE_BYTES), { flip: this.flip, rgb: this.rgb });
    const hash = frameHash(bytes);
    if (hash === this.frame.lastHash && !this.frame.pending) { this.frame.skipped++; return false; }
    this.frame.pending = { bytes, hash };
    this._pump();
    return true;
  }

  async _pump() {
    const f = this.frame;
    if (f.sending || !f.pending || !this.displayConnected) return;
    f.sending = true;
    try {
      const wait = f.lastAt + this.minFrameMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const job = f.pending; f.pending = null;     // take the newest picture at the last moment
      if (!job || !this.displayConnected) return;
      f.lastAt = Date.now();
      await this.command(imageCmd(), job.bytes, 'image');
      f.lastHash = job.hash; f.sent++;
    } catch { /* already reported through the 'error' event */ } finally {
      f.sending = false;
      if (f.pending) this._pump();
    }
  }

  /** Blank the screen. */
  clear() { this.frame.lastHash = null; return this.command(clearCmd(), null, 'clear'); }

  // ---------------------------------------------------------------- LEDs
  /** LED 1-6 = the S1-S6 buttons, 7 = up arrow, 8 = down arrow. Repeating the same value sends nothing. */
  setLed(index, on) {
    on = !!on;
    if (!this.displayConnected || this.leds.get(index) === on) return Promise.resolve(false);
    this.leds.set(index, on);
    return this.command(ledCmd(index, on), null, `led ${index}`).then(() => true, () => { this.leds.delete(index); return false; });
  }

  /** Several at once: { 1: true, 7: false } or an array of booleans (first entry = LED 1). */
  setLeds(map) {
    const list = Array.isArray(map) ? map.map((v, i) => [i + 1, v]) : Object.entries(map).map(([k, v]) => [+k, v]);
    return Promise.all(list.map(([i, v]) => this.setLed(i, v)));
  }

  // ---------------------------------------------------------------- buttons and knobs (WebHID)
  async attachButtons(hidDevice) {
    if (!hidDevice.opened) await hidDevice.open();
    hidDevice.addEventListener('inputreport', this._onReport);
    this.hidDevice = hidDevice; this.prevMask = 0;
    this._log(`buttons linked to panel ${this.id}`);
    return this;
  }

  /** Turn one raw 2-byte report into 'button' and 'knob' events. Public so other transports can reuse it. */
  handleReport(bytes) {
    const mask = reportMask(bytes), prev = this.prevMask;
    this.prevMask = mask;
    const controls = decodeEdges(prev, mask, this.reverseKnobs);
    this._emit('input', { mask, bytes, controls });
    for (const c of controls) {
      const knob = /^(LEFT|RIGHT)_(CCW|CW)$/.exec(c);
      if (knob) this._emit('knob', { knob: knob[1].toLowerCase(), delta: knob[2] === 'CW' ? 1 : -1 });
      else this._emit('button', { control: c, pressed: true });
    }
    for (const b of BUTTONS) if ((prev & BITS[b]) && !(mask & BITS[b])) this._emit('button', { control: b, pressed: false });
  }

  // ---------------------------------------------------------------- closing
  async close() {
    if (this.displayConnected) {
      try { await this.setLeds(new Array(8).fill(false)); await this.clear(); } catch { /* unplugged */ }
      const dev = this.usbDevice, iface = this.iface;
      this._dropDisplay('');
      try { await dev.releaseInterface(iface); } catch { /* ignore */ }
      try { await dev.close(); } catch { /* ignore */ }
    }
    if (this.hidDevice) {
      this.hidDevice.removeEventListener('inputreport', this._onReport);
      try { await this.hidDevice.close(); } catch { /* ignore */ }
      this._dropButtons();
    }
  }

  /** Close the panel and make the browser forget it, so the next Connect shows the choosers again. */
  async forget() {
    const usb = this.usbDevice, hid = this.hidDevice;
    await this.close();
    try { await usb?.forget?.(); } catch { /* older Chrome: no forget() */ }
    try { await hid?.forget?.(); } catch { /* ignore */ }
  }

  _dropDisplay(message) {
    const was = this.displayConnected;
    this.epOut = null; this.epIn = null; this.queue = Promise.resolve();
    this.frame.pending = null; this.frame.sending = false;
    if (message) this._fail(message);
    if (was) this._emit('disconnect', { part: 'display' });
  }

  _dropButtons() {
    const was = !!this.hidDevice;
    if (this.hidDevice) this.hidDevice.removeEventListener('inputreport', this._onReport);
    this.hidDevice = null;
    if (was) this._emit('disconnect', { part: 'buttons' });
  }
}

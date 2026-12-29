// panel.js - one multi panel (USB 06A3:0D06): its switches, knob, buttons, flaps lever and trim wheel, its two
// 5-digit displays and its eight button lights.
//
// You normally don't create these yourself: MultiPanels (panels.js) finds the devices and hands you one MultiPanel
// per physical panel. Everything goes through ONE WebHID device, so there is nothing to pair: one pick in the
// browser's chooser = one panel.
//
// Events (a MultiPanel is an EventTarget; every detail also has `panel`):
//   'mode'          { mode: 'ALT' | 'VS' | 'IAS' | 'HDG' | 'CRS' }     the selector moved
//   'knob'          { delta: +1 clockwise | -1 }                       one click of the knob
//   'button'        { control: 'AP' | 'HDG' | 'NAV' | 'IAS' | 'ALT' | 'VS' | 'APR' | 'REV', pressed }
//   'autothrottle'  { armed: true | false }                            the ARM / OFF switch
//   'flaps'         { position: 'up' | 'center' | 'down' }             the spring-loaded lever
//   'trim'          { delta: +1 nose up | -1 nose down }               one click of the pitch trim wheel
//   'input'         { bytes, value, state }                            every raw report (for testers and logs)
//   'disconnect', 'log', 'error' { message }
import { REPORT_BYTES, BUTTONS, decodeInput, inputValue, buildReport, decodeReport } from './protocol.js';

export class MultiPanel extends EventTarget {
  /**
   * @param {HIDDevice} hidDevice  the panel (from navigator.hid)
   * @param {object} o  { id, reverseKnob = false, reverseTrim = false }
   */
  constructor(hidDevice, o = {}) {
    super();
    this.hidDevice = hidDevice;
    this.id = o.id || 'panel';
    this.number = o.number || 0;               // 1, 2, 3 ... (MultiPanels gives the lowest free number)
    this.reverseKnob = !!o.reverseKnob;        // in case a panel reports the knob backwards
    this.reverseTrim = !!o.reverseTrim;        // the sources disagree on the trim bits (see protocol.js)
    this.state = { mode: null, buttons: Object.fromEntries(BUTTONS.map((b) => [b, false])), autoThrottle: false, flaps: 'center' };
    this.prev = null;                          // last report, to spot changes
    this.output = { top: '', bottom: '', leds: {} };   // what the app asked to show
    this.sent = null;                          // bytes of the last report the panel accepted
    this.sending = false;
    this.userData = {};                        // free space for your app
    this._onReport = (e) => this.handleReport(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
  }

  get connected() { return !!this.hidDevice?.opened; }
  get mode() { return this.state.mode; }

  _emit(type, detail = {}) { const e = new Event(type); e.detail = { panel: this, ...detail }; this.dispatchEvent(e); }
  _log(message) { this._emit('log', { message }); }

  async open() {
    try { if (!this.hidDevice.opened) await this.hidDevice.open(); } catch (e) {
      throw new Error(`Could not open the panel (${e.message}). Quit any other program that uses it, unplug it, plug it back in and try again.`);
    }
    this.hidDevice.addEventListener('inputreport', this._onReport);
    this.featureBytes = featureLength(this.hidDevice) || REPORT_BYTES;
    this._log(`open: ${this.hidDevice.productName || 'multi panel'}, feature report ${this.featureBytes} bytes`);
    this.sent = null;
    this._flush();                             // blank display and lights, so old digits from another program go away
    await this.readSwitches();                 // learn where the dial and switches are, before anything is touched
    return this;
  }

  /**
   * Ask the panel where its switches are right now. The panel only sends input when something changes, but asking
   * it for feature report 0 returns its 3 switch bytes (seen on the real panel: `10 00 00` with the dial on CRS).
   * The answer goes through handleReport, so `mode`, `autothrottle` and `flaps` events fire as if it had just
   * been reported. Returns the decoded switches, or null if the browser or panel can't answer (then `mode` stays
   * null until the first touch, as before).
   */
  async readSwitches() {
    if (!this.hidDevice.receiveFeatureReport) return null;
    let u8;
    try {
      const v = await this.hidDevice.receiveFeatureReport(0);
      u8 = new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice(0, 3);
    } catch (e) { this._log(`could not read the switches on open (${e.message})`); return null; }
    // only trust an answer that looks like switch bytes: exactly one dial position set
    if (u8.length < 3 || !decodeInput(u8).mode) { this._log(`switch read on open looked wrong (${Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join(' ')}), ignored`); return null; }
    // knob and trim bits are pulses: a stale one must not count as a click
    u8[0] &= ~0x60; u8[2] &= ~0x0c;
    if (!this.prev) this.handleReport(u8);     // a real report that arrived meanwhile is newer: keep it
    return decodeInput(u8);
  }

  // ---------------------------------------------------------------- input
  handleReport(bytes) {
    const now = decodeInput(bytes);
    const old = this.prev || { mode: null, buttons: {}, autoThrottle: null, flaps: null, knobCW: false, knobCCW: false, trimUp: false, trimDown: false };
    this.prev = now;
    this.state = { mode: now.mode || this.state.mode, buttons: now.buttons, autoThrottle: now.autoThrottle, flaps: now.flaps };
    this._emit('input', { bytes, value: inputValue(bytes), state: this.state });
    if (now.mode && now.mode !== old.mode) this._emit('mode', { mode: now.mode });
    if (now.autoThrottle !== old.autoThrottle) this._emit('autothrottle', { armed: now.autoThrottle });
    if (now.flaps !== old.flaps && (old.flaps !== null || now.flaps !== 'center')) this._emit('flaps', { position: now.flaps });
    for (const b of BUTTONS) if (now.buttons[b] !== !!old.buttons[b]) this._emit('button', { control: b, pressed: now.buttons[b] });
    // knob and trim: a pulse counts once, when its bit appears
    const knob = (now.knobCW && !old.knobCW ? 1 : 0) - (now.knobCCW && !old.knobCCW ? 1 : 0);
    if (knob) this._emit('knob', { delta: this.reverseKnob ? -knob : knob });
    const trim = (now.trimUp && !old.trimUp ? 1 : 0) - (now.trimDown && !old.trimDown ? 1 : 0);
    if (trim) this._emit('trim', { delta: this.reverseTrim ? -trim : trim });
  }

  // ---------------------------------------------------------------- output
  /** Show a number or text on each row ('' or null = blank). Up to 5 characters of 0-9, space and '-'. */
  setDisplay(top, bottom = '') {
    buildReport(top, bottom);                  // throws now (not later inside the USB queue) if a value can't show
    const t = this._target();
    t.top = top; t.bottom = bottom;
    this._flush();
  }
  /** Turn one button light on or off: 'AP', 'HDG', 'NAV', 'IAS', 'ALT', 'VS', 'APR', 'REV' */
  setLed(name, on) { this.setLeds({ [name]: on }); }
  /** Set several lights at once: { AP: true, HDG: false } (lights not listed keep their state) */
  setLeds(map) {
    const t = this._target();
    t.leds = { ...t.leds };
    for (const [k, v] of Object.entries(map)) t.leds[k] = !!v;
    this._flush();
  }
  /** Blank both rows and turn every light off. Per fpanels, an all-blank display also turns off the row labels. */
  clear() { Object.assign(this._target(), { top: '', bottom: '', leds: {} }); this._flush(); }
  /**
   * For testers: send these exact 12 bytes (top digits 0-4, bottom digits 5-9, light bits 10, spare 11) and keep
   * sending them instead of what setDisplay()/setLeds() ask for, until stopRaw(). Values the public sources don't
   * describe (anything but 0-9, 0x0E minus, 0x0F blank in the digit bytes) are allowed here on purpose, so you can see
   * for yourself what your panel does with them. Nothing is known to be unsafe, but nothing is promised either.
   */
  sendRaw(bytes) {
    const raw = new Uint8Array(REPORT_BYTES);
    raw.set(Array.from(bytes, (b) => Math.max(0, Math.min(255, Number(b) | 0))).slice(0, REPORT_BYTES));
    this.raw = raw;
    this._flush();
  }
  /** Go back to showing what setDisplay()/setLeds() asked for. */
  stopRaw() { this.raw = null; this.sent = null; this._flush(); }

  // While identify() shows the panel number, app updates are kept aside and shown when it ends.
  _target() { return this._identifyTimer ? this._keep : this.output; }
  /** What the panel shows right now (decoded from the last bytes it accepted), e.g. for an on-page mirror. */
  get shown() { return this.sent ? decodeReport(this.sent) : null; }

  /** Show the panel's number on its display and flash all lights for `ms`, to find which panel is which. */
  identify(ms = 3000) {
    if (!this._identifyTimer) this._keep = this.output;   // pressing Identify twice still restores the real output
    this.output = { top: String(this.number || 1), bottom: '-----', leds: { AP: true, HDG: true, NAV: true, IAS: true, ALT: true, VS: true, APR: true, REV: true } };
    this._flush();
    clearTimeout(this._identifyTimer);
    this._identifyTimer = setTimeout(() => { this._identifyTimer = null; this.output = this._keep; this._flush(); }, ms);
  }

  // One report on its way at a time. Anything set while it travels is sent next (newest wins); a report that
  // matches the last one sent is skipped, so apps can call setDisplay() every frame for free.
  async _flush() {
    if (this.sending || !this.connected) return;
    const report = this.raw ? this.raw.slice() : buildReport(this.output.top, this.output.bottom, this.output.leds);
    if (this.sent && report.every((b, i) => b === this.sent[i])) return;
    this.sending = true;
    try {
      // send exactly as many bytes as the panel's descriptor asks for (12 per the sources), padded with zeros
      const data = new Uint8Array(this.featureBytes || REPORT_BYTES);
      data.set(report.slice(0, data.length));
      await this.hidDevice.sendFeatureReport(0, data);
      this.sent = report;
    } catch (e) {
      this.sent = null;
      this._emit('error', { message: `Could not update the display (${e.message})` });
      this.sending = false;
      return;
    }
    this.sending = false;
    this._flush();                             // something newer may have been set meanwhile
  }

  /** Resolves when everything set so far has reached the panel (handy in tests). */
  async settled() { while (this.sending) await new Promise((r) => setTimeout(r, 1)); }

  async close() {
    if (this.closed) return;                   // a forget() and an unplug event can both arrive
    this.closed = true;
    clearTimeout(this._identifyTimer);
    this.hidDevice.removeEventListener('inputreport', this._onReport);
    try { if (this.hidDevice.opened) await this.hidDevice.close(); } catch { /* already gone */ }
    this._emit('disconnect');
  }

  /** Close, and make the browser forget the permission, so the next connect() shows the chooser again. */
  async forget() { await this.close(); await this.hidDevice.forget?.(); }
}

// How many bytes the panel's feature report has, from the HID report descriptor Chrome hands us
// (sum of reportSize x reportCount bits). Null if the browser does not say.
function featureLength(dev) {
  for (const c of dev.collections || []) {
    const r = (c.featureReports || []).find((x) => (x.reportId || 0) === 0);
    if (r?.items?.length) return Math.ceil(r.items.reduce((n, it) => n + (it.reportSize || 0) * (it.reportCount || 0), 0) / 8) || null;
  }
  return null;
}

// panel.js - one radio panel (USB 06A3:0D05): its two mode selectors, two ACT/STBY buttons, two concentric
// tuning knobs (each with an inner and an outer ring) and its four 5-digit windows.
//
// You normally don't create these yourself: RadioPanels (panels.js) finds the devices and hands you one RadioPanel
// per physical panel. Everything goes through ONE WebHID device, so there is nothing to pair: one pick in the
// browser's chooser = one panel.
//
// Events (a RadioPanel is an EventTarget; every detail also has `panel`):
//   'mode'    { row: 'top' | 'bottom', mode: 'COM1' | 'COM2' | 'NAV1' | 'NAV2' | 'ADF' | 'DME' | 'XPDR' }
//   'knob'    { row, ring: 'inner' | 'outer', delta: +1 clockwise | -1 }       one click of a knob ring
//   'swap'    { row, pressed: true | false }                                    the ACT/STBY button
//   'input'   { bytes, value, state }                                          every raw report (for testers)
// Right after open() both rows' modes are known if the panel answered readSwitches(); otherwise null until a touch.
//   'disconnect', 'log', 'error' { message }
import { REPORT_BYTES, ROWS, decodeInput, inputValue, buildReport, decodeReport, toHex } from './protocol.js';

const RINGS = [['inner', 'innerCW', 'innerCCW'], ['outer', 'outerCW', 'outerCCW']];

export class RadioPanel extends EventTarget {
  /**
   * @param {HIDDevice} hidDevice  the panel (from navigator.hid)
   * @param {object} o  { id, number, reverseKnobs = false }
   */
  constructor(hidDevice, o = {}) {
    super();
    this.hidDevice = hidDevice;
    this.id = o.id || 'panel';
    this.number = o.number || 0;               // 1, 2, 3 ... (RadioPanels gives the lowest free number)
    this.reverseKnobs = !!o.reverseKnobs;      // in case a panel reports its knobs backwards
    this.state = { top: { mode: null, swap: false }, bottom: { mode: null, swap: false } };
    this.prev = null;                          // last report, to spot changes
    this.output = {};                          // what the app asked to show: { topActive: '118.00', ... }
    this.sent = null;                          // bytes of the last report the panel accepted
    this.sending = false;
    this.userData = {};                        // free space for your app
    this._onReport = (e) => this.handleReport(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
  }

  get connected() { return !!this.hidDevice?.opened; }
  /** Where the two selectors point: { top: 'COM1' | ... | null, bottom: ... } (null until first reported). */
  get modes() { return { top: this.state.top.mode, bottom: this.state.bottom.mode }; }

  _emit(type, detail = {}) { const e = new Event(type); e.detail = { panel: this, ...detail }; this.dispatchEvent(e); }
  _log(message) { this._emit('log', { message }); }

  async open() {
    try { if (!this.hidDevice.opened) await this.hidDevice.open(); } catch (e) {
      throw new Error(`Could not open the panel (${e.message}). Quit any other program that uses it, unplug it, plug it back in and try again.`);
    }
    this.hidDevice.addEventListener('inputreport', this._onReport);
    this.featureBytes = featureLength(this.hidDevice) || REPORT_BYTES;
    this._log(`open: ${this.hidDevice.productName || 'radio panel'}, feature report ${this.featureBytes} bytes`);
    this.sent = null;
    this._flush();                             // blank all four windows, so old digits from another program go away
    await this.readSwitches();                 // try to learn where both selectors point before anything is touched
    return this;
  }

  /**
   * Ask the panel where its selectors are right now. The panel only sends input when something changes, so without
   * this both modes stay null until the first touch. On the multi panel (same family) asking for feature report 0
   * returns the switch bytes; that is seen on real radio and multi panels. So the answer is
   * only trusted when it looks like switch bytes (exactly one position set in EACH row); otherwise nothing changes.
   * Returns the decoded state, or null when the browser or panel can't answer or the answer looks wrong.
   */
  async readSwitches() {
    if (!this.hidDevice.receiveFeatureReport) return null;
    let u8;
    try {
      const v = await this.hidDevice.receiveFeatureReport(0);
      u8 = new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice(0, 3);
    } catch (e) { this._log(`could not read the selectors on open (${e.message})`); return null; }
    const d = u8.length === 3 ? decodeInput(u8) : null;
    if (!d?.top.mode || !d?.bottom.mode) { this._log(`selector read on open looked wrong (${toHex(u8)}), ignored`); return null; }
    u8[2] = 0;                                 // knob bits are pulses: a stale one must not count as a click
    if (!this.prev) this.handleReport(u8);     // a real report that arrived meanwhile is newer: keep it
    return decodeInput(u8);
  }

  // ---------------------------------------------------------------- input
  handleReport(bytes) {
    const now = decodeInput(bytes);
    const old = this.prev;
    this.prev = now;
    // Did anything besides the knobs change? (bytes 0 and 1 hold the selectors and buttons)
    const sameOtherwise = !!old && ROWS.every((r) => now[r].mode === old[r].mode && now[r].swap === old[r].swap);
    for (const row of ROWS) this.state[row] = { mode: now[row].mode || this.state[row].mode, swap: now[row].swap };
    this._emit('input', { bytes, value: inputValue(bytes), state: this.state });

    for (const row of ROWS) {
      const n = now[row], o = old?.[row];
      if (n.mode && n.mode !== o?.mode) this._emit('mode', { row, mode: n.mode });
      if (n.swap !== !!o?.swap && (o || n.swap)) this._emit('swap', { row, pressed: n.swap });
      // Knob clicks. SaitekBridge says each click sends a report with the bit set and then one with it cleared;
      // saitek-plugin-xplane says one report per click. Counting a click when the bit appears, OR when the bit is
      // still set in a report where nothing else changed (the panel only sends on change, so an identical report
      // means another click), works for both descriptions without counting one click twice.
      for (const [ring, cw, ccw] of RINGS) {
        const step = (n[cw] && (!o?.[cw] || sameOtherwise) ? 1 : 0) - (n[ccw] && (!o?.[ccw] || sameOtherwise) ? 1 : 0);
        if (step) this._emit('knob', { row, ring, delta: this.reverseKnobs ? -step : step });
      }
    }
  }

  // ---------------------------------------------------------------- output
  /**
   * Show text in one row's two windows ('' or null = blank). Up to 5 digits each; '.' lights the decimal point
   * of the digit before it. Example: panel.setRow('top', '118.00', '121.50')
   */
  setRow(row, active, standby = '') {
    if (!ROWS.includes(row)) throw new RangeError(`row must be 'top' or 'bottom', not "${row}"`);
    this.setWindows({ [row + 'Active']: active, [row + 'Standby']: standby });
  }
  /** Set any of the four windows at once: { topActive, topStandby, bottomActive, bottomStandby } (others keep). */
  setWindows(map) {
    const t = this._target();
    const next = { ...t, ...map };
    buildReport(next);                         // throws now (not later inside the USB queue) if a value can't show
    Object.assign(t, map);
    this._flush();
  }
  /** Blank all four windows. */
  clear() { const t = this._target(); for (const k of Object.keys(t)) delete t[k]; this._flush(); }
  /**
   * For testers: send these exact 22 bytes (top active 0-4, top standby 5-9, bottom active 10-14, bottom standby
   * 15-19, unused 20-21) and keep sending them instead of what setRow()/setWindows() ask for, until stopRaw().
   * Values the sources don't describe are allowed here on purpose, so you can see what your own panel does with
   * them. Nothing is known to be unsafe, but nothing is promised either.
   */
  sendRaw(bytes) {
    const raw = new Uint8Array(REPORT_BYTES);
    raw.set(Array.from(bytes, (b) => Math.max(0, Math.min(255, Number(b) | 0))).slice(0, REPORT_BYTES));
    this.raw = raw;
    this._flush();
  }
  /** Go back to showing what setRow()/setWindows() asked for. */
  stopRaw() { this.raw = null; this.sent = null; this._flush(); }
  // While identify() shows the panel number, app updates are kept aside and shown when it ends.
  _target() { return this._identifyTimer ? this._keep : this.output; }
  /** What the panel shows right now (decoded from the last bytes it accepted), e.g. for an on-page mirror. */
  get shown() { return this.sent ? decodeReport(this.sent) : null; }

  /** Show the panel's number in all 20 digits for `ms`, to find which panel is which. */
  identify(ms = 3000) {
    if (!this._identifyTimer) this._keep = this.output;   // pressing Identify twice still restores the real output
    const n = String(this.number || 1).slice(-1).repeat(5);
    this.output = { topActive: n, topStandby: n, bottomActive: n, bottomStandby: n };
    this._flush();
    clearTimeout(this._identifyTimer);
    this._identifyTimer = setTimeout(() => { this._identifyTimer = null; this.output = this._keep; this._flush(); }, ms);
  }

  // One report on its way at a time. Anything set while it travels is sent next (newest wins); a report that
  // matches the last one sent is skipped, so apps can call setRow() every frame for free.
  async _flush() {
    if (this.sending || !this.connected) return;
    const report = this.raw ? this.raw.slice() : buildReport(this.output);
    if (this.sent && report.every((b, i) => b === this.sent[i])) return;
    this.sending = true;
    try {
      // send exactly as many bytes as the panel's descriptor asks for (22 per the sources), padded with zeros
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

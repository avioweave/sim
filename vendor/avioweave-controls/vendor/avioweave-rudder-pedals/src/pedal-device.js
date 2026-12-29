// pedal-device.js - one set of rudder pedals: reads its reports, keeps the raw numbers and the calibrated values,
// and tells the page when anything changes.
//
//   pedals.addEventListener('change', (e) => {
//     const { rudder, leftBrake, rightBrake, raw } = e.detail;   // -1..1, 0..1, 0..1, { x, y, rz }
//   });
//
// Events (each has e.detail):
//   'change'     { rudder, leftBrake, rightBrake, raw, changed: ['rudder', ...] }   a calibrated value changed
//   'rudder'     { value, raw }                    the rudder value changed
//   'brake'      { side: 'left' | 'right', value, raw }   a toe brake value changed
//   'report'     { bytes, raw, time, repeat }      every input report (bytes null on the Gamepad API path)
//   'log'        { message }                       plain-words notes (opened, layout problems, ...)
//   'disconnect' { device }                        unplugged, closed or forgotten
// Read-only: nothing is ever sent to the pedals (they have no output or feature report).

import { unpackReport, toHex, rawText, FIELDS, RAW_MAX } from './report.js';
import { DEFAULT_CALIBRATION, DEFAULT_AXES, CONTROLS, normCalibration, normAxes, pedalValues } from './calibration.js';
import { describeDevice, layoutProblems, isPedals } from './descriptor.js';
import { buildReportText } from './report-text.js';

const freshSeen = () => Object.fromEntries(FIELDS.map((f) => [f.key, { min: null, max: null }]));

export class PedalDevice extends EventTarget {
  /**
   * @param {object} o { hidDevice (WebHID device; none on the Gamepad path), number, id, calibration (partial ok),
   *   axes (partial ok), library (name + version for reports), keepReports (how many recent reports to keep, 20),
   *   source ('hid' | 'gamepad'), gamepadId }
   */
  constructor(o = {}) {
    super();
    this.hidDevice = o.hidDevice || null;
    this.source = o.source || (this.hidDevice ? 'hid' : 'gamepad');
    this.number = o.number || 1;
    this.id = o.id || `pedals ${this.number}`;
    this.gamepadId = o.gamepadId || null;
    this.library = o.library || 'AvioWeave Rudder Pedals';
    this.keepReports = o.keepReports ?? 20;
    this._calibration = normCalibration(o.calibration || {});
    this._axes = normAxes(o.axes || {});
    this.raw = null;                                   // { x, y, rz } from the last report, null until one arrives
    this.values = { rudder: 0, leftBrake: 0, rightBrake: 0 };
    this.seen = freshSeen();                           // smallest and largest raw number seen per field
    this.lastReports = [];                             // newest first: { time, bytes, raw }
    this.stats = { reports: 0, changed: 0 };
    this.logLines = [];
    this.closed = false;
    this.userData = {};                                // free for the page to use
    this._onReport = (e) => this.handleReport(e.reportId, e.data, Date.now());
  }

  /** Product name, ids and source, for display. */
  get info() {
    const d = this.hidDevice;
    return { productName: d?.productName || this.gamepadId || '', vendorId: d?.vendorId ?? null, productId: d?.productId ?? null, source: this.source };
  }

  /** The device's own description as text (WebHID only; empty on the Gamepad path). */
  get descriptorText() { return this.hidDevice ? describeDevice(this.hidDevice) : ''; }

  get calibration() { return this._calibration; }
  set calibration(c) { this.setCalibration(c); }
  get axes() { return this._axes; }
  set axes(a) { this.setAxes(a); }

  /** Change part of the calibration ({ rudder: { deadzone: 0.05 } }); values are recomputed at once. */
  setCalibration(patch = {}) {
    this._calibration = normCalibration(patch, this._calibration);
    this._recompute();
    return this._calibration;
  }

  /** Back to the starting calibration. */
  resetCalibration() {
    this._calibration = normCalibration({});
    this._recompute();
    return this._calibration;
  }

  /** Change which raw field drives which control ({ leftBrake: 'y', rightBrake: 'x' }). */
  setAxes(patch = {}) {
    this._axes = normAxes(patch, this._axes);
    this._recompute();
    return this._axes;
  }

  /** Swap the left and right toe brakes (if pressing your left toe moves the right brake). */
  swapBrakes() { return this.setAxes({ leftBrake: this._axes.rightBrake, rightBrake: this._axes.leftBrake }); }

  /** Forget the smallest/largest raw numbers seen (start a new calibration sweep). */
  resetSeen() { this.seen = freshSeen(); if (this.raw) this._track(this.raw); }

  log(message) {
    this.logLines.push(message);
    if (this.logLines.length > 50) this.logLines.shift();
    this._emit('log', { message });
  }

  _emit(type, detail) { const e = new Event(type); e.detail = detail; this.dispatchEvent(e); }

  /** Opens the WebHID device and starts listening. The Gamepad path has nothing to open. */
  async open() {
    if (!this.hidDevice) return this;
    // never decode another device's report as pedal fields (RudderPedals already filters; this guards direct use)
    if (!isPedals(this.hidDevice) && layoutProblems(this.hidDevice.collections).length) {
      const err = new Error(`This is "${this.hidDevice.productName}", not the rudder pedals. Click Forget and pick the pedals.`);
      err.name = 'WrongDeviceError';
      throw err;
    }
    if (!this.hidDevice.opened) await this.hidDevice.open();
    this.hidDevice.addEventListener('inputreport', this._onReport);
    const d = this.hidDevice;
    this.log(`opened "${d.productName}" vendor 0x${d.vendorId.toString(16).padStart(4, '0')} product 0x${d.productId.toString(16).padStart(4, '0')}`);
    for (const p of layoutProblems(d.collections)) this.log(`warning: ${p} Values may be wrong; please send a Copy report.`);
    return this;
  }

  /** One WebHID input report (report id, DataView). Reports with another id are ignored. */
  handleReport(reportId, data, time = Date.now()) {
    if (this.closed || reportId !== 0) return;
    let raw;
    try { raw = unpackReport(data); } catch (err) { this.log(`skipped a report: ${err.message}`); return; }
    this.handleRaw(raw, toHex(data), time);
  }

  /** Raw numbers from any path (WebHID, Gamepad API, tests). bytes = the hex text of the report, if there is one. */
  handleRaw(raw, bytes = null, time = Date.now()) {
    if (this.closed) return;
    const r = {};
    for (const f of FIELDS) r[f.key] = Math.min(f.max, Math.max(0, Math.round(raw?.[f.key] ?? 0)));
    const repeat = !!this.raw && FIELDS.every((f) => this.raw[f.key] === r[f.key]);
    this.stats.reports++;
    if (!repeat) this.stats.changed++;
    this.raw = r;
    this._track(r);
    this.lastReports.unshift({ time, bytes, raw: r });
    if (this.lastReports.length > this.keepReports) this.lastReports.length = this.keepReports;
    this._emit('report', { bytes, raw: { ...r }, time, repeat });
    if (!repeat) this._recompute();
  }

  _track(r) {
    for (const f of FIELDS) {
      const s = this.seen[f.key], v = r[f.key];
      if (s.min === null || v < s.min) s.min = v;
      if (s.max === null || v > s.max) s.max = v;
    }
  }

  _recompute() {
    if (!this.raw) return;
    const next = pedalValues(this.raw, this._calibration, this._axes);
    const changed = CONTROLS.filter((c) => next[c] !== this.values[c]);
    if (!changed.length) return;
    this.values = next;
    const raw = { ...this.raw };
    if (changed.includes('rudder')) this._emit('rudder', { value: next.rudder, raw: raw[this._axes.rudder] });
    if (changed.includes('leftBrake')) this._emit('brake', { side: 'left', value: next.leftBrake, raw: raw[this._axes.leftBrake] });
    if (changed.includes('rightBrake')) this._emit('brake', { side: 'right', value: next.rightBrake, raw: raw[this._axes.rightBrake] });
    this._emit('change', { ...next, raw, changed });
  }

  /** The clipboard text report: browser, ids, description, calibration, last reports, smallest/largest seen. */
  reportText(o = {}) { return buildReportText(this, o); }

  /** One line for a status area: 'X 0 Y 0 Rz 256 (00 00 40)'. */
  get rawLine() {
    const last = this.lastReports[0];
    return this.raw ? `${rawText(this.raw)}${last?.bytes ? ` (${last.bytes})` : ''}` : 'Move a pedal to begin (the pedals report only when something moves)';
  }

  /** Stop listening and close the device. */
  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.hidDevice) {
      this.hidDevice.removeEventListener('inputreport', this._onReport);
      try { if (this.hidDevice.opened) await this.hidDevice.close(); } catch { /* already gone */ }
    }
    this._emit('disconnect', { device: this });
  }

  /** Close and make the browser forget its permission for these pedals (the chooser asks again next time). */
  async forget() {
    await this.close();
    try { await this.hidDevice?.forget?.(); } catch { /* older browsers */ }
  }
}

export { RAW_MAX, DEFAULT_CALIBRATION, DEFAULT_AXES };

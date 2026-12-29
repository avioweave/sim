// hotas-part.js - one part of the set (the stick or the throttle): its axes, hats and buttons, decoded by following
// the part's own description.
//
// You normally don't create these yourself: Hotas (hotas.js) finds the devices and hands you one HotasPart per
// part. A part gets input one of two ways, both turned into the same "frame" ({ raw, hats, buttons }):
//   - WebHID (the normal way): every report, decoded with the layout read from the device's description at open.
//   - Gamepad API (fallback): the browser's own view; the axis numbers are a guess (see gamepad.js).
//
// Events (every detail also has `part`):
//   'axis'    { axis: 'X' | 'Rz' | ..., name: 'roll' | 'twist' | 'power' | null, value, raw }
//             value -1..1 for centered axes (the stick), 0..1 for levers (the throttle)
//   'button'  { number, pressed, label, bits: 'byte 6 bit 4' }
//   'hat'     { hat: 'Hat', direction: 'up' | ... | 'center' }
//   'mode'    { position: 'M1' | 'M2' | 'S1' | null, previous }   throttle MODE knob
//   'slide'   { side: 'right' | 'left' }                          throttle SLD slide switch
// The throttle's named values also include `power` (0..1): the average of the two levers' power on the printed scale
// (0 at the back stop, 1 at mark 100; see lever-scale.js), or the left lever alone when linkLevers is on. state.levers
// has each lever's { mark, power, extra, extraLine, markText, powerText }. named.left / named.right stay the
// calibrated lever positions over the whole travel (0 back stop, 1 forward stop).
//   'input'   { state, bytes, changes, significant }   every report whose bytes differ from the last one
//   'change'  { changes: [...] }          the axis / button / hat events of one report together
//
// Jitter: a real stick's 16-bit X and Y (and 12-bit twist) wobble on their own, so reports stream in even when
// nobody touches it. Every report is decoded (state is always exact), but an 'axis' event only fires when that axis
// has moved at least `significantPercent` of its range (default 1%) from the value last sent; slow drift still
// counts once it adds up. Buttons and hats always count (see jitter.js). Smoothing (time constant in seconds, by
// raw axis; default 0.05 s on the stick's X, Y and Rz) is applied by tick(now), which the page calls every frame:
// part.smooth then holds the smoothed named values (roll, pitch, ...).
//   'report'  { reportId, length, hex, at, verdict }   EVERY raw report as it arrives (before any filtering), for a
//             raw log; verdict: 'ok' | 'repeat' | 'other report' | 'short' | 'impossible' | 'held back'
//   'disconnect', 'log' { message }
//
// Glitch filter (on by default). A real throttle was seen sending, untouched, every second or two, a report in which
// one byte of the button area reads 0x66 or 0x65 for about 10 ms, then the normal report again: both ends of
// switches "pressed" at once. The description and the decoding were checked byte by byte; those bits really are in
// the report as sent. So, as a safety net:
//   - a report in which one button byte suddenly reads 0xFF (all on) is held until the next report: if that byte is
//     back to normal there, the held report was the device's known one-report glitch and is dropped whole ("ignored a
//     glitch: byte N briefly read all-on"; stats.spikes). A real 0xFF has to hold for 2 or more reports in a row;
//   - a report in which both ends of one switch (or opposite directions of one hat) read pressed is ignored
//     (IMPOSSIBLE_PAIRS; stats.glitches);
//   - a button change only counts once it has lasted `settleMs` (default 20 ms): a change that flips back sooner is
//     dropped (stats.transient). The axes of a held-back report wait with it. settleMs: 0 turns this off.
import { VENDOR_ID, PARTS, STICK_AXES, THROTTLE_AXES, STICK_BUTTON_BY_NUMBER, THROTTLE_BUTTON_BY_NUMBER, THROTTLE_DEFAULT_CALIBRATION, THROTTLE_CENTERED, IMPOSSIBLE_PAIRS, DEFAULT_SETTLE_MS, toHex } from './protocol.js';
import { throttleControls, dialReading } from './throttle-controls.js';
import { leverScale } from './lever-scale.js';

/** Throttle dials that may spring back to a resting point: label, axis, press button. */
export const SPRING_DIALS = { F: { axis: 'Z', button: 2 }, G: { axis: 'Rz', button: 3 } };
import { inputLayout, decodeReport, changedBits, changedText, fieldAt, undescribedBits, describeDevice } from './hid-layout.js';
import { stickCollections, throttleCollections, checkStickLayout, checkThrottleLayout } from './descriptors.js';
import { normCalibration, normalizeAxis } from './axes.js';
import { isSignificant, smoothToward, DEFAULT_SIGNIFICANT_PERCENT } from './jitter.js';

/** Default smoothing (seconds) by raw axis name: a little on the stick's jittery X, Y and twist. */
export const DEFAULT_SMOOTHING = { stick: { X: 0.05, Y: 0.05, Rz: 0.05 }, throttle: {} };

const HISTORY = 20;                        // raw reports kept for Copy report
const nowMs = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

export class HotasPart extends EventTarget {
  /**
   * @param {object} o { part: 'stick' | 'throttle', hidDevice (WebHID) or layout (Gamepad API), id, number,
   *   calibration: { X: { min, center, max, deadzone, invert }, ... } (by raw axis name),
   *   axes: { roll: 'X', ... } (which raw axis each named axis reads), labels: { 1: 'trigger', ... },
   *   significantPercent: how far (percent of the range) an axis must move to count (default 1),
   *   smoothing: { X: 0.05, ... } seconds by raw axis (default DEFAULT_SMOOTHING[part]),
   *   linkLevers: throttle only, true = the left lever drives both,
   *   dials: throttle only, { Z: { rest, springs }, Rz: { rest, springs } } for dials F and G; springs defaults to
   *     false (seen on a real throttle: they stay where they are turned, so they read 0-100%); rest (used only
   *     with springs) defaults to the first value seen }
   */
  constructor(o = {}) {
    super();
    if (!PARTS[o.part]) throw new Error(`unknown part ${o.part} (use 'stick' or 'throttle')`);
    this.part = o.part;
    this.hidDevice = o.hidDevice || null;
    this.source = this.hidDevice ? 'hid' : 'gamepad';
    this.id = o.id || o.part;
    this.number = o.number || 1;
    this.axisMap = { ...(this.part === 'stick' ? STICK_AXES : THROTTLE_AXES), ...(o.axes || {}) };
    this.labels = { ...(o.labels || {}) };
    this.significantPercent = o.significantPercent ?? DEFAULT_SIGNIFICANT_PERCENT;
    this.smoothing = { ...DEFAULT_SMOOTHING[this.part], ...(o.smoothing || {}) };
    this.smooth = {};                      // smoothed named values, advanced by tick(now)
    this._smoothRaw = {};
    this._tickAt = null;
    this._link = !!o.linkLevers;
    this.dialSettings = Object.fromEntries(Object.values(SPRING_DIALS).map(({ axis }) => [axis, { rest: o.dials?.[axis]?.rest ?? null, springs: o.dials?.[axis]?.springs ?? false }]));
    this._calOptions = this.part === 'throttle' ? mergeCal(THROTTLE_DEFAULT_CALIBRATION, o.calibration) : (o.calibration || {});
    this.stats = { reports: 0, changed: 0, significant: 0, glitches: 0, transient: 0, short: 0, spikes: 0 };
    this.settleMs = o.settleMs ?? DEFAULT_SETTLE_MS;
    this.impossiblePairs = o.impossiblePairs ?? IMPOSSIBLE_PAIRS[this.part];
    this._pending = null;                  // a report whose button change has not lasted settleMs yet
    this.history = [];
    this.missingButtons = [];              // button numbers this path can't see (Gamepad API: the throttle's 33-36)
    this.userData = {};
    this._lastBytes = null;
    this._reported = {};                   // raw axis value last counted as a move, by axis name
    if (o.layout) this._useLayout(o.layout, o.layoutNote || 'game controller: axis numbers not confirmed');
    else if (!this.hidDevice) this._useLayout(inputLayout(this.part === 'stick' ? stickCollections() : throttleCollections()), 'built in');
    this._onReport = (e) => this.handleReport(e.reportId, new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength), nowMs());
  }

  /** Throttle: true = the left lever drives both (power = left lever). Applies at once. */
  get linkLevers() { return this._link; }
  set linkLevers(on) { this._link = !!on; if (this.state) { this.state.named = this._named(this.state.values, this.state.raw); this.state.levers = this._levers(this.state.raw); } }

  get connected() { return this.source === 'gamepad' ? !this.closed : !!this.hidDevice?.opened; }
  get name() { return this.part; }

  _emit(type, detail = {}) { const e = new Event(type); e.detail = { part: this, ...detail }; this.dispatchEvent(e); }
  log(message) { this._emit('log', { message }); }

  /** Set up decoding from a layout (inputLayout()); picks the report with the most axes as the main one. */
  _useLayout(layout, note) {
    this.layout = layout;
    this.layoutNote = note;
    let best = null;
    for (const [id, r] of layout) if (!best || r.fields.filter((f) => f.kind === 'axis').length > best.r.fields.filter((f) => f.kind === 'axis').length) best = { id, r };
    this.reportId = best ? best.id : 0;
    this.report = best ? best.r : { bits: 0, fields: [] };
    this.axisFields = this.report.fields.filter((f) => f.kind === 'axis');
    this.hatFields = this.report.fields.filter((f) => f.kind === 'hat');
    this.buttonNumbers = this.report.fields.filter((f) => f.kind === 'button').map((f) => f.number).sort((a, b) => a - b);
    // bytes that hold at least one button bit (the throttle: 2-6)
    this.buttonByteIndexes = [...new Set(this.report.fields.filter((f) => f.kind === 'button').flatMap((f) => { const out = []; for (let b = f.offset; b < f.offset + (f.size || 1); b++) out.push(b >> 3); return out; }))].sort((a, b) => a - b);
    this.reportBytes = Math.ceil(this.report.bits / 8);
    this.unknownBits = undescribedBits(this.report, this.reportBytes);
    this.calibration = {};
    for (const f of this.axisFields) this.calibration[f.name] = normCalibration(this._calOptions[f.name], [f.min, f.max], this._centered(f.name));
    this.state = this._blank();
  }

  /** Dials F and G: { F: { ...dialReading(), pressed, raw, rest, springs }, G: ... }. The press is separate from the turn. */
  _dials(raw, buttons) {
    const out = {};
    for (const [label, { axis, button }] of Object.entries(SPRING_DIALS)) {
      const d = this.dialSettings[axis], rest = d.rest ?? 128;
      out[label] = { ...dialReading(label, raw[axis], { rest, springs: d.springs }), pressed: buttons.has(button), raw: raw[axis] ?? null, rest, springs: d.springs };
    }
    return out;
  }
  /** Throttle: set dial F (Z) or G (Rz): { rest, springs }. Applies at once. */
  setDial(axis, { rest, springs } = {}) {
    const d = this.dialSettings?.[axis];
    if (!d) throw new Error(`the ${this.part} has no spring-back dial ${axis} (use Z for dial F, Rz for dial G)`);
    if (rest != null) d.rest = rest;
    if (springs != null) d.springs = !!springs;
    if (this.state?.dials) this.state.dials = this._dials(this.state.raw, this.state.buttons);
  }

  /** Is this raw axis centered (-1..1)? The stick's are; on the throttle only the thumb stick. */
  _centered(axis) { return this.part === 'stick' || THROTTLE_CENTERED.includes(axis); }

  /** The named values from per-axis values: the axis map, plus the throttle's power. */
  /** Throttle: each lever on the printed scale ({ left, right }: leverScale()); linked = both read the left lever. */
  _levers(raw) {
    if (this.part !== 'throttle') return null;
    const left = leverScale(raw?.[this.axisMap.left]), right = this.linkLevers ? left : leverScale(raw?.[this.axisMap.right]);
    return { left, right };
  }

  _named(values, raw) {
    const out = {};
    for (const [k, axis] of Object.entries(this.axisMap)) out[k] = values[axis] ?? 0;
    if (this.part === 'throttle') {
      if (this.linkLevers) out.right = out.left;
      const lv = this._levers(raw || {});
      out.power = Math.round(((lv.left.power + lv.right.power) / 2) * 10000) / 10000;   // 0 at the back stop, 1 at mark 100
    }
    return out;
  }

  _blank() {
    return { raw: Object.fromEntries(this.axisFields.map((f) => [f.name, null])), values: Object.fromEntries(this.axisFields.map((f) => [f.name, this.part === 'stick' ? 0 : 0])),
      named: this._named({}, {}), levers: this._levers({}), controls: this.part === 'throttle' ? throttleControls(new Set()) : null, dials: this.part === 'throttle' ? this._dials({}, new Set()) : null, hats: Object.fromEntries(this.hatFields.map((f) => [f.name, 'center'])), hat: 'center',
      buttons: new Set(), bytes: null, live: false };
  }

  async open() {
    if (!this.hidDevice) return this;
    const d = this.hidDevice;
    if (d.vendorId !== VENDOR_ID || d.productId !== PARTS[this.part].productId) throw new Error(`This is ${d.productName || 'another device'}, not the stick or throttle. Pick the stick or throttle.`);
    try { if (!d.opened) await d.open(); } catch (e) {
      throw new Error(`Could not open the ${this.part} (${e.message}). Quit any other program that uses it, unplug it, plug it back in and try again.`);
    }
    this.descriptorText = describeDevice(d);
    const have = (d.collections || []).length > 0;
    if (this.part === 'stick') {
      this.layoutCheck = have ? checkStickLayout(d.collections) : { ok: false, message: 'the browser gave no description; using the built-in stick layout' };
      this._useLayout(inputLayout(have ? d.collections : stickCollections()), have ? 'from the device' : 'built in');
    } else {
      this.layoutCheck = have ? checkThrottleLayout(d.collections) : { ok: false, message: 'the browser gave no description; using the built-in throttle layout' };
      this._useLayout(inputLayout(have ? d.collections : throttleCollections()), have ? 'from the device' : 'built in');
    }
    d.addEventListener('inputreport', this._onReport);
    this.log(`open: ${d.productName || this.part}; ${this.layoutCheck.message}`);
    return this;
  }

  /** "byte 6 bit 4" for a button number, or '' when the layout doesn't list it. */
  buttonBits(number) {
    const f = this.report.fields.find((x) => x.kind === 'button' && x.number === number);
    return f ? `byte ${f.offset >> 3} bit ${f.offset & 7}` : '';
  }
  /** The library's map entry for a button ({ label, note? }), or undefined. */
  mapEntry(number) { return (this.part === 'stick' ? STICK_BUTTON_BY_NUMBER : THROTTLE_BUTTON_BY_NUMBER)[number]; }
  /** "button 1 (trigger (index finger))": your label first, else the library's name; "button 4" for a button whose name is only a guess. */
  buttonName(number) {
    const entry = this.mapEntry(number);
    const name = this.labels[number] || (entry?.note === 'not confirmed' ? '' : entry?.label);   // no guessed names in the log
    return name ? `button ${number} (${name})` : `button ${number}`;
  }
  /** What is still open about a button's name: 'not confirmed', 'direction order not confirmed yet', or ''. */
  hint(number) { return this.mapEntry(number)?.note || ''; }
  setLabel(number, text) { const t = String(text || '').trim(); if (t) this.labels[number] = t; else delete this.labels[number]; }

  // ---------------------------------------------------------------- input
  /** A raw WebHID input report (report id + the bytes after it), received at `at` ms (performance.now()). */
  handleReport(reportId, bytes, at = nowMs()) {
    this.stats.reports++;
    const id = reportId || 0, hex = toHex(bytes);
    const tell = (verdict) => this._emit('report', { reportId: id, length: bytes.length, hex, at, verdict });
    if (id !== this.reportId) { tell('other report'); if (this.stats.reports < 50) this.log(`report id ${id} (${bytes.length} bytes) is not the controls report; ignored`); return; }
    if (bytes.length < this.reportBytes) {
      // a short report would read every button past its end as released
      tell('short'); this.stats.short++;
      if (this.stats.short <= 5) this.log(`ignored a short report: ${bytes.length} of ${this.reportBytes} bytes (${hex})`);
      return;
    }
    this.settle(at);
    // all-on spike: one button byte reads 0xFF for a single report (a known device glitch). Hold the frame until the
    // next report: still 0xFF there = real (go on as normal); back to normal = drop the held frame.
    if (this._suspect) {
      const sus = this._suspect;
      this._suspect = null;
      if (bytes[sus.byte] !== 0xff) {
        this.stats.glitches++; this.stats.spikes++;
        this._remember(sus.id, sus.hex, `ignored: byte ${sus.byte} briefly read all-on (known device glitch)`);
        this.log(`ignored a glitch: byte ${sus.byte} briefly read all-on (known device glitch)`);
      }
    }
    const spike = this.allOnSpike(bytes);
    if (spike >= 0 && !this._spikeSeen?.has(spike)) {
      this._suspect = { byte: spike, hex, id, at };
      this._spikeSeen = new Set([spike]);
      tell('held back (all-on byte)');
      return;
    }
    if (spike < 0) this._spikeSeen = null;
    const pending = this._pending;
    const last = this.history[this.history.length - 1];
    if (this._lastBytes && sameBytes(this._lastBytes, bytes)) {
      if (pending) this._dropPending(at);                 // back to what it was: the held-back change was a blip
      else if (last) last.repeats++;
      tell('repeat');
      return;
    }
    const frame = decodeReport(this.layout, reportId, bytes);
    const bad = this.impossibleIn(frame.buttons);
    if (bad) {
      tell('impossible'); this.stats.glitches++;
      this._remember(id, hex, `ignored: ${bad} at once (can't be real)`);
      this.log(`ignored a report that can't be real (${bad} at once): id ${id}, ${bytes.length} bytes: ${hex}`);
      return;
    }
    const buttonsMoved = !sameSet(frame.buttons, this.state.buttons);
    if (this.settleMs > 0 && buttonsMoved) {
      if (pending && sameSet(pending.frame.buttons, frame.buttons)) Object.assign(pending, { frame, bytes: bytes.slice(), hex });
      else {
        if (pending) this._dropPending(at);
        this._pending = { frame, bytes: bytes.slice(), hex, id, at };
        clearTimeout(this._settleTimer);
        if (typeof setTimeout === 'function') this._settleTimer = setTimeout(() => this.settle(nowMs()), this.settleMs + 2);
      }
      tell('held back');
      return;
    }
    if (pending) this._dropPending(at);
    tell('ok');
    this._commit(id, bytes, frame);
  }

  /**
   * A button byte (one holding button bits) that reads 0xFF now but not in the last counted report: its index, or -1.
   * Seen on a real throttle: exactly one of bytes 2-6 jumps to 0xFF for one report, whatever the hub or power.
   */
  allOnSpike(bytes) {
    if (!this._lastBytes) return -1;
    for (const i of this.buttonByteIndexes) if (bytes[i] === 0xff && this._lastBytes[i] !== 0xff) return i;
    return -1;
  }

  /** The first impossible pair in a set of pressed buttons ('TGL1 up + down'), or ''. */
  impossibleIn(buttons) {
    for (const [a, b, what] of this.impossiblePairs || []) if (buttons.has(a) && buttons.has(b)) return what || `buttons ${a} + ${b}`;
    return '';
  }

  /** Count a held-back report once its button change has lasted settleMs by time `at` (ms). Called by every report and a timer. */
  settle(at = nowMs()) {
    const p = this._pending;
    if (!p || at - p.at < this.settleMs) return false;
    this._pending = null; clearTimeout(this._settleTimer);
    this._commit(p.id, p.bytes, p.frame);
    return true;
  }

  _dropPending(at) {
    const p = this._pending, ms = Math.max(0, Math.round(at - p.at));
    this._pending = null; clearTimeout(this._settleTimer);
    this.stats.transient++;
    this._remember(p.id, p.hex, `ignored: a button change that lasted ${ms} ms`);
    this.log(`ignored a button change that lasted only ${ms} ms (under ${this.settleMs} ms): ${p.hex}`);
  }

  _remember(id, hex, note) {
    this.history.push({ at: Date.now(), reportId: id, hex, repeats: 0, changed: note });
    if (this.history.length > HISTORY) this.history.shift();
  }

  _commit(id, bytes, frame) {
    const changes = changedBits(this.report, this._lastBytes, bytes);
    this._lastBytes = bytes.slice();
    this.history.push({ at: Date.now(), reportId: id, hex: toHex(bytes), repeats: 0, changed: changedText(changes) });
    if (this.history.length > HISTORY) this.history.shift();
    this.handleFrame(frame, bytes, changes);
  }

  /** A decoded frame { raw: { X, ... }, hats: { Hat }, buttons: Set } (from WebHID or the Gamepad API). */
  handleFrame(frame, bytes = null, bitChanges = []) {
    this.stats.changed++;
    const old = this.state;
    const s = this._blank();
    s.live = true; s.bytes = bytes ? bytes.slice() : null;
    for (const f of this.axisFields) {
      const raw = frame.raw[f.name];
      s.raw[f.name] = raw ?? null;
      s.values[f.name] = raw == null ? 0 : normalizeAxis(raw, this.calibration[f.name]);
    }
    s.named = this._named(s.values, s.raw);
    s.levers = this._levers(s.raw);
    for (const f of this.hatFields) s.hats[f.name] = frame.hats[f.name] || 'center';
    s.hat = s.hats.Hat || 'center';
    for (const n of frame.buttons) s.buttons.add(n);
    if (this.part === 'throttle') {
      s.controls = throttleControls(s.buttons);
      for (const [axis, d] of Object.entries(this.dialSettings)) if (d.rest == null && s.raw[axis] != null) d.rest = s.raw[axis];   // rest = seen at connect
      s.dials = this._dials(s.raw, s.buttons);
    }
    this.state = s;

    const changes = [];
    const add = (type, detail) => { changes.push({ type, ...detail }); this._emit(type, detail); };
    const moved = new Set();
    for (const f of this.axisFields) {
      const raw = s.raw[f.name];
      if (raw == null || !isSignificant(this._reported[f.name], raw, f, this.significantPercent)) continue;
      this._reported[f.name] = raw;
      moved.add(f.name);
      add('axis', { axis: f.name, name: Object.keys(this.axisMap).find((k) => this.axisMap[k] === f.name) || null, value: s.values[f.name], raw });
    }
    for (const f of this.hatFields) if (s.hats[f.name] !== old.hats[f.name]) add('hat', { hat: f.name, direction: s.hats[f.name] });
    for (const n of this.buttonNumbers) {
      const was = old.buttons.has(n), is = s.buttons.has(n);
      if (was !== is) add('button', { number: n, pressed: is, label: this.labels[n] || '', bits: this.buttonBits(n) });
    }
    // the bits worth showing: buttons, hats and other bits always; an axis's bits only when it really moved
    const significant = changes.length > 0;
    if (significant) this.stats.significant++;
    const shown = bitChanges.filter((c) => { const f = this.report.fields.find((x) => x.kind === 'axis' && x.name === c.field); return !f || moved.has(f.name); });
    s.lastChanges = shown.length ? shown : (old.lastChanges || []);
    if (this.history.length && bytes) this.history[this.history.length - 1].significant = significant;
    if (s.controls && old.live !== false && s.controls.mode !== old.controls?.mode) add('mode', { position: s.controls.mode, previous: old.controls?.mode ?? null });
    if (s.controls && s.controls.slide !== old.controls?.slide) add('slide', { side: s.controls.slide });
    this._emit('input', { state: s, bytes, changes: shown, significant });
    if (changes.length) this._emit('change', { changes });
  }

  /**
   * Advance smoothing to time `now` (ms) and return the smoothed named values ({ roll, pitch, ... }). Call it every
   * animation frame, so the smoothed value settles even when the device stops sending.
   */
  tick(now) {
    const dt = this._tickAt == null ? 0 : (now - this._tickAt) / 1000;
    this._tickAt = now;
    for (const f of this.axisFields) {
      const raw = this.state.raw[f.name];
      if (raw == null) continue;
      const v = smoothToward(this._smoothRaw[f.name] ?? raw, raw, dt, this.smoothing[f.name] || 0);
      this._smoothRaw[f.name] = Math.abs(v - raw) < 0.5 ? raw : v;     // land exactly, not forever 0.9999
    }
    const values = {};
    for (const f of this.axisFields) { const r = this._smoothRaw[f.name]; values[f.name] = r == null ? 0 : normalizeAxis(r, this.calibration[f.name]); }
    this.smooth = this._named(values, this._smoothRaw);
    return this.smooth;
  }

  // ---------------------------------------------------------------- setup
  /** Change one raw axis's calibration ({ min, center, max, deadzone, invert }; missing keys keep their value). */
  setCalibration(axis, c) {
    const f = this.axisFields.find((x) => x.name === axis);
    if (!f) throw new Error(`the ${this.part} has no axis ${axis} (it has ${this.axisFields.map((x) => x.name).join(', ') || 'none'})`);
    this.calibration[axis] = normCalibration({ ...this.calibration[axis], ...c }, [f.min, f.max], this.calibration[axis].centered);
    this._reported[axis] = null;
  }
  /** Back to the full range, half-way center, default dead zone. */
  resetCalibration(axis) { const f = this.axisFields.find((x) => x.name === axis); if (f) { this.calibration[axis] = normCalibration(this.part === 'throttle' ? THROTTLE_DEFAULT_CALIBRATION[axis] : {}, [f.min, f.max], this._centered(axis)); this._reported[axis] = null; } }
  /** Say which raw axis each named axis reads, e.g. { power: 'Z' }. */
  setAxes(map) { this.axisMap = { ...this.axisMap, ...map }; this._reported = {}; }
  /** The raw field (from the description) that holds bit `offset` of the report. */
  fieldAt(offset) { return fieldAt(this.report, offset); }

  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.hidDevice) {
      this.hidDevice.removeEventListener('inputreport', this._onReport);
      try { if (this.hidDevice.opened) await this.hidDevice.close(); } catch { /* already gone */ }
    }
    this._emit('disconnect');
  }

  /** Close, and make the browser forget this part's permission (only ever this part's own interface). */
  async forget() {
    await this.close();
    const d = this.hidDevice;
    if (d && d.vendorId === VENDOR_ID && d.productId === PARTS[this.part].productId) await d.forget?.();
  }
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function mergeCal(defaults, given = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(defaults), ...Object.keys(given || {})])) out[k] = { ...(defaults[k] || {}), ...((given || {})[k] || {}) };
  return out;
}

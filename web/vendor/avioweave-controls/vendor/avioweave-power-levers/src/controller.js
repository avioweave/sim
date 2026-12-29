// controller.js - one physical game controller (one HID device, or one Gamepad API slot): reads its input reports,
// keeps a raw report log, turns numbered axes and buttons into named controls through an editable mapping table,
// and can "teach" a mapping by watching what the user moves.
//
// INPUT ONLY. This class never sends anything to the device: no output reports, no feature reports, and in
// particular no receiveFeatureReport (on macOS Chrome an automatic feature read once stalled every later request
// to an AvioWeave panel until it was unplugged). The devices this was written for have no lights or outputs.
//
// Events (each Event has .detail):
//   'lever' {control, value}   'button' {control, pressed}   'turn' {control, delta}   'updown' {control, position}
//   'control' (any of the above, with .kind)   'input' {frame} (after the control events)   'raw' {time, reportId, bytes, hex}
//
// Chatty devices. Some boards send a report every millisecond even when nothing moves. A report whose bytes match the
// previous report with the same id is only counted (stats.reports, and `repeats` on the last raw log entry): no
// decoding, no 'raw', 'input' or control events. Lever events need a real change after calibration (see mapping.js).
// 'input' still fires for every report that differs, so a page should draw at most once per animation frame.
//   'teach' {control, step, prompt}   'log' {time, message}   'disconnect'
import { inputLayout, layoutSummary, decodeInputReport, describeDevice, axisOrderOf, toHex, hex } from './hid-layout.js';
import { controlEvents, checkEntry, copyMapping, findMovedAxis, newlyPressed } from './mapping.js';

const DEFAULT_PROMPTS = {
  lever: (c) => [`Move ${c.label} all the way, end to end.`],
  button: (c) => [`Press ${c.label}.`],
  turn: (c) => [`Turn ${c.label} one click clockwise.`, `Now turn ${c.label} one click counter-clockwise.`],
  updown: (c) => [`Push ${c.label} up (a button or a hat direction).`, `Now push ${c.label} down.`],
};

export class Controller extends EventTarget {
  /**
   * @param {object} o { hidDevice (WebHID device; omit for the Gamepad path), number, id, controls: [{name, kind,
   *                   label, teach}], mapping: {name: entry}, leverStep (default 0.002), rawLogSize (default 200),
   *                   library: 'name version' for diagnostics }
   */
  constructor(o = {}) {
    super();
    this.hidDevice = o.hidDevice || null;
    this.source = this.hidDevice ? 'hid' : 'gamepad';
    this.number = o.number ?? 1;
    this.id = o.id || `device ${this.number}`;
    this.controls = o.controls || [];
    this.defaultMapping = copyMapping(o.mapping);
    this._mapping = copyMapping(o.mapping);
    this.leverStep = o.leverStep ?? 0.002;
    this.rawLogSize = o.rawLogSize ?? 200;
    this.library = o.library || 'AvioWeave';
    this.layout = new Map();
    this.frames = new Map();             // reportId -> last decoded frame of that report
    this.frame = null;                   // all reports merged: { buttons, axes, hats, raw, ranges, axisOrder }
    this.axisOrder = [];                 // axis names in descriptor order (index = "axis N" in the mapping)
    this.rawLog = [];                    // newest last: { time, reportId, bytes, hex }
    this.history = [];                   // library log lines, newest last (kept even before listeners attach)
    this.values = {};                    // control name -> last value / pressed / position / turn count
    this.stats = { reports: 0, changed: 0, since: Date.now() };   // every report received / those that differed
    this._lastBytes = new Map();         // reportId -> bytes of the last report with that id
    this.closed = false;
    this.userData = {};
    this._teach = null;
    this._onReport = (e) => this._report(e);
  }

  _emit(type, detail) { const e = new Event(type); e.detail = detail; this.dispatchEvent(e); }
  log(message) {
    const line = { time: Date.now(), message };
    this.history.push(line);
    if (this.history.length > 100) this.history.shift();
    this._emit('log', line);
  }

  /** Opens the HID device (if needed) and starts listening. Reads nothing back from the device. */
  async open() {
    if (!this.hidDevice) return;
    if (!this.hidDevice.opened) await this.hidDevice.open();
    this.layout = inputLayout(this.hidDevice.collections);
    this.axisOrder = axisOrderOf(this.layout);
    this.hidDevice.addEventListener('inputreport', this._onReport);
    this.log(`open: ${this.hidDevice.productName || 'device'} ${hex(this.hidDevice.vendorId)}:${hex(this.hidDevice.productId)}; ${layoutSummary(this.layout)}`);
  }

  _report(e) {
    const view = new Uint8Array(e.data.buffer, e.data.byteOffset || 0, e.data.byteLength);
    const reportId = e.reportId || 0;
    this.stats.reports++;
    const prev = this._lastBytes.get(reportId);
    if (prev && prev.length === view.length && prev.every((b, i) => b === view[i])) {
      let lastEntry = null;
      for (let i = this.rawLog.length - 1; i >= 0 && !lastEntry; i--) if (this.rawLog[i].reportId === reportId) lastEntry = this.rawLog[i];
      if (lastEntry) { lastEntry.repeats = (lastEntry.repeats || 0) + 1; lastEntry.lastTime = Date.now(); }
      return;                                                     // same bytes as last time: nothing changed
    }
    const bytes = view.slice();
    this._lastBytes.set(reportId, bytes);
    this.stats.changed++;
    const entry = { time: Date.now(), reportId, bytes, hex: toHex(bytes), repeats: 0 };
    this.rawLog.push(entry);
    if (this.rawLog.length > this.rawLogSize) this.rawLog.shift();
    this._emit('raw', entry);
    const frame = decodeInputReport(this.layout, entry.reportId, bytes);
    if (!frame) { this.log(`report id ${entry.reportId} is not in the device's description (${entry.hex})`); return; }
    this.frames.set(entry.reportId, frame);
    const merged = { buttons: new Set(), axes: {}, hats: {}, raw: {}, ranges: {}, axisOrder: this.axisOrder };
    for (const f of this.frames.values()) {
      for (const b of f.buttons) merged.buttons.add(b);
      Object.assign(merged.axes, f.axes); Object.assign(merged.hats, f.hats); Object.assign(merged.raw, f.raw); Object.assign(merged.ranges, f.ranges);
    }
    this.handleFrame(merged);
  }

  /** Feed one frame ({ buttons: Set, axes: {name: 0..1}, hats, raw, ranges, axisOrder }); both paths end here. */
  handleFrame(frame) {
    if (this.closed) return;
    if (frame.axisOrder?.length && !this.hidDevice) this.axisOrder = frame.axisOrder;
    const before = this.frame;
    this.frame = frame;
    const events = controlEvents(this.controls, this._mapping, before, frame, { first: !before, leverStep: this.leverStep, last: this.values });
    for (const ev of events) {         // update every value first, so listeners of any event see the whole new state
      if (ev.kind === 'turn') this.values[ev.control] = (this.values[ev.control] || 0) + ev.delta;
      else this.values[ev.control] = ev.value ?? ev.pressed ?? ev.position;
    }
    for (const ev of events) { this._emit(ev.kind, ev); this._emit('control', ev); }
    this._emit('input', { frame });
    this._teach?.check(frame);
  }

  /** The current mapping table (a copy; change it with setMapping). */
  get mapping() { return copyMapping(this._mapping); }

  /** Change what one control listens to, e.g. setMapping('throttle', { type: 'axis', axis: 'Z', invert: true }). */
  setMapping(name, entry) {
    const c = this.controls.find((x) => x.name === name);
    if (!c) throw new Error(`Unknown control "${name}". Known: ${this.controls.map((x) => x.name).join(', ')}.`);
    this._mapping[name] = checkEntry(c.kind, copyMapping(entry));
    this.log(`mapping ${name} = ${JSON.stringify(entry)}`);
  }

  /** Replace several entries at once ({ name: entry }); unknown names throw before anything changes. */
  setMappings(table) {
    for (const [name, entry] of Object.entries(table)) {
      const c = this.controls.find((x) => x.name === name);
      if (!c) throw new Error(`Unknown control "${name}".`);
      checkEntry(c.kind, entry);
    }
    for (const [name, entry] of Object.entries(table)) this._mapping[name] = copyMapping(entry);
  }

  resetMapping() { this._mapping = copyMapping(this.defaultMapping); this.log('mapping reset to the defaults'); }

  /**
   * Learn one control's mapping by watching the device: emits 'teach' events with a plain prompt for each step
   * ("Turn the inner knob one click clockwise"), then resolves with the new mapping entry (already applied).
   * Rejects after timeoutMs without input, or when cancelTeach() is called.
   */
  teach(name, { timeoutMs = 20000 } = {}) {
    const c = this.controls.find((x) => x.name === name);
    if (!c) return Promise.reject(new Error(`Unknown control "${name}".`));
    this.cancelTeach();
    const prompts = c.teach || DEFAULT_PROMPTS[c.kind](c);
    // want: 'axis', 'tiny' (an axis that moves a little), 'button', 'hat' (a hat direction) or 'button-or-hat'
    const wait = (step, want, exclude = [], onlyHat = null) => new Promise((resolve, reject) => {
      const start = this.frame ? { axes: { ...this.frame.axes }, buttons: new Set(this.frame.buttons), hats: { ...this.frame.hats } } : { axes: {}, buttons: new Set(), hats: {} };
      const timer = setTimeout(() => { this._teach = null; reject(new Error(`Nothing moved for ${Math.round(timeoutMs / 1000)} s, so teaching ${c.label} stopped.`)); }, timeoutMs);
      this._teach = {
        cancel: () => { clearTimeout(timer); this._teach = null; reject(new Error('Teaching was cancelled.')); },
        check: (frame) => {
          // a knob that counts on an axis moves only a little per click, a lever moves a lot
          const hatWanted = want === 'hat' || want === 'button-or-hat';
          const axis = want === 'axis' || want === 'tiny' ? findMovedAxis(start.axes, frame.axes, want === 'tiny' ? 1e-6 : 0.25) : null;
          const button = want === 'button' || want === 'button-or-hat' || want === 'tiny' ? newlyPressed(start.buttons, frame.buttons).find((n) => !exclude.includes(n)) : undefined;
          const hat = hatWanted ? Object.keys(frame.hats || {}).find((h) => (!onlyHat || h === onlyHat) && frame.hats[h] !== 'center'
            && frame.hats[h] !== start.hats[h] && !exclude.includes(frame.hats[h])) : undefined;
          if (!axis && !button && !hat) {
            // a button that was let go (or a hat back in the middle) starts a fresh baseline, so pushing it again counts
            for (const b of [...start.buttons]) if (!frame.buttons.has(b)) start.buttons.delete(b);
            for (const [h, d] of Object.entries(frame.hats || {})) if (d === 'center') start.hats[h] = 'center';
            return;
          }
          clearTimeout(timer); this._teach = null;
          if (hat) resolve({ hat, hatDirection: frame.hats[hat] });       // a hat wins: d-pad buttons may move with it
          else if (button) resolve({ button });
          else resolve({ axis, direction: Math.sign(frame.axes[axis] - (start.axes[axis] ?? frame.axes[axis])) });
        },
      };
      this._emit('teach', { control: name, step, prompt: prompts[step] });
    });
    // a learned axis is stored by its place in the device's axis order when it has one ("axis 2"), else by name
    const axisRef = (name) => { const i = (this.frame?.axisOrder || this.axisOrder).indexOf(name); return i >= 0 ? i : name; };
    const run = async () => {
      let entry;
      if (c.kind === 'lever') {
        const old = this._mapping[name] || {};                      // keep the lever's calibration, if it has one
        entry = { type: 'axis', axis: axisRef((await wait(0, 'axis')).axis), invert: false };
        for (const k of ['min', 'max', 'logical']) if (old[k] !== undefined) entry[k] = old[k];
      }
      else if (c.kind === 'button') entry = { type: 'button', button: (await wait(0, 'button')).button };
      else if (c.kind === 'updown') {
        const first = await wait(0, 'button-or-hat');
        if (first.hat) {
          const down = await wait(1, 'hat', [first.hatDirection], first.hat);
          entry = { type: 'hat', hat: first.hat, up: first.hatDirection, down: down.hatDirection };
        } else entry = { type: 'buttons', up: first.button, down: (await wait(1, 'button', [first.button])).button };
      } else {
        const first = await wait(0, 'tiny');
        if (first.axis) entry = { type: 'axis', axis: axisRef(first.axis), invert: first.direction < 0 };
        else entry = { type: 'buttons', cw: first.button, ccw: (await wait(1, 'button', [first.button])).button };
      }
      this.setMapping(name, entry);
      this._emit('teach', { control: name, step: 'done', prompt: `${c.label}: learned ${describeEntry(entry)}.`, entry });
      return entry;
    };
    return run();
  }

  cancelTeach() { this._teach?.cancel(); }

  /** Everything needed to report a device in one text block (descriptor, layout, mapping, raw reports, log). */
  diagnostics({ rawLines = 60 } = {}) {
    const t = (ms) => new Date(ms).toISOString().slice(11, 23);
    return [
      `${this.library} - ${this.id} (${this.source === 'hid' ? 'WebHID' : 'Gamepad API'}) - ${new Date().toISOString()}`,
      globalThis.navigator?.userAgent ? `Browser: ${globalThis.navigator.userAgent}` : '',
      '',
      '== Ask the device (HID description) ==',
      this.hidDevice ? describeDevice(this.hidDevice) : 'Game controller path: the Gamepad API gives no HID description. Use Connect (WebHID) in Chrome or Edge to get it.',
      this.hidDevice ? `Decoded as: ${layoutSummary(this.layout)}` : '',
      `Reports: ${this.stats.reports} received, ${this.stats.changed} different from the one before, in ${((Date.now() - this.stats.since) / 1000).toFixed(1)} s`,
      `Axis order ("axis N" in the mapping): ${(this.frame?.axisOrder || this.axisOrder).map((n, i) => (n ? `${i} ${n}` : `${i} (hat)`)).join(', ') || 'none seen yet'}`,
      this.frame?.hats && Object.keys(this.frame.hats).length ? `Hats now: ${Object.entries(this.frame.hats).map(([h, d]) => `${h} ${d}${this.frame.raw?.[h] !== undefined ? ` (raw ${this.frame.raw[h]})` : ''}`).join(', ')}` : 'Hats: none seen',
      '',
      '== Mapping ==',
      ...this.controls.map((c) => `${c.name} (${c.kind}): ${describeEntry(this._mapping[c.name])}`),
      '',
      `== Raw reports (last ${Math.min(rawLines, this.rawLog.length)} of ${this.rawLog.length}, oldest first) ==`,
      ...this.rawLog.slice(-rawLines).map((r) => `${t(r.time)}  id ${r.reportId}  ${r.hex}${r.repeats ? `  (then the same ${r.repeats} more times)` : ''}`),
      '',
      '== Library log ==',
      ...this.history.map((h) => `${t(h.time)}  ${h.message}`),
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.cancelTeach();
    if (this.hidDevice) {
      this.hidDevice.removeEventListener('inputreport', this._onReport);
      try { if (this.hidDevice.opened) await this.hidDevice.close(); } catch { /* already gone */ }
    }
    this._emit('disconnect', {});
  }

  /** Close and drop the browser's permission for this device (the chooser shows it as new next time). */
  async forget() { await this.close(); await this.hidDevice?.forget?.(); }
}

/** A mapping entry in plain words: "axis 2 (flipped)", "axis X", "button 3", "Hat up (up) / Hat down (down)". */
export function describeEntry(m) {
  if (!m) return 'not mapped';
  if (m.type === 'axis') return `axis ${m.axis}${m.min !== undefined ? ` (raw ${m.min}..${m.max})` : ''}${m.invert ? ' (flipped)' : ''}`;
  if (m.type === 'button') return `button ${m.button}`;
  if (m.type === 'hat') return `${m.hat} ${m.up} (up) / ${m.hat} ${m.down} (down)`;
  if (m.cw !== undefined) return `buttons ${m.cw} (clockwise) / ${m.ccw} (counter-clockwise)`;
  return `buttons ${m.up} (up) / ${m.down} (down)`;
}

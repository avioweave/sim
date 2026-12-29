// mapping.js - turn numbered axes and buttons into named controls ("throttle", "inner knob") with a small table
// you can edit. Pure functions, no browser needed.
//
// A device file lists its CONTROLS, each with a kind:
//   'lever'  : an analog axis read as 0..1            mapping entry { type: 'axis', axis: 0, invert: false }
//                                                     optional calibration: min, max (raw device counts at the
//                                                     two stops; a lever at a stop then reads exactly 0 or 1)
//   'button' : held or not                            mapping entry { type: 'button', button: 5 }
//   'turn'   : a knob that clicks left and right      mapping entry { type: 'buttons', cw: 1, ccw: 2 }
//                                                     or            { type: 'axis', axis: 'Dial', invert: false }
//   'updown' : a switch that springs back to center   mapping entry { type: 'buttons', up: 1, down: 2 }
//                                                     or            { type: 'hat', hat: 'Hat', up: 'up', down: 'down' }
// Button numbers start at 1 (the HID button usage; Gamepad API index = number - 1).
// An axis is named either by its HID name ('X', 'Rz', 'Slider') or by a number: its place in the order the device
// reports its axes (0 = first). For WebHID that is the order of the axis usages in the descriptor; for the Gamepad
// API it is the axes[] index. They agree when the device's axes are X, Y, Z, Rx ... with no gaps (see README).
// A hat entry's up/down are direction names ('up', 'down', 'left', ...); a diagonal counts for both of its halves,
// so 'up-left' still means up.
//
// Calibration. A pot rarely reaches the ends of its electrical range: a lever may only travel from raw 83 to 992 of
// 0..1023. With { min: 83, max: 992 } the lever reads 0 at raw 83 (or less) and 1 at raw 992 (or more). The raw value
// comes from the HID report; on the Gamepad API path (no raw values) it is worked back from the 0..1 axis with the
// entry's `logical` range, default [0, 1023].
import { HAT_DIRECTIONS } from './hid-layout.js';

/** A deep copy of a mapping table (so a default table is never changed by accident). */
export const copyMapping = (m) => JSON.parse(JSON.stringify(m || {}));

/** Is this mapping entry usable for a control of this kind? Throws with a plain message if not. */
export function checkEntry(kind, entry) {
  const t = entry?.type;
  const num = (n) => Number.isInteger(n) && n > 0;
  const axis = (a) => (typeof a === 'string' && a !== '') || (Number.isInteger(a) && a >= 0);
  const dir = (d) => HAT_DIRECTIONS.includes(d);
  const cal = entry?.min === undefined && entry?.max === undefined
    || (Number.isFinite(entry.min) && Number.isFinite(entry.max) && entry.max > entry.min);
  const logical = entry?.logical === undefined || (Array.isArray(entry.logical) && entry.logical.length === 2 && entry.logical[1] > entry.logical[0]);
  const ok = (kind === 'lever' && t === 'axis' && axis(entry.axis) && cal && logical)
    || (kind === 'button' && t === 'button' && num(entry.button))
    || (kind === 'turn' && ((t === 'buttons' && num(entry.cw) && num(entry.ccw)) || (t === 'axis' && axis(entry.axis))))
    || (kind === 'updown' && t === 'buttons' && num(entry.up) && num(entry.down))
    || (kind === 'updown' && t === 'hat' && typeof entry.hat === 'string' && entry.hat && dir(entry.up) && dir(entry.down) && entry.up !== entry.down);
  if (!ok) throw new Error(`A ${kind} control can't use the mapping ${JSON.stringify(entry)}.`);
  return entry;
}

/** The axis name a mapping's `axis` points at in a frame: a name as is, a number through frame.axisOrder. */
export function axisName(frame, axis) {
  return typeof axis === 'number' ? frame?.axisOrder?.[axis] : axis;
}

/**
 * A lever's value 0..1 in a frame through its mapping entry: calibration (min/max raw counts) first, then the flip,
 * rounded to 4 decimals (so float noise never counts as a change). undefined if the axis is not in the frame.
 */
export function leverValue(frame, m) {
  const a = axisName(frame, m.axis);
  if (a === undefined || a === null || !frame || !(a in (frame.axes || {}))) return undefined;
  let v = frame.axes[a];
  if (m.min !== undefined && m.max !== undefined) {
    let raw = frame.raw?.[a];
    if (raw === undefined) { const [lo, hi] = frame.ranges?.[a] || m.logical || [0, 1023]; raw = lo + v * (hi - lo); }
    v = Math.min(1, Math.max(0, (raw - m.min) / (m.max - m.min)));
  }
  if (m.invert) v = 1 - v;
  return Math.round(v * 10000) / 10000;
}

/** Does a hat direction count as `want`? Exact, or a diagonal that contains it ('up-left' counts as 'up'). */
export function hatIs(direction, want) {
  return !!direction && direction !== 'center' && (direction === want || direction.split('-').includes(want));
}

/**
 * Compare two frames and say what each named control did.
 * controls: [{ name, kind }], mapping: { name: entry }, before/after: frames ({ buttons: Set, axes, raw, ranges }).
 * Returns a list of events: { kind, control, value } (lever 0..1), { kind, control, pressed } (button),
 * { kind, control, delta } (turn: +1 clockwise per click), { kind, control, position } (updown: up/down/center).
 * `first` = true reports every lever and button as it is now (the first frame after opening).
 * `last` ({ control: value }, optional): the lever values last REPORTED. A lever event is sent only when the value
 * moved at least `leverStep` from the last reported one, or reached an end (0 or 1) it was not at; comparing with
 * the last reported value (not the previous frame) means a slow drift still gets through and a pot flickering by
 * one count never does, even when the device sends a report every millisecond.
 */
export function controlEvents(controls, mapping, before, after, { first = false, leverStep = 0.002, last = null } = {}) {
  const out = [];
  const was = (n) => before?.buttons?.has(n) || false;
  const is = (n) => after.buttons.has(n);
  for (const c of controls) {
    const m = mapping[c.name];
    if (!m) continue;
    if (c.kind === 'lever' && m.type === 'axis') {
      const v = leverValue(after, m);
      if (v === undefined) continue;
      const old = typeof last?.[c.name] === 'number' ? last[c.name] : before ? leverValue(before, m) : undefined;
      const moved = old === undefined || (v !== old && (Math.abs(v - old) >= leverStep || v === 0 || v === 1));
      if (first || moved) out.push({ kind: 'lever', control: c.name, value: v });
    } else if (c.kind === 'button' && m.type === 'button') {
      if (first ? is(m.button) : was(m.button) !== is(m.button)) out.push({ kind: 'button', control: c.name, pressed: is(m.button) });
    } else if (c.kind === 'turn' && m.type === 'buttons') {
      if (is(m.cw) && !was(m.cw)) out.push({ kind: 'turn', control: c.name, delta: 1 });
      if (is(m.ccw) && !was(m.ccw)) out.push({ kind: 'turn', control: c.name, delta: -1 });
    } else if (c.kind === 'turn' && m.type === 'axis') {
      const d = axisSteps(before, after, axisName(after, m.axis));
      if (d) out.push({ kind: 'turn', control: c.name, delta: m.invert ? -d : d });
    } else if (c.kind === 'updown' && m.type === 'buttons') {
      const pos = (f) => (f?.buttons?.has(m.up) ? 'up' : f?.buttons?.has(m.down) ? 'down' : 'center');
      if (first || pos(before) !== pos(after)) out.push({ kind: 'updown', control: c.name, position: pos(after) });
    } else if (c.kind === 'updown' && m.type === 'hat') {
      if (!(m.hat in (after.hats || {}))) continue;
      const pos = (f) => (hatIs(f?.hats?.[m.hat], m.up) ? 'up' : hatIs(f?.hats?.[m.hat], m.down) ? 'down' : 'center');
      if (first || pos(before) !== pos(after)) out.push({ kind: 'updown', control: c.name, position: pos(after) });
    }
  }
  return out;
}

/**
 * How many clicks a knob that reports as a counting axis moved between two frames (0 if unknown or no change).
 * Uses the raw integer when the HID path gives one (a wrap from max back to min counts as one step forward);
 * the Gamepad path only has 0..1, so any change counts as one click in its direction.
 */
export function axisSteps(before, after, axis) {
  if (axis === undefined || axis === null || !before || before.axes?.[axis] === undefined || after.axes?.[axis] === undefined) return 0;
  const r0 = before.raw?.[axis], r1 = after.raw?.[axis], range = after.ranges?.[axis];
  if (r0 !== undefined && r1 !== undefined && range) {
    const span = range[1] - range[0] + 1;
    let d = r1 - r0;
    if (d > span / 2) d -= span;
    if (d < -span / 2) d += span;
    return d;
  }
  const d = after.axes[axis] - before.axes[axis];
  return Math.abs(d) < 1e-6 ? 0 : Math.sign(d);
}

/** Which axis moved most between two axis maps (at least `min` of its range), or null. */
export function findMovedAxis(before, after, min = 0.2) {
  let best = null, most = min;
  for (const [name, v] of Object.entries(after)) {
    const d = Math.abs(v - (before[name] ?? v));
    if (d >= most) { most = d; best = name; }
  }
  return best;
}

/** Buttons pressed in `after` that were not pressed in `before` (lowest first). */
export function newlyPressed(before, after) {
  return [...after].filter((n) => !before.has(n)).sort((a, b) => a - b);
}

// mapping.js - turn numbered axes and buttons into named controls ("throttle", "inner knob") with a small table
// you can edit. Pure functions, no browser needed.
//
// A device file lists its CONTROLS, each with a kind:
//   'lever'  : an analog axis read as 0..1            mapping entry { type: 'axis', axis: 'X', invert: false }
//   'button' : held or not                            mapping entry { type: 'button', button: 5 }
//   'turn'   : a knob that clicks left and right      mapping entry { type: 'buttons', cw: 1, ccw: 2 }
//                                                     or            { type: 'axis', axis: 'Dial', invert: false }
//   'updown' : a switch that springs back to center   mapping entry { type: 'buttons', up: 1, down: 2 }
// Button numbers start at 1 (the HID button usage; Gamepad API index = number - 1).

/** A deep copy of a mapping table (so a default table is never changed by accident). */
export const copyMapping = (m) => JSON.parse(JSON.stringify(m || {}));

/** Is this mapping entry usable for a control of this kind? Throws with a plain message if not. */
export function checkEntry(kind, entry) {
  const t = entry?.type;
  const num = (n) => Number.isInteger(n) && n > 0;
  const ok = (kind === 'lever' && t === 'axis' && entry.axis)
    || (kind === 'button' && t === 'button' && num(entry.button))
    || (kind === 'turn' && ((t === 'buttons' && num(entry.cw) && num(entry.ccw)) || (t === 'axis' && entry.axis)))
    || (kind === 'updown' && t === 'buttons' && num(entry.up) && num(entry.down));
  if (!ok) throw new Error(`A ${kind} control can't use the mapping ${JSON.stringify(entry)}.`);
  return entry;
}

/**
 * Compare two frames and say what each named control did.
 * controls: [{ name, kind }], mapping: { name: entry }, before/after: frames ({ buttons: Set, axes, raw, ranges }).
 * Returns a list of events: { kind, control, value } (lever 0..1), { kind, control, pressed } (button),
 * { kind, control, delta } (turn: +1 clockwise per click), { kind, control, position } (updown: up/down/center).
 * `first` = true reports every lever and button as it is now (the first frame after opening).
 */
export function controlEvents(controls, mapping, before, after, { first = false, leverStep = 0.002 } = {}) {
  const out = [];
  const was = (n) => before?.buttons?.has(n) || false;
  const is = (n) => after.buttons.has(n);
  for (const c of controls) {
    const m = mapping[c.name];
    if (!m) continue;
    if (c.kind === 'lever' && m.type === 'axis') {
      if (!(m.axis in after.axes)) continue;
      const v = m.invert ? 1 - after.axes[m.axis] : after.axes[m.axis];
      const old = before?.axes?.[m.axis] === undefined ? undefined : (m.invert ? 1 - before.axes[m.axis] : before.axes[m.axis]);
      if (first || old === undefined || Math.abs(v - old) >= leverStep) out.push({ kind: 'lever', control: c.name, value: v });
    } else if (c.kind === 'button' && m.type === 'button') {
      if (first ? is(m.button) : was(m.button) !== is(m.button)) out.push({ kind: 'button', control: c.name, pressed: is(m.button) });
    } else if (c.kind === 'turn' && m.type === 'buttons') {
      if (is(m.cw) && !was(m.cw)) out.push({ kind: 'turn', control: c.name, delta: 1 });
      if (is(m.ccw) && !was(m.ccw)) out.push({ kind: 'turn', control: c.name, delta: -1 });
    } else if (c.kind === 'turn' && m.type === 'axis') {
      const d = axisSteps(before, after, m.axis);
      if (d) out.push({ kind: 'turn', control: c.name, delta: m.invert ? -d : d });
    } else if (c.kind === 'updown' && m.type === 'buttons') {
      const pos = (f) => (f?.buttons?.has(m.up) ? 'up' : f?.buttons?.has(m.down) ? 'down' : 'center');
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
  if (!before || before.axes?.[axis] === undefined || after.axes?.[axis] === undefined) return 0;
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

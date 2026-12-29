// axes.js - turn a raw axis number into a plain value.
//   centered axes (the stick's tilt, twist and thumb stick): -1 .. 0 .. +1, with a small dead zone around the middle
//   levers and dials (the throttle):                           0 .. 1, with a small dead zone at EACH end, so a lever
//                                                              resting near a stop reads exactly 0 or 1
// A calibration is { min, center, max, deadzone, invert } in raw numbers. Each part of the axis is scaled on its own
// (min..center and center..max), so a stick whose middle isn't exactly half way still reads 0 at rest and ±1 at the
// stops. Pure functions, tested with node.

/** A default calibration for a raw range (center = half way, 3% dead zone for centered axes). */
export function defaultCalibration(min, max, { centered = true } = {}) {
  return { min, center: Math.round((min + max) / 2), max, deadzone: centered ? 0.03 : 0.02, invert: false, centered };
}

/** Fill in missing keys and keep the numbers sensible (min < center < max). */
export function normCalibration(c = {}, range = [0, 65535], centered = true) {
  const base = defaultCalibration(range[0], range[1], { centered });
  const out = { ...base, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined && v !== null)) };
  if (!(out.max > out.min)) throw new Error(`calibration: max (${out.max}) must be above min (${out.min})`);
  if (out.center <= out.min || out.center >= out.max) out.center = Math.round((out.min + out.max) / 2);
  out.deadzone = Math.max(0, Math.min(0.5, Number(out.deadzone) || 0));
  out.invert = !!out.invert;
  out.centered = out.centered !== false;
  return out;
}

const round4 = (v) => Math.round(v * 10000) / 10000;

/** Raw number -> -1..1 (centered) or 0..1 (lever), using the calibration. */
export function normalizeAxis(raw, cal) {
  if (raw == null || !cal) return 0;
  if (cal.centered === false) {
    let v = (raw - cal.min) / (cal.max - cal.min);
    const dz = Math.min(0.2, cal.deadzone);
    v = Math.max(0, Math.min(1, (v - dz) / (1 - 2 * dz)));
    if (cal.invert) v = 1 - v;
    return round4(v);
  }
  let v = raw >= cal.center ? (raw - cal.center) / (cal.max - cal.center) : (raw - cal.center) / (cal.center - cal.min);
  v = Math.max(-1, Math.min(1, v));
  const dz = cal.deadzone;
  if (Math.abs(v) <= dz) v = 0;
  else v = Math.sign(v) * (Math.abs(v) - dz) / (1 - dz);   // the dead zone does not shorten the travel
  if (cal.invert) v = -v;
  return round4(v) || 0;
}

/** Where the axis physically is, -1..1 or 0..1, with no dead zone (the demo's picture uses this). */
export function axisPosition(raw, cal) {
  if (raw == null || !cal) return 0;
  return normalizeAxis(raw, { ...cal, deadzone: 0 });
}

// Calibration and response curves, in normalized units. A centered control (stick, yoke, rudder) reads -1..1 with
// 0 at rest; a unit control (lever, toe brake, trigger) reads 0..1 with 0 at its rest end. Pure functions.

export const DEFAULT_CALIBRATION = Object.freeze({ deadzone: 0, curve: 0, invert: false, saturation: 1 });

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Rescale a raw normalized reading with the user's measured min/center/max (each side of center on its own). */
export function rescale(v, cal = {}, range = 'centered') {
  if (range === 'unit') {
    const min = cal.min ?? 0, max = cal.max ?? 1;
    return clamp((v - min) / (max - min || 1), 0, 1);
  }
  const min = cal.min ?? -1, max = cal.max ?? 1, center = cal.center ?? 0;
  if (v >= center) return clamp((v - center) / (max - center || 1), 0, 1);
  return clamp(-(center - v) / (center - min || 1), -1, 0);
}

/** Dead zone: centered = around rest, unit = at the rest end. The rest of the travel is stretched back to full. */
export function deadzone(v, dz = 0, range = 'centered') {
  if (!dz) return v;
  const a = range === 'unit' ? v : Math.abs(v);
  if (a <= dz) return 0;
  const out = (a - dz) / (1 - dz);
  return range === 'unit' ? out : Math.sign(v) * out;
}

/** Saturation: full output already at this fraction of the travel (0.8 = full at 80 %). */
export function saturate(v, sat = 1, range = 'centered') {
  if (!sat || sat >= 1) return v;
  return range === 'unit' ? clamp(v / sat, 0, 1) : clamp(v / sat, -1, 1);
}

/**
 * Response curve. 0 = straight line. Positive = gentler near rest, the usual "expo" (output = (1-c)x + cx^3).
 * Negative = livelier near rest (output = |x|^(1/(1+2|c|))). Ends always stay at 0 and +-1.
 */
export function curve(v, c = 0) {
  if (!c) return v;
  const a = Math.abs(v), s = Math.sign(v);
  if (c > 0) return s * ((1 - c) * a + c * a * a * a);
  return s * Math.pow(a, 1 / (1 + 2 * Math.abs(c)));
}

/**
 * Everything in order: rescale -> invert -> dead zone -> saturation -> curve -> clamp.
 * cal = { min, max, center, deadzone, curve, invert, saturation }; range 'centered' | 'unit'.
 */
export function applyCalibration(v, cal = {}, range = 'centered') {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  let x = rescale(v, cal, range);
  if (cal.invert) x = range === 'unit' ? 1 - x : -x;
  x = deadzone(x, cal.deadzone || 0, range);
  x = saturate(x, cal.saturation ?? 1, range);
  x = curve(x, cal.curve || 0);
  return range === 'unit' ? clamp(x, 0, 1) : clamp(x, -1, 1);
}

/** Points for drawing a curve in the calibration view: [[in, out], ...] over the whole travel. */
export function curvePoints(cal = {}, range = 'centered', n = 41) {
  const lo = range === 'unit' ? 0 : -1;
  return Array.from({ length: n }, (_, i) => {
    const x = lo + ((1 - lo) * i) / (n - 1);
    return [x, applyCalibration(x, { ...cal, min: undefined, max: undefined, center: undefined }, range)];
  });
}

/**
 * Calibration from samples taken by the wizard: rest reading plus both ends. Adds a small dead zone just above the
 * jitter seen at rest (at least 2 %), like the device libraries do.
 */
export function calibrationFromSamples({ rest, low, high, jitter = 0 }, range = 'centered') {
  if (range === 'unit') {
    const min = Math.min(low, high), max = Math.max(low, high);
    return { min: round(min), max: round(max), invert: low > high, deadzone: round(Math.max(0.02, jitter * 2)) };
  }
  const invert = low > high;
  return { min: round(Math.min(low, high)), max: round(Math.max(low, high)), center: round(rest), invert,
    deadzone: round(Math.max(0.02, jitter * 2)) };
}
const round = (v) => Math.round(v * 10000) / 10000;

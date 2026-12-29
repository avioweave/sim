// jitter.js - tell a real movement from noise.
//
// A 16-bit axis is very fine: a real stick's X and Y (and its 12-bit twist) wobble by a few dozen counts on their own,
// so the stick sends a steady stream of reports that all differ, even when nobody touches it. Every report is still
// decoded (the values stay exact), but an axis only counts as MOVED - an 'axis' event, a log line, a calibration
// "it moved" - when it has gone at least `percent` of its full range away from the value last counted. Slow drift
// still counts once it adds up to that much. Buttons and hats always count. Same idea as the AvioWeave USB tester's
// significantChanges(); this is a small copy of the idea, not of its code.

/** Default: 1% of an axis's range (655 counts on a 16-bit axis, 41 on a 12-bit one, about 3 on an 8-bit one). */
export const DEFAULT_SIGNIFICANT_PERCENT = 1;

/** The band in raw counts for a field { min, max } and a percent (never less than 1 count when percent > 0). */
export function bandOf(field, percent = DEFAULT_SIGNIFICANT_PERCENT) {
  if (!(percent > 0)) return 0;
  return Math.max(1, ((field.max - field.min) * percent) / 100);
}

/** Has an axis moved enough? `last` = the raw value last counted (null = nothing counted yet, so yes). */
export function isSignificant(last, raw, field, percent = DEFAULT_SIGNIFICANT_PERCENT) {
  if (raw == null) return false;
  if (last == null) return true;
  if (!(percent > 0)) return raw !== last;
  return Math.abs(raw - last) >= bandOf(field, percent);
}

/**
 * Smooth a value toward a target: an exponential filter with time constant `tau` seconds (0 = no smoothing).
 * After `tau` seconds it has covered about 63% of the way.
 */
export function smoothToward(current, target, dt, tau) {
  if (!(tau > 0) || current == null) return target;
  return current + (target - current) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

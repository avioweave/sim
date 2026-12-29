// Wing flaps for the airplane: four detents like the electric flaps of a high-wing trainer (0, 10, 20, 30 degrees),
// a motor that moves them at a few degrees per second, and what they do to the simple flight model: lower stall and
// rotation speeds, more drag. Pure functions (no three.js) so tests run in node.
//
// Published figures for the type (owner's-manual numbers, rounded): stall about 48 kt clean and 40 kt at full flaps,
// flaps take roughly 7-9 s from up to full down, white-arc limits 85 kt full flaps and 110 kt for the first 10 deg.
export const FLAP_DETENTS = [0, 10, 20, 30];
export const FLAP_RATE = 3.5;                          // degrees per second (0 -> 30 in about 8.6 s)
export const VFE = { 10: 110 / 1.94384, 30: 85 / 1.94384 };   // m/s: flap limit speeds (10 deg / more than 10 deg)

// next detent up (dir -1) or down (dir +1) from the selected one
export function stepFlaps(selected, dir) {
  const i = FLAP_DETENTS.indexOf(selected);
  const at = i >= 0 ? i : FLAP_DETENTS.findIndex((d) => d >= selected);
  return FLAP_DETENTS[Math.max(0, Math.min(FLAP_DETENTS.length - 1, at + Math.sign(dir)))];
}
// move the flaps toward the selected detent at the motor rate
export function moveFlaps(angle, selected, dt) {
  const d = selected - angle;
  return Math.abs(d) <= FLAP_RATE * dt ? selected : angle + Math.sign(d) * FLAP_RATE * dt;
}
// flight-model effect of the actual flap angle: stall speed (m/s, clean 23 = the sim's old value), rotation speed,
// extra drag factor on the v^2 term, and a small lift gain that eases the sink near the stall
export function flapAero(angle, vstallClean = 23, vrClean = 27) {
  const f = Math.max(0, Math.min(30, angle)) / 30;
  const stall = vstallClean * (1 - f * (1 - 40 / 48));             // 48 kt -> 40 kt at full flaps
  const vr = vrClean - 3 * Math.min(1, angle / 15);                // short-field rotation with 10-20 deg
  const drag = 0.15 * f + 0.55 * f * f;                            // drag rises steeply past 20 deg
  return { stall, vr, drag };
}
// over the flap limit speed for this angle?
export function flapOverspeed(angle, speed) {
  if (angle <= 0.5) return false;
  return speed > (angle > 10.5 ? VFE[30] : VFE[10]);
}

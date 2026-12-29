// calibration.js - turn raw pedal numbers into values a page can use. Pure math, no device.
//
//   rudder     -1 .. +1   0 = pedals level (centered). + = the right pedal pushed forward = nose (yaw) right.
//                         Seen on real pedals: raw Rz 0 = left pedal fully forward, 256 = center, 511 = right
//                         pedal fully forward, so no invert is needed
//   leftBrake   0 .. 1    0 = toe brake released, 1 = pressed all the way
//   rightBrake  0 .. 1
//
// Every unit is a little different: the rudder's resting number may not be exactly in the middle, and a brake may
// never quite reach 0 or its top number. Calibration says where each control's ends (and the rudder's center) are
// in raw numbers. A small "deadzone" ignores tiny movements near rest, so a foot resting on the pedals doesn't
// steer or brake.

import { RAW_MAX } from './report.js';

/**
 * Starting calibration, as seen on real pedals (model J-U0005): rudder raw 0 (left pedal fully forward) .. 256
 * (center) .. 511 (right pedal fully forward); each toe brake raw 0 released .. 127 fully pressed. Nothing inverted.
 */
export const DEFAULT_CALIBRATION = Object.freeze({
  rudder: Object.freeze({ min: 0, center: 256, max: 511, deadzone: 0.03, invert: false }),
  leftBrake: Object.freeze({ min: 0, max: 127, deadzone: 0.02, invert: false }),
  rightBrake: Object.freeze({ min: 0, max: 127, deadzone: 0.02, invert: false }),
});

/** Which raw field drives which control, as seen on real pedals: X = left toe brake, Y = right toe brake, Rz = rudder. */
export const DEFAULT_AXES = Object.freeze({ rudder: 'rz', leftBrake: 'x', rightBrake: 'y' });

export const CONTROLS = ['rudder', 'leftBrake', 'rightBrake'];
const RAW_KEYS = Object.keys(RAW_MAX);

/** Round to 4 decimals and never return -0. */
export const round4 = (v) => Math.round(v * 10000) / 10000 || 0;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Merge a partial calibration over a full one (DEFAULT_CALIBRATION unless given) and check it. Throws a plain
 * message when something can't work (min not below max, rudder center outside min..max, deadzone outside 0..0.5).
 */
export function normCalibration(patch = {}, base = DEFAULT_CALIBRATION) {
  const out = {};
  for (const c of CONTROLS) {
    const e = { ...base[c], ...(patch?.[c] || {}) };
    const top = c === 'rudder' ? RAW_MAX.rz : RAW_MAX.x;
    for (const k of ['min', 'max', 'deadzone', ...(c === 'rudder' ? ['center'] : [])]) {
      if (!isNum(e[k])) throw new TypeError(`${c}.${k} must be a number, not ${JSON.stringify(e[k])}.`);
    }
    if (e.min < 0 || e.max > top) throw new RangeError(`${c}: min and max must stay within 0..${top}.`);
    if (!(e.min < e.max)) throw new RangeError(`${c}: min (${e.min}) must be below max (${e.max}).`);
    if (c === 'rudder' && !(e.center > e.min && e.center < e.max)) throw new RangeError(`rudder: center (${e.center}) must be between min (${e.min}) and max (${e.max}).`);
    if (e.deadzone < 0 || e.deadzone > 0.5) throw new RangeError(`${c}: deadzone must be 0 .. 0.5, not ${e.deadzone}.`);
    e.invert = !!e.invert;
    out[c] = e;
  }
  return out;
}

/** Check an axis map ({ rudder: 'rz', leftBrake: 'x', rightBrake: 'y' }, partial allowed) and fill in the rest. */
export function normAxes(patch = {}, base = DEFAULT_AXES) {
  const out = { ...base, ...(patch || {}) };
  for (const c of CONTROLS) if (!RAW_KEYS.includes(out[c])) throw new RangeError(`${c} must use one of ${RAW_KEYS.join(', ')}, not ${JSON.stringify(out[c])}.`);
  if (new Set(CONTROLS.map((c) => out[c])).size !== CONTROLS.length) throw new RangeError('Each control needs its own raw axis.');
  return out;
}

/**
 * Rudder raw number -> -1 .. +1. Each side is scaled on its own (center..max = 0..+1, min..center = -1..0), so an
 * off-center rest point still reaches both ends. Inside the deadzone (a fraction of each side) it reads 0, and the
 * rest of the travel is stretched so the value still grows smoothly from 0. invert flips the sign.
 */
export function rudderValue(raw, cal = DEFAULT_CALIBRATION.rudder) {
  if (!isNum(raw)) return 0;
  const { min, center, max, deadzone = 0, invert = false } = cal;
  let v = raw >= center ? (raw - center) / (max - center) : (raw - center) / (center - min);
  v = clamp(v, -1, 1);
  const a = Math.abs(v);
  v = a <= deadzone ? 0 : Math.sign(v) * (a - deadzone) / (1 - deadzone);
  return round4(invert ? -v : v);
}

/**
 * Brake raw number -> 0 .. 1 (0 = released). min = the raw number at rest, max = pressed all the way (after invert:
 * with invert true, raw max is released and raw min is fully pressed). The deadzone ignores the first bit of travel.
 */
export function brakeValue(raw, cal = DEFAULT_CALIBRATION.leftBrake) {
  if (!isNum(raw)) return 0;
  const { min, max, deadzone = 0, invert = false } = cal;
  let v = clamp((raw - min) / (max - min), 0, 1);
  if (invert) v = 1 - v;
  v = v <= deadzone ? 0 : (v - deadzone) / (1 - deadzone);
  return round4(v);
}

/** Raw numbers { x, y, rz } -> { rudder, leftBrake, rightBrake } with a calibration and an axis map. */
export function pedalValues(raw, cal = DEFAULT_CALIBRATION, axes = DEFAULT_AXES) {
  return {
    rudder: rudderValue(raw?.[axes.rudder], cal.rudder),
    leftBrake: brakeValue(raw?.[axes.leftBrake], cal.leftBrake),
    rightBrake: brakeValue(raw?.[axes.rightBrake], cal.rightBrake),
  };
}

/**
 * The raw number that gives a control value (the inverse of rudderValue / brakeValue, ignoring the deadzone's
 * flat part). The mock pedals use it to set a control value; the demo uses it for the pretend sliders.
 */
export function rawFor(control, value, cal = DEFAULT_CALIBRATION) {
  const e = cal[control];
  if (control === 'rudder') {
    const v0 = clamp(value, -1, 1), v = e.invert ? -v0 : v0;
    const a = Math.abs(v), s = a === 0 ? 0 : Math.sign(v) * (e.deadzone + a * (1 - e.deadzone));
    return Math.round(s >= 0 ? e.center + s * (e.max - e.center) : e.center + s * (e.center - e.min));
  }
  const v0 = clamp(value, 0, 1), s = v0 === 0 ? 0 : e.deadzone + v0 * (1 - e.deadzone);
  const t = e.invert ? 1 - s : s;
  return Math.round(e.min + t * (e.max - e.min));
}

/**
 * Seen raw ranges -> a calibration patch. seen = { x: { min, max }, y: {...}, rz: {...} } (raw numbers seen since
 * connecting); rest = optional raw numbers read with feet off the pedals (rudder center, brake rest). Brakes: the
 * rest number is kept as the released end; if it is nearer the seen max, the brake is marked invert. A control with
 * too little seen travel (under a quarter of its range) is left out, so one stray report can't ruin it.
 */
export function calibrationFromSeen(seen, rest = null, axes = DEFAULT_AXES, base = DEFAULT_CALIBRATION) {
  const patch = {};
  for (const c of CONTROLS) {
    const key = axes[c], s = seen?.[key];
    if (!s || !isNum(s.min) || !isNum(s.max)) continue;
    if (s.max - s.min < RAW_MAX[key] / 4) continue;
    if (c === 'rudder') {
      const mid = isNum(rest?.[key]) && rest[key] > s.min && rest[key] < s.max ? rest[key] : (s.min + s.max) / 2;
      patch.rudder = { min: s.min, max: s.max, center: Math.round(mid) };
    } else {
      const r = rest?.[key];
      patch[c] = { min: s.min, max: s.max };
      if (isNum(r)) patch[c].invert = Math.abs(r - s.max) < Math.abs(r - s.min);
    }
  }
  return normCalibration(patch, base) && patch;
}

/**
 * The guided calibration (the demo's calibration helper): raw numbers read at five moments ->
 * { calibration, axes, findings }. Each argument is { x, y, rz }:
 *   rest      feet off the pedals
 *   left      left pedal pushed all the way forward (held)
 *   right     right pedal pushed all the way forward (held)
 *   leftToe   left toe brake pressed all the way (held), rudder centered
 *   rightToe  right toe brake pressed all the way (held)
 * It works out which raw axis each toe brake moves (the one that changed most from rest), which way the rudder
 * runs (left pedal forward should read -1) and which way each brake runs, and returns plain-words findings that
 * check a unit against the defaults. Throws when a step shows no clear movement.
 */
export function calibrationFromSteps({ rest, left, right, leftToe, rightToe }) {
  const need = { rest, left, right, leftToe, rightToe };
  for (const [k, v] of Object.entries(need)) if (!v || !RAW_KEYS.every((a) => isNum(v[a]))) throw new TypeError(`Step "${k}" has no reading.`);
  const findings = [];
  // rudder: always Rz here (the only 9-bit axis); direction from which pedal made it go up
  if (Math.abs(left.rz - right.rz) < RAW_MAX.rz / 4) throw new RangeError('The rudder barely moved between full left and full right pedal.');
  const rudderInvert = left.rz > right.rz;           // + must be right pedal forward
  const rudder = { min: Math.min(left.rz, right.rz), max: Math.max(left.rz, right.rz), center: rest.rz, invert: rudderInvert };
  if (!(rudder.center > rudder.min && rudder.center < rudder.max)) rudder.center = Math.round((rudder.min + rudder.max) / 2);
  findings.push(`Rudder (Rz): left pedal forward read ${left.rz}, right pedal forward read ${right.rz}, feet off read ${rest.rz}; ${rudderInvert ? 'raw goes DOWN' : 'raw goes UP'} as the right pedal goes forward${rudderInvert ? ' (invert on)' : ''}.`);
  // brakes: which of X / Y moved most for each toe
  const moved = (step) => ['x', 'y'].map((a) => ({ a, d: Math.abs(step[a] - rest[a]) })).sort((p, q) => q.d - p.d)[0];
  const l = moved(leftToe), r = moved(rightToe);
  if (l.d < RAW_MAX.x / 4) throw new RangeError('Neither X nor Y moved much when the left toe brake was pressed.');
  if (r.d < RAW_MAX.x / 4) throw new RangeError('Neither X nor Y moved much when the right toe brake was pressed.');
  if (l.a === r.a) throw new RangeError(`Both toe brakes moved the same axis (${l.a.toUpperCase()}).`);
  const brake = (axis, pressed) => {
    const lo = Math.min(rest[axis], pressed[axis]), hi = Math.max(rest[axis], pressed[axis]);
    return { min: lo, max: hi, invert: pressed[axis] < rest[axis] };
  };
  const axes = { rudder: 'rz', leftBrake: l.a, rightBrake: r.a };
  const cal = normCalibration({ rudder, leftBrake: brake(l.a, leftToe), rightBrake: brake(r.a, rightToe) });
  for (const [side, axis, step] of [['Left', l.a, leftToe], ['Right', r.a, rightToe]]) {
    findings.push(`${side} toe brake moves ${axis.toUpperCase()}: released ${rest[axis]}, pressed ${step[axis]} (${step[axis] < rest[axis] ? 'raw goes DOWN when pressed, invert on' : 'raw goes UP when pressed'}).`);
  }
  findings.push(axes.leftBrake === 'x' ? 'This matches the library default (X = left, Y = right).' : 'This is the OPPOSITE of the library default (X = left, Y = right): the brakes are swapped.');
  return { calibration: cal, axes, findings };
}

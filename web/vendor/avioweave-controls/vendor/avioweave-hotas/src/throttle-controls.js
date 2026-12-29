// throttle-controls.js - turn the throttle's buttons into the controls they belong to (pure, tested with node):
//   mode   'M1' | 'M2' | 'S1' | null     the 3-position MODE knob (buttons 34 / 35 / 36; exactly one is held)
//   slide  'right' | 'left'              the SLD slide switch: ONE latching bit (33 held = right, released = left)
//   hats   { H3, H4 }: 'up' | 'push' | 'down' | 'pull' | 'center'   the four-way silver hats (buttons 20-27)
//   toggles { TGL1..TGL4 }: 'up' | 'down' | null (each toggle is two buttons; null = neither held, between)
//   rocker 'up' | 'down' | null          rocker K1 (28 / 29)
//   knob   'forward' | 'back' | null     the silver knob on the left lever (30 / 31)
//   thumbPressed  true while the thumb stick is pushed straight down (32)
//   switches { SW1..SW6 }: true while held
import { THROTTLE_HATS, MODE_POSITIONS, MODE_BUTTON, SLD_BUTTON } from './protocol.js';

const pair = (b, a, z, an, zn) => (b.has(a) ? an : b.has(z) ? zn : null);

/** The named controls for a Set of held throttle button numbers. */
export function throttleControls(buttons) {
  const b = buttons instanceof Set ? buttons : new Set(buttons);
  const held = MODE_POSITIONS.filter((m) => b.has(MODE_BUTTON[m]));
  return {
    mode: held.length === 1 ? held[0] : null,
    slide: b.has(SLD_BUTTON) ? 'right' : 'left',
    hats: Object.fromEntries(Object.entries(THROTTLE_HATS).map(([hat, dirs]) => [hat, Object.keys(dirs).find((d) => b.has(dirs[d])) || 'center'])),
    toggles: Object.fromEntries([1, 2, 3, 4].map((k) => [`TGL${k}`, pair(b, 10 + k * 2, 11 + k * 2, 'up', 'down')])),
    rocker: pair(b, 28, 29, 'up', 'down'),
    knob: pair(b, 30, 31, 'forward', 'back'),
    thumbPressed: b.has(32),
    switches: Object.fromEntries([1, 2, 3, 4, 5, 6].map((k) => [`SW${k}`, b.has(5 + k)])),
  };
}

/** The buttons a mock throttle holds for a mode position (the other two released). */
export const modeButtons = (position) => Object.fromEntries(MODE_POSITIONS.map((m) => [MODE_BUTTON[m], m === position]));

/**
 * How to read dial F or G. Seen on a real throttle: they stay where they are turned, so by default they read 0-100%
 * like RTY3 / RTY4: "F: 72% (turned clockwise)". Pressing them (buttons 2 and 3) does not move the axis; the press
 * is reported separately. For a dial that springs back to a resting point, `springs: true` reads an offset from rest:
 * "F: centered", "F: +40% clockwise", "F: −25% counter-clockwise".
 * Returns { text, line1, line2, offset (-1..1, springs only), value (0..1, where the pointer is drawn), centered }.
 * `band` = how close to rest still counts as centered (share of the range; covers jitter).
 */
export function dialReading(label, raw, { rest = 128, springs = false, max = 255, band = 0.03 } = {}) {
  if (raw == null) return { text: `${label}: ?`, line1: `${label}: ?`, line2: '', offset: 0, value: springs ? 0.5 : 0, centered: true };
  if (springs) {
    const d = raw - rest;
    if (Math.abs(d) <= band * max) return { text: `${label}: centered`, line1: `${label}: centered`, line2: '', offset: 0, value: 0.5, centered: true };
    const offset = Math.max(-1, Math.min(1, d > 0 ? d / Math.max(1, max - rest) : d / Math.max(1, rest)));
    const line1 = `${label}: ${offset > 0 ? '+' : '−'}${Math.round(Math.abs(offset) * 100)}%`, line2 = offset > 0 ? 'clockwise' : 'counter-clockwise';
    return { text: `${line1} ${line2}`, line1, line2, offset, value: 0.5 + offset / 2, centered: false };
  }
  const value = Math.max(0, Math.min(1, raw / max));
  const how = raw <= 0 ? 'not turned' : raw >= max ? 'fully clockwise' : 'turned clockwise';
  const line1 = `${label}: ${Math.round(value * 100)}%`;
  return { text: `${line1} (${how})`, line1, line2: how, value, centered: false };
}

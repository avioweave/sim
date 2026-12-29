// gamepad.js - read the device as an ordinary game controller (the browser's Gamepad API), the fallback when
// WebHID is missing (Firefox, Safari) or not allowed. Pure helpers; the Controllers class polls them.
//
// Limits of this path:
//   - Browsers only reveal a controller after you press one of its buttons or move a control (privacy rule).
//   - The page samples the state (about 60 times a second), so a very short button blink can be missed.
//   - No HID description: we only see numbered axes and buttons, not their real names or bit sizes.
import { HAT_DIRECTIONS } from './hid-layout.js';

// Chromium gives a controller's axes fixed places by HID usage on macOS and Windows: X = axes[0], Y = 1, Z = 2,
// Rx = 3, Ry = 4, Rz = 5, Slider = 6, Dial = 7, Wheel = 8 (it computes "usage - 0x30"). Linux numbers only the axes
// that exist, so there the names below can be off for devices that skip an axis. The Teach step works either way.
export const GAMEPAD_AXES = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz', 'Slider', 'Dial', 'Wheel'];

// Hat switches (point-of-view hats) reach the Gamepad API in one of two ways:
//  1. As one more AXIS. Chromium on macOS and Windows usually puts a Hat switch (usage 0x39) at axes[9] ("usage - 0x30") and
//     reports the eight directions as -1, -0.714, -0.429, -0.143, 0.143, 0.429, 0.714, 1 (up, up-right, right, ...
//     up-left: -1 + 2 * direction / 7) and CENTERED as about 1.286 (9/7), which no real axis can reach.
//  2. As d-pad BUTTONS 12-15 (0-based: up, down, left, right) when the browser knows the controller and gives it the
//     "standard" mapping.
// Linux evdev splits a hat into two extra axes (HAT0X, HAT0Y; -1, 0, 1); those stay ordinary axes here, and the
// WebHID path (which reads the hat itself) is the better choice there.
export const GAMEPAD_HAT_AXIS = 9;
export const DPAD_BUTTONS = { up: 12, down: 13, left: 14, right: 15 };     // 0-based Gamepad API indices

/** A hat axis value (-1 .. 1, about 1.286 when centered) as a direction name or 'center'. */
export function hatAxisDirection(v) {
  if (typeof v !== 'number' || Number.isNaN(v) || v > 1.05 || v < -1.05) return 'center';
  const i = Math.round((v + 1) * 7 / 2);
  return Math.abs(-1 + i * 2 / 7 - v) < 0.08 ? HAT_DIRECTIONS[i] : 'center';
}

/** The axis value a hat direction shows as (inverse of hatAxisDirection; 'center' = 9/7). */
export const hatAxisValue = (direction) => (HAT_DIRECTIONS.includes(direction) ? -1 + HAT_DIRECTIONS.indexOf(direction) * 2 / 7 : 9 / 7);

/** Four d-pad buttons (pressed or not) as one hat direction. */
export function dpadDirection(up, down, left, right) {
  const v = up && !down ? 'up' : down && !up ? 'down' : '';
  const h = left && !right ? 'left' : right && !left ? 'right' : '';
  return v && h ? `${v}-${h}` : v || h || 'center';
}

/**
 * Gamepad -> the same frame the HID path makes: { buttons: Set of 1-based numbers, axes: { X: 0..1, ... },
 * hats: { Hat: 'up' ... | 'center' }, axisOrder: names by axes[] index (null for a hat axis) }.
 * hatAxes (optional Set of axis indices, kept between calls by the caller) remembers axes already seen to be hats:
 * any axis outside -1..1 is one (a centered hat reads about 1.286), and axes[9] is one when it exists.
 */
export function gamepadFrame(gp, hatAxes = new Set()) {
  const buttons = new Set();
  gp.buttons.forEach((b, i) => { if (b.pressed || b.value > 0.5) buttons.add(i + 1); });
  const axes = {}, hats = {}, axisOrder = [];
  gp.axes.forEach((v, i) => {
    if (i === GAMEPAD_HAT_AXIS || v > 1.05 || v < -1.05) hatAxes.add(i);
    if (hatAxes.has(i)) {
      const name = Object.keys(hats).length ? `Hat${Object.keys(hats).length + 1}` : 'Hat';
      hats[name] = hatAxisDirection(v);
      axisOrder.push(null);
      return;
    }
    const name = GAMEPAD_AXES[i] || `axis${i}`;
    axes[name] = Math.min(1, Math.max(0, (v + 1) / 2));
    axisOrder.push(name);
  });
  if (!('Hat' in hats) && gp.mapping === 'standard' && gp.buttons.length > DPAD_BUTTONS.right) {
    const on = (i) => !!(gp.buttons[i]?.pressed || gp.buttons[i]?.value > 0.5);
    hats.Hat = dpadDirection(on(DPAD_BUTTONS.up), on(DPAD_BUTTONS.down), on(DPAD_BUTTONS.left), on(DPAD_BUTTONS.right));
  }
  return { buttons, axes, hats, raw: {}, ranges: {}, axisOrder };
}

/** Cheap "did anything change" check, so we only decode frames that differ. */
export function frameKey(gp) {
  return gp.buttons.map((b) => (b.pressed ? 1 : 0)).join('') + '|' + gp.axes.map((v) => v.toFixed(3)).join(',');
}

// gamepad.js - read the stick or throttle as an ordinary game controller (the browser's Gamepad API), the fallback
// when WebHID is missing (Firefox, Safari) or not allowed. Read-only either way. Pure helpers; Hotas.useGamepad()
// polls them.
//
// NOT CONFIRMED on the real set (these are what Chromium does for HID joysticks in general):
//   - Axes: Chromium places each axis by its HID usage: X = axes[0], Y = axes[1], Z = axes[2], Rx = axes[3],
//     Ry = axes[4], Rz = axes[5], Slider = axes[6], Dial = axes[7], Wheel = axes[8]; each -1..+1.
//   - Hat: on macOS and Windows at axes[9], as -1 + 2*i/7 for direction i (0 = up, clockwise), about 1.29 when
//     centered. On Linux the hat arrives as two plain axes instead (not decoded here).
//   - Buttons: at most 32 per controller in Chrome. The stick has 17, so all fit; the throttle's 33-36 (the SLD
//     switch and the MODE knob) never arrive on this path.
import { VENDOR_ID, STICK_PRODUCT_ID, THROTTLE_PRODUCT_ID, HAT_DIRECTIONS, hex4 } from './protocol.js';
import { AXIS_NAMES } from './hid-layout.js';

export const GAMEPAD_HAT_AXIS = 9;
export const GAMEPAD_BUTTON_CAP = 32;

/** 'stick', 'throttle' or null, from the Gamepad id (Chrome: "... (Vendor: 0738 Product: 2221)"). */
export function gamepadPart(gp) {
  const s = String(gp?.id || '').toLowerCase();
  if (!s.includes(hex4(VENDOR_ID).toLowerCase())) return null;
  if (s.includes(hex4(STICK_PRODUCT_ID).toLowerCase())) return 'stick';
  if (s.includes(hex4(THROTTLE_PRODUCT_ID).toLowerCase())) return 'throttle';
  return null;
}

/** A Chromium hat axis value -> direction ('center' when outside -1..1). */
export function gamepadHat(v) {
  if (!Number.isFinite(v) || v < -1.05 || v > 1.05) return 'center';
  return HAT_DIRECTIONS[Math.max(0, Math.min(7, Math.round(((v + 1) * 7) / 2)))];
}

/**
 * Gamepad -> the same frame the WebHID path makes ({ raw, hats, buttons }), using a layout's axis ranges: an axis
 * named 'Rz' is read from axes[5], scaled from -1..1 to the field's raw range.
 */
export function gamepadFrame(gp, report) {
  const raw = {}, hats = {}, buttons = new Set();
  for (const f of report.fields) {
    if (f.kind === 'axis') {
      const i = AXIS_NAMES.indexOf(f.name.replace(/\d+$/, ''));
      const v = gp.axes[i];
      if (i < 0 || v == null) continue;
      raw[f.name] = Math.round(f.min + ((Math.max(-1, Math.min(1, v)) + 1) / 2) * (f.max - f.min));
    } else if (f.kind === 'hat' && f.name === 'Hat') hats.Hat = gamepadHat(gp.axes[GAMEPAD_HAT_AXIS]);
    else if (f.kind === 'button') { const b = gp.buttons[f.number - 1]; if (b && (b.pressed || b.value > 0.5)) buttons.add(f.number); }
  }
  return { raw, hats, buttons };
}

/** Cheap "did anything change" check, so only frames that differ are decoded. */
export function frameKey(gp) {
  return gp.buttons.map((b) => (b.pressed ? 1 : 0)).join('') + '|' + gp.axes.map((v) => v.toFixed(4)).join(',');
}

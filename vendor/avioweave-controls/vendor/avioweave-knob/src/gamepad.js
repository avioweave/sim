// gamepad.js - read the device as an ordinary game controller (the browser's Gamepad API), the fallback when
// WebHID is missing (Firefox, Safari) or not allowed. Pure helpers; the Controllers class polls them.
//
// Limits of this path:
//   - Browsers only reveal a controller after you press one of its buttons or move a control (privacy rule).
//   - The page samples the state (about 60 times a second), so a very short button blink can be missed.
//   - No HID description: we only see numbered axes and buttons, not their real names or bit sizes.

// Chromium gives a controller's axes fixed places by HID usage on macOS and Windows: X = axes[0], Y = 1, Z = 2,
// Rx = 3, Ry = 4, Rz = 5, Slider = 6, Dial = 7, Wheel = 8 (it computes "usage - 0x30"). Linux numbers only the axes
// that exist, so there the names below can be off for devices that skip an axis. The Teach step works either way.
export const GAMEPAD_AXES = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz', 'Slider', 'Dial', 'Wheel'];

/** Gamepad -> the same frame the HID path makes: { buttons: Set of 1-based numbers, axes: { X: 0..1, ... } }. */
export function gamepadFrame(gp) {
  const buttons = new Set();
  gp.buttons.forEach((b, i) => { if (b.pressed || b.value > 0.5) buttons.add(i + 1); });
  const axes = {};
  gp.axes.forEach((v, i) => { axes[GAMEPAD_AXES[i] || `axis${i}`] = Math.min(1, Math.max(0, (v + 1) / 2)); });
  return { buttons, axes, raw: {}, ranges: {} };
}

/** Cheap "did anything change" check, so we only decode frames that differ. */
export function frameKey(gp) {
  return gp.buttons.map((b) => (b.pressed ? 1 : 0)).join('') + '|' + gp.axes.map((v) => v.toFixed(3)).join(',');
}

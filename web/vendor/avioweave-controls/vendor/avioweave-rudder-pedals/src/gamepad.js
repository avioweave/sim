// gamepad.js - the fallback path: read the pedals as an ordinary game controller through the browser's Gamepad API
// (works in browsers without WebHID). Read-only, like everything here.
//
// Limits of this path:
//   - No description: the browser only gives numbered axes from -1 to 1, not names or bit sizes.
//   - Browsers reveal a controller only after one of its controls moves (a privacy rule): push a pedal first.
//   - The page samples about 60 times a second, and the browser may smooth or round the numbers.
//
// WHICH AXIS NUMBER IS WHICH IS NOT CONFIRMED on real pedals. Chromium on macOS and Windows places axes by HID usage
// ("usage - 0x30"): X = axes[0], Y = axes[1], Rz = axes[5]. Linux numbers only the axes that exist, so there Rz
// would be axes[2]. Both guesses are below; GAMEPAD_AXIS_INDEX picks by how many axes the pad has.

import { RAW_MAX } from './report.js';
import { isPedals } from './descriptor.js';

/** Axis numbers when the browser places axes by usage (Chromium on macOS and Windows). Not confirmed. */
export const GAMEPAD_AXIS_INDEX = Object.freeze({ x: 0, y: 1, rz: 5 });
/** Axis numbers when the browser packs only the existing axes (Linux). Not confirmed. */
export const GAMEPAD_AXIS_INDEX_PACKED = Object.freeze({ x: 0, y: 1, rz: 2 });

/** The axis numbers to use for this pad: by-usage when it has at least 6 axes, packed otherwise. */
export const gamepadAxisIndex = (gp) => ((gp?.axes?.length || 0) >= 6 ? GAMEPAD_AXIS_INDEX : GAMEPAD_AXIS_INDEX_PACKED);

/** -1..1 -> the nearest raw number 0..max (the browser maps the logical range onto -1..1). */
export const rawFromAxis = (v, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round((v + 1) / 2 * max))) : 0);

/** A Gamepad -> raw numbers { x, y, rz }, using the given axis numbers (default: chosen by axis count). */
export function rawFromGamepad(gp, index = gamepadAxisIndex(gp)) {
  return { x: rawFromAxis(gp.axes[index.x], RAW_MAX.x), y: rawFromAxis(gp.axes[index.y], RAW_MAX.y), rz: rawFromAxis(gp.axes[index.rz], RAW_MAX.rz) };
}

/** Is this Gamepad the pedals? Chrome names it like "Saitek Pro Flight Rudder Pedals (Vendor: 06a3 Product: 0763)". */
export const isPedalsGamepad = (gp) => !!gp && (isPedals(gp.id) || /rudder pedals/i.test(gp.id));

/** Cheap "did anything move" key, so unchanged samples are skipped. */
export const gamepadKey = (gp) => gp.axes.map((v) => v.toFixed(4)).join(',');

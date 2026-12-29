// lever-scale.js - the throttle's printed scale: where each lever is on the 0-100 marks printed on the throttle's base,
// and the "extra" zone past 100.
//
// MEASURED BY EYE by Lewis on his real throttle (December 2026), comparing the printed marks beside the levers with
// the power the live v0.1.0 demo showed. The demo's % were turned back into raw counts with v0.1.0's formula
// (power = 1 - (raw / 1023 - 0.02) / 0.96, i.e. forward = small raw, back = 1023, 2% end dead zones):
//   lever fully back  -> about mark 13 (mark 0 can't be reached)      demo 0%    -> raw 1023 (the back stop)
//   mark 50                                                            demo 33%   -> raw about 679
//   mark 100                                                           demo 89%   -> raw about 129
//   "extra" zone past 100, 1st line                                    demo 98%   -> raw about 40
//   "extra" zone, 2nd line = the forward stop                          demo 100%  -> raw about 11 (left lever's rest)
// The marks are read by eye (± a few marks) and the demo showed whole percents (± about 10 raw counts). Where the two
// extra lines sit along the travel is ESTIMATED from the counts per mark near 100 (about 11): line 1 at about 108,
// line 2 at about 111 in mark units. The meaning of the extra zone is not confirmed. One table for both levers until
// there is per-lever data. Between the points the map is a straight line (piecewise linear); outside it is clamped.

export const SCALE_POINTS = Object.freeze([
  { raw: 1023, pos: 13, name: 'back stop' },
  { raw: 679, pos: 50, name: 'mark 50' },
  { raw: 129, pos: 100, name: 'mark 100' },
  { raw: 40, pos: 108, name: 'extra, 1st line' },
  { raw: 11, pos: 111, name: 'extra, 2nd line (forward stop)' },
]);
export const SCALE_BACK = 13;                 // where the back stop sits on the printed scale
export const SCALE_FULL = 100;                // power reaches 100% here
export const EXTRA_LINES = [108, 111];        // the two lines in the extra zone (positions estimated)
export const SCALE_END = 111;                 // the forward stop

const lerp = (x, x0, x1, y0, y1) => y0 + ((x - x0) * (y1 - y0)) / (x1 - x0);

/** Raw lever count -> position on the printed scale (mark units; past 100 = the extra zone), clamped. */
export function scalePosition(raw) {
  const p = SCALE_POINTS;
  if (raw == null || Number.isNaN(raw)) return SCALE_BACK;
  if (raw >= p[0].raw) return p[0].pos;
  if (raw <= p[p.length - 1].raw) return p[p.length - 1].pos;
  for (let i = 1; i < p.length; i++) if (raw >= p[i].raw) return lerp(raw, p[i - 1].raw, p[i].raw, p[i - 1].pos, p[i].pos);
  return SCALE_END;
}

/** Position on the printed scale -> raw lever count (the inverse; the demo's pretend throttle uses it). */
export function rawForPosition(pos) {
  const p = SCALE_POINTS;
  if (pos <= p[0].pos) return p[0].raw;
  if (pos >= p[p.length - 1].pos) return p[p.length - 1].raw;
  for (let i = 1; i < p.length; i++) if (pos <= p[i].pos) return Math.round(lerp(pos, p[i - 1].pos, p[i].pos, p[i - 1].raw, p[i].raw));
  return p[p.length - 1].raw;
}

/**
 * Everything about one lever on the printed scale:
 *   { raw, pos, mark (0..100, the printed mark it is beside; 100 in the extra zone), power (0..1: 0 at the back stop,
 *     1 at mark 100), extra (0..1 across the extra zone past 100), extraLine (0 none, 1 or 2 = at / past that line),
 *     markText "Mark: 50 on the throttle scale", powerText "Power: 43%" or "Power: 100% + extra (1st line)" }
 */
export function leverScale(raw) {
  const pos = scalePosition(raw);
  const mark = Math.round(Math.min(SCALE_FULL, pos));
  const power = Math.max(0, Math.min(1, (pos - SCALE_BACK) / (SCALE_FULL - SCALE_BACK)));
  const extra = Math.max(0, Math.min(1, (pos - SCALE_FULL) / (SCALE_END - SCALE_FULL)));
  const extraLine = pos >= EXTRA_LINES[1] - 0.5 ? 2 : pos >= EXTRA_LINES[0] - 0.5 ? 1 : 0;
  const inExtra = pos > SCALE_FULL + 0.5;
  const markText = inExtra ? `Mark: past 100 on the throttle scale (extra${extraLine ? `, ${extraLine === 1 ? '1st' : '2nd'} line` : ''})` : `Mark: ${mark} on the throttle scale`;
  const powerText = inExtra ? `Power: 100% + extra${extraLine ? ` (${extraLine === 1 ? '1st' : '2nd'} line)` : ''}` : `Power: ${Math.round(power * 100)}%`;
  return { raw: raw ?? null, pos: Math.round(pos * 100) / 100, mark, power: Math.round(power * 10000) / 10000, extra: Math.round(extra * 10000) / 10000, extraLine, markText, powerText };
}

// Shared drawing helpers for the instrument panel screens (web/js/panel/screens/*.js).
// Every screen paints the panel's whole 320x240 display. Round instruments sit right of centre so the soft-button
// labels fit down the left edge next to the panel's S1-S6 buttons.
import { bezel, needle, hub, label, arc } from '../sixpack.js';

export const SCREEN_W = 320, SCREEN_H = 240;
export const CX = 178, CY = 120, R = 106;
export const D2R = Math.PI / 180;
export const TAU = 2 * Math.PI;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const wrapDeg = (d) => ((Math.round(d) % 360) + 360) % 360;
export const pad3 = (d) => String(wrapDeg(d)).padStart(3, '0');
export { bezel, needle, hub, label, arc };

// black screen, origin moved to the dial centre; call `done(ctx)` (= ctx.restore) when finished
export function begin(ctx) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  ctx.translate(CX, CY);
}

// generic round dial: { min, max, minor, major, every, sweep (fraction of a turn), start (angle), label, unit, bands, fmt }
export function dial(g, value, spec, r = R) {
  bezel(g, r);
  const sweep = (spec.sweep ?? 0.75) * TAU;
  const a0 = spec.start ?? (Math.PI / 2 + (TAU - sweep) / 2);
  const A = (v) => a0 + ((clamp(v, spec.min, spec.max) - spec.min) / (spec.max - spec.min)) * sweep;
  for (const [lo, hi, col] of spec.bands || []) arc(g, r * 0.86, A(lo), A(hi), r * 0.07, col);
  const near = (v, step) => Math.abs(v / step - Math.round(v / step)) < 1e-6;
  for (let v = spec.min; v <= spec.max + 1e-9; v += spec.minor) {
    const major = near(v, spec.major), a = A(v);
    g.strokeStyle = '#fff'; g.lineWidth = major ? 2 : 1;
    g.beginPath(); g.moveTo(Math.cos(a) * r * 0.97, Math.sin(a) * r * 0.97);
    g.lineTo(Math.cos(a) * r * (major ? 0.82 : 0.89), Math.sin(a) * r * (major ? 0.82 : 0.89)); g.stroke();
    if (near(v, spec.every ?? spec.major)) {
      g.fillStyle = '#fff'; g.font = `600 ${r * 0.15}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(spec.fmt ? spec.fmt(v) : String(v), Math.cos(a) * r * 0.66, Math.sin(a) * r * 0.66);
    }
  }
  if (spec.label) label(g, spec.label, -r * 0.3, r * 0.11);
  if (spec.unit) label(g, spec.unit, r * 0.3, r * 0.1, '#aaa');
  needle(g, A(value), r * 0.88, r * 0.05);
  hub(g, r);
}

// dark readout box with text, centred at y (dial coordinates)
export function readout(g, text, y, size = 0.17, color = '#cfe', w = 0.68) {
  g.fillStyle = '#050505'; g.fillRect(-R * w / 2, y - R * 0.1, R * w, R * 0.2);
  label(g, text, y, R * size, color);
}

// small corner text in screen coordinates (call after begin(); it resets the transform itself)
export function corner(ctx, text, where = 'tr', color = '#ffb060') {
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = color; ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = where.endsWith('r') ? 'right' : 'left';
  ctx.textBaseline = where.startsWith('t') ? 'top' : 'bottom';
  ctx.fillText(text, where.endsWith('r') ? SCREEN_W - 4 : 4, where.startsWith('t') ? 4 : SCREEN_H - 4);
  ctx.restore();
}

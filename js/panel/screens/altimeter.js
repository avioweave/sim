// Altimeter with a settable altimeter setting (left knob, 0.01 inHg per click). A setting other than 29.92 shifts
// the reading by ~1,000 ft per inHg, as on the real instrument (the sim has no weather pressure, so 29.92 is right).
import { altimeter } from '../../sixpack.js';
import { begin, R, label, corner } from '../draw.js';

export default {
  id: 'altimeter', title: 'Altimeter', short: 'ALT', vehicles: ['plane'],
  draw(ctx, s, p) {
    const baro = p.baro ?? 29.92;
    begin(ctx);
    altimeter(ctx, R, s.altFt + (baro - 29.92) * 1000);
    ctx.fillStyle = '#121416'; ctx.fillRect(-R * 0.3, R * 0.47, R * 0.6, R * 0.16);   // covers sixpack's fixed 29.92
    ctx.fillStyle = '#050505'; ctx.fillRect(-R * 0.24, R * 0.48, R * 0.48, R * 0.14);
    label(ctx, baro.toFixed(2), R * 0.55, R * 0.11, '#ffffff');
    ctx.restore();
    corner(ctx, 'left knob: setting');
  },
  onKnob(delta, s, p) { p.baro = Math.round(((p.baro ?? 29.92) + delta * 0.01) * 100) / 100; },
};

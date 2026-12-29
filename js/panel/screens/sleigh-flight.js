// Santa's sleigh: speed, height and heading on one holiday-style screen (candy-cane ring, snowflake, red nose).
import { begin, R, D2R, TAU, pad3, label, clamp } from '../draw.js';

export default {
  id: 'sleigh-flight', title: 'Sleigh flight', short: 'FLY', vehicles: ['santa'],
  draw(ctx, s) {
    begin(ctx);
    // candy-cane bezel: red and white stripes around the dial
    for (let i = 0; i < 36; i++) {
      ctx.fillStyle = i % 2 ? '#f4f4f4' : '#c8202a';
      ctx.beginPath(); ctx.arc(0, 0, R * 1.06, (i / 36) * TAU, ((i + 1) / 36) * TAU); ctx.arc(0, 0, R * 0.96, ((i + 1) / 36) * TAU, (i / 36) * TAU, true); ctx.fill();
    }
    ctx.fillStyle = '#0d2236'; ctx.beginPath(); ctx.arc(0, 0, R * 0.96, 0, TAU); ctx.fill();
    // heading: compass letters turn with the sleigh, the red-nose marker at the top is where the team points
    ctx.save(); ctx.rotate(-s.heading);
    for (const [d, t] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']]) {
      ctx.save(); ctx.rotate(d * D2R); label(ctx, t, -R * 0.78, R * 0.16, d ? '#cfe' : '#ffd166'); ctx.restore();
    }
    for (let d = 0; d < 360; d += 30) {
      ctx.save(); ctx.rotate(d * D2R); ctx.fillStyle = '#9fd2ff'; ctx.fillRect(-1, -R * 0.95, 2, R * 0.07); ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#ff3020'; ctx.beginPath(); ctx.arc(0, -R * 0.62, 6, 0, TAU); ctx.fill();
    // speed (knots) and height above the ground (feet) as big friendly numbers
    label(ctx, `${Math.round(s.kt)}`, -R * 0.28, R * 0.32, '#ffffff');
    label(ctx, 'KNOTS', -R * 0.06, R * 0.1, '#ffd166');
    label(ctx, `${Math.round(s.aglFt).toLocaleString('en-US')} ft`, R * 0.2, R * 0.17, '#ffffff');
    label(ctx, 'ABOVE THE ROOFS', R * 0.36, R * 0.08, '#9fd2ff');
    label(ctx, `heading ${pad3(s.heading / D2R)}°`, R * 0.55, R * 0.1, '#cfe');
    // a climb/dive bar on the right edge of the dial
    const v = clamp(s.fpm / 2000, -1, 1);
    ctx.fillStyle = v >= 0 ? '#7dff6a' : '#ff8c6a';
    ctx.fillRect(R * 0.78, 0, 8, -v * R * 0.5);
    ctx.restore();
  },
};

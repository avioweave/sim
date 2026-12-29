// Car speedometer (mph) with the low/high beam tell-tales (green / blue) from headlights.js.
import { begin, R, dial, readout } from '../draw.js';

function beam(g, x, y, high, on) {
  g.save(); g.translate(x, y); g.globalAlpha = on ? 1 : 0.18;
  g.fillStyle = high ? '#3d7dff' : '#33d17a'; g.strokeStyle = g.fillStyle; g.lineWidth = 2; g.lineCap = 'round';
  g.beginPath(); g.moveTo(4, -8); g.bezierCurveTo(14, -8, 16, 8, 4, 8); g.bezierCurveTo(1, 8, 1, -8, 4, -8); g.fill();
  for (let i = -6; i <= 6; i += 4) { g.beginPath(); g.moveTo(-10, i + (high ? 0 : -1)); g.lineTo(-2, i + (high ? 0 : 2)); g.stroke(); }
  g.restore();
}

export default {
  id: 'speedometer', title: 'Speedometer', short: 'SPD', vehicles: ['car'],
  draw(ctx, s) {
    begin(ctx);
    dial(ctx, s.mph, { min: 0, max: 120, minor: 5, major: 10, every: 20, label: 'MPH', unit: 'SPEED' });
    readout(ctx, `${Math.round(s.mph)} mph`, R * 0.74, 0.15, '#cfe', 0.5);   // below the 0 and 120 labels
    ctx.restore();
    // tell-tales in the bottom-right corner, outside the dial
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    beam(ctx, 302, 198, false, s.lampsOn && !s.high);
    beam(ctx, 302, 222, true, s.lampsOn && s.high);
    ctx.restore();
  },
};

// Heading indicator with a heading bug (left knob, 1 degree per click). The bug is a reminder only; there is no
// autopilot to follow it yet.
import { headingIndicator } from '../../sixpack.js';
import { begin, R, D2R, pad3, corner } from '../draw.js';

export default {
  id: 'heading', title: 'Heading', short: 'HDG', vehicles: ['plane'],
  draw(ctx, s, p) {
    const bug = p.bug ?? 360;
    begin(ctx);
    headingIndicator(ctx, R, s.heading);
    ctx.save(); ctx.rotate(bug * D2R - s.heading);
    ctx.fillStyle = '#ff8c1a';
    ctx.beginPath();
    ctx.moveTo(-R * 0.09, -R * 0.99); ctx.lineTo(R * 0.09, -R * 0.99); ctx.lineTo(R * 0.09, -R * 0.86);
    ctx.lineTo(0, -R * 0.92); ctx.lineTo(-R * 0.09, -R * 0.86); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.restore();
    corner(ctx, `BUG ${pad3(bug)} · left knob`);
  },
  onKnob(delta, s, p) { p.bug = (((p.bug ?? 360) + delta - 1) % 360 + 360) % 360 + 1; },
};

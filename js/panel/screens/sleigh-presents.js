// Santa's sleigh: presents left in the sack (a game count, starting at 100 each flight), delivered and missed,
// and the next drop: which Nice house, how far, which way, and the DROP cue.
import { begin, R, TAU, label, clamp } from '../draw.js';

export default {
  id: 'sleigh-presents', title: 'Presents', short: 'GIFT', vehicles: ['santa'],
  draw(ctx, s) {
    begin(ctx);
    ctx.fillStyle = '#0d2236'; ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fill();
    // sack gauge: a ring that empties as presents go out
    const frac = clamp(s.presentsLeft / s.sack, 0, 1);
    ctx.strokeStyle = '#2a3d50'; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(0, 0, R * 0.9, 0, TAU); ctx.stroke();
    ctx.strokeStyle = frac > 0.25 ? '#2fb24a' : frac > 0.1 ? '#e8c33a' : '#d33';
    ctx.beginPath(); ctx.arc(0, 0, R * 0.9, -Math.PI / 2, -Math.PI / 2 + frac * TAU); ctx.stroke();
    // a wrapped present
    ctx.fillStyle = '#c8202a'; ctx.fillRect(-14, -R * 0.72, 28, 22);
    ctx.fillStyle = '#ffd34d'; ctx.fillRect(-3, -R * 0.72, 6, 22); ctx.fillRect(-14, -R * 0.72 + 8, 28, 5);
    label(ctx, `${s.presentsLeft}`, -R * 0.3, R * 0.3, '#ffffff');
    label(ctx, 'PRESENTS LEFT', -R * 0.1, R * 0.09, '#ffd34d');
    label(ctx, `delivered ${s.delivered} · missed ${s.misses}`, R * 0.06, R * 0.1, '#cfe');
    // next drop
    const t = s.next;
    if (t) {
      const cue = { drop: 'DROP NOW!', ready: 'get ready…', far: 'fly to it' }[t.state] || '';
      label(ctx, t.label, R * 0.3, R * 0.12, '#ffffff');
      label(ctx, `${t.dist < 1000 ? Math.round(t.dist) + ' m' : (t.dist / 1000).toFixed(1) + ' km'} · ${cue}`, R * 0.46, R * 0.11, t.state === 'drop' ? '#7dff6a' : '#9fd2ff');
      // arrow toward the house, relative to the sleigh's nose
      ctx.save(); ctx.translate(0, R * 0.68); ctx.rotate(t.rel);
      ctx.fillStyle = t.state === 'drop' ? '#7dff6a' : '#ffd166';
      ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(9, 7); ctx.lineTo(0, 2); ctx.lineTo(-9, 7); ctx.closePath(); ctx.fill();
      ctx.restore();
    } else label(ctx, 'looking for the next Nice house', R * 0.36, R * 0.1, '#9fd2ff');
    ctx.restore();
  },
};

// Attitude indicator (artificial horizon), the six-pack drawing from sixpack.js.
import { attitude } from '../../sixpack.js';
import { begin, R } from '../draw.js';

export default {
  id: 'attitude', title: 'Attitude', short: 'ATT', vehicles: ['plane'],
  draw(ctx, s) { begin(ctx); attitude(ctx, R, s.pitch, s.roll); ctx.restore(); },
};

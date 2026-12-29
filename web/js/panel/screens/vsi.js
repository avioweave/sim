// Vertical speed indicator (ft/min), the six-pack drawing from sixpack.js.
import { vsi } from '../../sixpack.js';
import { begin, R } from '../draw.js';

export default {
  id: 'vsi', title: 'Vertical speed', short: 'VSI', vehicles: ['plane'],
  draw(ctx, s) { begin(ctx); vsi(ctx, R, s.fpm); ctx.restore(); },
};

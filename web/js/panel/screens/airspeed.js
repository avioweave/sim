// Airspeed indicator (knots), the six-pack drawing from sixpack.js.
import { airspeed } from '../../sixpack.js';
import { begin, R } from '../draw.js';

export default {
  id: 'airspeed', title: 'Airspeed', short: 'ASI', vehicles: ['plane'],
  draw(ctx, s) { begin(ctx); airspeed(ctx, R, s.kt); ctx.restore(); },
};

// Turn coordinator (rate of turn + slip ball), the six-pack drawing from sixpack.js.
import { turnCoordinator } from '../../sixpack.js';
import { begin, R } from '../draw.js';

export default {
  id: 'turn', title: 'Turn coordinator', short: 'TC', vehicles: ['plane'],
  draw(ctx, s) { begin(ctx); turnCoordinator(ctx, R, s.turnDegS, s.slip); ctx.restore(); },
};

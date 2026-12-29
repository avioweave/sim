// Car fuel gauge. The sim has no fuel model, so this one is simulated (and labeled so): a 14 gallon tank used at
// about 28 mpg, filled up again at every respawn and page load.
import { begin, R, dial, readout, label } from '../draw.js';

export default {
  id: 'fuel', title: 'Fuel (simulated)', short: 'FUEL', vehicles: ['car'],
  draw(ctx, s) {
    begin(ctx);
    dial(ctx, s.fuel, { min: 0, max: 1, minor: 0.125, major: 0.25, every: 0.5, sweep: 0.5, start: Math.PI, label: '', unit: 'simulated',
      bands: [[0, 0.125, '#d33']], fmt: (v) => (v === 0 ? 'E' : v === 1 ? 'F' : '½') });
    label(ctx, 'FUEL', -R * 0.55, R * 0.12);
    readout(ctx, `${(s.fuel * 14).toFixed(1)} gal`, R * 0.5, 0.15);
    ctx.restore();
  },
};

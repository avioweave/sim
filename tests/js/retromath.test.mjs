// Unit tests for web/js/retromath.js (retroreflective signs in the headlights):  node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retroGlow, RETRO_GLSL_PARS } from '../../web/js/retromath.js';

// frame: x = east (right), y = up, z = north (forward); lamps 0.7 m up, driver's eye 1.2 m up just behind them
const fwd = [0, 0, 1], right = [1, 0, 0], up = [0, 1, 0];
const lamp = [0, 0.7, 0];
const cockpit = [-0.35, 1.25, -2];
const chase = [0, 3.2, -9];
// a stop sign face on the right shoulder `d` m ahead: 3.5 m right, centre 2.1 m above the road, facing the car
const sign = (d, x = 3.5) => ({ p: [x, 2.1, d], n: [0, 0, -1] });
const glow = (beam, d, eye = cockpit, x) => retroGlow({ beam, lamp, fwd, right, up, eye, ...sign(d, x) });

test('stop sign at 100 m: high beam makes it pop, low beam leaves it dim', () => {
  const lo = glow('low', 100), hi = glow('high', 100);
  assert.ok(hi > 0.85, `high ${hi}`);
  assert.ok(lo < 0.4, `low ${lo}`);
  assert.ok(hi > 2.5 * lo);
});

test('high beam reaches 150+ m; low beam signs light up closer in', () => {
  assert.ok(glow('high', 160) > 0.6, `high at 160 m ${glow('high', 160)}`);
  assert.ok(glow('low', 40) > 0.5, `low at 40 m ${glow('low', 40)}`);
  assert.ok(glow('low', 40) > glow('low', 160) * 3);
});

test('low beam favours the right shoulder over the left', () => {
  assert.ok(glow('low', 60, cockpit, 3.5) > 1.5 * glow('low', 60, cockpit, -7));
});

test('retroreflection: brightest near the source, sign must face the car', () => {
  const near = glow('high', 120, cockpit), cam = glow('high', 120, chase);
  const off = retroGlow({ beam: 'high', lamp, fwd, right, up, eye: [40, 2, 100], ...sign(120) });
  assert.ok(near >= cam && cam > off, `${near} ${cam} ${off}`);
  const away = retroGlow({ beam: 'high', lamp, fwd, right, up, eye: cockpit, p: [3.5, 2.1, 100], n: [0, 0, 1] });
  assert.equal(away, 0);
  const edgeOn = retroGlow({ beam: 'high', lamp, fwd, right, up, eye: cockpit, p: [3.5, 2.1, 100], n: [-1, 0, 0] });
  assert.ok(edgeOn < 0.05, `edge-on ${edgeOn}`);
});

test('GLSL carries the same constants', () => {
  for (const s of ['75000.0', '20000.0', '0.035', '600.0', '0.27', '0.026']) assert.ok(RETRO_GLSL_PARS.includes(s), s);
});

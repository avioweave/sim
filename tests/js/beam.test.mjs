// Unit tests for web/js/beam.js (headlight beam patterns):  node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beamPattern, lowCut, illuminance, BEAMS } from '../../web/js/beam.js';

// frame: x = east (right), y = up, z = north (forward); lamps 0.7 m up
const fwd = [0, 0, 1], right = [1, 0, 0], up = [0, 1, 0];
const lamp = [0, 0.7, 0];

test('high beam is brighter and narrower than low beam on the axis', () => {
  assert.ok(BEAMS.high.peak * beamPattern('high', 0, 0) > 2 * BEAMS.low.peak * beamPattern('low', 0, 0));
  // 15 deg off to the side the high beam's hot spot is gone (wide fill only), the low beam still lights the shoulder
  assert.ok(beamPattern('high', 0.26, -0.02) < 0.15);
  assert.ok(beamPattern('low', 0.26, -0.02) > 0.4);
});

test('low beam: sharp cutoff above the horizon on the left, kick-up on the right', () => {
  assert.ok(lowCut(-0.1) < 0 && lowCut(0.1) > 0.02);
  const leftAbove = beamPattern('low', -0.05, 0.02), rightAbove = beamPattern('low', 0.1, 0.02);
  const below = beamPattern('low', 0.03, -0.026);
  assert.ok(below > 0.9, `hot spot below the cutoff ${below}`);
  assert.ok(leftAbove < 0.15, `left above cutoff ${leftAbove}`);
  assert.ok(rightAbove > 3 * leftAbove, `right kick-up ${rightAbove} vs left ${leftAbove}`);
});

test('illuminance falls with distance squared and is zero behind the car', () => {
  const p1 = [0, 0.7, 50], p2 = [0, 0.7, 100];
  const r = illuminance('high', lamp, fwd, right, up, p1) / illuminance('high', lamp, fwd, right, up, p2);
  assert.ok(Math.abs(r - 4) < 0.1, `ratio ${r}`);
  assert.equal(illuminance('high', lamp, fwd, right, up, [0, 0.7, -20]), 0);
});

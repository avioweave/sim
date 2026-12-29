// Flaps (web/js/flaps.js): detents, motor rate, flight-model effect, limit speeds.
//   node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAP_DETENTS, stepFlaps, moveFlaps, flapAero, flapOverspeed, FLAP_RATE } from '../../web/js/flaps.js';

test('four detents, one notch per step, stops at the ends', () => {
  assert.deepEqual(FLAP_DETENTS, [0, 10, 20, 30]);
  let s = 0;
  const seen = [];
  for (let i = 0; i < 5; i++) seen.push((s = stepFlaps(s, 1)));
  assert.deepEqual(seen, [10, 20, 30, 30, 30]);
  assert.equal(stepFlaps(30, -1), 20);
  assert.equal(stepFlaps(0, -1), 0);
  assert.equal(stepFlaps(15, 1), 30, 'between detents: the next one down');
});

test('the motor takes about 8-9 s from up to full and lands exactly on the detent', () => {
  let a = 0, t = 0;
  while (a < 30 && t < 30) { a = moveFlaps(a, 30, 1 / 30); t += 1 / 30; }
  assert.equal(a, 30);
  assert.ok(t > 7 && t < 10, `0 -> 30 in ${t.toFixed(1)} s`);
  assert.ok(Math.abs(moveFlaps(20, 10, 1) - (20 - FLAP_RATE)) < 1e-9);
});

test('flight model: stall 48 kt clean -> 40 kt full, rotation sooner, drag grows with angle', () => {
  const kt = (ms) => ms * 1.94384;
  const a0 = flapAero(0), a10 = flapAero(10), a20 = flapAero(20), a30 = flapAero(30);
  assert.equal(a0.stall, 23); assert.equal(a0.vr, 27); assert.equal(a0.drag, 0);   // clean = the old flight model
  assert.ok(Math.abs(kt(a30.stall) / kt(a0.stall) - 40 / 48) < 1e-9);
  assert.ok(a0.stall > a10.stall && a10.stall > a20.stall && a20.stall > a30.stall);
  assert.ok(a10.vr < a0.vr && a20.vr <= a10.vr);
  assert.ok(a10.drag < a20.drag && a20.drag < a30.drag && a30.drag - a20.drag > a20.drag - a10.drag, 'drag rises steeply past 20');
});

test('flap limit speeds: 110 kt for 10 deg, 85 kt beyond', () => {
  const ms = (kt) => kt / 1.94384;
  assert.equal(flapOverspeed(0, ms(150)), false);
  assert.equal(flapOverspeed(10, ms(100)), false);
  assert.equal(flapOverspeed(10, ms(115)), true);
  assert.equal(flapOverspeed(20, ms(90)), true);
  assert.equal(flapOverspeed(30, ms(80)), false);
});

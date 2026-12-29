// Unit tests for web/js/objmath.js:  node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faceRotationY, dirOf, sagPoints, conductorOffsets, signalState, gateDown, approach, roadWidthFrom } from '../../web/js/objmath.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('face rotation maps compass bearings onto three.js yaw (face starts toward -z = north)', () => {
  // rotating the -z face normal by rotation.y = faceRotationY(b) must point along bearing b in (e, n)
  for (const b of [0, 45, 90, 180, 270, 315]) {
    const r = faceRotationY(b);
    // three.js rotation about +y applied to (0, 0, -1): x = -sin(r), z = -cos(r); world e = x, n = -z
    const e = -Math.sin(r), n = Math.cos(r);
    const [de, dn] = dirOf(b);
    close(e, de); close(n, dn);
  }
});

test('sag: endpoints fixed, mid-span drops by length x ratio below the chord', () => {
  const pts = sagPoints([0, 0, 10], [100, 0, 14], 0.025, 10);
  assert.equal(pts.length, 11);
  close(pts[0][2], 10); close(pts[10][2], 14);
  close(pts[5][2], 12 - 2.5);          // chord 12 m at mid-span, sag 100 x 0.025
  // symmetric and lowest near the middle for a level span
  const lv = sagPoints([0, 0, 10], [80, 60, 10], 0.04, 8);
  close(lv[2][2], lv[6][2]);
  assert.ok(lv[4][2] < lv[3][2] && lv[4][2] < lv[5][2]);
});

test('conductor offsets: side by side up to 3, two stacks for double circuits', () => {
  assert.deepEqual(conductorOffsets(1, 2), [[0, 0]]);
  assert.deepEqual(conductorOffsets(3, 1).map((o) => o[0]), [-1, 0, 1]);
  const six = conductorOffsets(6, 5);
  assert.equal(six.filter((o) => o[0] < 0).length, 3);
  assert.equal(new Set(six.map((o) => o[1])).size, 3);
});

test('guessed signal plan: never green or yellow for both groups at once', () => {
  for (let t = 0; t < 180; t += 0.25) {
    const a = signalState(t, 0), b = signalState(t, 1);
    assert.ok(a === 'r' || b === 'r', `conflict at ${t}`);
  }
  assert.equal(signalState(10, 0), 'g');
  assert.equal(signalState(51, 0), 'y');
  assert.equal(signalState(60, 1), 'g');
  assert.equal(signalState(10, 0, 41), 'y');     // offset shifts the cycle
});

test('rail gates: warning window', () => {
  assert.equal(gateDown(1000, 300, 1, 20), false);       // 700 m ahead, warn 600 m
  assert.equal(gateDown(1000, 500, 1, 20), true);        // 500 m ahead
  assert.equal(gateDown(1000, 1050, 1, 20), true);       // front passed, cars still on the crossing
  assert.equal(gateDown(1000, 1200, 1, 20), false);      // cleared
  assert.equal(gateDown(1000, 1100, -1, 20), true);      // moving the other way, 100 m ahead
  assert.equal(gateDown(1000, 900, -1, 20), true);       // just passed going down-route (within train length)
  assert.equal(gateDown(null, 900, 1, 20), false);
});

test('approach and road widths', () => {
  close(approach(1, 0, 0.5, 1), 0.5);
  close(approach(0.2, 0, 0.5, 1), 0);
  close(roadWidthFrom({ ln: 2, mph: 25 }, 25), 2 * 3.4 + 0.8);
  close(roadWidthFrom({ ln: 4, dv: 1, mph: 55 }, 55), 4 * 3.4 + 2.4 + 5);
  close(roadWidthFrom(null, 55), 11);
  close(roadWidthFrom({ ow: 1, mph: 25 }, 25), 5.5);
});

test('aviation markers: equal spacing, orange at the ends, all orange under 4', async () => {
  const { markerLayout } = await import('../../web/js/objmath.js');
  const m = markerLayout([0, 0, 50], [400, 0, 50], 0.04, 7);
  assert.equal(m.length, 7);
  assert.equal(m[0].c, 'orange'); assert.equal(m[6].c, 'orange');
  assert.deepEqual(m.slice(1, 4).map((x) => x.c), ['white', 'yellow', 'orange']);
  close(m[1].p[0] - m[0].p[0], 50);                     // equally spaced along the span
  assert.ok(m[3].p[2] < 50);                            // hangs on the sagging wire
  assert.deepEqual(markerLayout([0, 0, 10], [100, 0, 10], 0.03, 3).map((x) => x.c), ['orange', 'orange', 'orange']);
});

// Date helpers of the recurring-event runner (web/js/events/recurring.js):  node --test tests/js/recurring.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
globalThis.location = { href: 'http://localhost/', search: '', hash: '' };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const R = await import(new URL('web/js/events/recurring.js', ROOT).href);

test('weekdayOf matches the calendar', () => {
  assert.equal(R.weekdayOf(2026, 12, 26), 6);   // Saturday
  assert.equal(R.weekdayOf(2027, 1, 1), 5);     // Friday
});

test('nthWeekday: first Saturdays and first Sundays', () => {
  assert.equal(R.nthWeekday(2025, 12, 6, 1), 6);
  assert.equal(R.nthWeekday(2026, 12, 6, 1), 5);
  assert.equal(R.nthWeekday(2027, 12, 6, 1), 4);
  assert.equal(R.nthWeekday(2028, 12, 6, 1), 2);
  assert.equal(R.nthWeekday(2022, 10, 6, 1), 1);   // month starting on the weekday itself
  assert.equal(R.nthWeekday(2026, 2, 6, 2), 14);
});

test('lastWeekday: last Saturday of September', () => {
  assert.equal(R.lastWeekday(2020, 9, 6), 26);
  assert.equal(R.lastWeekday(2021, 9, 6), 25);
  assert.equal(R.lastWeekday(2023, 9, 6), 30);   // the 30th itself
});

test('nearestWeekday crosses month ends and keeps a match', () => {
  assert.deepEqual(R.nearestWeekday(2020, 1, 25, 6), [1, 25]);
  assert.deepEqual(R.nearestWeekday(2018, 1, 25, 6), [1, 27]);
  assert.deepEqual(R.nearestWeekday(2026, 1, 25, 6), [1, 24]);
  assert.deepEqual(R.nearestWeekday(2027, 1, 31, 6), [1, 30]);
  assert.deepEqual(R.nearestWeekday(2025, 1, 30, 6), [2, 1]);
});

test('nextOccurrence: this year until it passes, then next year', () => {
  const f = (y) => R.isoOf(y, 12, R.nthWeekday(y, 12, 6, 1));
  assert.equal(R.nextOccurrence(f, '2026-11-30'), '2026-12-05');
  assert.equal(R.nextOccurrence(f, '2026-12-05'), '2026-12-05');
  assert.equal(R.nextOccurrence(f, '2026-12-26'), '2027-12-04');
});

test('yawFacing turns the model front (-z) to the ENU direction', () => {
  for (const [de, dn] of [[1, 0], [0, 1], [-1, 0], [0.6, -0.8]]) {
    const a = R.yawFacing(de, dn);
    // rotated front (-sin a, -cos a) in (x, z); ENU direction in (x, z) is (de, -dn)
    assert.ok(Math.abs(-Math.sin(a) - de) < 1e-9 && Math.abs(-Math.cos(a) + dn) < 1e-9, `${de},${dn}`);
  }
});

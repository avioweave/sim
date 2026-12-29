// Burns Night at the Virginia Beer Museum (web/js/events/burns-night.js, models/piper.js):
//   node --test tests/js/burns-night.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (/^create(Radial|Linear)Gradient$|^createPattern$/.test(k) ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), set: () => true });
globalThis.location = { href: 'http://localhost/', search: '', hash: '' };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const THREE = await import(THREE_URL);
const B = await import(new URL('web/js/events/burns-night.js', ROOT).href);
const { piper, GENERIC_SETT } = await import(new URL('web/js/models/piper.js', ROOT).href);
const { weekdayOf } = await import(new URL('web/js/events/recurring.js', ROOT).href);

const wd = (iso) => weekdayOf(+iso.slice(0, 4), +iso.slice(5, 7), +iso.slice(8, 10));

test('Burns Night: the museum\'s published dates', () => {
  assert.equal(B.burnsNightDate(2018), '2018-01-27');   // "Second Annual ... 27 January" (museum video)
  assert.equal(B.burnsNightDate(2019), '2019-01-26');   // Virginia Living: "Jan. 26 — Robert Burns Night"
  assert.equal(B.burnsNightDate(2020), '2020-01-25');   // Royal Examiner preview, Jan 14 2020
  assert.equal(B.burnsNightDate(2024), '2024-02-03');   // public listing "Saturday night 6pm, February 3, 2024"
  assert.equal(B.burnsNightDate(2026), '2026-02-07');   // Royal Examiner, Feb 11 2026: "Saturday, February 7, 2026"
});

test('Burns Night rule: always a Saturday; nearest Jan 25 through 2020, first Saturday of February after', () => {
  assert.equal(B.burnsNightDate(2017), '2017-01-28');   // Jan 25 2017 was a Wednesday -> Saturday the 28th
  assert.equal(B.burnsNightDate(2014), '2014-01-25');
  assert.equal(B.burnsNightDate(2027), '2027-02-06');
  assert.equal(B.burnsNightDate(2025), '2025-02-01');
  for (let y = 2010; y <= 2040; y++) {
    const d = B.burnsNightDate(y);
    assert.equal(wd(d), 6, d);
    const days = (Date.UTC(y, +d.slice(5, 7) - 1, +d.slice(8, 10)) - Date.UTC(y, 0, 25)) / 864e5;
    assert.ok(days >= -3 && days <= 14, `${d} is ${days} days from Jan 25`);
  }
});

test('museum front faces Chester Street (east-north-east) and the piper stands in front of it', () => {
  assert.ok(B.FRONT_OUT[0] > 0.8 && B.FRONT_OUT[1] > 0.3, `${B.FRONT_OUT}`);
  const [e, n] = B.frontAt(0.4, 1.6);
  // Chester Street centreline at that latitude is ~5.6 m further east; the piper is between the wall and the street
  assert.ok(e > -14 && e < -8 && n > 70 && n < 76, `${e},${n}`);
});

test('piper model: about 1.8 m tall with the drones above, facing -z, generic sett', () => {
  const g = piper();
  g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g);
  assert.ok(b.min.y > -0.01 && b.max.y > 1.8 && b.max.y < 2.5, `${b.min.y} ${b.max.y}`);
  const body = new THREE.Box3().setFromObject(g.userData.body);
  assert.ok(body.min.z < -0.3, 'chanter and hands in front (-z)');
  assert.ok(GENERIC_SETT.length >= 5);
});

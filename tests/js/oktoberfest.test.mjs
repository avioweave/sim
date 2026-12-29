// Oktoberfest at the Virginia Beer Museum (web/js/events/oktoberfest.js, models/beer-garden-tent.js):
//   node --test tests/js/oktoberfest.test.mjs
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
const O = await import(new URL('web/js/events/oktoberfest.js', ROOT).href);
const T = await import(new URL('web/js/models/beer-garden-tent.js', ROOT).href);
const { weekdayOf } = await import(new URL('web/js/events/recurring.js', ROOT).href);

test('Oktoberfest: published dates', () => {
  assert.equal(O.oktoberfestDate(2017), '2017-10-14');   // Town of Front Royal calendar
  assert.equal(O.oktoberfestDate(2020), '2020-09-26');   // Royal Examiner, Oct 2020
  assert.equal(O.oktoberfestDate(2021), '2021-09-25');   // Royal Examiner, Sept 28 2021
});

test('Oktoberfest rule: last Saturday of September', () => {
  assert.equal(O.oktoberfestDate(2026), '2026-09-26');
  assert.equal(O.oktoberfestDate(2027), '2027-09-25');
  assert.equal(O.oktoberfestDate(2023), '2023-09-30');
  for (let y = 2022; y <= 2040; y++) {
    const d = O.oktoberfestDate(y), day = +d.slice(8);
    assert.equal(d.slice(5, 7), '09', d);
    assert.ok(day >= 24 && day <= 30, d);
    assert.equal(weekdayOf(y, 9, day), 6, d);
  }
});

test('garden frame: out toward Chester Street, tent behind the museum inside the parking area', () => {
  assert.ok(O.OUT[0] > 0.8, `${O.OUT}`);
  assert.ok(O.GARDEN[0] < -30 && O.GARDEN[1] > 80 && O.GARDEN[1] < 100);
});

test('beer-garden tent: 10 x 6 m, ridge ~3.6 m, tables and bunting', () => {
  const g = T.beerGardenTent();
  g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g), s = b.getSize(new THREE.Vector3());
  assert.ok(Math.abs(s.z - 10) < 0.3 && Math.abs(s.x - 6) < 0.3, `${s.x} x ${s.z}`);
  assert.ok(b.max.y > 3.5 && b.max.y < 3.8, `${b.max.y}`);
  assert.equal(g.children.filter((c) => c.name === 'bunting').length, 2);
  const { pennants } = T.buntingGeometry([new THREE.Vector3(0, 3, 0), new THREE.Vector3(6, 3, 0)], { sag: 0.4 });
  const p = pennants.attributes.position;
  let minTop = 9; for (let i = 0; i < p.count; i += 3) minTop = Math.min(minTop, p.getY(i));
  assert.ok(minTop < 2.75 && minTop > 2.5, `sags ${minTop}`);
});

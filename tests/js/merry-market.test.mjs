// Merry Market + Christmas Parade (web/js/events/merry-market.js, models/parade-floats.js, models/marching-band.js):
//   node --test tests/js/merry-market.test.mjs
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
const MM = await import(new URL('web/js/events/merry-market.js', ROOT).href);
const PF = await import(new URL('web/js/models/parade-floats.js', ROOT).href);
const MB = await import(new URL('web/js/models/marching-band.js', ROOT).href);
const { weekdayOf } = await import(new URL('web/js/events/recurring.js', ROOT).href);

test('first Saturday of December: published years and the next ones', () => {
  assert.equal(MM.merryMarketDate(2017), '2017-12-02');   // Town of Front Royal police notice
  assert.equal(MM.merryMarketDate(2025), '2025-12-06');   // Chamber sponsorship sheet, Royal Examiner
  assert.equal(MM.merryMarketDate(2026), '2026-12-05');   // Town calendar, Royal Examiner
  assert.equal(MM.merryMarketDate(2027), '2027-12-04');
  assert.equal(MM.merryMarketDate(2029), '2029-12-01');   // December starting on a Saturday
  for (let y = 2020; y <= 2040; y++) {
    const d = +MM.merryMarketDate(y).slice(8);
    assert.ok(d >= 1 && d <= 7, `${y}`);
    assert.equal(weekdayOf(y, 12, d), 6, `${y}`);
  }
});

test('parade route: Luray Ave -> Main St -> Chester St -> 3rd St, about 1.2 km, passing the Main/Chester corner', () => {
  const P = new MM.Path(MM.PARADE_ROUTE);
  assert.ok(P.length > 1100 && P.length < 1350, `${P.length}`);
  const sCorner = P.project(...MM.MAIN_CHESTER);
  const c = P.at(sCorner);
  assert.ok(Math.hypot(c[0] - MM.MAIN_CHESTER[0], c[1] - MM.MAIN_CHESTER[1]) < 0.5);
  // heading east on Main before the corner, north-west on Chester after it
  const a = P.at(sCorner - 50), b = P.at(sCorner + 60);
  assert.ok(a[2] > 0.9, `main dir ${a[2]}`);
  assert.ok(b[3] > 0.8 && b[2] < 0, `chester dir ${b[2]},${b[3]}`);
  const end = MM.PARADE_ROUTE[MM.PARADE_ROUTE.length - 1];
  assert.ok(Math.hypot(end[0] + 150, end[1] - 560) < 40, 'ends beside the Government Center');
});

test('procession: generic units, Santa float last, kettles at the square', () => {
  const kinds = MM.UNITS.map((u) => u[0]);
  assert.ok(kinds.filter((k) => k === 'fire').length >= 2);
  assert.ok(kinds.filter((k) => k === 'band').length >= 1);
  assert.ok(kinds.filter((k) => k === 'car').length >= 2);
  assert.deepEqual(MM.UNITS[MM.UNITS.length - 1], ['float', 'santa']);
  assert.equal(MM.KETTLE_POINTS.length, 2);
  assert.ok(MM.MARKET_TENTS.length >= 15);
});

const box = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o); };
test('models: real sizes, front toward -z, centred', () => {
  for (const th of PF.FLOAT_THEMES) {
    const f = PF.paradeFloat({ theme: th });
    const b = box(f), s = b.getSize(new THREE.Vector3());
    assert.ok(s.z > 13 && s.z < 16, `${th} length ${s.z}`);
    assert.ok(s.x > 2.6 && s.x < 3.6, `${th} width ${s.x}`);
    assert.ok(Math.abs(b.min.z + b.max.z) < 1.2, `${th} centred`);
  }
  const ft = box(PF.fireTruck()); assert.ok(ft.max.y > 2.9 && ft.max.y < 3.6);
  const cc = box(PF.classicCar()); assert.ok(cc.getSize(new THREE.Vector3()).z > 5 && cc.max.y < 1.7);
  const band = MB.marchingBand();
  assert.equal(band.userData.members.length, 1 + 5 * 4);
  // the drum major marches in front (most negative z)
  assert.ok(band.userData.members[0][1] < Math.min(...band.userData.members.slice(1).map((m) => m[1])));
});

test('band legs swing in opposite phase', () => {
  const band = MB.marchingBand({ rows: 2, cols: 1 });
  const legs = band.userData.legs, m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  MB.animateBand(band, 0.25);
  legs.getMatrixAt(2, m); m.decompose(p, q, s); const a = new THREE.Euler().setFromQuaternion(q).x;
  legs.getMatrixAt(3, m); m.decompose(p, q, s); const b = new THREE.Euler().setFromQuaternion(q).x;
  assert.ok(a * b < 0 && Math.abs(a) > 0.2, `${a} ${b}`);
});

// node --test tests/js/ : airport surfaces (web/js/airport.js) merge parts into one mesh and drape on the drawn ground.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const THREE_URL = new URL('../../web/vendor/three/three.module.js', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) { return spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx); },
});
globalThis.location ??= { search: '' };
const { AirportSurfaces, meshContains, mergeSite, LIFT_PAVE, LIFT_PAINT } = await import('../../web/js/airport.js');

const square = (e0, n0, s) => ({ v: [e0, n0, e0 + s, n0, e0 + s, n0 + s, e0, n0 + s], i: [0, 1, 2, 0, 2, 3] });
const doc = {
  runway: { centreline: { west_end: [0, 0], east_end: [100, 0] } },
  sites: [{ id: 'FRR', center: [50, 0], radius: 80, parts: { runway: square(0, -10, 20), white: square(5, -1, 2) } }],
};

test('meshContains', () => {
  const m = square(0, 0, 10);
  assert.ok(meshContains(m, 5, 5));
  assert.ok(meshContains(m, 0, 0));
  assert.ok(!meshContains(m, 11, 5));
  assert.ok(!meshContains(m, -0.1, 5));
});

test('mergeSite: one index list, paint lifted above pavement', () => {
  const m = mergeSite(doc.sites[0]);
  assert.equal(m.lift.length, 8);
  assert.equal(m.idx.length, 12);
  assert.deepEqual([...m.idx.slice(6)], [4, 5, 6, 4, 6, 7]);
  assert.equal(m.lift[0], Math.fround(LIFT_PAVE));
  assert.equal(m.lift[4], Math.fround(LIFT_PAINT));
  assert.ok(LIFT_PAINT > LIFT_PAVE);
});

test('drape: waits for drawn ground, then sits LIFT above it; re-drapes when the tile mesh changes', () => {
  const group = {};
  const tile = { k: '17/1/1', box: [-1000, -1000, 1000, 1000], mesh: { parent: group } };
  let drawn = false;
  const terrain = {
    group, tiles: new Map([[tile.k, tile]]),
    drawnTileAt: () => (drawn ? tile : null),
    drawnHeight: (e, n) => 200 + e * 0.01,
  };
  const A = new AirportSurfaces({ terrain, settings: {} }, doc);
  const s = A.site('FRR');
  A.update(50, 0, true);
  assert.equal(s.mesh.visible, false, 'hidden until the ground is drawn');
  drawn = true;
  A.update(50, 0, true);
  assert.equal(s.mesh.visible, true);
  const y = s.mesh.geometry.attributes.position.array;
  assert.ok(Math.abs(y[1] - (200 + LIFT_PAVE)) < 1e-4);
  assert.ok(Math.abs(y[4 * 3 + 1] - (200 + 0.05 + LIFT_PAINT)) < 1e-4);
  assert.equal(A.drapes, 1);
  A.update(50, 0, true);
  assert.equal(A.drapes, 1, 'no re-drape while the same terrain mesh is drawn');
  tile.mesh = { parent: group };          // the tile switched level of detail
  A.update(50, 0, true);
  assert.equal(A.drapes, 2);
  assert.ok(A.onRunway(10, 0));
  assert.ok(!A.onRunway(30, 0));
  A.update(5000, 0, true);
  assert.equal(s.mesh.visible, true, 'still drawn 5 km away');
  A.update(40000, 0, true);
  assert.equal(s.mesh.visible, false, 'not drawn from 40 km');
});

test('?airport=0 turns it off', () => {
  const old = globalThis.location;
  globalThis.location = { search: '?airport=0' };
  const terrain = { group: {}, tiles: new Map(), drawnTileAt: () => null, drawnHeight: () => null };
  const A = new AirportSurfaces({ terrain, settings: {} }, doc);
  globalThis.location = old;
  assert.equal(A.enabled, false);
  A.update(0, 0, true);
  assert.equal(A.group.visible, false);
});

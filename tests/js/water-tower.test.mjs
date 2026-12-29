// Water tower model tests (no browser):  node --test tests/js/water-tower.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });

const THREE = await import(THREE_URL);
const { waterTower, WATER_TOWER_LEVELS, SILK_MILL_TOWER, towerHeight } = await import(new URL('web/js/models/water-tower.js', ROOT).href);

const box = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o); };
const tris = (o) => { let n = 0; o.traverse((m) => { if (m.isMesh) n += m.geometry.attributes.position.count / 3; }); return n; };

test('Silk Mill tower: lidar size, four LOD levels, triangles shrink with distance', () => {
  const lod = waterTower();
  assert.ok(lod.isLOD);
  assert.equal(lod.levels.length, 4);
  const t = WATER_TOWER_LEVELS.map((l) => tris(waterTower({ lod: l })));
  console.log('tris per level', Object.fromEntries(WATER_TOWER_LEVELS.map((l, i) => [l, t[i]])));
  for (let i = 1; i < 4; i++) assert.ok(t[i] < t[i - 1], `level ${i} ${t[i]} >= ${t[i - 1]}`);
  for (const l of WATER_TOWER_LEVELS) {
    const b = box(waterTower({ lod: l }));
    // roof apex 31.8 m (lidar top return 31.6 m) + finial; legs 5.5 m out on the diagonals
    assert.ok(b.max.y > 31.5 && b.max.y < 32.6, `${l} top ${b.max.y}`);
    const w = b.max.x - b.min.x;
    assert.ok(w > 7.4 && w < 9.5, `${l} footprint ${w}`);
  }
  assert.ok(Math.abs(towerHeight(SILK_MILL_TOWER) - 32.3) < 0.01);
});

test('every level is one draw call-ish (vertex-coloured merged meshes) and has no NaN', () => {
  for (const l of WATER_TOWER_LEVELS) {
    const g = waterTower({ lod: l });
    let meshes = 0;
    g.traverse((m) => { if (m.isMesh) { meshes++; for (const v of m.geometry.attributes.position.array) assert.ok(Number.isFinite(v)); } });
    assert.ok(meshes <= 3, `${l} meshes ${meshes}`);
  }
});

test('generic tanks: 6-leg elevated and ground standpipe', () => {
  const six = box(waterTower({ lod: 'mid', legs: 6, baseH: 30, shellR: 6, shellH: 8, roofRise: 2, footR: 9, panels: [10, 20] }));
  assert.ok(six.max.y > 39 && six.max.y < 41, `six top ${six.max.y}`);
  const ground = box(waterTower({ lod: 'far', legs: 0, shellR: 8, shellH: 10, roofRise: 1.5 }));
  assert.ok(ground.max.y > 11 && ground.max.y < 12.5 && ground.min.y > -1, `ground ${ground.min.y}..${ground.max.y}`);
});

test('pedestal tank: one column, bowl on top, real height', () => {
  const p = { legs: 0, pedestal: true, baseH: 42, shellR: 9.4, shellH: 5.17, roofRise: 4.7, bottomD: 7.05, colR: 2.1, finialH: 2.83 };
  for (const l of WATER_TOWER_LEVELS) {
    const b = box(waterTower({ ...p, lod: l }));
    assert.ok(b.max.y > 54 && b.max.y < 55.2, `${l} top ${b.max.y}`);
    assert.ok(b.min.y > -0.5, `${l} bottom ${b.min.y}`);
  }
});

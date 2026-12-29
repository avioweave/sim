// Paper-street closures (web/js/closures.js) and the graded-strip look in roads.js: placement math, what gets built
// near the camera, and that a closed street gets no paint.
//   node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });

const { closureFrame, closureLayout, Closures, makeBarricade, makeDrum } = await import(new URL('web/js/closures.js', ROOT).href);
const { Roads, PAPER } = await import(new URL('web/js/roads.js', ROOT).href);

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('closure frame: along goes into the closed street, across is to its right, faces back out', () => {
  const f = closureFrame(100, 200, Math.PI / 2);      // closed street runs east from (100, 200)
  const [e, n] = f.at(6, 0);
  near(e, 106); near(n, 200);
  const [e2, n2] = f.at(0, 3);                        // right of an eastbound driver = south
  near(e2, 100); near(n2, 197);
  near(f.rotY, -Math.PI / 2);
  // local +z after rotation points west (back toward the open road): world (sin rotY, 0, cos rotY) -> e = -1
  near(Math.sin(f.rotY), -1);
});

test('layouts: barricade with two drums where it meets a road, three drums at a dead end', () => {
  assert.deepEqual(closureLayout('barricade').map((x) => x[0]), ['barricade', 'drum', 'drum']);
  assert.deepEqual(closureLayout('cones').map((x) => x[0]), ['drum', 'drum', 'drum']);
});

test('models build without a DOM (plain orange / white materials)', () => {
  const b = makeBarricade(), d = makeDrum();
  assert.ok(b.children.length >= 6);
  assert.equal(d.children.length, 6);
});

function stubTerrain(h = 150) {
  return { drawVersion: 1, drawnTileAt: () => ({ k: 't', mesh: {} }), drawnHeight: () => h, height: () => h, tiles: new Map() };
}

test('closures are built near the camera from vec cl entries and dropped when far', () => {
  const vec = { tiles: new Map([['14/1/1', { k: '14/1/1', state: 'loaded', data: { roads: [], cl: [[10, 10, 0, 'barricade', 'uc'], [5000, 5000, 0, 'cones', 'pl']] } }]]) };
  const c = new Closures(vec, stubTerrain(150));
  c.update(0, 0);
  assert.equal(c.items.size, 1);
  const g = [...c.items.values()][0];
  assert.equal(g.userData.kind, 'barricade');
  assert.ok(g.userData.placed);
  for (const m of g.userData.parts) near(m.position.y, 150);
  c.update(3000, 3000);
  assert.equal(c.items.size, 0);
});

test('graded strip: a closed street gets dirt colour, berms and no paint; a normal road keeps its lines', async () => {
  const r = new Roads({ tiles: new Map() }, stubTerrain(100));
  const c = [0, 0, 0, 80];
  const closed = r.build(c, 25, { st: 'uc', sf: 'u' });
  assert.equal(closed.children.length, 1, 'only the surface mesh, no line / dash / arrow meshes');
  const col = closed.children[0].geometry.getAttribute('color');
  const THREE = await import(THREE_URL);
  const want = new THREE.Color(PAPER.uc.c);
  near(col.getX(0), want.r, 1e-4); near(col.getY(0), want.g, 1e-4);     // the graded-clay brown, not asphalt
  const pos = closed.children[0].geometry.getAttribute('position');
  let maxX = 0; for (let i = 0; i < pos.count; i++) maxX = Math.max(maxX, Math.abs(pos.getX(i)));
  near(maxX, PAPER.uc.w / 2 + 1.4, 1e-3);                     // strip + berm
  const normal = r.build(c, 45, { ln: 2 });
  assert.ok(normal.children.length >= 2, 'a real road keeps its paint');
});

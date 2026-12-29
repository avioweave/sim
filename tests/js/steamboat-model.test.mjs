// Unit tests for the steamboat model (web/js/boats/steamboat-model.js over the vendored Calliope Run boat, and its
// Blueprint Hold row):  node --test tests/js/   (no browser: canvas textures get a no-op 2D context)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' || k === 'createPattern' ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : noop), set: () => true });
globalThis.location ||= { href: 'http://localhost/', search: '' };
globalThis.document ||= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const THREE = await import(THREE_URL);
const SB = await import(new URL('web/js/boats/steamboat-model.js', ROOT).href);
const { CALLIOPE_PIPES } = await import(new URL('web/vendor/calliope-boat/tune.js', ROOT).href);

test('model: an Object3D in metres, static parts merged, under 80 draw calls', () => {
  const { obj } = SB.buildSteamboatModel();
  assert.ok(obj.isObject3D && typeof obj.traverse === 'function');
  const s = SB.modelStats(obj);
  assert.ok(s.meshes < 80, JSON.stringify(s));
  assert.ok(s.tris > 5000, JSON.stringify(s));
  assert.equal(s.points, 3);
  const box = new THREE.Box3();
  obj.updateMatrixWorld(true);
  obj.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) box.expandByObject(o); });
  const len = box.max.z - box.min.z, beam = box.max.x - box.min.x;
  assert.ok(len > 24 && len < 45, `length ${len}`);
  assert.ok(beam > 8 && beam < 16, `beam ${beam}`);
  assert.ok(box.min.y < 0 && box.min.y > -4, `keel ${box.min.y}`);
});

test('merging keeps every triangle of the source rig', async () => {
  const { createBoatRig } = await import(new URL('web/vendor/calliope-boat/index.js', ROOT).href);
  const raw = createBoatRig('x');
  const count = (o) => { let n = 0; o.traverse((m) => { if (m.isMesh && !m.isInstancedMesh) { const g = m.geometry; n += (g.index ? g.index.count : g.attributes.position.count) / 3; } }); return n; };
  const { obj } = SB.buildSteamboatModel('x');
  assert.equal(count(obj), count(raw.group));
});

test('CALLIOPE_PIPES copied from the source tune (31 pipes)', () => {
  assert.equal(CALLIOPE_PIPES, 31);
});

test('Blueprint Hold row: params change the model, defaults build', async () => {
  const { BUILDERS } = await import(new URL('web/js/models/index.js', ROOT).href);
  const a = BUILDERS['county-steamboat']({});
  const b = BUILDERS['county-steamboat']({ name: 'Test Boat', stage: true, passengers: 0, smoke: false, calliope: true });
  assert.ok(a.isObject3D && b.isObject3D && typeof a.traverse === 'function');
  const pts = (o) => { const v = []; o.traverse((c) => { if (c.isPoints) v.push(c.material.color.getHex()); }); return v; };
  assert.deepEqual(pts(a), [0x6b6259]);                 // stack smoke only (wake and idle steam dropped)
  assert.deepEqual(pts(b), [0xf2f0e6]);                 // smoke off, calliope steam on
  const box = new THREE.Box3().setFromObject(a);        // the viewer frames this: the boat, not parked passengers
  assert.ok(box.min.y > -5 && box.max.z - box.min.z < 40, JSON.stringify(box));
});

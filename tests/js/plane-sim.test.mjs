// Unit tests for the sim's Plane (web/js/vehicles.js) flying the v2 model (models/plane-v2.js) or the old v1 one.
//   node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (/Gradient$|^createPattern$/.test(k) ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), set: () => true });
globalThis.location = { href: 'http://localhost/', search: '', hash: '' };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const { Plane, buildPlaneV1 } = await import(new URL('web/js/vehicles.js', ROOT).href);

test('the sim Plane flies the v2 model by default, v1 on request; doors only open when stopped on the ground', () => {
  const ctx = { terrain: { height: () => 200 } };
  const runway = { west_end: [0, 0], east_end: [1500, -70] };
  const p = new Plane(ctx, runway);
  assert.ok(p.model?.isLOD, 'v2 LOD');
  p.spawn('10');
  assert.ok(p.toggleDoors() && p.doorsTarget === 1);
  const idle = { throttle: 0, steer: 0, pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brake: false };
  for (let i = 0; i < 40; i++) p.step(0.05, idle);
  assert.ok(p.doors > 0.99, `doors open (${p.doors})`);
  // full throttle, rotate: the doors close for the roll, the plane lifts off, prop proxy spins, elevator follows
  let airborne = false;
  for (let i = 0; i < 800 && !airborne; i++) { p.step(0.05, { ...idle, throttleSet: 1, pitch: p.speed > 27 ? 0.6 : 0 }); airborne = !p.onGround; }
  assert.ok(airborne && p.doors < 0.01, `airborne ${airborne}, doors ${p.doors}`);
  assert.ok(p.ps.elevator > 0.3 && p.prop.rotation.z > 10);
  assert.equal(p.toggleDoors(), false);
  const v1 = new Plane({ ...ctx, planeModels: 'v1' }, runway);
  assert.ok(!v1.model && v1.prop.isMesh);
  assert.ok(buildPlaneV1().group.children.length > 10);
});

// School bus model tests (no browser):  node --test tests/js/school-bus.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });

const THREE = await import(THREE_URL);
const { schoolBus, busLayout, SCHOOL_BUS_LEVELS } = await import(new URL('web/js/models/school-bus.js', ROOT).href);

const box = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o); };
const tris = (o) => { let n = 0; o.traverse((m) => { if (m.isMesh) n += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; }); return Math.round(n); };
// signed volume of a mesh: > 0 when its triangles wind outward (front faces visible from outside)
function signedVolume(geo) {
  const p = geo.attributes.position, ix = geo.index;
  const n = ix ? ix.count : p.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    const [i0, i1, i2] = ix ? [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)] : [i, i + 1, i + 2];
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i1); c.fromBufferAttribute(p, i2);
    v += a.dot(b.clone().cross(c)) / 6;
  }
  return v;
}

test('full-size bus: about 11.6 m x 2.44 m x 3.1 m, wheels on the ground, forward -z', () => {
  for (const l of SCHOOL_BUS_LEVELS) {
    const b = box(schoolBus({ lod: l, lettering: false }));
    const len = b.max.z - b.min.z, w = b.max.x - b.min.x, h = b.max.y;
    assert.ok(len > 11.4 && len < 11.9, `${l} length ${len}`);
    assert.ok(w > 2.4 && w < (l === 'far' ? 2.6 : 3.3), `${l} width ${w}`);   // near/mid include the mirrors
    assert.ok(h > 3.0 && h < 3.2, `${l} height ${h}`);
    assert.ok(Math.abs(b.min.y) < 0.01, `${l} ground ${b.min.y}`);
  }
  const L = busLayout(11.6);
  assert.ok(L.zC < L.zA1 + 1 && L.zA1 < L.zA2, 'hood ahead of the cabin, front axle ahead of the rear');
  assert.ok(L.zF < 0 && L.zR > 0);
});

test('levels shrink in triangles; body pieces wind outward; no NaN', () => {
  const t = SCHOOL_BUS_LEVELS.map((l) => tris(schoolBus({ lod: l, lettering: false })));
  console.log('school bus tris', Object.fromEntries(SCHOOL_BUS_LEVELS.map((l, i) => [l, t[i]])));
  assert.ok(t[0] > t[1] && t[1] > t[2], t.join(' > '));
  assert.ok(t[0] < 20000);
  const bus = schoolBus({ lod: 'near', lettering: false });
  const body = bus.children.find((m) => m.isMesh && m.material === bus.userData.materials.body);
  assert.ok(signedVolume(body.geometry) > 20, `body volume ${signedVolume(body.geometry)}`);
  bus.traverse((m) => { if (m.isMesh) for (const v of m.geometry.attributes.position.array) assert.ok(Number.isFinite(v)); });
});

test('front and rear lamps and the windshield sit in front of the body (end caps not tilted)', () => {
  const bus = schoolBus({ lod: 'near', lettering: false });
  bus.updateMatrixWorld(true);
  const M = bus.userData.materials, rc = new THREE.Raycaster();
  for (const [x, y, z, dz, want] of [[0.98, 2.83, -20, 1, M.redLamp], [0.68, 2.83, -20, 1, M.amberLamp], [0.5, 2.2, -20, 1, M.glass], [0.98, 2.83, 20, -1, M.redLamp]]) {
    rc.set(new THREE.Vector3(x, y, z), new THREE.Vector3(0, 0, dz));
    assert.equal(rc.intersectObject(bus, true)[0]?.object.material, want, `${x},${y} from ${z}`);
  }
});

test('toggles: interior glow, warning lamps, stop arm', () => {
  const bus = schoolBus({ lod: 'auto', lettering: false });
  assert.ok(bus.isLOD && bus.levels.length === 3);
  const M = bus.userData.materials;
  assert.equal(M.glass.emissive.getHex(), 0);
  bus.userData.setInterior(1);
  assert.ok(M.glass.emissive.r > 0.5);
  bus.userData.setFlashers('red');
  assert.ok(M.redLamp.emissive.r > 0.5 && M.amberLamp.emissive.getHex() === 0);
  bus.userData.setFlashers('off');
  assert.equal(M.redLamp.emissive.getHex(), 0);
  const arms = [];
  bus.traverse((c) => { if (c.name === 'stop-arm') arms.push(c); });
  assert.equal(arms.length, 2);                 // near + mid levels
  assert.ok(arms.every((a) => a.rotation.y === 0), 'folded by default');
  bus.userData.setStopArm(true);
  assert.ok(arms.every((a) => Math.abs(a.rotation.y + Math.PI / 2) < 1e-9));
  // shorter bus keeps the same parts
  const short = box(schoolBus({ lod: 'far', length: 9 }));
  assert.ok(short.max.z - short.min.z < 9.3);
});

// Unit tests for the v2 airplane (web/js/models/plane-v2.js) :
// control-surface directions, doors, lights, LOD levels, registration placement (14 CFR 45.25 / 45.29) and overall
// size against the published dimensions.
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

const THREE = await import(THREE_URL);
const P = await import(new URL('web/js/models/plane-v2.js', ROOT).href);

function tris(obj) {
  let n = 0;
  obj.traverse((o) => { if (o.isMesh) n += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
  return Math.round(n);
}
const centre = (root, o) => { root.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()); };

test('four LOD levels, each smaller than the one before', () => {
  const t = P.PLANE_LOD_NAMES.map((lod) => tris(P.buildPlaneV2({ lod }).group));
  for (let i = 1; i < t.length; i++) assert.ok(t[i] < t[i - 1], `levels ${t}`);
  const lod = P.planeV2LOD();
  assert.equal(lod.levels.length, 4);
  assert.deepEqual(lod.levels.map((l) => l.distance), P.PLANE_LOD_DIST);
});

test('controls move the right way: pull = elevator TE up, roll right = right aileron up / left down, flaps down, right rudder TE right, doors swing out', () => {
  const { group, rig } = P.buildPlaneV2({ lod: 'near' });
  const parts = { ...rig.hinges, doorL: rig.doors.L, doorR: rig.doors.R };
  const before = Object.fromEntries(Object.entries(parts).map(([k, h]) => [k, centre(group, h.g)]));
  P.applyPlaneState(rig, { elevator: 1, aileron: 1, rudder: 1, steer: 1, flaps: 30, doors: 1 });
  const d = (k) => centre(group, parts[k].g).sub(before[k]);
  assert.ok(d('elevatorL').y > 0.03 && d('elevatorR').y > 0.03, 'elevator trailing edge up');
  assert.ok(d('aileronR').y > 0.02 && d('aileronL').y < -0.02, 'right aileron up, left down');
  assert.ok(d('flapL').y < -0.05 && d('flapR').y < -0.05, 'flaps down');
  assert.ok(d('rudder').x > 0.02, 'rudder trailing edge right');
  assert.ok(d('nose').x > 0.01, 'nose wheel steers right');
  assert.ok(d('doorL').x < -0.2 && d('doorR').x > 0.2, 'doors swing outward');
  P.applyPlaneState(rig, {});
  assert.ok(d('elevatorL').length() < 1e-6 && d('doorL').length() < 1e-6, 'neutral state restores the pose');
});

test('lights: strobes double-flash, beacon flashes once a second, nav and landing glow only at night', () => {
  const flashes = (fn, period) => { let n = 0, prev = false; for (let t = 0; t < period; t += 0.005) { const on = fn(t); if (on && !prev) n++; prev = on; } return n; };
  assert.equal(flashes(P.strobeOn, 1.2), 2);
  assert.equal(flashes(P.beaconOn, 1.0), 1);
  const { rig } = P.buildPlaneV2({ lod: 'near' });
  P.applyPlaneState(rig, { t: 0.01, night: true, nav: true, strobes: true, beacon: true, landing: true });
  assert.ok(rig.lights.nav.visible && rig.lights.strobe.visible && rig.lights.landing.visible);
  P.applyPlaneState(rig, { t: 0.01, night: false, nav: true, strobes: true, landing: true });
  assert.ok(!rig.lights.nav.visible && !rig.lights.landing.visible && rig.lights.strobe.visible, 'strobes also by day');
});

test('registration: 12 in marks on the aft fuselage between the wing trailing edge and the stabilizer leading edge', () => {
  const { rig } = P.buildPlaneV2({ lod: 'near' });
  assert.ok(Math.abs(P.MARK_H - 0.3048) < 0.002, '12 in high (45.29(b)(1))');
  assert.ok(Math.abs(P.MARK_W / P.MARK_H - 2 / 3) < 1e-9, 'two-thirds as wide (45.29(c))');
  assert.ok(P.MARK_GAP >= P.MARK_W / 4, 'spacing >= 1/4 width (45.29(e))');
  assert.ok(rig.marks.z0 > -0.39 && rig.marks.z1 < 3.2, `between wing TE (-0.39) and stabilizer LE (3.2): ${rig.marks.z0.toFixed(2)}..${rig.marks.z1.toFixed(2)}`);
  assert.ok(P.REGISTRATION.startsWith('N0'), 'impossible-real mark (US marks never start with 0)');
});

test('gear: tricycle, wheelbase 65 in and main track 100.4 in (published), prop clears the ground', () => {
  const { group, rig } = P.buildPlaneV2({ lod: 'near' });
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  assert.ok(Math.abs(box.min.y) < 0.02, `wheels on y = 0 (${box.min.y.toFixed(3)})`);
  assert.ok(Math.abs(box.max.x - box.min.x - 11.0) < 0.35, `span ~11.0 m (${(box.max.x - box.min.x).toFixed(2)})`);
  assert.ok(Math.abs(box.max.z - box.min.z - 8.2) < 0.3, `length ~8.2 m (${(box.max.z - box.min.z).toFixed(2)})`);
  assert.ok(Math.abs(box.max.y - 2.72) < 0.15, `height ~2.72 m (${box.max.y.toFixed(2)})`);
  assert.ok(Math.abs(rig.gear.wheelbase - 65 * 0.0254) < 0.03, `wheelbase ${rig.gear.wheelbase}`);
  assert.ok(Math.abs(rig.gear.track - 100.36 * 0.0254) < 0.03, `track ${rig.gear.track}`);
  assert.ok(rig.gear.noseZ < rig.gear.mainZ, 'nose wheel in front (tricycle)');
  rig.prop.rotation.z = Math.PI / 2; group.updateMatrixWorld(true);   // a blade straight down
  const pb = new THREE.Box3().setFromObject(rig.prop);
  assert.ok(pb.min.y > 0.25, `prop clearance ${pb.min.y.toFixed(2)} m (published ~11 in = 0.29 m)`);
});

test('liveries: five patterns, seeded liveries repeat for a seed and vary across seeds, made-up N0 marks', () => {
  assert.deepEqual(P.LIVERY_PATTERNS, ['stripes', 'swoosh', 'two-tone', 'ribbon', 'chevron']);
  assert.deepEqual(P.liveryFromSeed('pumpkin-7'), P.liveryFromSeed('pumpkin-7'), 'same seed, same plane');
  const many = Array.from({ length: 60 }, (_, i) => P.liveryFromSeed(i));
  assert.equal(new Set(many.map((l) => l.pattern)).size, 5, 'every pattern comes up');
  assert.ok(new Set(many.map((l) => l.colors.name)).size >= 5, 'most palettes come up');
  assert.ok(new Set(many.map((l) => l.registration)).size >= 55, 'registrations differ');
  for (const l of many) assert.match(l.registration, /^N0\d\d[A-HJ-NP-Z]$/, 'N0 + 2 digits + a letter (never a real US mark)');
  for (const pattern of P.LIVERY_PATTERNS) for (const colors of P.LIVERY_PALETTES) {
    const { rig } = P.buildPlaneV2({ lod: 'near', pattern, colors, registration: 'N012A' });
    assert.equal(rig.livery.pattern, pattern);
  }
});

test('liveries: every pattern leaves the registration area plain, paint stays on the body, marks contrast', () => {
  const { rig } = P.buildPlaneV2({ lod: 'near' });
  for (const pattern of P.LIVERY_PATTERNS) {
    let painted = 0;
    for (let z = rig.marks.z0; z <= rig.marks.z1; z += 0.01) for (let y = 1.735 - P.MARK_H / 2 - 0.004; y <= 1.735 + P.MARK_H / 2 + 0.01; y += 0.004) {
      assert.equal(P.liveryPaintAt({ pattern }, z, y), 'base', `${pattern}: paint under the marks at z ${z.toFixed(2)} y ${y.toFixed(2)}`);
    }
    for (let z = -3.3; z < 3.8; z += 0.05) for (let y = 0.8; y < 2.3; y += 0.02) if (P.liveryPaintAt({ pattern }, z, y) !== 'base') painted++;
    assert.ok(painted > 150, `${pattern} paints something (${painted})`);
  }
  for (const c of P.LIVERY_PALETTES) {
    const m = P.marksColor(c), L = (h) => (0.2126 * ((h >> 16) & 255) + 0.7152 * ((h >> 8) & 255) + 0.0722 * (h & 255)) / 255;
    assert.ok(L(c.base) - L(m) > 0.45, `${c.name}: marks contrast with the base (45.21(c))`);
  }
  for (let y = 1.0; y < 1.7; y += 0.01) assert.equal(P.liveryPaintAt({}, -1.5, y), P.liveryPaintAt({ pattern: 'stripes' }, -1.5, y), 'default = stripes');
});

test('flaps 0/10/20/30: each notch lowers the flap further and runs it aft on its track; neutral restores', () => {
  const { group, rig } = P.buildPlaneV2({ lod: 'near' });
  const f = rig.hinges.flapL, c0 = centre(group, f.g);
  let prev = { y: 0, z: 0 };
  for (const deg of [10, 20, 30]) {
    P.applyPlaneState(rig, { flaps: deg });
    const d = centre(group, f.g).sub(c0);
    assert.ok(d.y < prev.y - 0.01 && d.z > prev.z + 0.005, `${deg} deg: down ${d.y.toFixed(3)}, aft ${d.z.toFixed(3)}`);
    prev = d;
  }
  assert.ok(prev.z > 0.12, `full flaps run aft (${prev.z.toFixed(3)} m)`);
  P.applyPlaneState(rig, { flaps: 0 });
  assert.ok(centre(group, f.g).sub(c0).length() < 1e-6);
});

// Prop blur (web/js/models/prop-disc.js): solid blades when stopped or turning slowly, a faint disc (a few percent
// alpha) once the engine runs, in the sim Plane and on every plane-v2 detail level.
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

const { propBlend, PROP_RPM, DISC_ALPHA, propDiscGeometry } = await import(new URL('web/js/models/prop-disc.js', ROOT).href);
const { buildPlaneV2, applyPlaneState } = await import(new URL('web/js/models/plane-v2.js', ROOT).href);
const { Plane } = await import(new URL('web/js/vehicles.js', ROOT).href);

test('disc opacity follows rpm: solid blades stopped, cross-fade, faint disc when running', () => {
  assert.deepEqual(propBlend(0), { blades: 1, disc: 0 });
  assert.deepEqual(propBlend(PROP_RPM.solidBelow), { blades: 1, disc: 0 });
  const mid = propBlend((PROP_RPM.solidBelow + PROP_RPM.discAbove) / 2);
  assert.ok(Math.abs(mid.blades - 0.5) < 1e-9 && Math.abs(mid.disc - 0.5) < 1e-9, JSON.stringify(mid));
  const idle = propBlend(PROP_RPM.idle), full = propBlend(PROP_RPM.max);
  assert.equal(idle.blades, 0); assert.equal(full.blades, 0);
  assert.equal(idle.disc, 1); assert.ok(Math.abs(full.disc - 0.75) < 1e-9);
  // monotone: blades never come back as rpm rises
  let last = 1;
  for (let r = 0; r <= 2700; r += 25) { const b = propBlend(r); assert.ok(b.blades <= last + 1e-12); last = b.blades; assert.ok(b.disc >= 0 && b.disc <= 1); }
  // what the eye gets: a few percent over the swept body, a little more on the tip arc
  const g = propDiscGeometry(0.95, 1), a = g.attributes.color;
  assert.equal(a.itemSize, 4);
  let maxA = 0; for (let i = 0; i < a.count; i++) maxA = Math.max(maxA, a.getW(i));
  assert.ok(maxA <= DISC_ALPHA.tip + 1e-6 && DISC_ALPHA.body * 1.6 < 0.1, `max vertex alpha ${maxA}`);
});

test('every plane-v2 level: blades and disc swap with rpm, spinner stays, no rpm = solid blades (Blueprint Hold)', () => {
  for (const lod of ['hero', 'near', 'mid', 'far']) {
    const { rig } = buildPlaneV2({ lod });
    assert.ok(rig.propBlades.visible && !rig.propDisc.visible, `${lod}: solid by default`);
    applyPlaneState(rig, { rpm: 0, prop: 0 });
    assert.ok(rig.propBlades.visible && rig.propBlades.userData.mat.opacity === 1 && !rig.propDisc.visible);
    applyPlaneState(rig, { rpm: 2400, prop: 100 });
    assert.ok(!rig.propBlades.visible && rig.propDisc.visible, `${lod}: disc at full`);
    assert.ok(rig.propDisc.userData.mat.opacity > 0.7 && rig.propDisc.userData.mat.depthWrite === false);
    const spinner = rig.prop.children.filter((c) => c !== rig.propBlades && c.isMesh);
    assert.ok(spinner.length >= 1 && spinner.every((m) => m.visible), `${lod}: spinner stays`);
    applyPlaneState(rig, { rpm: 400, prop: 1 });
    assert.ok(rig.propBlades.visible && rig.propDisc.visible, `${lod}: cross-fade shows both`);
  }
});

test('sim Plane: idles with the disc, full throttle spools up, engine off winds down to solid blades', () => {
  const p = new Plane({ terrain: { height: () => 200 } }, { west_end: [0, 0], east_end: [1500, -70] });
  p.spawn('10');
  const rig = p.model.rigs[0];
  const hold = { throttle: 0, steer: 0, pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brake: true };
  const run = (sec, inp) => { for (let i = 0; i < sec * 20; i++) { p.step(0.05, inp); p.speed = 0; } p.model.setPlaneState(p.ps); };
  run(2, hold);
  assert.ok(Math.abs(p.rpm - PROP_RPM.idle) < 30, `idle ${p.rpm}`);
  assert.ok(!rig.propBlades.visible && rig.propDisc.visible);
  run(3, { ...hold, throttleSet: 1 });
  assert.ok(p.rpm > 2250, `full ${p.rpm}`);
  const a0 = p.prop.rotation.z; p.step(0.05, { ...hold, throttleSet: 1 });
  assert.ok((p.prop.rotation.z - a0) / 0.05 > 230, 'prop turns at the real rate (rad/s)');
  p.engineOn = false;
  run(6, hold);
  assert.equal(p.rpm, 0);
  assert.ok(rig.propBlades.visible && rig.propBlades.userData.mat.opacity === 1 && !rig.propDisc.visible);
});

test("pilot's eye: hub and lower disc hidden behind drawn (front-facing) surfaces, top of the arc seen through the glass", async () => {
  const THREE = await import(THREE_URL);
  for (const lod of ['hero', 'near']) {
    const { group, rig } = buildPlaneV2({ lod });
    group.updateMatrixWorld(true);
    const inProp = (o) => { for (let p = o; p; p = p.parent) if (p === rig.prop || p === rig.propDisc) return true; return false; };
    const solid = [];   // what the GPU draws opaque from the cabin: the raycaster skips back faces of one-sided materials
    group.traverse((o) => { if (o.isMesh && !inProp(o) && !o.material.transparent) solid.push(o); });
    const eye = rig.cockpit.clone(), rc = new THREE.Raycaster();
    const blocked = (p) => { const d = p.clone().sub(eye); rc.set(eye, d.clone().normalize()); rc.far = d.length() - 0.05; return rc.intersectObjects(solid, false).length > 0; };
    const hub = new THREE.Vector3(0, 1.3, -3.6);
    for (const [dx, dy] of [[0, 0], [0, -0.5], [0.4, -0.3], [-0.4, -0.3], [0, 0.35], [0.5, 0.2]]) {
      assert.ok(blocked(hub.clone().add(new THREE.Vector3(dx, dy, 0))), `${lod}: disc point (${dx}, ${dy}) hidden`);
    }
    assert.ok(!blocked(hub.clone().add(new THREE.Vector3(0, 0.9, 0))), `${lod}: top of the arc visible`);
    assert.ok(eye.z > -1.5 && eye.y > 2.05 && eye.y < 2.12, `${lod}: eye ${eye.toArray()}`);
  }
});

// Unit tests for the steamboat (web/js/boats/steamboat.js + the vendored Calliope Run boat):  node --test tests/js/
// Runs the real vehicle on a synthetic straight river (no browser, no data dir). Model tests: steamboat-model.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' || k === 'createPattern' ? () => ({ addColorStop: noop }) : k === 'measureText' ? () => ({ width: 10 }) : noop), set: () => true });
globalThis.document ||= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }), getElementById: () => null };

const THREE = await import(THREE_URL);
const { Route } = await import(new URL('web/js/routes.js', ROOT).href);
const SB = await import(new URL('web/js/boats/steamboat.js', ROOT).href);
const CA = await import(new URL('web/js/boats/calliope-audio.js', ROOT).href);
const { CALLIOPE_PIPES } = await import(new URL('web/vendor/calliope-boat/tune.js', ROOT).href);

// a straight river running north, 4 km, 50 m half width, surface falling 1 m per km
function river(hw = 50) {
  const points = [], half_width = [];
  for (let i = 0; i <= 400; i++) { points.push([0, i * 10, 150 - i * 0.01]); half_width.push(hw); }
  return new Route({ name: 'river-south-fork', points, half_width });
}
const idle = { throttle: 0, steer: 0 };
function drive(b, seconds, inp = idle, dt = 1 / 30) { for (let t = 0; t < seconds; t += dt) b.step(dt, inp); }
function pushes(b, d, n) { for (let i = 0; i < n; i++) { b.step(1 / 30, { throttle: d, steer: 0 }); b.step(1 / 30, idle); } }

test('full ahead settles near 7 knots through the water and stays on the surface', () => {
  const b = new SB.Steamboat({}, river());
  b.spawn(20);
  pushes(b, 1, 3);
  assert.equal(SB.TELEGRAPH[b.order].label, 'Full ahead');
  drive(b, 90);
  const kn = b.waterSpeed / SB.KNOT;
  assert.ok(kn > 6.3 && kn < 7.2, `knots ${kn}`);
  assert.ok(Math.abs(b.y - b.surface) < 0.05, `y ${b.y} surface ${b.surface}`);
  assert.ok(b.n > 200, `went downstream ${b.n}`);
  assert.ok(b.wheelAngle > 10, 'wheel turned forward');
});

test('the stern wheel the player sees turns: its paddles are in rig.wheel, not merged into the hull', () => {
  const b = new SB.Steamboat({}, river());
  let meshes = 0; b.rig.wheel.traverse((o) => { if (o.isMesh) meshes++; });
  assert.ok(meshes >= 2, `wheel meshes ${meshes}`);
  b.spawn(20);
  pushes(b, 1, 3);
  drive(b, 10);
  const paddle = b.rig.wheel.children.find((o) => o.isMesh);
  const vtx = new THREE.Vector3().fromBufferAttribute(paddle.geometry.attributes.position, 0);   // a corner, off the axle
  const p = () => { b.obj.updateMatrixWorld(true); return vtx.clone().applyMatrix4(paddle.matrixWorld).sub(b.obj.position); };
  const p0 = p(); drive(b, 1);
  assert.ok(p().distanceTo(p0) > 0.05, 'paddle geometry moves with the wheel');
  assert.ok(Math.abs(b.rig.wheel.rotation.x) > 0.3, `wheel rotated ${b.rig.wheel.rotation.x}`);
});

test('telegraph: seven notches Full astern .. Stop .. Full ahead; astern backs her up the river', () => {
  assert.deepEqual(SB.TELEGRAPH.map((t) => t.label), ['Full astern', 'Half astern', 'Slow astern', 'Stop', 'Slow ahead', 'Half ahead', 'Full ahead']);
  assert.equal(SB.TELEGRAPH[SB.STOP].v, 0);
  const b = new SB.Steamboat({}, river());
  b.spawn(200);
  pushes(b, -1, 5);
  assert.equal(SB.TELEGRAPH[b.order].label, 'Full astern', 'clamped at the end of the dial');
  drive(b, 40);
  assert.ok(b.waterSpeed < -1.2, `backing through the water ${b.waterSpeed}`);
  assert.ok(b.wheelAngle < -5, 'wheel turns backward');
  assert.match(b.hud(), /Full astern/);
  assert.match(SB.telegraphBar(SB.STOP), /▶STOP◀/);
});

test('takes time to answer the telegraph and to gather way', () => {
  const b = new SB.Steamboat({}, river());
  b.spawn(20);
  pushes(b, 1, 3);
  drive(b, 1.0);
  assert.equal(b.power, 0, 'engine room has not answered after 1 s');
  drive(b, 9);
  assert.ok(b.waterSpeed / SB.KNOT < 4.5, `not at full speed after 10 s: ${b.waterSpeed / SB.KNOT}`);
});

test('rudder turns her and the banks hold her in the river', () => {
  const b = new SB.Steamboat({}, river(40));
  b.spawn(20);
  pushes(b, 1, 3);
  drive(b, 40);
  const h0 = b.heading;
  drive(b, 120, { throttle: 0, steer: 1 });
  assert.ok(Math.abs(b.heading - h0) > 0.3, 'turned');
  for (let i = 0; i < 30 * 120; i++) {
    b.step(1 / 30, { throttle: 0, steer: 1 });
    assert.ok(Math.abs(b.e) <= 40, `off the river: e ${b.e}`);
  }
});

test('landing stage only comes down when stopped, and goes up when she gets under way', () => {
  const b = new SB.Steamboat({}, river());
  b.spawn(20);
  pushes(b, 1, 3);
  drive(b, 30);
  b.toggleStage();
  drive(b, 4);
  assert.ok(b.stage < 0.05, 'stayed up under way');
  pushes(b, -1, 3);   // back to Stop
  drive(b, 120);
  assert.ok(Math.abs(b.waterSpeed) < 0.6, `stopped ${b.waterSpeed}`);
  b.toggleStage();
  drive(b, 4);
  assert.ok(b.stage > 0.95, `down ${b.stage}`);
  pushes(b, 1, 3);
  drive(b, 60);
  assert.ok(b.stage < 0.05, 'raised when under way');
});

test('far LOD hides passengers and effects', () => {
  const b = new SB.Steamboat({}, river());
  b.spawn(20);
  drive(b, 1);
  const cam = new THREE.PerspectiveCamera();
  const inst = () => { const v = []; b.obj.traverse((o) => { if (o.isInstancedMesh) v.push(o.visible); }); return v; };
  cam.position.set(b.obj.position.x + 30, b.obj.position.y + 10, b.obj.position.z);
  b.frame(cam, 1 / 30);
  assert.ok(inst().every(Boolean) && b.rig.smoke.visible);
  cam.position.x += SB.FAR_PEOPLE + 10;
  b.frame(cam, 1 / 30);
  assert.ok(inst().every((v) => !v) && b.rig.smoke.visible);
  cam.position.x += SB.FAR_EFFECTS;
  b.frame(cam, 1 / 30);
  assert.ok(!b.rig.smoke.visible && !b.rig.wake.visible);
});

test('calliope: tune fits the rank, pipes sounding are valid', () => {
  assert.equal(CALLIOPE_PIPES, 31);
  assert.equal(CA.TUNE_BEATS % 3, 0);
  for (const [m] of CA.TUNE) if (m) { const p = CA.pipeFor(m); assert.ok(p >= 0 && p < 31, `${m} -> ${p}`); }
  const b = new SB.Steamboat({}, river());
  b.spawn(20);
  b.toggleCalliope();
  drive(b, 3);
  assert.ok(b.voice > 0.9 && b.sounding.length >= 1);
  assert.ok(b.sounding.every((p) => p >= 0 && p < 31));
});

test('whistle blows while Space is held (steam plume), bell rings, leaving the boat silences the calliope', () => {
  const b = new SB.Steamboat({}, river());
  b.spawn(20);
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(b.obj.position.x + 40, b.obj.position.y + 10, b.obj.position.z);
  for (let i = 0; i < 30; i++) { b.step(1 / 30, { throttle: 0, steer: 0, brake: true }); b.frame(cam, 1 / 30); }
  assert.ok(b.whistling && b.whistleSteam.visible, 'whistle steam shows while held');
  for (let i = 0; i < 90; i++) { b.step(1 / 30, idle); b.frame(cam, 1 / 30); }
  assert.ok(!b.whistling && !b.whistleSteam.visible, 'stops when let go');
  b.ringBell();
  assert.match(b.message, /Bell/);
  b.toggleCalliope();
  b.silence();
  assert.equal(b.calliopeOn, false);
});

test('river current: floaters drift downstream (downhill) near the boat, slower by the banks; stopped, she drifts too', async () => {
  const RC = await import(new URL('web/js/boats/steamboat-current.js', ROOT).href);
  const r = river();
  assert.equal(RC.flowSign(r), 1, 'route drawn downhill');
  const up = new Route({ name: 'x', points: r.doc.points.slice().reverse(), half_width: r.doc.half_width });
  assert.equal(RC.flowSign(up), -1, 'route drawn uphill: flow runs against it');
  assert.ok(RC.currentAt(1, 0, 50) === 1 && RC.currentAt(1, 49, 50) < 0.3);
  const b = new SB.Steamboat({}, river());
  b.spawn(200);
  b.step(1 / 30, idle);
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(b.obj.position.x + 40, b.obj.position.y + 15, b.obj.position.z);
  const n0 = b.n;
  for (let i = 0; i < 300; i++) { b.step(1 / 30, idle); b.frame(cam, 1 / 30); }
  assert.ok(b.n - n0 > 5, `stopped boat drifts downstream ${b.n - n0}`);
  assert.ok(b.drift.object.visible);
  const live = b.drift.f.filter((f) => f.live);
  assert.ok(live.length > 150, `floaters ${live.length}`);
  assert.ok(live.every((f) => f.vn > 0), 'every floater moves north (downstream)');
  assert.ok(live.every((f) => Math.abs(f.e) < 50 && Math.hypot(f.e - b.e, f.n - b.n) < 160), 'on the water, near the boat');
  const mid = live.filter((f) => Math.abs(f.e) < 10), edge = live.filter((f) => Math.abs(f.e) > 40);
  const avg = (a) => a.reduce((s, f) => s + f.speed, 0) / a.length;
  assert.ok(avg(mid) > avg(edge) * 1.5, `mid ${avg(mid)} edge ${avg(edge)}`);
  assert.match(b.hud(), /current \d\.\d kn toward N/);
});

test('boiler: holds working pressure under way, burns wood faster at full, steam falls out of wood and she slows', async () => {
  const BO = await import(new URL('web/js/boats/steamboat-boiler.js', ROOT).href);
  const b = new SB.Steamboat({}, river());
  b.spawn(20);
  drive(b, 60);
  const idleBurn = BO.CORDS - b.boiler.wood;
  assert.ok(b.boiler.psi > 140 && b.boiler.psi < BO.SAFETY_PSI, `idle psi ${b.boiler.psi}`);
  pushes(b, 1, 3);
  const w0 = b.boiler.wood;
  drive(b, 60);
  assert.ok(b.boiler.psi > 135 && b.boiler.psi <= BO.SAFETY_PSI + 1, `full psi ${b.boiler.psi}`);
  assert.ok(w0 - b.boiler.wood > idleBurn * 1.8, `burns faster at full: ${w0 - b.boiler.wood} vs ${idleBurn}`);
  const g = b.gaugeState();
  for (const k of ['order', 'answered', 'psi', 'water', 'wood', 'sog', 'stw', 'current', 'heading', 'currentDir']) assert.ok(Number.isFinite(g[k]), k);
  b.boiler.wood = 0.0001;
  const kn = b.waterSpeed / SB.KNOT;
  drive(b, 2);
  assert.match(b.message, /Out of wood/);
  drive(b, 150);
  assert.ok(b.boiler.psi < 80 && b.waterSpeed / SB.KNOT < kn - 2, `psi ${b.boiler.psi}, kn ${b.waterSpeed / SB.KNOT}`);
  b.spawn(20);
  assert.equal(b.boiler.wood, BO.CORDS);
});

// AvioWeave Controls in the sim (web/js/controls-bridge.js): the player's bindings become the vehicles' input state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createControls, memoryBackend, ProfileStore, defaultCatalog, keyboardAdapter, gamepadAdapter } from '../../web/vendor/avioweave-controls/src/index.js';
import { ControlsBridge, ACTION_KEYS } from '../../web/js/controls-bridge.js';

async function setup(profile = null) {
  const target = new EventTarget();
  const pad = { id: 'Pad (STANDARD GAMEPAD Vendor: 045e Product: 028e)', index: 0, connected: true, mapping: 'standard', timestamp: 1,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const nav = { getGamepads: () => [pad] };
  const store = new ProfileStore({ backend: memoryBackend(profile), autosaveMs: 0, catalog: defaultCatalog() });
  await store.load();
  const controls = await createControls({ profileStore: store, adapters: [keyboardAdapter({ target }), gamepadAdapter({ getGamepads: () => nav.getGamepads() })] });
  const key = (code, down = true) => { const e = new Event(down ? 'keydown' : 'keyup'); e.code = code; target.dispatchEvent(e); };
  return { bridge: new ControlsBridge(controls), key, pad, controls };
}

test('plane: W pushes the nose down, Shift opens the throttle from the plane\'s own value, F7 steps flaps', async () => {
  const { bridge, key } = await setup();
  bridge.setVehicle('plane', 'drive');
  assert.equal(bridge.controls.vehicle, 'aircraft/fixed-wing/light-single');
  const plane = { kind: 'plane', throttle: 0.5, flapsSet: 0 };
  key('KeyW');
  let r = bridge.step(plane, 1 / 60);
  assert.equal(r.inp.pitch, -1);
  assert.equal(r.inp.throttleSet, undefined, 'no throttle change, no throttleSet');
  key('KeyW', false);
  key('ShiftLeft');
  r = bridge.step(plane, 0.5);
  assert.ok(Math.abs(r.inp.throttleSet - 0.8) < 1e-6, `throttle 0.5 + 0.6/s * 0.5 s (${r.inp.throttleSet})`);
  key('ShiftLeft', false);
  key('F7');
  r = bridge.step({ ...plane, throttle: 0.8 }, 1 / 60);
  assert.equal(r.inp.flapsSet, 10);
  assert.ok(bridge.owns('F7') && bridge.owns('KeyC'), 'flaps and camera keys now come through actions');
  key('F7', false);
  key('KeyC');
  r = bridge.step(plane, 1 / 60);
  assert.deepEqual(r.keys, ['KeyC']);
});

test('car, train, steamboat and free view get their own bindings', async () => {
  const { bridge, key, pad } = await setup();
  bridge.setVehicle('car', 'drive');
  key('KeyW');
  assert.equal(bridge.step({ kind: 'car' }, 1 / 60).inp.throttle, 1);
  key('KeyW', false);
  pad.buttons[9] = { pressed: true, value: 1 }; pad.timestamp++; bridge.step({ kind: 'car' }, 1 / 60);   // a pad shows up once a button is pressed
  pad.buttons[9] = { pressed: false, value: 0 }; pad.timestamp++; bridge.step({ kind: 'car' }, 1 / 60);
  pad.axes[0] = 0.5; pad.timestamp++;
  const steer = bridge.step({ kind: 'car' }, 1 / 60).inp.steer;
  assert.ok(steer > 0.2 && steer <= 0.5, `pad stick steers (${steer}, after the default dead zone and curve)`);
  pad.axes[0] = 0; pad.timestamp++;

  bridge.setVehicle('train', 'drive');
  assert.equal(bridge.controls.vehicle, 'rail/locomotive/diesel');
  const train = { kind: 'train', dir: 1 };
  key('KeyW'); let r = bridge.step(train, 1 / 60); key('KeyW', false);
  assert.equal(r.inp.throttle, 1 / 8, 'notch 1 of 8');
  key('KeyX'); r = bridge.step({ ...train, speed: 5 }, 1 / 60); key('KeyX', false);   // forward -> reverse (wraps)
  assert.equal(bridge.controls.value('rail.reverser'), 'reverse');
  assert.equal(r.inp.reverse, false, 'moving: waits');
  r = bridge.step({ ...train, speed: 0 }, 1 / 60);
  assert.equal(r.inp.reverse, true, 'stopped: asks the train to turn around');
  r = bridge.step({ ...train, dir: -1, speed: 0 }, 1 / 60);
  assert.equal(r.inp.reverse, false, 'and stops asking once it has');
  key('KeyD'); r = bridge.step(train, 1 / 60); key('KeyD', false);
  assert.equal(r.inp.steer, 1, 'D picks the right-hand way at the next switch');
  assert.equal(bridge.step(train, 1 / 60).inp.steer, 0, 'one step, not held');
  key('Space'); assert.equal(bridge.step(train, 1 / 60).inp.brake, true); key('Space', false);

  bridge.setVehicle('steamboat', 'drive');
  key('Space'); assert.equal(bridge.step({ kind: 'steamboat' }, 1 / 60).inp.brake, true, 'Space = the whistle cord'); key('Space', false);
  key('KeyL'); assert.deepEqual(bridge.step({ kind: 'steamboat' }, 1 / 60).keys, ['KeyL']); key('KeyL', false);

  bridge.setVehicle(null, 'free');
  assert.equal(bridge.controls.vehicle, 'free-view');
  key('KeyR'); r = bridge.step(null, 1 / 60); key('KeyR', false);
  assert.equal(r.inp.zoomKey, 1);
});

test('a rebinding saved in Controls moves the key in the sim', async () => {
  const profile = { format: 'avioweave-controls', version: 1, kind: 'all', devices: {}, cockpits: {}, settings: {},
    overrides: { 'ground/car': { keyboard: { 'ground.accelerate': [{ control: 'key:KeyI', value: 1 }] } } } };
  const { bridge, key } = await setup(profile);
  bridge.setVehicle('car', 'drive');
  key('KeyW'); assert.equal(bridge.step({ kind: 'car' }, 1 / 60).inp.throttle, 0, 'W no longer accelerates'); key('KeyW', false);
  key('KeyI'); assert.equal(bridge.step({ kind: 'car' }, 1 / 60).inp.throttle, 1, 'I does'); key('KeyI', false);
});

test('cockpit camera comes from a cockpit config when there is one', async () => {
  const { bridge, controls } = await setup();
  bridge.setVehicle('plane', 'drive');
  bridge.step({ kind: 'plane', throttle: 0 }, 1 / 60);
  assert.equal(bridge.cockpitCamera(1 / 60), null, 'none yet: the sim keeps its own cockpit camera');
  controls.store.setCockpit('aircraft/fixed-wing/light-single', { format: 'avioweave-vehicle-cockpit', version: 1, vehicleType: 'aircraft/fixed-wing/light-single',
    eye: { reference: 'vehicle-default', position: [0, 0.05, 0.1], look: { yaw: 0, pitch: -8 }, fov: 58, limits: { yaw: [-150, 150], pitch: [-60, 70] } } });
  const cam = bridge.cockpitCamera(1 / 60);
  assert.equal(cam.fov, 58);
  assert.equal(cam.pitch, -8);
  assert.deepEqual(cam.position, [0, 0.05, 0.1]);
});

test('every one-shot action key is a key main.js listens for', () => {
  for (const k of Object.values(ACTION_KEYS)) assert.match(k, /^(Key[A-Z]|F\d+|Escape)$/);
});

// AvioWeave Controls in the sim: every device and key binding the player set up at avioweave.github.io/controls/
// (same site, same saved profile), per vehicle type. This turns the controls' action values into the input state
// the vehicles already read ({ throttle, steer, pitch, roll, yaw, throttleDelta, throttleSet, flapsSet, brake,
// reverse, zoomKey }) and into the key presses main.js already listens for, so nothing else in the sim changes.
// Without the library (load error, no IndexedDB) web/js/input.js keeps its own keyboard and gamepad handling.
import { createControls, defaultAdapters } from '../vendor/avioweave-controls/src/index.js';

/** One-shot actions -> the key main.js checks with input.pressed(). */
export const ACTION_KEYS = {
  'camera.toggle-view': 'KeyC', 'ui.copy-position': 'KeyY', 'ui.weather': 'KeyK', 'ui.fog': 'KeyJ', 'ui.map': 'KeyM',
  'ui.night': 'KeyN', 'ui.debug': 'F3', 'ui.menu': 'Escape', 'ui.hud': 'KeyH', 'ground.snap-to-road': 'KeyT',
  'common.doors': 'KeyO', 'water.stage': 'KeyL', 'water.calliope': 'KeyO', 'water.bell': 'KeyB',
};
/** Raw keys an action stands for: while that action exists for the current vehicle, the raw key is ignored (so a
 *  rebinding really moves it). Keys of sim features Controls doesn't know (Santa's P/G/V/B) still pass. */
const RAW_KEYS = {
  ...Object.fromEntries(Object.entries(ACTION_KEYS).map(([a, k]) => [a, [k]])),
  'ui.debug': ['F3', 'Backquote'], 'flight.flaps': ['F6', 'F7', 'BracketLeft', 'BracketRight'],
};
const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F6', 'F7', 'Tab']);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class ControlsBridge {
  constructor(controls) {
    this.controls = controls;
    this.kind = null;
    this.mode = null;
    this.flip = 0;             // train: the direction the reverser asks for while the train still faces the other way
    this.pulse = false;
    this.managed = new Set();  // raw key codes owned by actions for the current vehicle
  }

  /** Load the library and the saved profile; resolves null when it can't (the sim then keeps its own input). */
  static async create() {
    try {
      const controls = await createControls({
        vehicle: 'base',
        profileStore: { autosaveMs: 0 },
        // the sim drives the multi panel and the instrument panel itself (web/js/multipanel, web/js/panel)
        adapters: defaultAdapters({ skip: ['multi-panel', 'instrument-panel'], keyboard: { shouldPrevent: (code) => PREVENT.has(code) } }),
      });
      return new ControlsBridge(controls);
    } catch (e) {
      console.warn('AvioWeave Controls not loaded; keeping the built-in keys', e);
      return null;
    }
  }

  /** Pick the vehicle type for the sim's vehicle kind ('plane', 'car', 'train', 'canoe', 'steamboat', 'santa') or free view. */
  setVehicle(kind, mode) {
    if (kind === this.kind && mode === this.mode) return;
    this.kind = kind; this.mode = mode;
    const c = this.controls;
    c.setVehicle(mode === 'free' ? { mode: 'free' } : { kind: kind || 'none' });
    this.flip = 0;
    const avail = new Set(c.catalog.actionsOf(c.vehicle));
    this.managed = new Set(Object.entries(RAW_KEYS).filter(([a]) => avail.has(a)).flatMap(([, keys]) => keys));
  }

  /** Is this raw key now handled through an action? (input.js then ignores its raw press) */
  owns(code) { return this.managed.has(code); }

  /** The cockpit config for the current vehicle (from the cockpit designer, imported in Controls), or null. */
  cockpit() { return this.controls.cockpit(); }

  /**
   * One step: read every device, return the vehicle input state and the key presses to inject.
   *   v: the current vehicle (its throttle / flaps are read so keys and levers continue from the sim's own values)
   */
  step(v, dt) {
    const c = this.controls;
    // the sim's state is the truth: a respawn resets the throttle, the multi panel moves the flaps
    if (v && this.kind === 'plane') {
      if (typeof v.throttle === 'number') c.set('flight.throttle', v.throttle);
      if (typeof v.flapsSet === 'number') c.set('flight.flaps', v.flapsSet);
    }
    if (v && this.kind === 'santa' && typeof v.throttle === 'number') c.set('flight.throttle', v.throttle);
    const before = { throttle: c.value('flight.throttle'), flaps: c.value('flight.flaps'), reverser: c.value('rail.reverser') };
    const { values: a, events } = c.poll(dt);
    const keys = [];
    for (const e of events) if (ACTION_KEYS[e.action] && (e.type === 'press' || e.type === 'change')) keys.push(ACTION_KEYS[e.action]);
    const inp = { throttle: 0, steer: 0, pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brake: false, reverse: false, zoomKey: 0 };
    const kind = this.mode === 'free' ? 'free' : this.kind;
    if (kind === 'plane' || kind === 'santa') {
      inp.pitch = a['flight.pitch'] || 0;
      inp.roll = a['flight.roll'] || 0;
      inp.yaw = a['flight.yaw'] || 0;
      inp.steer = inp.roll;                   // on the ground the roll input also steers the nose wheel, as before
      inp.brake = !!a['flight.brakes'] || (a['flight.brake-left'] || 0) > 0.5 || (a['flight.brake-right'] || 0) > 0.5;
      if (a['flight.throttle'] !== before.throttle) inp.throttleSet = clamp(a['flight.throttle'], 0, 1);
      if (kind === 'plane' && a['flight.flaps'] !== before.flaps) inp.flapsSet = a['flight.flaps'];
    } else if (kind === 'car') {
      inp.throttle = clamp((a['ground.accelerate'] || 0) - (a['ground.brake'] || 0), -1, 1);
      inp.steer = a['ground.steer'] || 0;
      inp.brake = !!a['ground.handbrake'];
      inp.reverse = !!a['ground.reverse'];
    } else if (kind === 'train') {
      const rev = a['rail.reverser'];
      // reverser moved: turn the train around once it is (nearly) stopped. The sim flips on a fresh press of
      // `reverse` below 0.3 m/s, so pulse it until the train faces the way the reverser says.
      const want = rev === 'reverse' ? -1 : rev === 'forward' ? 1 : 0;
      if (rev !== before.reverser) this.flip = want && v && typeof v.dir === 'number' && v.dir !== want ? want : 0;
      if (this.flip && v?.dir === this.flip) this.flip = 0;
      const slow = !v || (v.speed ?? 0) < 0.3;
      inp.reverse = !!this.flip && slow && !this.pulse;
      this.pulse = inp.reverse;
      const notch = rev === 'neutral' ? 0 : (a['rail.throttle'] || 0) / 8;
      const brake = a['rail.automatic-brake'] || 0;
      inp.throttle = brake > 0.02 ? -brake : notch;
      inp.brake = !!a['rail.emergency-brake'] || (a['rail.independent-brake'] || 0) > 0.5;
      // pick the way at the next switch: one step left or right (A/D, Q/E, the hat) = the sim's steer left/right
      const pick = a['rail.switch-select'] || 0;
      inp.steer = pick > 0 ? 1 : pick < 0 ? -1 : 0;
    } else if (kind === 'canoe' || kind === 'steamboat') {
      inp.throttle = a['water.throttle'] || 0;
      inp.steer = a['water.rudder'] || 0;
      inp.brake = !!a['water.horn'];          // the steamboat's whistle cord (Space)
    } else if (kind === 'free') {
      inp.throttle = a['freeview.forward'] || 0;
      inp.steer = a['freeview.strafe'] || 0;
      inp.yaw = a['freeview.turn'] || 0;
      inp.zoomKey = a['freeview.zoom'] || 0;
    }
    // look actions drive the chase camera's orbit (the cockpit view uses them through cockpitCamera())
    const look = { x: a['camera.look-x'] || 0, y: a['camera.look-y'] || 0 };
    return { inp, keys, look, zoomSteps: a['camera.zoom'] || 0 };
  }

  /** First-person camera from the vehicle's cockpit config, moved by the look actions; null without a config. */
  cockpitCamera(dt) { return this.controls.cockpitCamera(dt); }
}

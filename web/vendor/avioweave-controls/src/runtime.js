// The runtime API for sims and apps:
//
//   const controls = await createControls();                 // built-in catalog, saved profile, every device family
//   controls.setVehicle('aircraft/fixed-wing/light-single');  // or controls.setVehicle({ kind: 'plane' })
//   function frame() { const { values, events } = controls.poll(); ... requestAnimationFrame(frame); }
//   controls.on('action', (e) => ...);                       // { action, type, value } for presses, flips, steps
//   controls.setOutputs({ 'gear.lights': { left: 'green', nose: 'green', right: 'green' } });
//
// No three.js, no DOM except the device adapters' event listeners.
import { defaultCatalog } from './catalog.js';
import { ProfileStore } from './store.js';
import { DeviceHub } from './devices/hub.js';
import { keyboardAdapter, mouseAdapter } from './devices/keyboard-mouse.js';
import { gamepadAdapter, genericHidAdapter } from './devices/generic.js';
import { familyAdapters, FAMILY_USB_IDS } from './devices/families.js';
import { ActionEngine } from './engine.js';
import { resolveBindings, detectConflicts, unboundActions } from './bindings.js';
import { cockpitView, stepHead } from './cockpit-config.js';

/** Default adapters: keyboard, mouse, Gamepad API, every AvioWeave family library, unknown HID joysticks.
 *  skip: families to leave out (a page that already drives a device family itself, e.g. the sim's own panel code). */
export function defaultAdapters({ keyboard = {}, mouse = {}, gamepad = {}, families = {}, genericHid = {}, skip = [] } = {}) {
  const fam = familyAdapters(families).filter((a) => !skip.includes(a.family));
  return [keyboardAdapter(keyboard), mouseAdapter(mouse), ...fam, gamepadAdapter(gamepad),
    genericHidAdapter({ isFamilyDevice: (d) => FAMILY_USB_IDS.some(([v, p]) => d.vendorId === v && d.productId === p), ...genericHid })]
    .filter((a) => !skip.includes(a.family));
}

export class Controls extends EventTarget {
  constructor({ catalog = defaultCatalog(), store, hub, vehicle = 'base' }) {
    super();
    this.catalog = catalog;
    this.store = store;
    this.hub = hub;
    this.engine = new ActionEngine(catalog);
    this._resolved = new Map();
    this._pressed = new Set();
    this._last = null;
    this.head = { yaw: 0, pitch: 0, x: 0, y: 0, z: 0 };
    this.lastEvents = [];
    const invalidate = () => this._resolved.clear();
    store.addEventListener('change', invalidate);
    hub.addEventListener('connect', invalidate);
    hub.addEventListener('disconnect', invalidate);
    this.setVehicle(vehicle);
  }

  /** Switch vehicle type: an id ('rail/locomotive/diesel'), or { kind, mode } as a sim names its vehicles. */
  setVehicle(v) {
    let id = typeof v === 'string' ? v : this.catalog.typeForSim(v || {});
    id = this.catalog.resolveTypeId(id || 'base');
    if (id === this.vehicle) return id;
    this.vehicle = id;
    this.engine.setVehicle(id);
    this._resolved.clear();
    this.head = { yaw: 0, pitch: 0, x: 0, y: 0, z: 0 };
    this.dispatchEvent(new CustomEvent('vehicle', { detail: { vehicle: id } }));
    return id;
  }

  /** Resolved bindings of one connected device for the current vehicle: Map(action -> { inputs, source }). */
  bindingsFor(device) {
    if (!this._resolved.has(device.id)) this._resolved.set(device.id, resolveBindings(this.catalog, this.store.profile.overrides, this.vehicle, device));
    return this._resolved.get(device.id);
  }

  /** [{ device, bindings }] for every connected device. */
  resolved() { return this.hub.list().map((device) => ({ device, bindings: this.bindingsFor(device) })); }

  conflicts() { return detectConflicts(this.catalog, this.vehicle, this.resolved()); }
  unbound() { return unboundActions(this.catalog, this.vehicle, this.resolved()); }

  /** Read every device, run the engine. dt in seconds (default: time since the last poll, max 0.1 s). */
  poll(dt) {
    const now = globalThis.performance?.now?.() ?? Date.now();
    if (dt === undefined) dt = this._last === null ? 1 / 60 : Math.min(0.1, (now - this._last) / 1000);
    this._last = now;
    for (const a of this.hub.adapters.values()) a.poll?.();
    const frames = this.hub.frames();
    const res = this.engine.step(frames.map(({ device, frame }) => ({ device, frame, bindings: this.bindingsFor(device) })), dt);
    this._pressed = new Set(res.events.filter((e) => e.type === 'press' || e.type === 'step' || e.type === 'change').map((e) => e.action));
    this.lastEvents = res.events;
    for (const e of res.events) this.dispatchEvent(new CustomEvent('action', { detail: e }));
    this.frames = frames;
    return res;
  }

  get values() { return this.engine.values; }
  value(action) { return this.engine.values[action]; }
  /** true once, in the poll where the action was pressed / flipped / stepped */
  pressed(action) { return this._pressed.has(action); }
  set(action, value) { this.engine.set(action, value); }
  on(type, fn) { const h = (e) => fn(e.detail); this.addEventListener(type, h); return () => this.removeEventListener(type, h); }

  /** Feedback to devices: { 'gear.lights': {...}, annunciators: {...}, 'autopilot.display': {top, bottom}, ... } */
  setOutputs(outputs) { this.hub.applyOutputs(outputs); }

  /** The cockpit config saved for the current vehicle (or an ancestor type), or null. */
  cockpit(vehicle = this.vehicle) {
    for (const id of this.catalog.chain(vehicle).reverse()) { const c = this.store.cockpit(id); if (c) return c; }
    return null;
  }

  /**
   * First-person camera for the current vehicle from its cockpit config, moved by the look actions (camera.look-x,
   * camera.look-y, camera.look hat, camera.recenter). Call after poll(). Returns null with no cockpit config.
   */
  cockpitCamera(dt = 1 / 60) {
    const cfg = this.cockpit();
    const v = this.engine.values;
    this.head = stepHead(this.head, { lookX: v['camera.look-x'] || 0, lookY: v['camera.look-y'] || 0,
      hat: v['camera.look'], recenter: this.pressed('camera.recenter'), dt }, cfg);
    return cfg ? cockpitView(cfg, this.head) : null;
  }

  dispose() { this.hub.stop(); }
}

/**
 * Make everything in one call.
 *   options: catalog, profileStore (a ProfileStore, or options for one), adapters (default defaultAdapters()),
 *   env (per-family test doubles: { yoke: { hid }, ... }), vehicle, start (default true: start the adapters).
 */
export async function createControls({ catalog = defaultCatalog(), profileStore = {}, adapters = null, adapterOptions = {}, env = null, vehicle = 'base', start = true } = {}) {
  const store = profileStore instanceof ProfileStore ? profileStore : await new ProfileStore({ catalog, ...profileStore }).load();
  const hub = new DeviceHub({ store, adapters: adapters || defaultAdapters(adapterOptions) });
  if (env) hub.env = env;
  if (start) await hub.start();
  return new Controls({ catalog, store, hub, vehicle });
}

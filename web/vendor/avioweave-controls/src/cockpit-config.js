// The shared "vehicle cockpit config": what the cockpit designer (dashboard builder) saves per vehicle and what the
// sim uses for its first-person view. Spec: docs/COCKPIT-CONFIG.md; JSON Schema: schema/vehicle-cockpit.v1.schema.json.
// Pure functions, no DOM, no three.js.
import { VEHICLE_ID_RE } from './schema.js';

export const COCKPIT_FORMAT = 'avioweave-vehicle-cockpit';
export const COCKPIT_VERSION = 1;
export const COCKPIT_SCHEMA_URL = 'https://avioweave.github.io/controls/schema/vehicle-cockpit.v1.schema.json';
export const EYE_REFERENCES = ['vehicle-default', 'model-origin'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const pair = (v) => Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]) && v[0] <= v[1];

/** Cockpit state fields (avioweave/cockpit gauge controls) -> the action that does the same thing. */
export const FIELD_ACTIONS = Object.freeze({
  master: 'electrical.battery', battery: 'electrical.battery', alternator: 'electrical.alternator',
  avionics1: 'electrical.avionics-1', avionics2: 'electrical.avionics-2', avionics: 'electrical.avionics-1',
  beacon: 'lights.beacon', navLights: 'lights.nav', strobe: 'lights.strobe', taxiLight: 'lights.taxi',
  landingLight: 'lights.landing', panelLights: 'lights.panel', cabinLights: 'lights.cabin',
  fuelPump: 'engine.fuel-pump', pitotHeat: 'systems.pitot-heat', deIce: 'systems.de-ice', cowlFlaps: 'systems.cowl-flaps',
  carbHeat: 'engine.carb-heat', magnetos: 'engine.magnetos', annunciatorTest: 'systems.light-test',
  gearHandle: 'flight.gear', gear: 'flight.gear', flaps: 'flight.flaps', flapsSet: 'flight.flaps',
  elevatorTrim: 'flight.trim-pitch', trim: 'flight.trim-pitch', rudderTrim: 'flight.trim-yaw', aileronTrim: 'flight.trim-roll',
  throttle: 'flight.throttle', mixture: 'flight.mixture', prop: 'flight.prop', parkingBrake: 'flight.parking-brake',
  apOn: 'flight.autopilot', collective: 'rotor.collective', reverser: 'rail.reverser', notch: 'rail.throttle',
  trainBrake: 'rail.automatic-brake', independentBrake: 'rail.independent-brake', bell: 'rail.bell', horn: 'rail.horn',
  headlights: 'ground.headlights', handbrake: 'ground.handbrake',
});

/** Gauge controls without a state field: "<gauge type>.<control id>" -> action. */
export const CONTROL_ACTIONS = Object.freeze({
  'gear-lights.handle': 'flight.gear', 'autopilot.ap': 'flight.autopilot', 'trim.wheel': 'flight.trim-pitch',
  'flaps.lever': 'flight.flaps', 'flaps.up': 'flight.flaps', 'flaps.down': 'flight.flaps',
});

/** Hardware the designer can place on a panel ("device" items) -> controls device class. */
export const DESIGNER_DEVICE_CLASSES = Object.freeze({
  yoke: 'yoke', 'throttle-quadrant': 'throttle-quadrant', 'multi-panel': 'multi-panel', 'radio-panel': 'radio-panel',
  'switch-panel': 'switch-panel', 'instrument-panel': 'instrument-panel', 'single-knob': 'knob', knob: 'knob',
  'power-levers': 'power-levers', 'rudder-pedals': 'rudder-pedals', 'hotas-stick': 'hotas-stick', 'hotas-throttle': 'hotas-throttle',
});

/** Sensible first-person defaults per vehicle family (the first segment of the type id). */
export const EYE_DEFAULTS = Object.freeze({
  aircraft: { look: { yaw: 0, pitch: -8 }, fov: 60, limits: { yaw: [-150, 150], pitch: [-60, 70], lean: { x: [-0.15, 0.15], y: [-0.05, 0.1], z: [-0.2, 0.15] } } },
  ground: { look: { yaw: 0, pitch: -4 }, fov: 65, limits: { yaw: [-140, 140], pitch: [-45, 45], lean: { x: [-0.12, 0.12], y: [-0.05, 0.08], z: [-0.1, 0.1] } } },
  rail: { look: { yaw: 0, pitch: -3 }, fov: 60, limits: { yaw: [-160, 160], pitch: [-50, 50], lean: { x: [-0.4, 0.4], y: [-0.1, 0.1], z: [-0.3, 0.3] } } },
  water: { look: { yaw: 0, pitch: -3 }, fov: 62, limits: { yaw: [-170, 170], pitch: [-50, 50], lean: { x: [-0.3, 0.3], y: [-0.1, 0.1], z: [-0.3, 0.3] } } },
  space: { look: { yaw: 0, pitch: 0 }, fov: 70, limits: { yaw: [-120, 120], pitch: [-70, 80], lean: { x: [-0.1, 0.1], y: [-0.1, 0.1], z: [-0.1, 0.1] } } },
  default: { look: { yaw: 0, pitch: -5 }, fov: 60, limits: { yaw: [-150, 150], pitch: [-60, 60], lean: { x: [-0.1, 0.1], y: [-0.05, 0.05], z: [-0.1, 0.1] } } },
});

export function eyeDefaults(vehicleType) {
  const fam = String(vehicleType || '').split('/')[0];
  return structuredClone(EYE_DEFAULTS[fam] || EYE_DEFAULTS.default);
}

/** A minimal valid config for a vehicle type (eye at the sim's own pilot point, family defaults, no panel). */
export function defaultCockpitConfig(vehicleType, name = '') {
  return { format: COCKPIT_FORMAT, version: COCKPIT_VERSION, vehicleType, name: name || vehicleType,
    eye: { reference: 'vehicle-default', position: [0, 0, 0], ...eyeDefaults(vehicleType) }, instruments: [], devices: [] };
}

/** Problems in a cockpit config; empty list = fine. */
export function validateCockpitConfig(c, path = 'cockpit') {
  const p = [];
  const bad = (k, m) => p.push({ path: k ? `${path}.${k}` : path, message: m });
  if (!isObj(c)) return [{ path, message: 'must be an object' }];
  if (c.format !== COCKPIT_FORMAT) bad('format', `must be "${COCKPIT_FORMAT}"`);
  if (c.version !== COCKPIT_VERSION) bad('version', `must be ${COCKPIT_VERSION}`);
  if (typeof c.vehicleType !== 'string' || !VEHICLE_ID_RE.test(c.vehicleType)) bad('vehicleType', 'must be a vehicle type id like aircraft/fixed-wing/light-single');
  const e = c.eye;
  if (!isObj(e)) bad('eye', 'is required');
  else {
    if (e.reference !== undefined && !EYE_REFERENCES.includes(e.reference)) bad('eye.reference', `must be ${EYE_REFERENCES.join(' or ')}`);
    if (!Array.isArray(e.position) || e.position.length !== 3 || !e.position.every(num)) bad('eye.position', 'must be [x, y, z] in meters');
    else if (e.position.some((v) => Math.abs(v) > 100)) bad('eye.position', 'is more than 100 m from the reference point');
    if (e.look !== undefined && (!isObj(e.look) || !num(e.look.yaw ?? 0) || !num(e.look.pitch ?? 0))) bad('eye.look', 'must be { yaw, pitch } in degrees');
    if (e.fov !== undefined && (!num(e.fov) || e.fov < 20 || e.fov > 120)) bad('eye.fov', 'must be 20 .. 120 degrees (vertical)');
    const l = e.limits;
    if (l !== undefined) {
      if (!isObj(l)) bad('eye.limits', 'must be an object');
      else {
        for (const k of ['yaw', 'pitch']) if (l[k] !== undefined && !pair(l[k])) bad(`eye.limits.${k}`, 'must be [min, max] degrees');
        if (l.lean !== undefined) for (const k of ['x', 'y', 'z']) if (l.lean[k] !== undefined && !pair(l.lean[k])) bad(`eye.limits.lean.${k}`, 'must be [min, max] meters');
      }
    }
  }
  if (c.panel !== undefined) {
    if (!isObj(c.panel)) bad('panel', 'must be an object');
    else for (const k of ['width', 'height', 'distance', 'eyeAbove', 'tilt']) if (c.panel[k] !== undefined && !num(c.panel[k])) bad(`panel.${k}`, 'must be a number');
  }
  if (c.instruments !== undefined) {
    if (!Array.isArray(c.instruments)) bad('instruments', 'must be a list');
    else c.instruments.forEach((it, i) => {
      if (!isObj(it) || typeof it.id !== 'string' || typeof it.type !== 'string') { bad(`instruments[${i}]`, 'needs id and type'); return; }
      if (it.controls !== undefined && !Array.isArray(it.controls)) bad(`instruments[${i}].controls`, 'must be a list');
      (it.controls || []).forEach((ct, j) => { if (!isObj(ct) || typeof ct.id !== 'string') bad(`instruments[${i}].controls[${j}]`, 'needs an id'); });
    });
  }
  if (c.devices !== undefined && !Array.isArray(c.devices)) bad('devices', 'must be a list');
  return p;
}

/** The action an instrument control maps to: its explicit `action`, else by field, else by "type.control". */
export function actionForControl(instrument, control) {
  return control.action || FIELD_ACTIONS[control.field] || CONTROL_ACTIONS[`${instrument.type}.${control.id}`] || null;
}

/**
 * Which on-screen controls map to which bindings.
 *   resolved: [{ device: { id, class, name }, bindings: Map(action -> { inputs }) }]
 * Returns rows [{ instrument, control, action, label, inputs: [{ device, input }] }] (action null = panel only).
 */
export function cockpitBindingRows(config, resolved, catalog) {
  const rows = [];
  for (const it of config?.instruments || []) {
    for (const ct of it.controls || []) {
      const action = actionForControl(it, ct);
      const inputs = [];
      if (action) for (const { device, bindings } of resolved) for (const input of bindings.get(action)?.inputs || []) inputs.push({ device, input });
      rows.push({ instrument: it, control: ct, action, label: action ? catalog?.action(action)?.label || action : null, inputs });
    }
  }
  return rows;
}

const clamp = (v, [lo, hi] = [-Infinity, Infinity]) => Math.max(lo, Math.min(hi, v));

/**
 * The first-person camera for a cockpit config and the pilot's head state.
 *   head: { yaw, pitch } extra look in degrees, { x, y, z } lean in meters (all optional)
 * Returns { reference, position: [x, y, z], yaw, pitch, fov } in the vehicle's frame (x right, y up, z toward the
 * tail), clamped to the config's limits. With no config, returns null (the sim keeps its own camera).
 */
export function cockpitView(config, head = {}) {
  if (!config?.eye) return null;
  const e = config.eye;
  const L = e.limits || {};
  const look = e.look || { yaw: 0, pitch: 0 };
  const lean = L.lean || {};
  const yaw = clamp((look.yaw || 0) + (head.yaw || 0), L.yaw);
  const pitch = clamp((look.pitch || 0) + (head.pitch || 0), L.pitch);
  const pos = e.position || [0, 0, 0];
  return {
    reference: e.reference || 'vehicle-default',
    position: [pos[0] + clamp(head.x || 0, lean.x), pos[1] + clamp(head.y || 0, lean.y), pos[2] + clamp(head.z || 0, lean.z)],
    yaw, pitch, fov: e.fov || 60,
  };
}

/**
 * Move the head with look inputs: rate-based look (lookX/lookY -1..1, deg per second at full deflection) or a hat
 * direction that snaps to 45/90 degree views. Returns the new head state.
 */
export function stepHead(head = {}, { lookX = 0, lookY = 0, hat = null, recenter = false, dt = 0, rate = 120 } = {}, config = null) {
  if (recenter) return { yaw: 0, pitch: 0, x: 0, y: 0, z: 0 };
  const h = { yaw: 0, pitch: 0, x: 0, y: 0, z: 0, ...head };
  if (hat && hat !== 'center') {
    const HAT = { up: [0, 25], 'up-right': [45, 15], right: [90, 0], 'down-right': [135, -10], down: [0, -30],
      'down-left': [-135, -10], left: [-90, 0], 'up-left': [-45, 15] };
    const [y, p] = HAT[hat] || [0, 0];
    h.yaw = y; h.pitch = p;
  } else {
    h.yaw += lookX * rate * dt;
    h.pitch += lookY * rate * dt;
  }
  const L = config?.eye?.limits;
  const look = config?.eye?.look || { yaw: 0, pitch: 0 };
  if (L?.yaw) h.yaw = clamp(h.yaw, [L.yaw[0] - (look.yaw || 0), L.yaw[1] - (look.yaw || 0)]);
  if (L?.pitch) h.pitch = clamp(h.pitch, [L.pitch[0] - (look.pitch || 0), L.pitch[1] - (look.pitch || 0)]);
  return h;
}

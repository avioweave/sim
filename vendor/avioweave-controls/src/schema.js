// Shapes and validators for every AvioWeave Controls file. Each validator returns a list of problems
// ({ path, message }); an empty list means the value is fine. No DOM, no dependencies.

export const ACTION_TYPES = ['axis', 'half-axis', 'button', 'toggle', 'momentary', 'step', 'switch', 'hat'];

/** How one input drives an action. Most bindings leave `mode` out and get the natural one (inferMode). */
export const INPUT_MODES = [
  'direct',     // axis -> axis, hat -> hat
  'push',       // button held -> axis goes to `value` (springs back on release for spring axes)
  'rate',       // button held (or axis deflection) -> held value changes by `value` per second
  'hold',       // button -> button action (pressed while held)
  'toggle',     // button press -> toggle flips
  'follow',     // two-position switch (or axis past threshold) -> toggle follows it
  'press',      // button press -> momentary fires once
  'step',       // button press / encoder click -> step action counts `value`
  'next', 'prev', 'set',  // switch actions: next / previous position, or exactly `value`
  'map',        // multi-position selector -> switch positions through `positions`
  'zones',      // axis -> switch: the lever's travel split into equal zones
  'threshold',  // axis -> button/toggle: pressed past `threshold` (default 0.5)
];

/** Device classes with defaults in the catalog. Any other class string is allowed for plug-ins. */
export const DEVICE_CLASSES = ['keyboard', 'mouse', 'gamepad', 'yoke', 'rudder-pedals', 'hotas-stick', 'hotas-throttle',
  'throttle-quadrant', 'power-levers', 'knob', 'multi-panel', 'radio-panel', 'switch-panel', 'instrument-panel',
  'generic-hid'];

/** control ids: kind:name, kind one of these */
export const CONTROL_KINDS = ['key', 'button', 'axis', 'hat', 'switch', 'select', 'encoder', 'wheel'];
export const CONTROL_RE = /^(key|button|axis|hat|switch|select|encoder|wheel):[A-Za-z0-9_.\-#]+(:[a-z-]+)?$/;
export const HAT_DIRECTIONS = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'];

export const ID_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
export const VEHICLE_ID_RE = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => typeof v === 'number' && Number.isFinite(v);

export function controlKind(control) { return String(control).split(':')[0]; }

/** One action definition from catalog/actions/<domain>.json */
export function validateAction(a, path = 'action') {
  const p = [];
  const bad = (k, m) => p.push({ path: `${path}.${k}`, message: m });
  if (!isObj(a)) return [{ path, message: 'must be an object' }];
  if (typeof a.id !== 'string' || !ID_RE.test(a.id) || !a.id.includes('.')) bad('id', 'must look like domain.name (lowercase, dashes)');
  if (!ACTION_TYPES.includes(a.type)) bad('type', `must be one of ${ACTION_TYPES.join(', ')}`);
  if (typeof a.label !== 'string' || !a.label) bad('label', 'is required');
  if (a.type === 'switch' && (!Array.isArray(a.positions) || a.positions.length < 2)) bad('positions', 'a switch needs 2 or more positions');
  if (a.type === 'switch' && a.initial !== undefined && !a.positions?.includes(a.initial)) bad('initial', 'must be one of positions');
  for (const k of ['deadzone', 'curve']) if (a[k] !== undefined && (!num(a[k]) || a[k] < 0 || a[k] >= 1)) bad(k, 'must be a number 0 .. <1');
  if (a.spring !== undefined && typeof a.spring !== 'boolean') bad('spring', 'must be true or false');
  return p;
}

export function validateDomain(d, path = 'domain') {
  if (!isObj(d)) return [{ path, message: 'must be an object' }];
  const p = [];
  if (d.format !== 'avioweave-controls-actions') p.push({ path: `${path}.format`, message: 'must be "avioweave-controls-actions"' });
  if (d.version !== 1) p.push({ path: `${path}.version`, message: 'must be 1' });
  if (typeof d.domain !== 'string' || !ID_RE.test(d.domain)) p.push({ path: `${path}.domain`, message: 'must be a lowercase id' });
  if (!Array.isArray(d.actions)) return [...p, { path: `${path}.actions`, message: 'must be a list' }];
  d.actions.forEach((a, i) => p.push(...validateAction(a, `${path}.actions[${i}]`)));
  return p;
}

/** One input of a binding: { control, mode?, value?, invert?, range?, modifiers?, positions?, threshold?, wrap? } */
export function validateInput(inp, path = 'input') {
  if (!isObj(inp)) return [{ path, message: 'must be an object' }];
  const p = [];
  const bad = (k, m) => p.push({ path: `${path}.${k}`, message: m });
  if (typeof inp.control !== 'string' || !CONTROL_RE.test(inp.control)) bad('control', `"${inp.control}" is not a control id like key:KeyW, axis:roll, button:3, hat:0`);
  if (inp.mode !== undefined && !INPUT_MODES.includes(inp.mode)) bad('mode', `must be one of ${INPUT_MODES.join(', ')}`);
  if (inp.range !== undefined && !['full', 'upper', 'lower'].includes(inp.range)) bad('range', 'must be full, upper or lower');
  if (inp.invert !== undefined && typeof inp.invert !== 'boolean') bad('invert', 'must be true or false');
  if (inp.threshold !== undefined && (!num(inp.threshold) || inp.threshold <= 0 || inp.threshold >= 1)) bad('threshold', 'must be between 0 and 1');
  if (inp.modifiers !== undefined) {
    if (!Array.isArray(inp.modifiers)) bad('modifiers', 'must be a list of control ids');
    else inp.modifiers.forEach((m, i) => { if (typeof m !== 'string' || !CONTROL_RE.test(m.replace(/^[a-z-]+\//, ''))) bad(`modifiers[${i}]`, `"${m}" is not a control id`); });
  }
  if (inp.positions !== undefined && !isObj(inp.positions)) bad('positions', 'must map selector positions to action positions');
  for (const k of ['share', 'wrap', 'repeat']) if (inp[k] !== undefined && typeof inp[k] !== 'boolean') bad(k, 'must be true or false');
  return p;
}

/** A binding table { actionId: [inputs] | null } */
export function validateBindingTable(t, path = 'bindings', knownActions = null) {
  if (!isObj(t)) return [{ path, message: 'must be an object of action -> inputs' }];
  const p = [];
  for (const [action, inputs] of Object.entries(t)) {
    if (knownActions && !knownActions.has(action)) p.push({ path: `${path}.${action}`, message: `unknown action "${action}"` });
    if (inputs === null) continue;
    if (!Array.isArray(inputs)) { p.push({ path: `${path}.${action}`, message: 'must be a list of inputs or null (unbind)' }); continue; }
    inputs.forEach((inp, i) => p.push(...validateInput(inp, `${path}.${action}[${i}]`)));
  }
  return p;
}

/** One vehicle type file catalog/vehicles/<id>.json */
export function validateVehicleType(v, path = 'vehicle', knownActions = null) {
  if (!isObj(v)) return [{ path, message: 'must be an object' }];
  const p = [];
  const bad = (k, m) => p.push({ path: `${path}.${k}`, message: m });
  if (v.format !== 'avioweave-vehicle-type') bad('format', 'must be "avioweave-vehicle-type"');
  if (v.version !== 1) bad('version', 'must be 1');
  if (typeof v.id !== 'string' || !VEHICLE_ID_RE.test(v.id)) bad('id', 'must be a path like aircraft/fixed-wing/light-single');
  if (v.id !== 'base' && (typeof v.parent !== 'string' || !VEHICLE_ID_RE.test(v.parent))) bad('parent', 'is required (every type but base has one)');
  if (v.id === 'base' && v.parent) bad('parent', 'base is the root and has no parent');
  if (typeof v.name !== 'string' || !v.name) bad('name', 'is required');
  for (const k of ['domains', 'exclude', 'include']) if (v[k] !== undefined && (!Array.isArray(v[k]) || v[k].some((x) => typeof x !== 'string'))) bad(k, 'must be a list of strings');
  if (v.bindings !== undefined) {
    if (!isObj(v.bindings)) bad('bindings', 'must map device class -> binding table');
    else for (const [cls, t] of Object.entries(v.bindings)) p.push(...validateBindingTable(t, `${path}.bindings.${cls}`, knownActions));
  }
  return p;
}

/** Per-control calibration: { min, max, center, deadzone, curve, invert, saturation } (normalized units). */
export function validateCalibration(c, path = 'calibration') {
  if (!isObj(c)) return [{ path, message: 'must be an object' }];
  const p = [];
  for (const k of ['min', 'max', 'center']) if (c[k] !== undefined && !num(c[k])) p.push({ path: `${path}.${k}`, message: 'must be a number' });
  if (num(c.min) && num(c.max) && c.min >= c.max) p.push({ path, message: 'min must be below max' });
  if (c.deadzone !== undefined && (!num(c.deadzone) || c.deadzone < 0 || c.deadzone >= 0.9)) p.push({ path: `${path}.deadzone`, message: 'must be 0 .. 0.9' });
  if (c.curve !== undefined && (!num(c.curve) || c.curve < -0.95 || c.curve > 0.95)) p.push({ path: `${path}.curve`, message: 'must be -0.95 .. 0.95' });
  if (c.saturation !== undefined && (!num(c.saturation) || c.saturation <= 0.1 || c.saturation > 1)) p.push({ path: `${path}.saturation`, message: 'must be 0.1 .. 1' });
  if (c.invert !== undefined && typeof c.invert !== 'boolean') p.push({ path: `${path}.invert`, message: 'must be true or false' });
  return p;
}

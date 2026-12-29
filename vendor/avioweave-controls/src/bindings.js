// Binding resolution (vehicle-type inheritance + user overrides) and conflict detection. Pure, no DOM.
import { controlKind } from './schema.js';

/**
 * Device keys in a binding layer: a device CLASS ('keyboard', 'yoke', ...) applies to every device of that class;
 * a device ID ('yoke/294b:1900/2', always contains '/') applies to that one device only and wins over its class.
 */
export const isDeviceId = (key) => String(key).includes('/');

const BUTTONISH = new Set(['key', 'button', 'wheel']);

/** Kind of a control, with hat directions ('hat:0:up') counted as buttons. */
export function inputKind(control) {
  const k = controlKind(control);
  if (k === 'hat' && String(control).split(':').length === 3) return 'button';
  return BUTTONISH.has(k) ? 'button' : k;
}

/** Modes each control kind may use per action type; the first one is the default. */
const MODES = {
  button: { 'axis': ['push', 'rate'], 'half-axis': ['push', 'rate'], button: ['hold'], toggle: ['toggle', 'set'], momentary: ['press'],
    step: ['step'], switch: ['next', 'prev', 'set'], hat: ['set'] },
  axis: { 'axis': ['direct', 'rate'], 'half-axis': ['direct', 'rate'], button: ['threshold'], toggle: ['follow', 'threshold'],
    momentary: ['threshold'], step: ['threshold'], switch: ['zones'], hat: [] },
  hat: { hat: ['direct'], 'axis': [], 'half-axis': [], button: [], toggle: [], momentary: [], step: [], switch: [] },
  switch: { toggle: ['follow', 'toggle'], button: ['hold'], momentary: ['press'], switch: ['map', 'set'], 'axis': ['push'], 'half-axis': ['push'], step: ['step'], hat: [] },
  select: { switch: ['map'], toggle: ['map'], button: ['hold'], momentary: ['press'], 'axis': [], 'half-axis': [], step: [], hat: [] },
  encoder: { 'axis': ['rate'], 'half-axis': ['rate'], step: ['step'], switch: ['next'], momentary: ['press'], button: [], toggle: ['toggle'], hat: [] },
};

/** The mode an input runs in for an action, or null when they cannot work together. */
export function inputMode(action, input) {
  const allowed = MODES[inputKind(input.control)]?.[action?.type] || [];
  if (input.mode) {
    // the generic edge modes are allowed wherever a press makes sense
    if (allowed.includes(input.mode)) return input.mode;
    if (input.mode === 'toggle' && inputKind(input.control) === 'button' && ['toggle'].includes(action.type)) return 'toggle';
    return null;
  }
  if (!allowed.length) return null;
  if (action.type === 'axis' || action.type === 'half-axis') {
    if (inputKind(input.control) === 'button') return action.spring === false ? 'rate' : 'push';
  }
  return allowed[0];
}

/** Explain why an input can't drive an action (for the conflict view). */
export function modeProblem(action, input) {
  if (!action) return `unknown action`;
  const kind = inputKind(input.control);
  const allowed = MODES[kind]?.[action.type] || [];
  if (input.mode && !allowed.includes(input.mode)) {
    return allowed.length ? `mode "${input.mode}" can't be used here; use ${allowed.join(' or ')}` : `a ${kind} can't drive a ${action.type} action`;
  }
  if (!allowed.length) return `a ${kind} can't drive a ${action.type} action`;
  if (action.type === 'switch' && (input.mode || allowed[0]) === 'set' && input.value === undefined) return 'set needs a value (a position)';
  if (action.type === 'switch' && input.value !== undefined && (input.mode === 'set') && !action.positions.includes(input.value)) return `"${input.value}" is not a position of ${action.label}`;
  return null;
}

/**
 * Resolve the bindings of one device for one vehicle type.
 *   catalog: Catalog; overrides: { [vehicleTypeId]: { [deviceKey]: { [actionId]: inputs | null } } }
 *   device: { id, class }
 * Layer order (later wins, per action): defaults of each type root..leaf, then the user's overrides of each type
 * root..leaf (class first, then this device's id). Returns Map(actionId -> { inputs, source }).
 */
export function resolveBindings(catalog, overrides, typeId, device) {
  const chain = catalog.chain(typeId);
  const available = new Set(catalog.actionsOf(typeId));
  const out = new Map();
  const apply = (table, source) => {
    if (!table) return;
    for (const [action, inputs] of Object.entries(table)) {
      if (inputs === null) out.set(action, { inputs: [], source, unbound: true });
      else out.set(action, { inputs: inputs.map((i) => ({ ...i })), source });
    }
  };
  for (const tid of chain) apply(catalog.type(tid).bindings?.[device.class], { kind: 'default', type: tid });
  for (const tid of chain) {
    apply(overrides?.[tid]?.[device.class], { kind: 'user', type: tid, key: device.class });
    if (device.id) apply(overrides?.[tid]?.[device.id], { kind: 'user', type: tid, key: device.id });
  }
  for (const a of [...out.keys()]) if (!available.has(a)) out.delete(a);
  return out;
}

/** What the defaults alone give (for "reset to default" previews). */
export function defaultBindings(catalog, typeId, device) {
  return resolveBindings(catalog, null, typeId, device);
}

const modKey = (inp) => [...(inp.modifiers || [])].sort().join('+');
const label = (catalog, id) => catalog.action(id)?.label || id;

/** Do two inputs on the same control overlap? (axis halves and different hat directions don't) */
function overlaps(a, b) {
  if (modKey(a) !== modKey(b)) return false;
  const ka = inputKind(a.control);
  if (ka === 'axis') {
    const ra = a.range || 'full', rb = b.range || 'full';
    if (ra !== 'full' && rb !== 'full') {
      // upper/lower halves of an axis are separate, unless one is inverted so they land on the same half
      const ha = a.invert ? (ra === 'upper' ? 'lower' : 'upper') : ra;
      const hb = b.invert ? (rb === 'upper' ? 'lower' : 'upper') : rb;
      return ha === hb;
    }
  }
  if (controlKind(a.control) === 'select' && a.value !== undefined && b.value !== undefined) return a.value === b.value;
  return true;
}

const baseControl = (c) => {
  const parts = String(c).split(':');
  return parts[0] === 'hat' ? `hat:${parts[1]}` : c;
};

/**
 * Find problems in the resolved bindings of the connected devices.
 *   devices: [{ device: { id, class, name }, bindings: Map(action -> { inputs }) }]
 * Returns [{ level: 'error' | 'warning' | 'info', device, control, actions, message }].
 */
export function detectConflicts(catalog, typeId, devices) {
  const problems = [];
  for (const { device, bindings } of devices) {
    const name = device.name || device.class;
    const byControl = new Map();       // base control -> [{ action, input }]
    const plain = new Set();
    for (const [action, { inputs }] of bindings) {
      const a = catalog.action(action);
      for (const input of inputs) {
        const why = modeProblem(a, input);
        if (why) problems.push({ level: 'error', device, control: input.control, actions: [action],
          message: `${name}: ${input.control} -> ${label(catalog, action)}: ${why}.` });
        const k = baseControl(input.control);
        if (!byControl.has(k)) byControl.set(k, []);
        byControl.get(k).push({ action, input });
        if (!input.modifiers?.length) plain.add(input.control);
      }
    }
    for (const [control, list] of byControl) {
      const seen = new Set();
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const A = list[i], B = list[j];
          if (A.action === B.action) continue;
          if (A.input.share && B.input.share) continue;          // one switch meant to drive several actions
          const ca = A.input.control, cb = B.input.control;
          const sameOrWhole = ca === cb || ca === control || cb === control;   // hat:0 overlaps hat:0:up
          if (!sameOrWhole || !overlaps(A.input, B.input)) continue;
          const key = [A.action, B.action].sort().join('|') + modKey(A.input);
          if (seen.has(key)) continue;
          seen.add(key);
          const mods = A.input.modifiers?.length ? ` with ${A.input.modifiers.join('+')}` : '';
          problems.push({ level: 'warning', device, control: ca, actions: [A.action, B.action],
            message: `${name}: ${ca}${mods} is bound to both ${label(catalog, A.action)} and ${label(catalog, B.action)}.` });
        }
      }
    }
    // a modifier that also does something by itself fires that action whenever the combination is used
    const mods = new Set();
    for (const { inputs } of bindings.values()) for (const i of inputs) for (const m of i.modifiers || []) if (!m.includes('/')) mods.add(m);
    for (const m of mods) if (plain.has(m)) {
      const acts = [...bindings].filter(([, b]) => b.inputs.some((i) => i.control === m && !i.modifiers?.length)).map(([a]) => a);
      problems.push({ level: 'info', device, control: m, actions: acts,
        message: `${name}: ${m} is a modifier and also does ${acts.map((a) => label(catalog, a)).join(', ')} on its own.` });
    }
  }
  return problems;
}

/** Actions of a vehicle type with no input on any of the given devices. */
export function unboundActions(catalog, typeId, devices) {
  const bound = new Set();
  for (const { bindings } of devices) for (const [a, b] of bindings) if (b.inputs.length) bound.add(a);
  return catalog.actionsOf(typeId).filter((a) => !bound.has(a));
}

/** Short words for an input, e.g. "W", "Shift+F7", "axis roll (inverted)", "hat 0 up". */
export function describeInput(input) {
  const [kind, name, dir] = String(input.control).split(':');
  let s;
  if (kind === 'key') s = keyName(name);
  else if (kind === 'hat') s = `hat ${name}${dir ? ' ' + dir : ''}`;
  else s = `${kind} ${name}`;
  if (input.modifiers?.length) s = input.modifiers.map((m) => keyName(m.split(':').pop())).join('+') + '+' + s;
  const extra = [];
  if (input.range && input.range !== 'full') extra.push(input.range === 'upper' ? 'upper half' : 'lower half');
  if (input.invert) extra.push('inverted');
  if (input.mode && !['direct'].includes(input.mode)) extra.push(input.mode + (input.value !== undefined && input.mode === 'set' ? ' ' + input.value : ''));
  else if (input.value !== undefined && typeof input.value === 'number') extra.push(input.value > 0 ? `+${input.value}` : `${input.value}`);
  return extra.length ? `${s} (${extra.join(', ')})` : s;
}

const KEY_NAMES = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Backquote: '`',
  BracketLeft: '[', BracketRight: ']', Equal: '=', Minus: '-', Period: '.', Comma: ',', Semicolon: ';', Quote: "'",
  Backslash: '\\', Slash: '/', Escape: 'Esc', NumpadAdd: 'Num +', NumpadSubtract: 'Num -' };

export function keyName(code) {
  code = String(code);
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  const m = code.match(/^(Shift|Control|Alt|Meta)(Left|Right)$/);
  if (m) return (m[1] === 'Control' ? 'Ctrl' : m[1]) + (m[2] === 'Right' ? ' R' : '');
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
}

// The action engine: device frames + resolved bindings -> action values and events, once per poll. Pure logic.
//
// A device frame is a plain object { controlId: value }:
//   key:/button:/wheel:  0..1 (pressed at 0.5 and up; analog triggers give the in-between values)
//   axis:                -1..1 for centered controls, 0..1 for unit controls (frame.$ranges says which)
//   hat:                 'center' | 'up' | 'up-right' | ...
//   switch:              true / false
//   select:              the position name
//   encoder:             clicks since the last poll (+ clockwise / up)
// Optional frame.$ranges = { controlId: 'centered' | 'unit' }, frame.$tuned = Set of controls the user calibrated
// with their own dead zone or curve (the action's default dead zone and curve are skipped for those).
import { inputMode } from './bindings.js';
import { deadzone as dz, curve as crv } from './curves.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const REPEAT_DELAY = 0.45, REPEAT_EVERY = 0.12;

function hatMatches(dir, want) {
  if (!dir || dir === 'center') return false;
  return dir === want || dir.split('-').includes(want);
}

/** Read one control from a frame, as a number for button-like reads (hat directions become 0/1). */
function readControl(frame, control) {
  const parts = control.split(':');
  if (parts[0] === 'hat' && parts.length === 3) return hatMatches(frame?.[`hat:${parts[1]}`], parts[2]) ? 1 : 0;
  return frame?.[control];
}

function isOn(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v >= 0.5;
  return false;
}

/** Map an axis reading to the action's range. kind 'axis' -> -1..1, 'half' -> 0..1. */
export function mapAxis(v, ctrlRange, kind, input = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) v = ctrlRange === 'unit' ? 0 : 0;
  if (input.invert) v = ctrlRange === 'unit' ? 1 - v : -v;
  const r = input.range || 'full';
  if (kind === 'axis') {
    if (ctrlRange === 'unit') return r === 'upper' ? v : r === 'lower' ? -v : 2 * v - 1;
    return r === 'upper' ? Math.max(0, v) : r === 'lower' ? Math.min(0, v) : v;
  }
  if (ctrlRange === 'unit') return v;
  return r === 'upper' ? Math.max(0, v) : r === 'lower' ? Math.max(0, -v) : (v + 1) / 2;
}

function initialState(a) {
  switch (a.type) {
    case 'axis': case 'half-axis': return { value: typeof a.initial === 'number' ? a.initial : 0 };
    case 'toggle': return { on: a.initial === true };
    case 'switch': return { index: Math.max(0, a.positions.findIndex((p) => p === a.initial)) };
    case 'hat': return { dir: 'center' };
    default: return { pressed: false };
  }
}

export class ActionEngine {
  constructor(catalog) {
    this.catalog = catalog;
    this.vehicle = null;
    this.actions = [];
    this.state = new Map();      // action -> state
    this.memory = new Map();     // per-input memory
    this.prevFrames = new Map(); // device id -> previous frame
    this.values = {};
    this.time = 0;
  }

  /** Start fresh for a vehicle type: every action back to its initial value. */
  setVehicle(typeId) {
    this.vehicle = this.catalog.resolveTypeId(typeId);
    this.actions = this.catalog.actionsOf(this.vehicle);
    this.reset();
  }

  reset() {
    this.state.clear();
    this.memory.clear();
    for (const id of this.actions) this.state.set(id, initialState(this.catalog.action(id)));
    this.values = this._values();
  }

  /** Set an action's value from outside (the sim resets throttle on a respawn, a UI slider, a tour). */
  set(actionId, value) {
    const a = this.catalog.action(actionId);
    const s = this.state.get(actionId);
    if (!a || !s) return;
    if (a.type === 'axis') s.value = clamp(Number(value) || 0, -1, 1);
    else if (a.type === 'half-axis') s.value = clamp(Number(value) || 0, 0, 1);
    else if (a.type === 'toggle') s.on = !!value;
    else if (a.type === 'switch') { const i = a.positions.indexOf(value); if (i >= 0) s.index = i; }
    this.values[actionId] = this._valueOf(a, s);
  }

  /**
   * One step. devices: [{ device: { id, class }, bindings: Map(action -> { inputs }), frame }]. dt in seconds.
   * Returns { values, events: [{ action, type: 'press'|'release'|'change'|'step', value }], changed: Set }.
   */
  step(devices, dt = 1 / 60) {
    this.time += dt;
    const available = new Set(this.actions);
    const byClass = new Map();
    for (const d of devices) if (!byClass.has(d.device.class)) byClass.set(d.device.class, d.frame);
    // fresh per-step accumulators
    const acc = new Map();
    for (const id of this.actions) acc.set(id, { springs: [], pressed: false, fired: 0, steps: 0, hat: null });
    const before = { ...this.values };
    const events = [];

    for (const { device, bindings, frame } of devices) {
      const prev = this.prevFrames.get(device.id) || {};
      const ranges = frame?.$ranges || {};
      const tuned = frame?.$tuned || new Set();
      const held = (m) => {
        const slash = m.indexOf('/');
        if (slash > 0 && !m.startsWith('key:') && !m.startsWith('button:')) return isOn(readControl(byClass.get(m.slice(0, slash)), m.slice(slash + 1)));
        return isOn(readControl(frame, m));
      };
      // shift layers: on each control, only the inputs with the most held modifiers count
      const best = new Map();
      for (const [action, { inputs }] of bindings) {
        if (!available.has(action)) continue;
        for (const inp of inputs) {
          const mods = inp.modifiers || [];
          if (mods.every(held)) best.set(inp.control, Math.max(best.get(inp.control) ?? -1, mods.length));
        }
      }
      for (const [action, { inputs }] of bindings) {
        if (!available.has(action)) continue;
        const a = this.catalog.action(action);
        const st = this.state.get(action);
        const ac = acc.get(action);
        inputs.forEach((inp, idx) => {
          const mods = inp.modifiers || [];
          const active = mods.every(held) && (best.get(inp.control) ?? -1) <= mods.length;
          const mode = inputMode(a, inp);
          if (!mode) return;
          const key = `${device.id}|${action}|${idx}|${inp.control}`;
          const mem = this.memory.get(key) || {};
          const cur = readControl(frame, inp.control);
          const was = readControl(prev, inp.control);
          const ctrlRange = ranges[inp.control] || 'centered';
          const on = active && isOn(cur);
          const rose = on && !mem.on;
          const fell = !on && mem.on;
          const kind = inp.control.split(':')[0];
          const tunedCtrl = tuned.has(inp.control);
          const shape = (v, half) => {
            if (tunedCtrl) return v;
            const d = inp.deadzone ?? a.deadzone ?? 0, c = inp.curve ?? a.curve ?? 0;
            return crv(dz(v, d, half ? 'unit' : 'centered'), c);
          };
          switch (mode) {
            case 'direct': {
              if (a.type === 'hat') { if (active && cur && cur !== 'center') ac.hat = cur; break; }
              const half = a.type === 'half-axis';
              const v = active ? shape(mapAxis(cur, ctrlRange, half ? 'half' : 'axis', inp), half) : (half ? 0 : 0);
              if (a.spring !== false) { if (active) ac.springs.push(v); }
              else if (active && (mem.v === undefined || Math.abs(v - mem.v) > 0.003)) {
                // last moved wins; on first sight a control only sets a value nothing else has set yet
                if (mem.v !== undefined || !st.touched) { st.value = v; st.touched = true; }
                mem.v = v;
              }
              break;
            }
            case 'push': {
              const target = inp.value ?? 1;
              if (a.spring !== false) { if (on) ac.springs.push(target); }
              else if (rose) st.value = target;
              else if (fell) st.value = 0;
              break;
            }
            case 'rate': {
              const r = inp.value ?? (a.type === 'half-axis' ? 0.5 : 0.5);
              let delta = 0;
              if (kind === 'encoder') delta = active ? (Number(cur) || 0) * r : 0;
              else if (kind === 'axis') { const v = active ? shape(mapAxis(cur, ctrlRange, 'axis', inp), false) : 0; delta = v * r * dt; }
              else if (on) delta = r * dt * (typeof cur === 'number' && cur < 1 && cur > 0 ? cur : 1);   // analog triggers scale the rate
              if (delta) {
                const lo = a.type === 'half-axis' ? 0 : -1;
                st.value = clamp(st.value + delta, lo, 1);
              }
              break;
            }
            case 'hold':
              if (kind === 'select') { if (active && cur === inp.value) ac.pressed = true; }
              else if (on) ac.pressed = true;
              break;
            case 'threshold': {
              const u = active ? mapAxis(cur, ctrlRange, 'half', inp) : 0;
              const thr = inp.threshold ?? 0.5;
              const p = u >= thr;
              if (a.type === 'button') { if (p) ac.pressed = true; }
              else if (a.type === 'toggle') { if (mem.p === undefined || p !== mem.p) { st.on = p; } }
              else if (a.type === 'momentary') { if (p && !mem.p) ac.fired++; if (p) ac.pressed = true; }
              else if (a.type === 'step') { if (p && !mem.p) ac.steps += inp.value ?? 1; }
              mem.p = p;
              break;
            }
            case 'toggle':
              if (kind === 'encoder') { if (active && cur) st.on = !st.on; }
              else if (kind === 'switch') { if (active && (cur !== was) && was !== undefined) st.on = !st.on; }
              else if (rose) st.on = !st.on;
              break;
            case 'follow':
              if (kind === 'switch') {
                if (active && cur !== undefined && (mem.v === undefined || cur !== mem.v)) {
                  if (mem.v !== undefined || !st.touched) { st.on = !!cur; st.touched = true; }
                  mem.v = cur;
                }
              }
              break;
            case 'press':
              if (kind === 'encoder') { if (active && cur) ac.fired++; }
              else if (kind === 'select') { const now = active && cur === inp.value; if (now && !mem.sel) ac.fired++; if (now) ac.pressed = true; mem.sel = now; }
              else { if (rose) ac.fired++; if (on) ac.pressed = true; }
              break;
            case 'step':
              if (kind === 'encoder') { if (active && cur) ac.steps += (inp.value ?? 1) * cur; }
              else if (rose) { ac.steps += inp.value ?? 1; mem.since = this.time; mem.next = this.time + REPEAT_DELAY; }
              else if (on && inp.repeat !== false && mem.next !== undefined && this.time >= mem.next) { ac.steps += inp.value ?? 1; mem.next = this.time + REPEAT_EVERY; }
              break;
            case 'next': case 'prev': {
              let n = 0;
              if (kind === 'encoder') n = active ? (Number(cur) || 0) : 0;
              else if (rose) n = 1;
              if (mode === 'prev') n = -n;
              if (n) this._moveSwitch(a, st, n, inp.wrap);
              break;
            }
            case 'set':
              if (kind === 'switch') { if (active && cur && !mem.v) this._setSwitch(a, st, inp.value); mem.v = !!cur; break; }
              if (!rose) break;
              if (a.type === 'toggle') st.on = inp.value ?? true;
              else if (a.type === 'switch') this._setSwitch(a, st, inp.value);
              else if (a.type === 'hat') ac.hat = inp.value;
              break;
            case 'map': {
              if (!active || cur === undefined || cur === null) break;
              if (mem.v !== undefined && cur === mem.v) break;
              const first = mem.v === undefined;
              mem.v = cur;
              if (first && st.touched) break;
              st.touched = true;
              const target = inp.positions && Object.prototype.hasOwnProperty.call(inp.positions, cur) ? inp.positions[cur] : cur;
              if (a.type === 'toggle') st.on = target === true || target === 'on' || target === 1;
              else if (target === 'next') this._moveSwitch(a, st, 1, false);
              else if (target === 'prev') this._moveSwitch(a, st, -1, false);
              else this._setSwitch(a, st, target);
              break;
            }
            case 'zones': {
              if (!active) break;
              const u = mapAxis(cur, ctrlRange, 'half', inp);
              const z = Math.round(u * (a.positions.length - 1));
              if (mem.z === undefined || z !== mem.z) { if (mem.z !== undefined || !st.touched) { st.index = z; st.touched = true; } mem.z = z; }
              break;
            }
          }
          mem.on = on;
          this.memory.set(key, mem);
        });
      }
      // keep a copy of this frame for edges next time (encoder clicks are per poll, so they never "stay")
      this.prevFrames.set(device.id, { ...frame });
    }

    // combine
    for (const id of this.actions) {
      const a = this.catalog.action(id);
      const st = this.state.get(id);
      const ac = acc.get(id);
      if ((a.type === 'axis' || a.type === 'half-axis') && a.spring !== false) {
        st.value = ac.springs.reduce((best, v) => (Math.abs(v) > Math.abs(best) ? v : best), 0);
      }
      if (a.type === 'button' || a.type === 'momentary') {
        const was = st.pressed;
        st.pressed = ac.pressed;
        if (a.type === 'button' && st.pressed !== was) events.push({ action: id, type: st.pressed ? 'press' : 'release', value: st.pressed });
        if (a.type === 'momentary') for (let i = 0; i < ac.fired; i++) events.push({ action: id, type: 'press', value: true });
      }
      if (a.type === 'step') { st.count = ac.steps; if (ac.steps) events.push({ action: id, type: 'step', value: ac.steps }); }
      if (a.type === 'hat') st.dir = ac.hat || 'center';
    }
    this.values = this._values();
    const changed = new Set();
    for (const id of this.actions) {
      const a = this.catalog.action(id);
      if (before[id] !== this.values[id]) {
        changed.add(id);
        if (a.type === 'toggle' || a.type === 'switch' || a.type === 'hat') events.push({ action: id, type: 'change', value: this.values[id] });
      }
    }
    return { values: this.values, events, changed };
  }

  _moveSwitch(a, st, n, wrap) {
    const len = a.positions.length;
    st.index = wrap ? (((st.index + n) % len) + len) % len : clamp(st.index + n, 0, len - 1);
  }

  _setSwitch(a, st, value) {
    let i = a.positions.indexOf(value);
    if (i < 0) i = a.positions.findIndex((p) => String(p) === String(value));
    if (i >= 0) st.index = i;
  }

  _valueOf(a, s) {
    switch (a.type) {
      case 'axis': case 'half-axis': return Math.round(s.value * 1e6) / 1e6;
      case 'toggle': return s.on;
      case 'switch': return a.positions[s.index];
      case 'hat': return s.dir;
      case 'step': return s.count || 0;
      default: return !!s.pressed;
    }
  }

  _values() {
    const out = {};
    for (const id of this.actions) out[id] = this._valueOf(this.catalog.action(id), this.state.get(id));
    return out;
  }
}

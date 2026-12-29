// Game controllers through the Gamepad API, and any other HID joystick through WebHID, read with the AvioWeave USB
// Tester's public helpers (no device-specific parsing here). Devices the family libraries already opened over
// WebHID are skipped, so one device never counts twice.
import { snapshot, parseGamepadId, hatFromAxis } from '../../vendor/avioweave-usb-tester/src/gamepad-watch.js';
import { reportLayouts, decodeReport, hatDirection } from '../../vendor/avioweave-usb-tester/src/hid-descriptor.js';
import { HID_FILTERS } from '../../vendor/avioweave-usb-tester/src/hid-session.js';

const STANDARD_BUTTONS = ['A / cross', 'B / circle', 'X / square', 'Y / triangle', 'Left bumper', 'Right bumper',
  'Left trigger', 'Right trigger', 'Back / select', 'Start', 'Left stick press', 'Right stick press', 'D-pad up',
  'D-pad down', 'D-pad left', 'D-pad right', 'Home'];
const STANDARD_AXES = ['Left stick X', 'Left stick Y', 'Right stick X', 'Right stick Y'];

/**
 * Gamepad API adapter. Standard-mapping pads become class 'gamepad' (the catalog's gamepad defaults fit them);
 * others become 'generic-hid' with numbered axes and buttons (and a hat read from a hat-style axis).
 * Options: getGamepads (tests), skip(pad) -> true to leave a pad alone.
 */
export function gamepadAdapter({ getGamepads = () => globalThis.navigator?.getGamepads?.() || [], skip = null } = {}) {
  const recs = new Map();   // pad index -> record
  let hub = null;
  function sync() {
    const pads = [...getGamepads()].filter(Boolean);
    const live = new Set();
    for (const p of pads) {
      const claimed = hub && [...hub.devices.values()].some((d) => d.source === 'hid' && d.vendorId != null &&
        parseGamepadId(p.id).vendorId === d.vendorId && parseGamepadId(p.id).productId === d.productId);
      if (claimed || skip?.(p)) continue;
      live.add(p.index);
      if (recs.has(p.index) && recs.get(p.index).padId === p.id) continue;
      const { vendorId, productId, name } = parseGamepadId(p.id);
      const standard = p.mapping === 'standard';
      const s = snapshot(p);
      const hatAxes = standard ? [] : s.axes.map((v, i) => (hatFromAxis(v) ? i : -1)).filter((i) => i >= 0 && i >= 4);
      const controls = [
        ...s.axes.map((_, i) => (hatAxes.includes(i) ? null : { id: `axis:${i}`, kind: 'axis', range: 'centered', label: standard ? STANDARD_AXES[i] || `Axis ${i}` : `Axis ${i}` })).filter(Boolean),
        ...hatAxes.map((i, k) => ({ id: `hat:${k}`, kind: 'hat', label: `Hat ${k} (axis ${i})` })),
        ...s.buttons.map((_, i) => ({ id: `button:${i}`, kind: 'button', label: standard ? STANDARD_BUTTONS[i] || `Button ${i}` : `Button ${i + 1}` })),
      ];
      const rec = {
        class: standard ? 'gamepad' : 'generic-hid', family: 'gamepad', name: name || 'Game controller', vendorId, productId,
        source: 'gamepad', padId: p.id, padIndex: p.index, controls, hatAxes,
        handle: { pad: p.index, id: p.id },
        read() {
          const pad = [...getGamepads()].find((q) => q && q.index === p.index);
          if (!pad) return {};
          const q = snapshot(pad), f = {};
          q.axes.forEach((v, i) => { if (!hatAxes.includes(i)) f[`axis:${i}`] = Math.max(-1, Math.min(1, v)); });
          hatAxes.forEach((i, k) => { const d = hatFromAxis(q.axes[i]); f[`hat:${k}`] = !d || d === 'centered' ? 'center' : d; });
          q.buttons.forEach((b, i) => { f[`button:${i}`] = b.value || (b.pressed ? 1 : 0); });
          return f;
        },
      };
      if (recs.has(p.index)) hub.remove(recs.get(p.index));
      recs.set(p.index, hub.add(rec));
    }
    for (const [i, r] of recs) if (!live.has(i)) { hub.remove(r); recs.delete(i); }
  }
  return {
    family: 'gamepad', label: 'Game controller (Gamepad API)', builtin: true,
    start(h) {
      hub = h;
      globalThis.addEventListener?.('gamepadconnected', sync);
      globalThis.addEventListener?.('gamepaddisconnected', sync);
      sync();
    },
    stop() { globalThis.removeEventListener?.('gamepadconnected', sync); globalThis.removeEventListener?.('gamepaddisconnected', sync); },
    /** call once per frame (the runtime does): pads show up only after a button press, and can vanish */
    poll: () => hub && sync(),
  };
}

// ---------------------------------------------------------------------------------------------- unknown HID
const AXIS_SHORT = { X: 'x', Y: 'y', Z: 'z', Rx: 'rx', Ry: 'ry', Rz: 'rz', Slider: 'slider', Dial: 'dial', Wheel: 'wheel' };

/** Controls of a HID device from its own description (usb-tester reportLayouts): axes by usage name, buttons, hats. */
export function hidControls(collections) {
  const layouts = reportLayouts(collections).input;
  const controls = [];
  const fields = [];
  const names = new Map();
  let button = 0, hat = 0;
  for (const [reportId, entry] of layouts) {
    for (const f of entry.fields) {
      if (f.kind === 'axis') {
        const base = AXIS_SHORT[f.name] || String(f.name).toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const n = (names.get(base) || 0) + 1;
        names.set(base, n);
        const id = `axis:${base}${n > 1 ? '#' + n : ''}`;
        controls.push({ id, kind: 'axis', range: f.min < 0 ? 'centered' : 'centered', label: `${f.name}${n > 1 ? ' ' + n : ''}` });
        fields.push({ reportId, field: f, id, kind: 'axis' });
      } else if (f.kind === 'button') {
        button++;
        const id = `button:${button}`;
        controls.push({ id, kind: 'button', label: `Button ${button}` });
        fields.push({ reportId, field: f, id, kind: 'button' });
      } else if (f.kind === 'hat') {
        const id = `hat:${hat++}`;
        controls.push({ id, kind: 'hat', label: `Hat ${hat}` });
        fields.push({ reportId, field: f, id, kind: 'hat' });
      }
    }
  }
  return { controls, fields, layouts };
}

/** Decode one input report into frame values (axes -1..1 over the logical range). */
export function hidFrame(state, fields, layouts, reportId, data) {
  const entry = layouts.get(reportId);
  if (!entry) return state;
  const decoded = decodeReport(entry, data);
  const byField = new Map(decoded.map((d) => [d.field, d.value]));
  for (const f of fields) {
    if (f.reportId !== reportId || !byField.has(f.field)) continue;
    const v = byField.get(f.field);
    if (f.kind === 'axis') {
      const { min, max } = f.field;
      state[f.id] = max > min ? Math.max(-1, Math.min(1, ((v - min) / (max - min)) * 2 - 1)) : 0;
    } else if (f.kind === 'button') state[f.id] = v ? 1 : 0;
    else if (f.kind === 'hat') { const d = hatDirection(v, f.field.min, f.field.max); state[f.id] = d === 'centered' ? 'center' : d; }
  }
  return state;
}

/**
 * Any HID joystick, gamepad or simulation control that no family library knows: picked in Chrome's chooser, read
 * from its own description. Read-only (never sends anything). Options: hid (tests), isFamilyDevice(hidDevice)
 * -> true for devices a family library handles (those are left alone).
 */
export function genericHidAdapter({ hid = globalThis.navigator?.hid || null, isFamilyDevice = () => false } = {}) {
  let hub = null;
  const open = async (dev) => {
    if (isFamilyDevice(dev)) return null;
    if (!dev.opened) await dev.open();
    const { controls, fields, layouts } = hidControls(dev.collections || []);
    if (!controls.length) { hub.note(`${dev.productName}: no axes or buttons in its description`); return null; }
    const state = {};
    const onReport = (e) => hidFrame(state, fields, layouts, e.reportId, e.data);
    dev.addEventListener('inputreport', onReport);
    return hub.add({
      class: 'generic-hid', family: 'generic-hid', name: dev.productName || 'HID device', vendorId: dev.vendorId,
      productId: dev.productId, source: 'hid', controls, handle: dev, read: () => ({ ...state }),
      close: () => { dev.removeEventListener('inputreport', onReport); dev.close?.(); },
    });
  };
  return {
    family: 'generic-hid', label: 'Other joystick or controller (WebHID)',
    async start(h) {
      hub = h;
      if (!hid) return;
      hid.addEventListener?.('disconnect', (e) => hub.remove(e.device));
      // reopen only what this app picked before (the site may also hold other demos' devices)
      const picked = new Set(JSON.parse(globalThis.localStorage?.getItem('avioweave-controls:generic-hid') || '[]'));
      for (const d of (await hid.getDevices?.()) || []) if (picked.has(`${d.vendorId}:${d.productId}`)) await open(d).catch((e) => hub.note(e.message));
    },
    async connect() {
      if (!hid) throw new Error('This browser has no WebHID (use Chrome or Edge on a computer).');
      const list = await hid.requestDevice({ filters: [...HID_FILTERS.controllers, ...HID_FILTERS.simulation] });
      const out = [];
      for (const d of list) {
        const rec = await open(d);
        if (rec) {
          out.push(rec);
          try {
            const key = 'avioweave-controls:generic-hid';
            const picked = new Set(JSON.parse(globalThis.localStorage?.getItem(key) || '[]'));
            picked.add(`${d.vendorId}:${d.productId}`);
            globalThis.localStorage?.setItem(key, JSON.stringify([...picked]));
          } catch {}
        }
      }
      return out;
    },
  };
}

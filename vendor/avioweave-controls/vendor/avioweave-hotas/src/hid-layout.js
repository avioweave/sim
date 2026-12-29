// hid-layout.js - read a device's input reports by following its own description.
//
// Every USB HID device carries a "report descriptor": a list that says, for each report it sends, which bits hold
// what ("16 bits of X axis, from 0 to 65535", "17 one-bit buttons starting at button 1", "7 bits of padding"). The
// browser hands it to the page as `device.collections` (WebHID). This file turns that list into a simple layout and
// uses it to decode reports, so nothing here is specific to one product. That is how the throttle can be supported
// before anyone has seen its description: when it is opened, its own description says where everything is.
//
// The format is the USB HID standard (USB-IF "Device Class Definition for HID 1.11" and "HID Usage Tables").
// Pure functions: no browser needed, tested with node.

export const DESKTOP_PAGE = 0x01;
export const BUTTON_PAGE = 0x09;
// Generic Desktop usages 0x30-0x38, in order (HID Usage Tables)
export const AXIS_NAMES = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz', 'Slider', 'Dial', 'Wheel'];
export const HAT_USAGE = 0x39;
export const HAT_DIRECTIONS = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'];
const pageOf = (u) => u >>> 16;            // WebHID usages are "extended": usage page in the top 16 bits
const idOf = (u) => u & 0xffff;
const bitsOf = (items) => (items || []).reduce((n, it) => n + (it.reportSize || 0) * (it.reportCount || 0), 0);

/** Read `size` bits starting at bit `offset` (HID packs fields least significant bit first). */
export function readBits(bytes, offset, size) {
  let v = 0;
  for (let i = 0; i < size; i++) {
    const bit = offset + i;
    if ((bytes[bit >> 3] >> (bit & 7)) & 1) v += 2 ** i;
  }
  return v;
}

/** Write `value` into `size` bits at bit `offset`. */
export function writeBits(bytes, offset, size, value) {
  for (let i = 0; i < size; i++) {
    const bit = offset + i;
    if (Math.floor(value / 2 ** i) % 2) bytes[bit >> 3] |= 1 << (bit & 7);
    else bytes[bit >> 3] &= ~(1 << (bit & 7));
  }
}

/**
 * Input report items by report id. A collection can hold other collections (the stick's Application collection
 * holds a Physical "Pointer" collection that repeats the same fields), so the same report can be listed more than
 * once. For each report id the LONGEST listing wins, so nothing is counted twice.
 */
function reportsOf(collections) {
  const best = new Map();
  const walk = (list) => {
    for (const c of list || []) {
      for (const r of c.inputReports || []) {
        const id = r.reportId || 0;
        if (!best.has(id) || bitsOf(r.items) > bitsOf(best.get(id))) best.set(id, r.items || []);
      }
      walk(c.children);
    }
  };
  walk(collections);
  return best;
}

/**
 * Turn WebHID's `collections` into reportId -> { bits, fields }. Each field:
 *   { kind: 'axis', name, offset, size, min, max }       a second Slider is 'Slider2', and so on
 *   { kind: 'hat', name, offset, size, min, max, hasNull } a second hat is 'Hat2'
 *   { kind: 'button', number, offset, size: 1 }
 *   { kind: 'padding', offset, size }                     constant bits the description says mean nothing
 *   { kind: 'other', offset, size, usage }                data the library has no name for
 * Offsets are in bits, counted from the first byte after the report id (WebHID strips the id).
 */
export function inputLayout(collections) {
  const layout = new Map();
  for (const [reportId, items] of reportsOf(collections)) {
    const fields = [], seen = {};
    let offset = 0;
    for (const it of items) {
      const size = it.reportSize || 0, count = it.reportCount || 0;
      const usageAt = (i) => {
        if (it.isRange || (!(it.usages || []).length && it.usageMinimum !== undefined)) return Math.min((it.usageMinimum || 0) + i, it.usageMaximum ?? Infinity);
        const u = it.usages || [];
        return u.length ? u[Math.min(i, u.length - 1)] : 0;
      };
      if (it.isConstant) fields.push({ kind: 'padding', offset, size: size * count });
      else {
        for (let i = 0; i < count; i++) {
          const u = usageAt(i), at = offset + i * size;
          if (pageOf(u) === BUTTON_PAGE && idOf(u) > 0) fields.push({ kind: 'button', number: idOf(u), offset: at, size });
          else if (pageOf(u) === DESKTOP_PAGE && idOf(u) >= 0x30 && idOf(u) <= 0x38) {
            const base = AXIS_NAMES[idOf(u) - 0x30];
            seen[base] = (seen[base] || 0) + 1;
            fields.push({ kind: 'axis', name: seen[base] === 1 ? base : base + seen[base], offset: at, size, min: it.logicalMinimum ?? 0, max: it.logicalMaximum ?? 2 ** size - 1 });
          } else if (pageOf(u) === DESKTOP_PAGE && idOf(u) === HAT_USAGE) {
            seen.Hat = (seen.Hat || 0) + 1;
            fields.push({ kind: 'hat', name: seen.Hat === 1 ? 'Hat' : 'Hat' + seen.Hat, offset: at, size, min: it.logicalMinimum ?? 0, max: it.logicalMaximum ?? 7, hasNull: !!it.hasNull });
          } else fields.push({ kind: 'other', offset: at, size, usage: u });
        }
      }
      offset += size * count;
    }
    layout.set(reportId, { bits: offset, fields });
  }
  return layout;
}

/** The field that holds bit `bit` of a report layout, or null when no field covers it (undescribed). */
export function fieldAt(report, bit) {
  return report?.fields.find((f) => bit >= f.offset && bit < f.offset + f.size) || null;
}

/** A field's short name: 'X', 'Hat', 'button 3', 'padding', 'unknown'. */
export function fieldName(f) {
  if (!f) return 'not described';
  if (f.kind === 'button') return `button ${f.number}`;
  if (f.kind === 'padding') return 'padding';
  if (f.kind === 'other') return `usage 0x${(f.usage >>> 0).toString(16)}`;
  return f.name;
}

/** Bits of a report (0 .. bytes*8-1) that no field describes (the raw view shows them as unknown). */
export function undescribedBits(report, bytes) {
  const out = [];
  for (let b = 0; b < bytes * 8; b++) if (!fieldAt(report, b)) out.push(b);
  return out;
}

/**
 * The direction a hat value means: inside the field's logical range the steps go clockwise from up, spread evenly
 * round the circle (1..8 -> up, up-right ... up-left; 0..7 works the same); anything outside = 'center'.
 */
export function hatDirection(field, value) {
  const { min = 0, max = 7 } = field;
  if (value == null || value < min || value > max || max <= min) return 'center';
  const steps = max - min + 1;
  return HAT_DIRECTIONS[((Math.round(((value - min) * 360) / steps / 45) % 8) + 8) % 8];
}

/** The raw value a hat field sends for a direction ('center' = a value outside its range). */
export function hatValue(field, direction) {
  const { min = 0, max = 7, size = 4 } = field;
  for (let v = min; v <= max; v++) if (direction !== 'center' && hatDirection(field, v) === direction) return v;
  return max + 1 <= 2 ** size - 1 ? max + 1 : Math.max(0, min - 1);
}

/**
 * Decode one input report. Returns { reportId, raw: { X: 51234, Hat: 3, ... }, hats: { Hat: 'right' },
 * buttons: Set of pressed button numbers, ranges: { X: [0, 65535] } } or null for a report id the description
 * doesn't list. Fields past the end of a short report are skipped.
 */
export function decodeReport(layout, reportId, bytes) {
  const r = layout.get(reportId || 0);
  if (!r) return null;
  const raw = {}, hats = {}, ranges = {}, buttons = new Set();
  for (const f of r.fields) {
    if (f.offset + f.size > bytes.length * 8) continue;
    if (f.kind === 'button') { if (readBits(bytes, f.offset, 1)) buttons.add(f.number); }
    else if (f.kind === 'axis' || f.kind === 'hat') {
      let v = readBits(bytes, f.offset, f.size);
      if (f.min < 0 && v >= 2 ** (f.size - 1)) v -= 2 ** f.size;          // a signed field
      raw[f.name] = v;
      if (f.kind === 'hat') hats[f.name] = hatDirection(f, v);
      else ranges[f.name] = [f.min, f.max];
    }
  }
  return { reportId: reportId || 0, raw, hats, ranges, buttons };
}

/** Build report bytes for a layout from { raw: { X: 1234 }, hats: { Hat: 'up' }, buttons: Set }. Mock and tests. */
export function encodeReport(layout, reportId, { raw = {}, hats = {}, buttons = new Set(), extra = [] } = {}) {
  const r = layout.get(reportId || 0);
  if (!r) throw new Error(`No input report ${reportId} in this description.`);
  const bytes = new Uint8Array(Math.ceil(r.bits / 8));
  for (const f of r.fields) {
    if (f.kind === 'button') writeBits(bytes, f.offset, 1, buttons.has(f.number) ? 1 : 0);
    else if (f.kind === 'axis') {
      let v = Math.round(Math.max(f.min, Math.min(f.max, raw[f.name] ?? Math.round((f.min + f.max) / 2))));
      if (v < 0) v += 2 ** f.size;
      writeBits(bytes, f.offset, f.size, v);
    } else if (f.kind === 'hat') writeBits(bytes, f.offset, f.size, hatValue(f, hats[f.name] || 'center'));
  }
  for (const [offset, size, value] of extra) writeBits(bytes, offset, size, value);   // e.g. undescribed bits
  return bytes;
}

/**
 * Which bits changed between two reports: [{ byte, bit, offset, to (0 or 1), field }] where field is the name of
 * whatever holds that bit ('button 3', 'X', 'padding', 'not described'). Used to show "button 5 = byte 6 bit 4".
 */
export function changedBits(report, before, after) {
  const out = [];
  if (!before) return out;
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    const x = (before[i] || 0) ^ (after[i] || 0);
    if (!x) continue;
    for (let b = 0; b < 8; b++) {
      if ((x >> b) & 1) {
        const offset = i * 8 + b;
        out.push({ byte: i, bit: b, offset, to: ((after[i] || 0) >> b) & 1, field: fieldName(fieldAt(report, offset)) });
      }
    }
  }
  return out;
}

/** Changed bits as one short line, grouped by field: "button 5: byte 6 bit 4 -> 1; X: bytes 0-1". */
export function changedText(changes) {
  const groups = new Map();
  for (const c of changes) { if (!groups.has(c.field)) groups.set(c.field, []); groups.get(c.field).push(c); }
  return [...groups].map(([field, list]) => {
    if (list.length === 1) return `${field}: byte ${list[0].byte} bit ${list[0].bit} -> ${list[0].to}`;
    const bytes = [...new Set(list.map((c) => c.byte))];
    return `${field}: ${bytes.length === 1 ? `byte ${bytes[0]}` : `bytes ${bytes[0]}-${bytes.at(-1)}`} (${list.length} bits)`;
  }).join('; ');
}

// ---------------------------------------------------------------- "What the device says", in plain words
const hex = (n, w = 4) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(w, '0');
const COLLECTION_TYPES = ['Physical', 'Application', 'Logical', 'Report', 'Named array', 'Usage switch', 'Usage modifier'];
const PLAIN_USAGE = {
  0x00010001: 'Pointer', 0x00010004: 'Joystick', 0x00010005: 'Game pad',
  0x00010030: 'X axis', 0x00010031: 'Y axis', 0x00010032: 'Z axis', 0x00010033: 'Rx axis (rotation about X)',
  0x00010034: 'Ry axis (rotation about Y)', 0x00010035: 'Rz axis (rotation about Z; twist)', 0x00010036: 'Slider',
  0x00010037: 'Dial', 0x00010038: 'Wheel', 0x00010039: 'Hat switch',
};
export function usageName(u) {
  u >>>= 0;
  if (PLAIN_USAGE[u]) return PLAIN_USAGE[u];
  if (pageOf(u) === BUTTON_PAGE) return `Button ${idOf(u)}`;
  if (pageOf(u) >= 0xff00) return `vendor-defined ${hex(u, 8)}`;
  return hex(u, 8);
}
function bitRange(offset, size) {
  const end = offset + size - 1;
  if (offset % 8 === 0 && size % 8 === 0) return size === 8 ? `byte ${offset / 8}` : `bytes ${offset / 8}-${end >> 3}`;
  if (offset >> 3 === end >> 3) return size === 1 ? `byte ${offset >> 3} bit ${offset & 7}` : `byte ${offset >> 3} bits ${offset & 7}-${end & 7}`;
  return `bits ${offset}-${end}`;
}
function usageText(it) {
  if (it.isRange || (!(it.usages || []).length && it.usageMinimum !== undefined)) return `${usageName(it.usageMinimum)} to ${usageName(it.usageMaximum)}`;
  const u = it.usages || [];
  return u.length ? u.map(usageName).join(', ') : 'no usage';
}

/**
 * The device's whole description as plain text: one line per collection, report and item, with byte and bit
 * positions and value ranges. The demo shows it under "What the device says" with a Copy button.
 */
export function describeDevice(device) {
  if (!device) return 'No device.';
  const lines = [`${device.productName || '(no product name)'}  vendor ${hex(device.vendorId)} product ${hex(device.productId)}`];
  const walk = (list, depth) => {
    for (const c of list || []) {
      const pad = '  '.repeat(depth);
      lines.push(`${pad}collection (${COLLECTION_TYPES[c.type] ?? c.type}): usage page ${hex(c.usagePage)}, usage ${hex(c.usage)} (${usageName(((c.usagePage << 16) | c.usage) >>> 0)})`);
      for (const [kind, key] of [['input (device to computer)', 'inputReports'], ['output (computer to device)', 'outputReports'], ['feature (settings, both ways)', 'featureReports']]) {
        for (const r of c[key] || []) {
          const bits = bitsOf(r.items);
          lines.push(`${pad}  ${kind} report id ${r.reportId || 0}: ${bits} bits = ${Math.ceil(bits / 8)} bytes`);
          let at = 0;
          for (const it of r.items || []) {
            const n = (it.reportSize || 0) * (it.reportCount || 0);
            const what = it.isConstant ? 'padding (constant, means nothing)' : `${usageText(it)}, values ${it.logicalMinimum ?? '?'}..${it.logicalMaximum ?? '?'}${it.hasNull ? ', outside that = nothing pressed' : ''}`;
            lines.push(`${pad}    ${bitRange(at, n || 1)}: ${it.reportCount} x ${it.reportSize} bit${it.reportSize === 1 ? '' : 's'}, ${what}`);
            at += n;
          }
        }
      }
      walk(c.children, depth + 1);
    }
  };
  walk(device.collections, 0);
  if (lines.length === 1) lines.push('The browser gave no description for this device.');
  return lines.join('\n');
}

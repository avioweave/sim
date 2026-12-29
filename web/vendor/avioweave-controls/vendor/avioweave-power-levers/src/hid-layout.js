// hid-layout.js - read a game controller's input reports by following the device's own HID report descriptor.
//
// Why: hobby-built controllers (often a small Arduino-style board running a joystick program) do not publish their
// report bytes, and two batches may differ. But every USB HID device describes its own reports, and WebHID hands
// that description to the page as `device.collections`. So instead of hard-coding byte positions we walk the
// description: "8 one-bit buttons starting at button 1", "a 10-bit X axis from 0 to 1023", and so on. That is the
// standard USB HID format (USB-IF "Device Class Definition for HID 1.11" and "HID Usage Tables"), nothing
// product-specific. Pure functions: no browser needed, tested with made-up descriptors in test/.

export const BUTTON_PAGE = 0x09;
export const DESKTOP_PAGE = 0x01;
// Generic Desktop usages 0x30-0x38, in order (HID Usage Tables, section 4)
export const AXIS_NAMES = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz', 'Slider', 'Dial', 'Wheel'];
// Generic Desktop usage 0x39 Hat switch (a point-of-view "coolie" hat). Its value is a compass direction counted
// clockwise from up; the names below are those eight directions in that order (index * 45 degrees).
export const HAT_USAGE = 0x39;
export const HAT_DIRECTIONS = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'];
const page = (u) => u >>> 16;            // WebHID usages are "extended": usage page in the top 16 bits
const id = (u) => u & 0xffff;

/** All input report items of a device, by report id, in descriptor order (collections can nest). */
function itemsByReport(collections, out = new Map()) {
  for (const c of collections || []) {
    for (const r of c.inputReports || []) {
      const list = out.get(r.reportId || 0) || [];
      list.push(...(r.items || []));
      out.set(r.reportId || 0, list);
    }
    itemsByReport(c.children, out);
  }
  return out;
}

/**
 * Turn WebHID's `collections` into a simple map: reportId -> { bits, fields: [...] }.
 * Each field: { kind: 'button', number, offset, size }
 *          or { kind: 'axis', name, offset, size, min, max }       (a second Slider is named 'Slider2', and so on)
 *          or { kind: 'buttonArray', offset, size, count, first, min } (rare "array" style buttons)
 *          or { kind: 'hat', name, offset, size, min, max, physMin, physMax, hasNull } (a second hat is 'Hat2' ...)
 * Offsets are in bits, counted from the first byte after the report id (WebHID strips the id).
 */
export function inputLayout(collections) {
  const layout = new Map();
  const seen = {};
  for (const [reportId, items] of itemsByReport(collections)) {
    const fields = [];
    let offset = 0;
    for (const it of items) {
      const size = it.reportSize || 0, count = it.reportCount || 0;
      const usageAt = (i) => {
        if (it.isRange) return Math.min((it.usageMinimum || 0) + i, it.usageMaximum ?? Infinity);
        const u = it.usages || [];
        return u.length ? u[Math.min(i, u.length - 1)] : 0;
      };
      if (!it.isConstant && it.isArray && page(it.isRange ? it.usageMinimum : usageAt(0)) === BUTTON_PAGE) {
        fields.push({ kind: 'buttonArray', offset, size, count, first: id(it.usageMinimum || usageAt(0)), min: it.logicalMinimum || 0 });
      } else if (!it.isConstant) {
        for (let i = 0; i < count; i++) {
          const u = usageAt(i), at = offset + i * size;
          if (page(u) === BUTTON_PAGE && id(u) > 0) fields.push({ kind: 'button', number: id(u), offset: at, size });
          if (page(u) === DESKTOP_PAGE && id(u) >= 0x30 && id(u) <= 0x38) {
            const base = AXIS_NAMES[id(u) - 0x30];
            seen[base] = (seen[base] || 0) + 1;
            const name = seen[base] === 1 ? base : base + seen[base];
            const max = it.logicalMaximum ?? (2 ** size - 1);
            fields.push({ kind: 'axis', name, offset: at, size, min: it.logicalMinimum ?? 0, max });
          }
          if (page(u) === DESKTOP_PAGE && id(u) === HAT_USAGE) {
            seen.Hat = (seen.Hat || 0) + 1;
            fields.push({
              kind: 'hat', name: seen.Hat === 1 ? 'Hat' : 'Hat' + seen.Hat, offset: at, size,
              min: it.logicalMinimum ?? 0, max: it.logicalMaximum ?? 7,
              physMin: it.physicalMinimum ?? 0, physMax: it.physicalMaximum ?? 0, hasNull: !!it.hasNull,
            });
          }
        }
      }
      offset += size * count;
    }
    layout.set(reportId, { bits: offset, fields });
  }
  return layout;
}

/** One-line summary of a layout, e.g. "report 1: 4 axes (X Y Z Rx), 8 buttons, 8 bytes". */
export function layoutSummary(layout) {
  const parts = [];
  for (const [reportId, r] of layout) {
    const axes = r.fields.filter((f) => f.kind === 'axis').map((f) => f.name);
    const hats = r.fields.filter((f) => f.kind === 'hat').length;
    const buttons = r.fields.filter((f) => f.kind === 'button').length + r.fields.filter((f) => f.kind === 'buttonArray').reduce((n, f) => n + f.count, 0);
    parts.push(`report ${reportId}: ${axes.length} axes${axes.length ? ` (${axes.join(' ')})` : ''}${hats ? `, ${hats} hat${hats > 1 ? 's' : ''}` : ''}, ${buttons} buttons, ${Math.ceil(r.bits / 8)} bytes`);
  }
  return parts.join('; ') || 'no input reports described';
}

/** Read `size` bits starting at bit `offset` (HID packs fields least significant bit first). */
export function readBits(bytes, offset, size) {
  let v = 0;
  for (let i = 0; i < size; i++) {
    const bit = offset + i;
    if ((bytes[bit >> 3] >> (bit & 7)) & 1) v += 2 ** i;
  }
  return v;
}

/** Write `value` into `size` bits at bit `offset` (the mock uses this to build reports). */
export function writeBits(bytes, offset, size, value) {
  for (let i = 0; i < size; i++) {
    const bit = offset + i;
    if (Math.floor(value / 2 ** i) % 2) bytes[bit >> 3] |= 1 << (bit & 7);
    else bytes[bit >> 3] &= ~(1 << (bit & 7));
  }
}

/**
 * A hat switch's raw value as a direction name ('up', 'up-right', ... 'up-left') or 'center'.
 * Follows the field's own ranges: a value outside logical min..max is the "null" state = centered (the usual
 * 4-bit hat sends 0-7 for the eight directions and 8 or 15 when let go). The angle comes from the physical range
 * when the descriptor gives one (often 0-315 degrees, or 0-270 for a four-way hat), otherwise the logical steps
 * are spread evenly around the circle. A hat that counts from 1 (1-8, 0 = centered) works the same way.
 */
export function hatDirection(field, value) {
  const { min = 0, max = 7 } = field;
  if (value === null || value === undefined || value < min || value > max || max <= min) return 'center';
  const steps = max - min + 1;
  const phys = field.physMax > field.physMin;
  const angle = phys ? field.physMin + (value - min) * (field.physMax - field.physMin) / (max - min) : (value - min) * 360 / steps;
  return HAT_DIRECTIONS[((Math.round(angle / 45) % 8) + 8) % 8];
}

/** The raw value a hat field sends for a direction (inverse of hatDirection; 'center' = the null value). */
export function hatValue(field, direction) {
  const { min = 0, max = 7, size = 4 } = field;
  const i = HAT_DIRECTIONS.indexOf(direction);
  if (i >= 0) {
    for (let v = min; v <= max; v++) if (hatDirection(field, v) === direction) return v;
  }
  // centered (or a direction this hat cannot show): a value outside the logical range
  if (max + 1 <= 2 ** size - 1) return max + 1;
  return min > 0 ? min - 1 : max + 1;
}

/**
 * Decode one input report with a layout from inputLayout().
 * Returns { buttons: Set of pressed button numbers, axes: { X: 0..1, ... }, hats: { Hat: 'up' | ... | 'center' },
 * raw: { X: integer, Hat: integer, ... }, ranges, axisOrder: ['X', 'Y', ...] (axis names in descriptor order) }
 * or null for a report id the descriptor does not mention.
 */
export function decodeInputReport(layout, reportId, bytes) {
  const r = layout.get(reportId || 0);
  if (!r) return null;
  const buttons = new Set(), axes = {}, raw = {}, ranges = {}, hats = {};
  const axisOrder = r.fields.filter((f) => f.kind === 'axis').map((f) => f.name);
  for (const f of r.fields) {
    if (f.offset + (f.size * (f.count || 1)) > bytes.length * 8) continue;     // short report: skip what is missing
    if (f.kind === 'button') { if (readBits(bytes, f.offset, f.size)) buttons.add(f.number); }
    else if (f.kind === 'hat') {
      let v = readBits(bytes, f.offset, f.size);
      if (f.min < 0 && v >= 2 ** (f.size - 1)) v -= 2 ** f.size;
      raw[f.name] = v;
      hats[f.name] = hatDirection(f, v);
    }
    else if (f.kind === 'buttonArray') {
      for (let i = 0; i < f.count; i++) {
        const v = readBits(bytes, f.offset + i * f.size, f.size);
        if (v >= f.min && v !== 0) buttons.add(f.first + (v - f.min));
      }
    } else {
      let v = readBits(bytes, f.offset, f.size);
      if (f.min < 0 && v >= 2 ** (f.size - 1)) v -= 2 ** f.size;            // signed field
      raw[f.name] = v;
      ranges[f.name] = [f.min, f.max];
      axes[f.name] = f.max > f.min ? Math.min(1, Math.max(0, (v - f.min) / (f.max - f.min))) : 0;
    }
  }
  return { buttons, axes, hats, raw, ranges, axisOrder };
}

/** Every axis name of a layout in descriptor order (lowest report id first): index i = "axis i" in a mapping. */
export function axisOrderOf(layout) {
  return [...layout.keys()].sort((a, b) => a - b).flatMap((id) => layout.get(id).fields.filter((f) => f.kind === 'axis').map((f) => f.name));
}

/** Build input report bytes for a layout (inverse of decodeInputReport; used by the mock and the tests). */
export function encodeInputReport(layout, reportId, { buttons = new Set(), axes = {}, hats = {} } = {}) {
  const r = layout.get(reportId || 0);
  if (!r) throw new Error(`No input report ${reportId} in this descriptor.`);
  const bytes = new Uint8Array(Math.ceil(r.bits / 8));
  for (const f of r.fields) {
    if (f.kind === 'button') writeBits(bytes, f.offset, f.size, buttons.has(f.number) ? 1 : 0);
    else if (f.kind === 'axis') {
      let v = Math.round(f.min + (axes[f.name] ?? 0) * (f.max - f.min));
      if (v < 0) v += 2 ** f.size;
      writeBits(bytes, f.offset, f.size, v);
    } else if (f.kind === 'hat') {
      let v = hatValue(f, hats[f.name] || 'center');
      if (v < 0) v += 2 ** f.size;
      writeBits(bytes, f.offset, f.size, v);
    }
  }
  return bytes;
}

export const hex = (n, w = 4) => '0x' + ((n ?? 0) >>> 0).toString(16).padStart(w, '0');
export const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');

/**
 * The device's whole HID description as text, one line per item (the same format as the AvioWeave switch panel's
 * lab): vendor/product, every collection, every report with its byte size, and per item the bit range, whether it is
 * PADDING or data, and its usages. Paste this back when reporting a new device.
 */
export function describeDevice(dev) {
  if (!dev) return 'No device. Connect one first.';
  const lines = [`${dev.productName || 'device'}  vendor ${hex(dev.vendorId)} product ${hex(dev.productId)}`];
  const walk = (cols, depth) => {
    for (const c of cols || []) {
      const pad = '  '.repeat(depth);
      lines.push(`${pad}collection: usage page ${hex(c.usagePage)}, usage ${hex(c.usage)}`);
      for (const [kind, list] of [['in (device -> computer)', c.inputReports], ['out (computer -> device)', c.outputReports], ['feature (both ways)', c.featureReports]]) {
        for (const r of list || []) {
          const bits = (r.items || []).reduce((n, it) => n + (it.reportSize || 0) * (it.reportCount || 0), 0);
          lines.push(`${pad}  ${kind}: report id ${r.reportId || 0}, ${bits / 8} bytes`);
          let bit = 0;
          for (const it of r.items || []) {
            const n = (it.reportSize || 0) * (it.reportCount || 0);
            const use = it.isRange || (it.usageMinimum !== undefined && it.usages?.length === 0)
              ? `usages ${hex(it.usageMinimum, 8)}-${hex(it.usageMaximum, 8)}`
              : it.usages?.length ? `usages ${it.usages.slice(0, 8).map((u) => hex(u, 8)).join(' ')}${it.usages.length > 8 ? ' ...' : ''}` : 'no usage';
            const range = it.isConstant ? '' : `, logical ${it.logicalMinimum ?? '?'}..${it.logicalMaximum ?? '?'}`;
            const phys = !it.isConstant && (it.physicalMinimum || it.physicalMaximum) ? `, physical ${it.physicalMinimum ?? 0}..${it.physicalMaximum ?? 0}` : '';
            lines.push(`${pad}    bits ${bit}-${bit + n - 1}: ${it.reportCount}x${it.reportSize} bits, ${it.isConstant ? 'PADDING (constant)' : 'data'}, ${use}${range}${phys}${it.hasNull ? ', null state' : ''}${it.isRelative ? ', relative' : ''}`);
            bit += n;
          }
        }
      }
      walk(c.children, depth + 1);
    }
  };
  walk(dev.collections, 0);
  if (lines.length === 1) lines.push('The browser gave no description for this device.');
  return lines.join('\n');
}

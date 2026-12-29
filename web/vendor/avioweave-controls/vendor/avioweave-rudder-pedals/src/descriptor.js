// descriptor.js - who the pedals are (USB ids) and how they describe their report, plus a plain-text printout of
// any WebHID device's description in the same format as the AvioWeave USB tester (used in the log and Copy report).
//
// A HID device tells the computer, in its "report descriptor", what each bit of its reports means. Browsers hand
// that over as `device.collections` (WebHID). The real pedals' description, read from a real unit (model J-U0005)
// on macOS + Chrome:
//
//   Saitek Pro Flight Rudder Pedals  vendor 0x06a3 product 0x0763
//   collection (Application): Generic Desktop / Joystick [page 0x0001, usage 0x0004]
//     input report id 0: 24 bits = 3 bytes
//       bits 0-13: 2x7 bits, X (0x00010030), Y (0x00010031), logical 0..127
//       bits 14-22: 1x9 bits, Rz (0x00010035), logical 0..511
//       byte 2 bit 7: padding
//     (a nested Physical / Pointer collection repeats the same fields)
//
// No buttons, no output report, no feature report: the pedals only talk, they never listen.

import { FIELDS, REPORT_BYTES } from './report.js';

/** USB vendor id (0x06a3, registered to Saitek) and product id (0x0763) the pedals report. */
export const PEDALS_VENDOR_ID = 0x06a3;
export const PEDALS_PRODUCT_ID = 0x0763;
/** WebHID chooser filter: only these pedals are listed. */
export const PEDALS_FILTERS = [{ vendorId: PEDALS_VENDOR_ID, productId: PEDALS_PRODUCT_ID }];
/** With the opt-in otherPedals mode, the chooser also lists any joystick (Generic Desktop / Joystick). */
export const OTHER_PEDALS_FILTERS = [{ usagePage: 0x01, usage: 0x04 }];
/** The name the real unit reports. */
export const PEDALS_PRODUCT_NAME = 'Saitek Pro Flight Rudder Pedals';

const usage = (page, id) => ((page << 16) | id) >>> 0;
const reportItems = () => [
  { usages: [FIELDS[0].usageId, FIELDS[1].usageId], reportSize: 7, reportCount: 2, logicalMinimum: 0, logicalMaximum: 127, isConstant: false },
  { usages: [FIELDS[2].usageId], reportSize: 9, reportCount: 1, logicalMinimum: 0, logicalMaximum: 511, isConstant: false },
  { usages: [], reportSize: 1, reportCount: 1, isConstant: true },
];

/**
 * The real description as WebHID objects (HIDCollectionInfo). The mock pedals hand this to the library, so pretend
 * and real pedals are described the same way. type 1 = Application collection, 0 = Physical.
 */
export const PEDALS_COLLECTIONS = [{
  usagePage: 0x01, usage: 0x04, type: 1,
  inputReports: [{ reportId: 0, items: reportItems() }], outputReports: [], featureReports: [],
  children: [{
    usagePage: 0x01, usage: 0x01, type: 0,
    inputReports: [{ reportId: 0, items: reportItems() }], outputReports: [], featureReports: [], children: [],
  }],
}];

const hex = (n, w) => '0x' + (n >>> 0).toString(16).padStart(w, '0');
const PAGE_NAMES = { 0x01: 'Generic Desktop', 0x09: 'Button' };
const DESKTOP_NAMES = { 0x01: 'Pointer', 0x02: 'Mouse', 0x04: 'Joystick', 0x05: 'Game Pad', 0x08: 'Multi-axis Controller', 0x30: 'X', 0x31: 'Y', 0x32: 'Z', 0x33: 'Rx', 0x34: 'Ry', 0x35: 'Rz', 0x36: 'Slider', 0x37: 'Dial', 0x38: 'Wheel', 0x39: 'Hat switch' };
const COLLECTION_TYPES = { 0: 'Physical', 1: 'Application', 2: 'Logical', 3: 'Report' };
const usageName = (u) => {
  const page = u >>> 16, id = u & 0xffff;
  if (page === 0x01) return DESKTOP_NAMES[id] || `Generic Desktop ${hex(id, 2)}`;
  if (page === 0x09) return `Button ${id}`;
  return `usage ${hex(u, 8)}`;
};
const bitText = (from, size) => {
  const to = from + size - 1;
  if (size === 1) return `byte ${from >> 3} bit ${from & 7}`;
  return `bits ${from}-${to}`;
};

function describeReports(lines, kind, reports, indent) {
  for (const r of reports || []) {
    const items = r.items || [];
    const bits = items.reduce((s, it) => s + (it.reportSize || 0) * (it.reportCount || 0), 0);
    lines.push(`${indent}${kind} report id ${r.reportId}: ${bits} bits = ${Math.ceil(bits / 8)} bytes`);
    let at = 0;
    for (const it of items) {
      const size = (it.reportSize || 0) * (it.reportCount || 0);
      if (!size) continue;
      if (it.isConstant) lines.push(`${indent}  ${bitText(at, size)}: padding`);
      else {
        const names = it.isRange ? [`${usageName(it.usageMinimum)} to ${usageName(it.usageMaximum)}`] : (it.usages || []).map((u) => `${usageName(u)} (${hex(u, 8)})`);
        lines.push(`${indent}  ${bitText(at, size)}: ${it.reportCount}x${it.reportSize} bits, ${names.join(', ')}, logical ${it.logicalMinimum}..${it.logicalMaximum}`);
      }
      at += size;
    }
  }
}

function describeCollection(lines, c, indent) {
  const page = PAGE_NAMES[c.usagePage] || `page ${hex(c.usagePage, 4)}`;
  const name = c.usagePage === 0x01 ? (DESKTOP_NAMES[c.usage] || hex(c.usage, 4)) : hex(c.usage, 4);
  lines.push(`${indent}collection (${COLLECTION_TYPES[c.type] ?? c.type}): ${page} / ${name} [page ${hex(c.usagePage, 4)}, usage ${hex(c.usage, 4)}]`);
  describeReports(lines, 'input', c.inputReports, indent + '  ');
  describeReports(lines, 'output', c.outputReports, indent + '  ');
  describeReports(lines, 'feature', c.featureReports, indent + '  ');
  for (const k of c.children || []) describeCollection(lines, k, indent + '  ');
}

/** A WebHID device (or anything with productName, vendorId, productId, collections) -> the description as text. */
export function describeDevice(device) {
  const lines = [`${device?.productName || '(no name)'}  vendor ${hex(device?.vendorId ?? 0, 4)} product ${hex(device?.productId ?? 0, 4)}`];
  for (const c of device?.collections || []) describeCollection(lines, c, '');
  return lines.join('\n');
}

/**
 * Does a device's description match the layout this library reads (input report id 0: 7-bit X, 7-bit Y, 9-bit Rz,
 * 1 padding bit)? Returns a list of plain-words problems (empty = matches). The library still reads the report
 * when there are problems, but logs them, so a different hardware revision is noticed instead of misread silently.
 */
export function layoutProblems(collections) {
  const top = (collections || [])[0];
  if (!top) return ['The device gave no description (no collections).'];
  const problems = [];
  if (top.usagePage !== 0x01 || top.usage !== 0x04) problems.push(`The first collection is not a Generic Desktop joystick (page ${hex(top.usagePage, 4)}, usage ${hex(top.usage, 4)}).`);
  const report = (top.inputReports || []).find((r) => r.reportId === 0);
  if (!report) return [...problems, 'There is no input report id 0.'];
  const fields = [];
  for (const it of report.items || []) {
    if (it.isConstant) continue;
    (it.usages || []).forEach((u) => fields.push({ u, size: it.reportSize, max: it.logicalMaximum }));
  }
  const want = FIELDS.map((f) => ({ u: f.usageId, size: f.size, max: f.max }));
  const same = fields.length === want.length && fields.every((f, i) => f.u === want[i].u && f.size === want[i].size && f.max === want[i].max);
  if (!same) problems.push(`The input report fields differ from the expected X 7 bits, Y 7 bits, Rz 9 bits (got ${fields.map((f) => `${usageName(f.u)} ${f.size} bits`).join(', ') || 'none'}).`);
  const bits = (report.items || []).reduce((s, it) => s + (it.reportSize || 0) * (it.reportCount || 0), 0);
  if (bits !== REPORT_BYTES * 8) problems.push(`The input report is ${bits} bits, not ${REPORT_BYTES * 8}.`);
  return problems;
}

/** Is this a device or Gamepad id these pedals use? Matches 06a3:0763 or Chrome's "(Vendor: 06a3 Product: 0763)". */
export function isPedals(deviceOrId) {
  if (typeof deviceOrId === 'string') return /06a3/i.test(deviceOrId) && /0763/i.test(deviceOrId);
  return deviceOrId?.vendorId === PEDALS_VENDOR_ID && deviceOrId?.productId === PEDALS_PRODUCT_ID;
}

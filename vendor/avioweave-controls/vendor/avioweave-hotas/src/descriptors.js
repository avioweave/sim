// descriptors.js - the descriptions (WebHID `collections`) of both parts, as JavaScript objects, and a check that a
// real stick's description matches the layout this library expects.
//   stickCollections()          FACT: what Chrome showed for a real stick (rebuilt from the facts in protocol.js)
//   throttleSettingsCollections() FACT: the throttle's vendor-defined interface (no controls; never opened)
//   throttleCollections()         FACT: the throttle's joystick interface (its controls)
// The mock devices (mock.js) carry these, so the demo and the tests go through the same parsing as real devices.
import { STICK_FIELDS, STICK_BUTTON_COUNT, STICK_REPORT_BYTES, THROTTLE_AXIS_INFO, THROTTLE_BUTTON_COUNT, THROTTLE_REPORT_BYTES, DESKTOP_PAGE, JOYSTICK_USAGE, VENDOR_PAGE } from './protocol.js';
import { inputLayout } from './hid-layout.js';

const usage = (page, id) => ((page << 16) | id) >>> 0;
const axisItem = (f) => ({ usages: [usage(1, f.usage)], reportSize: f.size, reportCount: 1, logicalMinimum: f.min, logicalMaximum: f.max });
const F = Object.fromEntries(STICK_FIELDS.map((f) => [f.name, f]));

/** Does this description have a Generic Desktop / Joystick collection at the top (the controls interface)? */
export function hasJoystickCollection(collections) {
  return (collections || []).some((c) => c.usagePage === DESKTOP_PAGE && c.usage === JOYSTICK_USAGE);
}
/** Is every top-level collection vendor-defined (page 0xFF00 and up), like the throttle's settings interface? */
export function isVendorDefinedOnly(collections) {
  const top = collections || [];
  return top.length > 0 && top.every((c) => c.usagePage >= VENDOR_PAGE);
}

/** FACT: the stick's description, as Chrome lists it (an Application collection with a Physical one inside). */
export function stickCollections() {
  const items = [
    { usages: [usage(1, 0x30), usage(1, 0x31)], reportSize: 16, reportCount: 2, logicalMinimum: 0, logicalMaximum: 65535 },
    axisItem(F.Rz),
    { usages: [usage(1, 0x39)], reportSize: 4, reportCount: 1, logicalMinimum: 1, logicalMaximum: 8, hasNull: true },
    { isRange: true, usages: [], usageMinimum: usage(9, 1), usageMaximum: usage(9, STICK_BUTTON_COUNT), reportSize: 1, reportCount: STICK_BUTTON_COUNT, logicalMinimum: 0, logicalMaximum: 1 },
    { isConstant: true, usages: [], reportSize: 7, reportCount: 1 },
    axisItem(F.Rx),
    axisItem(F.Ry),
  ];
  const report = () => [{ reportId: 0, items: items.map((it) => ({ ...it })) }];
  return [{
    type: 1, usagePage: DESKTOP_PAGE, usage: JOYSTICK_USAGE,               // Application: Generic Desktop / Joystick
    inputReports: report(), outputReports: [], featureReports: [],
    children: [{
      type: 0, usagePage: DESKTOP_PAGE, usage: 0x01,                        // Physical: Generic Desktop / Pointer
      inputReports: report(), outputReports: [], featureReports: [], children: [],
    }],
  }];
}

/** FACT: the throttle's vendor-defined interface: input report 255 and four feature reports, no controls. */
export function throttleSettingsCollections() {
  const vendorBytes = (n) => [{ usages: [usage(0xff00, 0x01)], reportSize: 8, reportCount: n, logicalMinimum: 0, logicalMaximum: 255 }];
  return [{
    type: 1, usagePage: VENDOR_PAGE, usage: 0x01,
    inputReports: [{ reportId: 255, items: vendorBytes(63) }],
    outputReports: [],
    featureReports: [1, 9, 11].map((id) => ({ reportId: id, items: vendorBytes(63) })).concat([{ reportId: 8, items: vendorBytes(16) }]),
    children: [],
  }];
}

/**
 * FACT: the throttle's joystick interface, as Chrome lists it for a real throttle. Input report id 0, 13 bytes:
 * bits 0-9 X (left lever), bits 10-19 Y (right lever), bits 20-55 buttons 1-36, then bytes 7-12 six 8-bit axes in
 * THIS order: Z (dial F), Rx (thumb push/pull), Rz (dial G), Ry (thumb up/down), Slider (RTY4), Dial (RTY3). No hat,
 * no padding. The Physical "Pointer" collection inside repeats the same fields.
 */
export function throttleCollections() {
  const items = [
    { usages: [usage(1, 0x30), usage(1, 0x31)], reportSize: 10, reportCount: 2, logicalMinimum: 0, logicalMaximum: 1023 },
    { isRange: true, usages: [], usageMinimum: usage(9, 1), usageMaximum: usage(9, THROTTLE_BUTTON_COUNT), reportSize: 1, reportCount: THROTTLE_BUTTON_COUNT, logicalMinimum: 0, logicalMaximum: 1 },
    { usages: [usage(1, 0x32), usage(1, 0x33), usage(1, 0x35), usage(1, 0x34), usage(1, 0x36), usage(1, 0x37)], reportSize: 8, reportCount: 6, logicalMinimum: 0, logicalMaximum: 255 },
  ];
  const report = () => [{ reportId: 0, items: items.map((it) => ({ ...it })) }];
  return [{
    type: 1, usagePage: DESKTOP_PAGE, usage: JOYSTICK_USAGE,
    inputReports: report(), outputReports: [], featureReports: [],
    children: [{ type: 0, usagePage: DESKTOP_PAGE, usage: 0x01, inputReports: report(), outputReports: [], featureReports: [], children: [] }],
  }];
}

/**
 * Does a throttle's description match the known layout (the 8 axes by usage name with their ranges, 36 buttons,
 * 13 bytes)? The library decodes by the description either way. Returns { ok, message, problems }.
 */
export function checkThrottleLayout(collections) {
  const layout = inputLayout(collections);
  let best = null;
  for (const r of layout.values()) if (!best || r.fields.length > best.fields.length) best = r;
  if (!best) return { ok: false, problems: ['no input report'], message: 'the description lists no input report' };
  const problems = [];
  for (const [name, info] of Object.entries(THROTTLE_AXIS_INFO)) {
    const f = best.fields.find((x) => x.kind === 'axis' && x.name === name);
    if (!f) problems.push(`no ${name} (${info.label})`);
    else if (f.min !== 0 || f.max !== info.max) problems.push(`${name} range ${f.min}..${f.max}, expected 0..${info.max}`);
  }
  const buttons = best.fields.filter((f) => f.kind === 'button').length;
  if (buttons < THROTTLE_BUTTON_COUNT) problems.push(`${buttons} buttons, expected ${THROTTLE_BUTTON_COUNT}`);
  if (best.bits !== THROTTLE_REPORT_BYTES * 8) problems.push(`report is ${best.bits} bits, expected ${THROTTLE_REPORT_BYTES * 8}`);
  const writes = (collections || []).flatMap((c) => [...(c.outputReports || []), ...(c.featureReports || [])]);
  if (writes.length) problems.push(`lists ${writes.length} output/feature report(s); the library never uses them`);
  return { ok: problems.length === 0, problems, message: problems.length ? `differs from the known throttle layout: ${problems.join('; ')}` : 'matches the known throttle layout: 13 bytes, X Y levers, 36 buttons, Z Rx Rz Ry Slider Dial; no output or feature report' };
}

/**
 * Does a stick's description match the layout in protocol.js? Returns { ok, message, problems: [] } in plain words.
 * The library still decodes by the description either way; this only says whether it is the layout we know.
 */
export function checkStickLayout(collections) {
  const layout = inputLayout(collections);
  const r = layout.get(0);
  if (!r) return { ok: false, problems: ['no input report id 0'], message: 'the description has no input report id 0, so this is not the stick layout we know' };
  const problems = [];
  if (r.bits !== STICK_REPORT_BYTES * 8) problems.push(`report id 0 is ${r.bits} bits, expected ${STICK_REPORT_BYTES * 8}`);
  for (const want of STICK_FIELDS) {
    const f = r.fields.find((x) => x.name === want.name);
    if (!f) problems.push(`no ${want.name}`);
    else if (f.offset !== want.offset || f.size !== want.size) problems.push(`${want.name} at bits ${f.offset}+${f.size}, expected ${want.offset}+${want.size}`);
    else if (f.min !== want.min || f.max !== want.max) problems.push(`${want.name} range ${f.min}..${f.max}, expected ${want.min}..${want.max}`);
  }
  const buttons = r.fields.filter((f) => f.kind === 'button');
  if (buttons.length !== STICK_BUTTON_COUNT) problems.push(`${buttons.length} buttons, expected ${STICK_BUTTON_COUNT}`);
  const writes = (collections || []).flatMap((c) => [...(c.outputReports || []), ...(c.featureReports || [])]);
  if (writes.length) problems.push(`lists ${writes.length} output/feature report(s); the library never uses them`);
  const ok = problems.length === 0 || (problems.length === 1 && writes.length > 0);
  return { ok, problems, message: problems.length ? `differs from the known stick layout: ${problems.join('; ')}` : 'matches the known stick layout: 11 bytes, X Y Rz hat, 17 buttons, Rx Ry; no output or feature report' };
}

/** A one-line summary of what a description holds: "report 0: 5 axes (X Y Z Rx Ry), 1 hat, 16 buttons, 7 bytes". */
export function layoutSummary(collections) {
  const parts = [];
  for (const [id, r] of inputLayout(collections)) {
    const axes = r.fields.filter((f) => f.kind === 'axis').map((f) => f.name);
    const hats = r.fields.filter((f) => f.kind === 'hat').length;
    const buttons = r.fields.filter((f) => f.kind === 'button').length;
    parts.push(`report ${id}: ${axes.length} axes${axes.length ? ` (${axes.join(' ')})` : ''}, ${hats} hat${hats === 1 ? '' : 's'}, ${buttons} buttons, ${Math.ceil(r.bits / 8)} bytes`);
  }
  return parts.join('; ') || 'no input reports described';
}

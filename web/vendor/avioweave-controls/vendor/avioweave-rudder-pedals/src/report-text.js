// report-text.js - the "Copy report" text: everything someone needs to see what the pedals told the browser,
// as plain text to paste into an issue or a message. Never includes a serial number (WebHID doesn't expose one).

import { FIELDS, rawText } from './report.js';

const pct = (v) => `${Math.round(v * 100)}%`;
const signed = (v) => (v > 0 ? '+' : '') + v.toFixed(3);
const hex4 = (n) => (n == null ? '?' : '0x' + n.toString(16).padStart(4, '0'));
const time = (t) => {
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? String(t) : d.toISOString().slice(11, 23);
};

/** Text report for one PedalDevice. o = { userAgent, now (Date), title, note } */
export function buildReportText(dev, o = {}) {
  const ua = o.userAgent ?? globalThis.navigator?.userAgent ?? 'unknown';
  const now = o.now instanceof Date ? o.now : new Date();
  const info = dev.info, cal = dev.calibration, axes = dev.axes;
  const usage = (key) => FIELDS.find((f) => f.key === key).usage;
  const lines = [
    `${dev.library} report`,
    `Time: ${now.toISOString()}`,
    `Browser: ${ua}`,
    `Path: ${info.source === 'hid' ? 'WebHID' : 'Gamepad API (no description; axis numbers not confirmed)'}`,
    `Device: "${info.productName}" vendor ${hex4(info.vendorId)} product ${hex4(info.productId)}`,
  ];
  if (o.note) lines.push(`Note: ${o.note}`);
  lines.push('', 'Description (from the device):');
  lines.push(...(dev.descriptorText ? dev.descriptorText.split('\n').map((l) => '  ' + l) : ['  (none: the Gamepad API path has no description)']));
  lines.push('', `Axis map: rudder = ${usage(axes.rudder)}, left brake = ${usage(axes.leftBrake)}, right brake = ${usage(axes.rightBrake)}`);
  lines.push('Calibration (raw numbers):');
  lines.push(`  rudder: min ${cal.rudder.min}, center ${cal.rudder.center}, max ${cal.rudder.max}, deadzone ${pct(cal.rudder.deadzone)}, invert ${cal.rudder.invert ? 'yes' : 'no'}`);
  for (const c of ['leftBrake', 'rightBrake']) {
    lines.push(`  ${c === 'leftBrake' ? 'left brake' : 'right brake'}: min ${cal[c].min}, max ${cal[c].max}, deadzone ${pct(cal[c].deadzone)}, invert ${cal[c].invert ? 'yes' : 'no'}`);
  }
  const v = dev.values;
  lines.push('', `Now: rudder ${signed(v.rudder)}, left brake ${pct(v.leftBrake)}, right brake ${pct(v.rightBrake)}; raw ${dev.raw ? rawText(dev.raw) : 'none yet'}`);
  lines.push(`Seen since connecting (smallest..largest raw): ${FIELDS.map((f) => `${f.usage} ${dev.seen[f.key].min ?? '?'}..${dev.seen[f.key].max ?? '?'} (of 0..${f.max})`).join(', ')}`);
  lines.push(`Reports: ${dev.stats.reports} received, ${dev.stats.changed} with a change`);
  lines.push('', `Last ${dev.lastReports.length} reports (newest first, UTC time, bytes, raw):`);
  if (!dev.lastReports.length) lines.push('  (none yet: move a pedal)');
  for (const r of dev.lastReports) lines.push(`  ${time(r.time)}  ${r.bytes ?? '(gamepad)'}  ${rawText(r.raw)}`);
  if (dev.logLines.length) {
    lines.push('', 'Log:');
    for (const l of dev.logLines.slice(-10)) lines.push('  ' + l);
  }
  return lines.join('\n') + '\n';
}

// report-text.js - the "Copy report" text: everything someone needs to see what the stick and throttle told the
// browser, as plain text to paste into a message. Never includes a serial number (WebHID doesn't expose one).
import { hex4 } from './protocol.js';

const signed = (v) => `${v >= 0 ? '+' : ''}${(v ?? 0).toFixed(3)}`;
const time = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? String(t) : d.toISOString().slice(11, 23); };

/** The text for one HotasPart. */
export function partReportText(p, { pretend = false } = {}) {
  const s = p.state, lines = [];
  lines.push(`== ${pretend ? `pretend ${p.part} (no real ${p.part} connected)` : p.id} (${p.source === 'hid' ? 'WebHID' : 'Gamepad API'})`);
  if (p.hidDevice) {
    lines.push(`Ids: vendor ${hex4(p.hidDevice.vendorId)} product ${hex4(p.hidDevice.productId)}, name "${p.hidDevice.productName || ''}"`);
    lines.push(`Layout: ${p.layoutCheck?.message || p.layoutNote}`);
    lines.push('What the device says:', ...(p.descriptorText || '(none)').split('\n').map((l) => '  ' + l));
  } else lines.push(`Gamepad id: ${p.gamepadId || '?'}; layout: ${p.layoutNote}`);
  if (p.part === 'throttle') {
    const c = s.controls;
    lines.push(`Levers: left ${s.levers.left.markText}, ${s.levers.left.powerText}; right ${s.levers.right.markText}, ${s.levers.right.powerText}; engine power ${Math.round((s.named.power ?? 0) * 100)}%${p.linkLevers ? ' (levers linked)' : ''}`);
    lines.push(`Dials: ${Object.values(s.dials || {}).map((d) => `${d.text}${d.pressed ? ', pressed' : ''} (raw ${d.raw ?? '?'}, rest ${d.rest}, ${d.springs ? 'springs to center' : 'stays where left'})`).join('; ')}`);
    lines.push(`Controls: mode ${c.mode ?? '?'}, SLD ${c.slide}, H3 ${c.hats.H3}, H4 ${c.hats.H4}, K1 ${c.rocker ?? '-'}, knob ${c.knob ?? '-'}, thumb pressed ${c.thumbPressed ? 'yes' : 'no'}, toggles ${Object.entries(c.toggles).map(([k, v]) => `${k} ${v ?? '-'}`).join(' ')}`);
  }
  if (p.unknownBits?.length) lines.push(`Bits the description doesn't explain: ${p.unknownBits.join(', ')}`);
  lines.push(`Axes now (raw -> value): ${p.axisFields.map((f) => `${f.name} ${s.raw[f.name] ?? '?'} -> ${signed(s.values[f.name])}`).join(', ') || 'none'}`);
  lines.push(`Named: ${Object.entries(p.axisMap).map(([k, a]) => `${k} = ${a}`).join(', ')}`);
  lines.push(`Hats: ${Object.entries(s.hats).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
  lines.push(`Buttons held: ${[...s.buttons].sort((a, b) => a - b).join(' ') || 'none'}`);
  const labels = Object.entries(p.labels);
  if (p.part === 'stick') lines.push('Stick buttons: 1-6 (4 = thumb stick press, 6 = pinky switch) and hats H1 (witch hat) / H2 confirmed; H1 / H2 direction order not confirmed; 15-17 seen but not placed (label them yourself)');
  lines.push(`Your button labels: ${labels.length ? labels.map(([n, t]) => `${n} = ${t}`).join(', ') : 'none yet'}`);
  lines.push(`Calibration: ${p.axisFields.map((f) => { const c = p.calibration[f.name]; return `${f.name} ${c.min}..${c.center}..${c.max}${c.invert ? ' flipped' : ''} dz ${c.deadzone}`; }).join('; ')}`);
  lines.push(`Movement threshold: ${p.significantPercent}% of each axis's range; smoothing: ${Object.entries(p.smoothing).map(([k, v]) => `${k} ${v} s`).join(', ') || 'none'}`);
  lines.push(`Reports: ${p.stats.reports} received, ${p.stats.changed} different, ${p.stats.significant} with a real change (a button, a hat, or an axis moving past the threshold)`);
  if (p.history.length) {
    lines.push('Last reports (oldest first; hex bytes after the report id; what changed):');
    for (const h of p.history) lines.push(`  ${time(h.at)}  id ${h.reportId}  ${h.hex}${h.repeats ? `  (+${h.repeats} identical)` : ''}${h.changed ? `  [${h.changed}]` : ''}`);
  }
  return lines.join('\n');
}

/** The whole report: header, each part, then the log. o = { library, userAgent, support, parts: [{ part, pretend }], log } */
export function buildReportText(o) {
  const sup = o.support || {};
  const lines = [`${o.library} report`, `Time: ${(o.now || new Date()).toISOString()}`, `Browser: ${o.userAgent ?? globalThis.navigator?.userAgent ?? 'unknown'}`,
    `WebHID: ${sup.hid ? 'yes' : 'no'}, Gamepad API: ${sup.gamepad ? 'yes' : 'no'}, secure context: ${sup.secure ? 'yes' : 'no'}`];
  if (o.page) lines.push(`Page: ${o.page}`);
  for (const { part, pretend } of o.parts || []) lines.push('', partReportText(part, { pretend }));
  lines.push('', '== Log (oldest first; seconds since the page opened)', ...((o.log || []).length ? o.log : ['(empty)']));
  return lines.join('\n') + '\n';
}

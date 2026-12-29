// The steamboat's gauge board along the bottom of the screen (first pass): engine telegraph, steam pressure, boiler
// water glass, wood aboard, speed (over the ground and through the water, plus the current) and a compass with the
// current's set. Drawn on a 2D canvas in a period look: brass bezels, cream dials, serif figures. No DOM besides the
// canvas main.js hands in; state comes from Steamboat.gaugeState().
import { WORKING_PSI, SAFETY_PSI, MAX_PSI, CORDS } from './steamboat-boiler.js';

const TAU = Math.PI * 2;
const SERIF = 'Georgia, "Times New Roman", serif';
const TEL = ['FULL', 'HALF', 'SLOW', 'STOP', 'SLOW', 'HALF', 'FULL'];

function bezel(g, x, y, r) {
  const b = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.2, x, y, r * 1.05);
  b.addColorStop(0, '#f2d27c'); b.addColorStop(0.6, '#b8913a'); b.addColorStop(1, '#5e4214');
  g.fillStyle = b; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  const f = g.createRadialGradient(x, y - r * 0.2, r * 0.1, x, y, r * 0.88);
  f.addColorStop(0, '#f6efdc'); f.addColorStop(1, '#ddcfae');
  g.fillStyle = f; g.beginPath(); g.arc(x, y, r * 0.86, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(60,40,10,0.6)'; g.lineWidth = Math.max(1, r * 0.02); g.stroke();
}
function label(g, x, y, s, px, color = '#2a1d0c', weight = '') {
  g.fillStyle = color; g.font = `${weight} ${Math.max(7, px)}px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(s, x, y);
}
function needle(g, x, y, r, a, color = '#1a1208', w = 0.05, tail = 0.18) {
  g.save(); g.translate(x, y); g.rotate(a);
  g.fillStyle = color; g.beginPath();
  g.moveTo(-r * w, r * tail); g.lineTo(0, -r); g.lineTo(r * w, r * tail); g.closePath(); g.fill();
  g.restore();
  g.fillStyle = '#7a5a1c'; g.beginPath(); g.arc(x, y, r * 0.08, 0, TAU); g.fill();
}
// a dial over sweep [a0, a1] (rad from 12 o'clock, clockwise) for values v0..v1, ticks every `step`, labels every `lab`
function scale(g, x, y, r, a0, a1, v0, v1, step, lab, arcs = []) {
  const ang = (v) => a0 + (a1 - a0) * (v - v0) / (v1 - v0);
  for (const [from, to, col] of arcs) {
    g.strokeStyle = col; g.lineWidth = r * 0.09; g.beginPath();
    g.arc(x, y, r * 0.7, ang(from) - Math.PI / 2, ang(to) - Math.PI / 2); g.stroke();
  }
  g.strokeStyle = '#2a1d0c';
  for (let v = v0; v <= v1 + 1e-9; v += step) {
    const a = ang(v), major = Math.abs(v / lab - Math.round(v / lab)) < 1e-6;
    const r0 = r * (major ? 0.62 : 0.68);
    g.lineWidth = major ? r * 0.03 : r * 0.015;
    g.beginPath(); g.moveTo(x + Math.sin(a) * r0, y - Math.cos(a) * r0); g.lineTo(x + Math.sin(a) * r * 0.76, y - Math.cos(a) * r * 0.76); g.stroke();
    if (major) label(g, x + Math.sin(a) * r * 0.48, y - Math.cos(a) * r * 0.48, String(Math.round(v)), r * 0.15);
  }
  return ang;
}

function telegraph(g, x, y, r, s) {
  bezel(g, x, y, r);
  // seven sectors over the top half: astern on the left, ahead on the right, like the face of an engine-room telegraph
  const a0 = -Math.PI * 0.62, a1 = Math.PI * 0.62, n = TEL.length;
  const sec = (a1 - a0) / n;
  for (let i = 0; i < n; i++) {
    const a = a0 + sec * i;
    g.fillStyle = i === 3 ? '#efe6cf' : i < 3 ? 'rgba(150,40,30,0.18)' : 'rgba(30,80,40,0.16)';
    g.beginPath(); g.moveTo(x, y); g.arc(x, y, r * 0.84, a - Math.PI / 2, a + sec - Math.PI / 2); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(42,29,12,0.5)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(a) * r * 0.84, y - Math.cos(a) * r * 0.84); g.stroke();
    const m = a + sec / 2;
    g.save(); g.translate(x + Math.sin(m) * r * 0.66, y - Math.cos(m) * r * 0.66); g.rotate(m);
    label(g, 0, 0, TEL[i], r * 0.105, i === s.order ? '#000' : '#4a3a22', i === s.order ? 'bold' : '');
    g.restore();
  }
  label(g, x - r * 0.42, y + r * 0.2, 'ASTERN', r * 0.11, '#7a2418');
  label(g, x + r * 0.42, y + r * 0.2, 'AHEAD', r * 0.11, '#1e5028');
  label(g, x, y + r * 0.5, 'TELEGRAPH', r * 0.12);
  const at = (i) => a0 + sec * (i + 0.5);
  needle(g, x, y, r * 0.8, at(s.answered), '#9a2a1a', 0.035, 0.1);          // engine room's answer (red)
  needle(g, x, y, r * 0.86, at(s.order), '#1a1208', 0.06, 0.2);              // the pilot's lever
  if (s.order !== s.answered) label(g, x, y + r * 0.7, 'RINGING', r * 0.11, '#9a2a1a', 'bold');
}

function pressure(g, x, y, r, s) {
  bezel(g, x, y, r);
  const a0 = -Math.PI * 0.7, a1 = Math.PI * 0.7;
  const ang = scale(g, x, y, r, a0, a1, 0, MAX_PSI, 10, 50, [[130, 160, 'rgba(40,120,50,0.55)'], [SAFETY_PSI, MAX_PSI, 'rgba(170,30,20,0.7)']]);
  label(g, x, y + r * 0.5, 'STEAM', r * 0.12, '#2a1d0c', 'bold');
  label(g, x, y + r * 0.66, s.valve ? 'BLOWING OFF' : `${Math.round(s.psi)} lb`, r * 0.11, s.valve ? '#9a2a1a' : '#2a1d0c', s.valve ? 'bold' : '');
  needle(g, x, y, r * 0.74, ang(s.psi));
}

function waterGlass(g, x, y, r, s) {
  bezel(g, x, y, r);
  const w = r * 0.28, h = r * 1.05, top = y - h * 0.55;
  // brass fittings and the glass tube
  g.fillStyle = '#9c7a2e'; g.fillRect(x - w * 0.9, top - r * 0.1, w * 1.8, r * 0.1); g.fillRect(x - w * 0.9, top + h, w * 1.8, r * 0.1);
  g.fillStyle = 'rgba(210,225,230,0.9)'; g.fillRect(x - w / 2, top, w, h);
  const lvl = Math.max(0, Math.min(1, s.water + (s.bob || 0)));
  const wy = top + h * (1 - lvl);
  const gr = g.createLinearGradient(0, wy, 0, top + h); gr.addColorStop(0, '#3c6f8c'); gr.addColorStop(1, '#244a60');
  g.fillStyle = gr; g.fillRect(x - w / 2, wy, w, top + h - wy);
  g.strokeStyle = '#2a1d0c'; g.lineWidth = 1; g.strokeRect(x - w / 2, top, w, h);
  // try-cocks (gauge cocks) at three heights, as on the boiler front
  for (const f of [0.25, 0.5, 0.75]) {
    const cy = top + h * (1 - f);
    g.fillStyle = '#7a5a1c'; g.fillRect(x + w / 2 + 2, cy - 1.5, w * 0.6, 3);
  }
  label(g, x, y + r * 0.7, 'WATER', r * 0.13, '#2a1d0c', 'bold');
  if (lvl < 0.25) label(g, x, y - r * 0.72, 'LOW', r * 0.12, '#9a2a1a', 'bold');
}

function wood(g, x, y, r, s) {
  bezel(g, x, y, r);
  const a0 = -Math.PI * 0.6, a1 = Math.PI * 0.6;
  const ang = scale(g, x, y, r, a0, a1, 0, CORDS, 0.25, 1, [[0, 0.5, 'rgba(170,30,20,0.6)']]);
  label(g, x, y + r * 0.3, 'WOOD', r * 0.13, '#2a1d0c', 'bold');
  label(g, x, y + r * 0.48, `${s.wood.toFixed(2)} cords`, r * 0.12);
  label(g, x, y + r * 0.64, `fire ${Math.round(s.firing * 100)}%`, r * 0.1, '#6a4a1a');
  needle(g, x, y, r * 0.74, ang(s.wood));
}

function speed(g, x, y, r, s) {
  bezel(g, x, y, r);
  const a0 = -Math.PI * 0.7, a1 = Math.PI * 0.7;
  const ang = scale(g, x, y, r, a0, a1, 0, 12, 1, 2);
  label(g, x, y + r * 0.42, 'KNOTS', r * 0.11, '#2a1d0c', 'bold');
  label(g, x, y + r * 0.56, `ground ${s.sog.toFixed(1)}`, r * 0.1);
  label(g, x, y + r * 0.7, `water ${s.stw.toFixed(1)} · current ${s.current.toFixed(1)}`, r * 0.085, '#244a60');
  needle(g, x, y, r * 0.7, ang(Math.min(12, Math.abs(s.stw))), '#9a2a1a', 0.035, 0.1);   // through the water (red)
  needle(g, x, y, r * 0.76, ang(Math.min(12, s.sog)));                                      // over the ground (black)
}

function compass(g, x, y, r, s) {
  bezel(g, x, y, r);
  // card turns so the ship's head is at the top lubber line
  g.save(); g.translate(x, y); g.rotate(-s.heading);
  for (let i = 0; i < 32; i++) {
    const a = i * TAU / 32, major = i % 8 === 0, mid = i % 4 === 0;
    g.strokeStyle = '#2a1d0c'; g.lineWidth = major ? 2 : 1;
    const r0 = r * (major ? 0.6 : mid ? 0.66 : 0.72);
    g.beginPath(); g.moveTo(Math.sin(a) * r0, -Math.cos(a) * r0); g.lineTo(Math.sin(a) * r * 0.8, -Math.cos(a) * r * 0.8); g.stroke();
  }
  ['N', 'E', 'S', 'W'].forEach((t, i) => {
    const a = i * Math.PI / 2;
    g.save(); g.translate(Math.sin(a) * r * 0.48, -Math.cos(a) * r * 0.48); g.rotate(a);
    label(g, 0, 0, t, r * 0.17, t === 'N' ? '#9a2a1a' : '#2a1d0c', 'bold'); g.restore();
  });
  // the current's set: a blue feather on the card pointing where the water goes
  const c = s.currentDir;
  g.strokeStyle = 'rgba(36,74,96,0.9)'; g.fillStyle = 'rgba(36,74,96,0.9)'; g.lineWidth = r * 0.04;
  g.beginPath(); g.moveTo(-Math.sin(c) * r * 0.25, Math.cos(c) * r * 0.25); g.lineTo(Math.sin(c) * r * 0.3, -Math.cos(c) * r * 0.3); g.stroke();
  g.beginPath(); g.moveTo(Math.sin(c) * r * 0.38, -Math.cos(c) * r * 0.38);
  g.lineTo(Math.sin(c + 2.6) * r * 0.1 + Math.sin(c) * r * 0.28, -Math.cos(c + 2.6) * r * 0.1 - Math.cos(c) * r * 0.28);
  g.lineTo(Math.sin(c - 2.6) * r * 0.1 + Math.sin(c) * r * 0.28, -Math.cos(c - 2.6) * r * 0.1 - Math.cos(c) * r * 0.28); g.closePath(); g.fill();
  g.restore();
  // lubber line
  g.fillStyle = '#9a2a1a'; g.beginPath(); g.moveTo(x, y - r * 0.86); g.lineTo(x - r * 0.06, y - r * 0.74); g.lineTo(x + r * 0.06, y - r * 0.74); g.closePath(); g.fill();
  const deg = ((s.heading * 180 / Math.PI) % 360 + 360) % 360;
  g.fillStyle = 'rgba(246,239,220,0.92)'; g.fillRect(x - r * 0.36, y + r * 0.6, r * 0.72, r * 0.2);
  label(g, x, y + r * 0.7, `HEAD ${String(Math.round(deg) % 360).padStart(3, '0')}°`, r * 0.11, '#2a1d0c', 'bold');
}

export const GAUGES = ['telegraph', 'steam', 'water', 'wood', 'speed', 'compass'];

// g: 2D context, w x h canvas pixels (6 dials in a row), s: Steamboat.gaugeState()
export function drawSteamGauges(g, w, h, s) {
  g.clearRect(0, 0, w, h);
  const cell = w / 6, r = Math.min(cell, h) * 0.47;
  // a dark varnished board behind the dials
  g.fillStyle = 'rgba(40,24,12,0.82)';
  const rad = h * 0.12;
  g.beginPath(); g.moveTo(rad, 0); g.arcTo(w, 0, w, h, rad); g.arcTo(w, h, 0, h, rad); g.arcTo(0, h, 0, 0, rad); g.arcTo(0, 0, w, 0, rad); g.fill();
  const fns = [telegraph, pressure, waterGlass, wood, speed, compass];
  fns.forEach((f, i) => f(g, cell * (i + 0.5), h / 2, r, s));
}

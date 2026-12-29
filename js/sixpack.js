// Classic "six pack" of round flight instruments drawn on one canvas:
//   airspeed (knots) · attitude indicator · altimeter (feet MSL, 3 pointers + drum)
//   turn coordinator (rate + slip ball) · heading indicator (true) · vertical speed (ft/min)
// drawSixPack(ctx, width, height, s) with s = { kt, pitch, roll, altFt, turnDegS, slip, heading, fpm } (radians for angles).

const D2R = Math.PI / 180;

function bezel(g, r) {
  const grd = g.createRadialGradient(0, 0, r * 0.7, 0, 0, r * 1.08);
  grd.addColorStop(0, '#2a2e33'); grd.addColorStop(1, '#0c0e10');
  g.fillStyle = grd; g.beginPath(); g.arc(0, 0, r * 1.08, 0, 2 * Math.PI); g.fill();
  g.fillStyle = '#121416'; g.beginPath(); g.arc(0, 0, r, 0, 2 * Math.PI); g.fill();
}

function ticks(g, r, a0, a1, n, len, w, color = '#f2f2f2') {
  g.strokeStyle = color; g.lineWidth = w;
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    g.beginPath();
    g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    g.lineTo(Math.cos(a) * (r - len), Math.sin(a) * (r - len));
    g.stroke();
  }
}

function needle(g, a, len, w, color = '#f8f8f8', tail = 0.15) {
  g.save(); g.rotate(a);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-len * tail, -w); g.lineTo(len * 0.88, -w * 0.6); g.lineTo(len, 0); g.lineTo(len * 0.88, w * 0.6); g.lineTo(-len * tail, w);
  g.closePath(); g.fill();
  g.restore();
}

function hub(g, r) { g.fillStyle = '#333'; g.beginPath(); g.arc(0, 0, r * 0.07, 0, 2 * Math.PI); g.fill(); }

function label(g, text, y, size, color = '#d6d6d6') {
  g.fillStyle = color; g.font = `600 ${size}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 0, y);
}

function arc(g, r, a0, a1, w, color) {
  g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, a0, a1); g.stroke();
}

// --------------------------------------------------------------- 1. airspeed (0-160 kt over ~330 degrees)
function airspeed(g, r, kt) {
  bezel(g, r);
  const A = (v) => -Math.PI / 2 + (Math.min(Math.max(v, 0), 170) / 170) * (2 * Math.PI * 0.92);
  arc(g, r * 0.9, A(33), A(85), r * 0.06, '#f0f0f0');      // flap range
  arc(g, r * 0.83, A(44), A(129), r * 0.07, '#2fb24a');    // normal
  arc(g, r * 0.83, A(129), A(163), r * 0.07, '#e8c33a');   // caution
  g.save(); g.rotate(A(163)); g.fillStyle = '#e03030'; g.fillRect(r * 0.72, -r * 0.02, r * 0.26, r * 0.04); g.restore();
  for (let v = 0; v <= 160; v += 10) {
    const a = A(v);
    g.strokeStyle = '#fff'; g.lineWidth = v % 20 ? 1 : 2;
    g.beginPath(); g.moveTo(Math.cos(a) * r * 0.97, Math.sin(a) * r * 0.97); g.lineTo(Math.cos(a) * r * (v % 20 ? 0.88 : 0.82), Math.sin(a) * r * (v % 20 ? 0.88 : 0.82)); g.stroke();
    if (v % 20 === 0 && v > 0) {
      g.fillStyle = '#fff'; g.font = `600 ${r * 0.17}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(v), Math.cos(a) * r * 0.63, Math.sin(a) * r * 0.63);
    }
  }
  label(g, 'AIRSPEED', -r * 0.3, r * 0.12);
  label(g, 'KNOTS', r * 0.3, r * 0.12);
  needle(g, A(kt), r * 0.9, r * 0.05);
  hub(g, r);
}

// --------------------------------------------------------------- 2. attitude indicator
function attitude(g, r, pitch, roll) {
  bezel(g, r);
  g.save();
  g.beginPath(); g.arc(0, 0, r * 0.95, 0, 2 * Math.PI); g.clip();
  g.rotate(-roll);
  const ppd = r * 0.028;   // pixels per degree of pitch
  const off = Math.max(-40, Math.min(40, pitch / D2R)) * ppd;
  g.fillStyle = '#2f78c4'; g.fillRect(-r * 2, -r * 3 + off, r * 4, r * 3);
  g.fillStyle = '#8a5a2b'; g.fillRect(-r * 2, off, r * 4, r * 3);
  g.strokeStyle = '#fff'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-r * 2, off); g.lineTo(r * 2, off); g.stroke();
  g.lineWidth = 1.5; g.fillStyle = '#fff'; g.font = `600 ${r * 0.1}px system-ui`; g.textBaseline = 'middle';
  for (let d = -30; d <= 30; d += 5) {
    if (!d) continue;
    const y = off - d * ppd;
    const w = d % 10 ? r * 0.12 : r * 0.26;
    g.beginPath(); g.moveTo(-w, y); g.lineTo(w, y); g.stroke();
    if (d % 10 === 0) { g.textAlign = 'left'; g.fillText(String(Math.abs(d)), w + 3, y); g.textAlign = 'right'; g.fillText(String(Math.abs(d)), -w - 3, y); }
  }
  // bank scale (rotates with the horizon card on the real instrument's inner ring)
  g.restore();
  g.save();
  g.rotate(-roll);
  g.strokeStyle = '#fff'; g.lineWidth = 2;
  for (const d of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
    const a = -Math.PI / 2 + d * D2R;
    const L = Math.abs(d) % 30 === 0 ? 0.14 : 0.08;
    g.beginPath(); g.moveTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95); g.lineTo(Math.cos(a) * r * (0.95 - L), Math.sin(a) * r * (0.95 - L)); g.stroke();
  }
  g.fillStyle = '#fff';
  g.beginPath(); g.moveTo(0, -r * 0.8); g.lineTo(-r * 0.06, -r * 0.93); g.lineTo(r * 0.06, -r * 0.93); g.closePath(); g.fill();
  g.restore();
  // fixed bank pointer and aircraft symbol
  g.fillStyle = '#f5b324';
  g.beginPath(); g.moveTo(0, -r * 0.79); g.lineTo(-r * 0.06, -r * 0.67); g.lineTo(r * 0.06, -r * 0.67); g.closePath(); g.fill();
  g.strokeStyle = '#f5b324'; g.lineWidth = r * 0.05; g.lineCap = 'round';
  g.beginPath(); g.moveTo(-r * 0.55, 0); g.lineTo(-r * 0.18, 0); g.lineTo(-r * 0.09, r * 0.08); g.stroke();
  g.beginPath(); g.moveTo(r * 0.55, 0); g.lineTo(r * 0.18, 0); g.lineTo(r * 0.09, r * 0.08); g.stroke();
  g.fillStyle = '#f5b324'; g.beginPath(); g.arc(0, 0, r * 0.04, 0, 2 * Math.PI); g.fill();
  g.lineCap = 'butt';
}

// --------------------------------------------------------------- 3. altimeter (hundreds / thousands / ten-thousands + drum)
function altimeter(g, r, ft) {
  bezel(g, r);
  ticks(g, r * 0.97, -Math.PI / 2, 1.5 * Math.PI, 50, r * 0.08, 1);
  ticks(g, r * 0.97, -Math.PI / 2, 1.5 * Math.PI, 10, r * 0.16, 2.5);
  g.fillStyle = '#fff'; g.font = `600 ${r * 0.2}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * 2 * Math.PI;
    g.fillText(String(i), Math.cos(a) * r * 0.66, Math.sin(a) * r * 0.66);
  }
  // drum window with the altitude in feet
  g.fillStyle = '#050505'; g.fillRect(-r * 0.36, r * 0.18, r * 0.72, r * 0.22);
  g.strokeStyle = '#666'; g.lineWidth = 1; g.strokeRect(-r * 0.36, r * 0.18, r * 0.72, r * 0.22);
  label(g, `${Math.round(ft).toLocaleString('en-US')}`, r * 0.295, r * 0.16, '#ffffff');
  label(g, 'ALT FT', -r * 0.3, r * 0.11);
  label(g, '29.92', r * 0.55, r * 0.1, '#9aa');
  const f = Math.max(0, ft);
  needle(g, -Math.PI / 2 + ((f % 100000) / 100000) * 2 * Math.PI, r * 0.95, r * 0.015, '#e8e8e8', 0);   // 10,000s (thin)
  needle(g, -Math.PI / 2 + ((f % 10000) / 10000) * 2 * Math.PI, r * 0.5, r * 0.07);                   // 1,000s (short, wide)
  needle(g, -Math.PI / 2 + ((f % 1000) / 1000) * 2 * Math.PI, r * 0.85, r * 0.045);                   // 100s (long)
  hub(g, r);
}

// --------------------------------------------------------------- 4. turn coordinator (standard rate = 3 deg/s)
function turnCoordinator(g, r, degS, slip) {
  bezel(g, r);
  const tilt = Math.max(-1.6, Math.min(1.6, degS / 3)) * 20 * D2R;
  g.strokeStyle = '#fff'; g.lineWidth = 3;
  for (const a of [0, 20 * D2R, -20 * D2R]) {
    for (const side of [-1, 1]) {
      const ang = (side < 0 ? Math.PI : 0) + a * side;
      g.beginPath(); g.moveTo(Math.cos(ang) * r * 0.92, Math.sin(ang) * r * 0.92); g.lineTo(Math.cos(ang) * r * 0.78, Math.sin(ang) * r * 0.78); g.stroke();
    }
  }
  g.save(); g.translate(-r * 0.74, r * 0.42); label(g, 'L', 0, r * 0.14); g.restore();
  g.save(); g.translate(r * 0.74, r * 0.42); label(g, 'R', 0, r * 0.14); g.restore();
  label(g, 'TURN COORDINATOR', -r * 0.5, r * 0.09);
  label(g, '2 MIN', r * 0.62, r * 0.09, '#aaa');
  // airplane symbol (rear view)
  g.save(); g.rotate(tilt);
  g.fillStyle = '#f2f2f2';
  g.fillRect(-r * 0.68, -r * 0.03, r * 1.36, r * 0.06);
  g.beginPath(); g.arc(0, 0, r * 0.1, 0, 2 * Math.PI); g.fill();
  g.fillRect(-r * 0.02, -r * 0.24, r * 0.04, r * 0.16);
  g.restore();
  // inclinometer: curved tube with the ball
  g.fillStyle = '#2b2b22'; g.fillRect(-r * 0.42, r * 0.22, r * 0.84, r * 0.16);
  g.strokeStyle = '#777'; g.lineWidth = 1; g.strokeRect(-r * 0.42, r * 0.22, r * 0.84, r * 0.16);
  g.strokeStyle = '#ddd';
  for (const x of [-0.1, 0.1]) { g.beginPath(); g.moveTo(x * r, r * 0.22); g.lineTo(x * r, r * 0.38); g.stroke(); }
  const bx = Math.max(-0.33, Math.min(0.33, slip)) * r;
  g.fillStyle = '#111'; g.beginPath(); g.arc(bx, r * 0.3, r * 0.07, 0, 2 * Math.PI); g.fill();
  g.strokeStyle = '#999'; g.stroke();
}

// --------------------------------------------------------------- 5. heading indicator (directional gyro, true heading)
function headingIndicator(g, r, heading) {
  bezel(g, r);
  g.save(); g.rotate(-heading);
  for (let d = 0; d < 360; d += 5) {
    const a = d * D2R - Math.PI / 2;
    const L = d % 30 === 0 ? 0.15 : d % 10 === 0 ? 0.1 : 0.06;
    g.strokeStyle = '#fff'; g.lineWidth = d % 10 ? 1 : 2;
    g.beginPath(); g.moveTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95); g.lineTo(Math.cos(a) * r * (0.95 - L), Math.sin(a) * r * (0.95 - L)); g.stroke();
    if (d % 30 === 0) {
      const t = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d] || String(d / 10);
      g.save(); g.rotate(d * D2R); g.translate(0, -r * 0.66);
      g.fillStyle = d % 90 === 0 ? '#ffd166' : '#fff';
      g.font = `600 ${r * (d % 90 === 0 ? 0.2 : 0.16)}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(t, 0, 0); g.restore();
    }
  }
  g.restore();
  // lubber line and fixed airplane
  g.fillStyle = '#f5b324'; g.beginPath(); g.moveTo(0, -r * 0.96); g.lineTo(-r * 0.05, -r * 0.84); g.lineTo(r * 0.05, -r * 0.84); g.closePath(); g.fill();
  g.strokeStyle = '#f5b324'; g.lineWidth = r * 0.045; g.lineCap = 'round';
  g.beginPath(); g.moveTo(0, -r * 0.32); g.lineTo(0, r * 0.3); g.moveTo(-r * 0.3, -r * 0.04); g.lineTo(r * 0.3, -r * 0.04); g.moveTo(-r * 0.12, r * 0.25); g.lineTo(r * 0.12, r * 0.25); g.stroke();
  g.lineCap = 'butt';
  const hd = ((Math.round(heading / D2R) % 360) + 360) % 360;
  label(g, `${String(hd).padStart(3, '0')}° T`, r * 0.5, r * 0.12, '#cfe');
}

// --------------------------------------------------------------- 6. vertical speed (+-2,000 ft/min)
function vsi(g, r, fpm) {
  bezel(g, r);
  const A = (v) => Math.PI + (Math.max(-2000, Math.min(2000, v)) / 2000) * (Math.PI * 0.95);
  for (let v = -2000; v <= 2000; v += 100) {
    const a = A(v);
    const major = v % 500 === 0;
    g.strokeStyle = '#fff'; g.lineWidth = major ? 2 : 1;
    g.beginPath(); g.moveTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95); g.lineTo(Math.cos(a) * r * (major ? 0.8 : 0.88), Math.sin(a) * r * (major ? 0.8 : 0.88)); g.stroke();
    if (major && v % 1000 === 0) {
      g.fillStyle = '#fff'; g.font = `600 ${r * 0.17}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(Math.abs(v / 100) / 10 || 0), Math.cos(a) * r * 0.63, Math.sin(a) * r * 0.63);
    }
  }
  label(g, 'UP', -r * 0.32, r * 0.11);
  label(g, 'DOWN', r * 0.32, r * 0.11);
  label(g, 'VERTICAL SPEED', -r * 0.5, r * 0.08, '#aaa');
  label(g, '×1000 FT/MIN', r * 0.52, r * 0.08, '#aaa');
  needle(g, A(fpm), r * 0.9, r * 0.05);
  hub(g, r);
}

export function drawSixPack(g, W, H, s) {
  g.clearRect(0, 0, W, H);
  const n = 6;
  const cell = W / n;
  const r = Math.min(cell, H) * 0.44;
  const draw = [
    (gg) => airspeed(gg, r, s.kt),
    (gg) => attitude(gg, r, s.pitch, s.roll),
    (gg) => altimeter(gg, r, s.altFt),
    (gg) => turnCoordinator(gg, r, s.turnDegS, s.slip),
    (gg) => headingIndicator(gg, r, s.heading),
    (gg) => vsi(gg, r, s.fpm),
  ];
  for (let i = 0; i < n; i++) {
    g.save();
    g.translate(cell * (i + 0.5), H / 2);
    draw[i](g);
    g.restore();
  }
}

// building blocks and single instruments, reused by the Flight Instrument Panel pages (web/js/fip/gauges.js)
export { bezel, ticks, needle, hub, label, arc, airspeed, attitude, altimeter, turnCoordinator, headingIndicator, vsi };

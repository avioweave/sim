// FROZEN copy for Blueprint Hold's county-airplane model 'v2-original': web/js/models/plane-v2.js exactly as it was
// before the 2026-12-26 fixes (commit 923004b, 2026-12-25). Do not edit; the live model is plane-v2.js.
// v2 airplane (Blueprint Hold model v2): a generic four-seat high-wing trainer of the type the sim flies (shape and
// numbers after the most common US trainer; generic paint, no badges). Span 11.0 m, length 8.3 m, height 2.7 m.
// Same frame as the sim's Plane: forward -z, +y up, wheels on y = 0. Tapered fuselage with cowling, windshield, cabin
// and rear windows; NACA 2412 wing with dihedral, flaps and ailerons; lift struts; stabilizer with elevator; swept
// fin with rudder and dorsal fillet; fixed tricycle gear on spring legs with wheel fairings; spinner and twisted two-
// blade prop; nav, strobe, beacon and landing lights; a made-up registration that cannot be a real one (US marks never
// start with 0).
//   buildPlaneV2({lod}) -> { group, prop }   (the sim spins prop.rotation.z like v1's)
import * as THREE from 'three';
import { V, lam, phong, xf, rodGeo, loft, profileGeo, Kit, withLOD, textTexture, decal } from './kit.js';

const SEG = [1, 0.6, 0.35];
const sg = (n, lod, min = 3) => Math.max(min, Math.round(n * SEG[lod]));
export const REGISTRATION = 'N0WRN';

// NACA 4-digit section (m = camber, p = camber position, t = thickness) between chord fractions f0..f1, as a closed
// loop of (x along chord, y) points: upper surface f0 -> f1, then lower f1 -> f0
function airfoil(m, p, t, f0, f1, n) {
  const up = [], lo = [];
  for (let i = 0; i <= n; i++) {
    const b = Math.PI * (i / n), x = f0 + (f1 - f0) * (1 - Math.cos(b)) / 2;
    const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * x - x * x);
    up.push([x, yc + yt]); lo.push([x, yc - yt]);
  }
  return [...up, ...lo.reverse()];
}

// a lifting surface through span stations [{x, y, zLE, chord}] (x = span position; surface runs along +x):
// each station is the airfoil loop scaled by chord, leading edge at zLE (forward = -z); stations must run toward +x
function surface(stations, sec, { capEnds = true, vertical = false } = {}) {
  const pos = [], idx = [];
  const n = sec.length;
  for (const s of stations) for (const [cx, cy] of sec) {
    const z = s.zLE + cx * s.chord, h = cy * s.chord;
    if (vertical) pos.push(h, s.x, z); else pos.push(s.x, s.y + h, z);
  }
  for (let i = 0; i < stations.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n;
    idx.push(a, b, c, b, d, c);   // stations always run toward +x: outward faces
  }
  const cap = (i, flip) => {
    const base = pos.length / 3;
    for (let j = 0; j < n; j++) pos.push(pos[(i * n + j) * 3], pos[(i * n + j) * 3 + 1], pos[(i * n + j) * 3 + 2]);
    for (let j = 1; j < n - 1; j++) flip ? idx.push(base, base + j + 1, base + j) : idx.push(base, base + j, base + j + 1);
  };
  if (capEnds) { cap(0, true); cap(stations.length - 1, false); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed(); ng.computeVertexNormals();   // crisp edges at the trailing edge and the caps
  return ng;
}

function wingStations(sx, lod, f0, f1, x0 = 0.55, x1 = 5.5) {
  // constant chord 1.63 m to 2.6 m out, then taper to 1.13 m at the tip; dihedral 1.7 deg; wing at y 2.3
  const dih = Math.tan(1.7 * Math.PI / 180);
  const at = (x) => {
    const chord = x < 2.6 ? 1.63 : 1.63 - (x - 2.6) / (5.5 - 2.6) * 0.5;
    const zLE = -2.02 + (1.63 - chord) * 0.25;     // straight-ish quarter chord
    return { x: sx * x, y: 2.3 + (x - 0.55) * dih, zLE, chord };
  };
  const xs = [x0];
  for (const x of [1.4, 2.6, 4.0]) if (x > x0 && x < x1) xs.push(x);
  xs.push(x1);
  return (sx < 0 ? xs.reverse() : xs).map(at);
}

// fuselage stations (path along +z, boxy superellipse sections): cowling -> cabin -> tailcone
const FUS = [
  { p: [0, 1.5, -3.92], rx: 0.17, ry: 0.17 },
  { p: [0, 1.5, -3.8], rx: 0.36, ry: 0.34, sq: 2.2 },
  { p: [0, 1.51, -3.45], rx: 0.48, ry: 0.45, sq: 2.5 },
  { p: [0, 1.54, -2.85], rx: 0.53, ry: 0.52, sq: 2.7 },
  { p: [0, 1.6, -2.3], rx: 0.56, ry: 0.62, sq: 3 },
  { p: [0, 1.62, -1.2], rx: 0.57, ry: 0.67, sq: 3.2 },
  { p: [0, 1.6, 0.1], rx: 0.55, ry: 0.63, sq: 3.2 },
  { p: [0, 1.62, 0.9], rx: 0.44, ry: 0.52, sq: 2.8 },
  { p: [0, 1.67, 2.0], rx: 0.28, ry: 0.35, sq: 2.5 },
  { p: [0, 1.72, 3.2], rx: 0.15, ry: 0.2, sq: 2.3 },
  { p: [0, 1.76, 4.05], rx: 0.07, ry: 0.09, sq: 2 },
];
// half-width of the fuselage skin at station z and height y (superellipse section interpolated between stations)
function fusHalfWidth(z, y) {
  let i = 1; while (i < FUS.length - 1 && FUS[i].p[2] < z) i++;
  const a = FUS[i - 1], b = FUS[i], t = Math.max(0, Math.min(1, (z - a.p[2]) / (b.p[2] - a.p[2])));
  const L = (u, v) => u + (v - u) * t;
  const rx = L(a.rx, b.rx), ry = L(a.ry, b.ry), cy = L(a.p[1], b.p[1]), sq = L(a.sq || 2, b.sq || 2);
  const dy = Math.min(0.999, Math.abs(y - cy) / ry);
  return rx * Math.pow(1 - Math.pow(dy, sq), 1 / sq);
}
// a paint ribbon on both sides: center height yc(z), height h, from z0 to z1, 6 mm off the skin
function sideRibbon(yc, h, z0, z1, n) {
  const pos = [], idx = [];
  for (const sx of [-1, 1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= n; i++) {
      const z = z0 + (z1 - z0) * (i / n);
      for (const dy of [-h / 2, h / 2]) { const y = yc(z) + dy; pos.push(sx * (fusHalfWidth(z, y) + 0.006), y, z); }
    }
    for (let i = 0; i < n; i++) {
      const a = base + i * 2;
      sx > 0 ? idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) : idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);   // outward
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildPlaneV2({ lod = 0 } = {}) {
  const g = new THREE.Group();
  const k = new Kit();
  const white = lam(0xf2f2ee), red = lam(0x9c0d12), dark = lam(0x22262b), black = phong(0x141414, { shininess: 30 });
  const glass = phong(0x24394d, { shininess: 110, specular: 0xbbbbbb });
  const metal = phong(0xb8bcc2, { shininess: 90, specular: 0xdddddd });
  const r = sg(20, lod, 8);
  // fuselage: cowling -> cabin -> tailcone (FUS), white
  const fus = loft(FUS, r);
  k.add(white, fus);
  // cheat lines: red over navy, ribbons laid on the fuselage sides (rising toward the tail), and the gray belly
  if (lod < 2) {
    k.add(red, sideRibbon((z) => 1.4 + Math.max(0, z) * 0.06, 0.09, -3.35, 3.7, sg(36, lod, 12)));
    k.add(lam(0x1d2a58), sideRibbon((z) => 1.3 + Math.max(0, z) * 0.06, 0.04, -3.3, 3.6, sg(36, lod, 12)));
  }
  // windows: windshield, two side windows each side, rear window over the tailcone (flush glass panels)
  const R2 = (x, y0, y1, z0, z1) => xf(new THREE.PlaneGeometry(z1 - z0, y1 - y0), x, (y0 + y1) / 2, (z0 + z1) / 2, 0, Math.sign(x) * Math.PI / 2, 0);
  for (const sx of [-1, 1]) {
    k.add(glass, R2(sx * 0.575, 1.78, 2.2, -2.0, -0.95));
    k.add(glass, R2(sx * 0.57, 1.8, 2.18, -0.85, 0.05));
    if (lod < 2) k.add(glass, R2(sx * 0.5, 1.82, 2.1, 0.25, 0.85));
    if (lod < 2) k.add(dark, xf(new THREE.BoxGeometry(0.012, 0.42, 0.04), sx * 0.578, 1.99, -0.9));   // door post
  }
  k.add(glass, loft([{ p: [0, 2.0, -2.5], rx: 0.48, ry: 0.06, sq: 3 }, { p: [0, 2.28, -2.03], rx: 0.5, ry: 0.06, sq: 3 }], 10));
  if (lod < 2) k.add(glass, xf(new THREE.PlaneGeometry(0.62, 0.9), 0, 2.2, 0.15, -Math.PI / 2 + 0.28, 0, 0));
  // wing: main box (LE to 74 % chord), flaps inboard and ailerons outboard behind it, wingtips red
  const n = sg(14, lod, 6);
  for (const sx of [-1, 1]) {
    const main = surface(wingStations(sx, lod, 0, 0.74), airfoil(0.02, 0.4, 0.12, 0, 0.74, n));
    k.add(white, main);
    k.add(white, surface(wingStations(sx, lod, 0.75, 1, 0.6, 3.05), airfoil(0.02, 0.4, 0.12, 0.75, 1, Math.max(3, n >> 1))));   // flap
    k.add(white, surface(wingStations(sx, lod, 0.75, 1, 3.1, 5.35), airfoil(0.02, 0.4, 0.12, 0.75, 1, Math.max(3, n >> 1))));    // aileron
    k.add(red, surface(wingStations(sx, lod, 0, 1, 5.5, 5.62), airfoil(0.02, 0.4, 0.12, 0, 1, n)));   // tip cap
    // lift strut (streamlined) from the lower fuselage to the wing, and the jury strut
    const s0 = V(sx * 0.52, 1.08, -1.45), s1 = V(sx * 2.7, 2.27, -1.55);
    k.add(white, loft([{ p: s0.toArray(), rx: 0.05, ry: 0.022 }, { p: s1.toArray(), rx: 0.045, ry: 0.02 }], 8, { up: V(0, 0, 1) }));
    if (lod < 2) k.add(white, rodGeo(V(sx * 1.6, 1.68, -1.5), V(sx * 1.6, 2.29, -1.45), 0.015, 0.015, 5));
    // lights: nav (red left, green right) and white strobe at the tip, landing light in the left leading edge
    k.add(new THREE.MeshBasicMaterial({ color: sx < 0 ? 0xff2020 : 0x20ff40 }), xf(new THREE.SphereGeometry(0.05, 8, 6), sx * 5.64, 2.45, -1.82));
    if (lod < 2) k.add(new THREE.MeshBasicMaterial({ color: 0xffffff }), xf(new THREE.SphereGeometry(0.035, 6, 4), sx * 5.64, 2.45, -1.6));
    if (lod === 0) k.add(dark, rodGeo(V(sx * 0.2, 2.42, -1.2), V(sx * 0.2, 2.47, -1.2), 0.03, 0.03, 8));   // fuel cap
  }
  if (lod < 2) k.add(new THREE.MeshBasicMaterial({ color: 0xfff6d8 }), xf(new THREE.BoxGeometry(0.2, 0.08, 0.02), -2.4, 2.27, -2.0));
  // horizontal stabilizer + elevator, vertical fin + rudder, dorsal fillet
  const hs = (sx, f0, f1, x0, x1) => {
    const st = [x0, x1].map((x) => { const c = 1.15 - (x / 1.75) * 0.35; return { x: sx * x, y: 1.78, zLE: 3.2 + (1.15 - c) * 0.5, chord: c }; });
    return surface(sx < 0 ? st.reverse() : st, airfoil(0, 0.4, 0.1, f0, f1, Math.max(4, n >> 1)));
  };
  for (const sx of [-1, 1]) { k.add(white, hs(sx, 0, 0.62, 0.05, 1.75)); k.add(red, hs(sx, 0.64, 1, 0.08, 1.72)); }
  const fin = [[2.6, 1.95], [3.3, 2.08], [3.82, 2.72], [4.05, 2.74], [4.0, 1.85], [3.0, 1.85]];
  k.add(white, profileGeo(fin, 0.09, lod < 2 ? 0.02 : 0, 4));
  k.add(red, profileGeo([[4.02, 1.82], [4.08, 2.7], [4.32, 2.66], [4.28, 1.8]], 0.07, lod < 2 ? 0.015 : 0, 4));   // rudder
  k.add(new THREE.MeshBasicMaterial({ color: 0xff3020 }), xf(new THREE.SphereGeometry(0.045, 8, 6), 0, 2.78, 3.95));     // beacon
  k.add(new THREE.MeshBasicMaterial({ color: 0xffffff }), xf(new THREE.SphereGeometry(0.03, 6, 4), 0, 1.84, 4.34));      // tail light
  // cowling details: air inlets beside the spinner, exhaust stack, oil-door seam
  for (const sx of [-1, 1]) k.add(black, xf(new THREE.CircleGeometry(0.1, 10), sx * 0.25, 1.36, -3.77, 0, Math.PI, 0, 1, 0.65, 1));
  if (lod < 2) k.add(metal, rodGeo(V(0.18, 1.06, -3.1), V(0.2, 0.98, -3.0), 0.03, 0.03, 6));
  // landing gear: spring-steel main legs, nose oleo with torque link, wheels with fairings
  const wheel = (x, y, z, rw) => {
    k.add(black, xf(new THREE.CylinderGeometry(rw, rw, 0.14, sg(18, lod, 8)), x, y, z, 0, 0, Math.PI / 2));
    k.add(metal, xf(new THREE.CylinderGeometry(rw * 0.45, rw * 0.45, 0.16, 10), x, y, z, 0, 0, Math.PI / 2));
    if (lod < 2) {   // wheel fairing (pant): teardrop over the upper wheel
      k.add(white, loft([
        { p: [x, y + 0.04, z - rw * 1.4], rx: 0.04, ry: 0.04 },
        { p: [x, y + 0.05, z - rw * 0.9], rx: 0.11, ry: rw * 0.75 },
        { p: [x, y + 0.06, z + rw * 0.2], rx: 0.12, ry: rw * 0.82 },
        { p: [x, y + 0.08, z + rw * 1.4], rx: 0.07, ry: rw * 0.45 },
        { p: [x, y + 0.1, z + rw * 2.0], rx: 0.02, ry: 0.03 },
      ], sg(12, lod, 6)));
    }
  };
  for (const sx of [-1, 1]) {
    k.add(metal, loft([{ p: [sx * 0.42, 1.0, -0.65], rx: 0.06, ry: 0.025 }, { p: [sx * 1.15, 0.34, -0.62], rx: 0.04, ry: 0.02 }], 6, { up: V(0, 0, 1) }));
    wheel(sx * 1.2, 0.3, -0.62, 0.3);
  }
  k.add(metal, rodGeo(V(0, 1.05, -3.05), V(0, 0.32, -3.15), 0.045, 0.035, 8));
  if (lod < 2) k.add(metal, rodGeo(V(0, 0.75, -3.08), V(0, 0.52, -3.25), 0.018, 0.018, 4));
  wheel(0, 0.25, -3.18, 0.25);
  // antennas, step, tie-down ring
  if (lod === 0) {
    k.add(dark, rodGeo(V(0, 2.3, 0.4), V(0, 2.62, 0.62), 0.012, 0.005, 4));
    k.add(dark, rodGeo(V(0, 1.0, 1.0), V(0, 0.86, 1.15), 0.01, 0.005, 4));
    for (const sx of [-1, 1]) k.add(metal, rodGeo(V(sx * 0.5, 1.05, -0.55), V(sx * 0.7, 0.75, -0.55), 0.015, 0.015, 4));
  }
  k.build(g);
  // registration on both sides of the tailcone (a flush decal)
  if (lod < 2) {
    const tex = textTexture(REGISTRATION, { w: 256, h: 64, fg: '#1d2a58', font: 'bold 50px sans-serif' });
    for (const sx of [-1, 1]) {
      const d = decal(tex, 1.0, 0.25);
      // on the tailcone skin: the side tapers inward toward the tail (slope ~0.145), so the decal turns back with it
      d.position.set(sx * (fusHalfWidth(1.6, 1.62) + 0.012), 1.62, 1.6); d.rotation.y = sx * (Math.PI / 2 - 0.144);
      g.add(d);
    }
  }
  // propeller: spinner + two twisted, tapered blades in their own group (spins about z)
  const prop = new THREE.Group(); prop.position.set(0, 1.5, -3.95); g.add(prop);
  const pk = new Kit();
  pk.add(white, xf(new THREE.ConeGeometry(0.17, 0.42, sg(16, lod, 8)), 0, 0, -0.12, -Math.PI / 2, 0, 0));
  for (const s of [-1, 1]) {
    const blade = new THREE.BoxGeometry(0.9, 0.035, 0.13, lod === 0 ? 8 : 3, 1, 1);
    const p = blade.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + 0.5, t = x / 0.9;                          // 0 at the hub .. 1 at the tip
      const width = 1.0 - 0.45 * t * t, twist = (0.55 - 0.4 * t) * s;
      const y = p.getY(i), z = p.getZ(i) * width;
      p.setXYZ(i, s * x, y * Math.cos(twist) - z * Math.sin(twist), y * Math.sin(twist) + z * Math.cos(twist));
    }
    blade.computeVertexNormals();
    pk.add(black, blade);
    if (lod < 2) pk.add(lam(0xd8c020), xf(new THREE.BoxGeometry(0.06, 0.04, 0.1), s * 0.92, 0, 0));    // painted tips
  }
  pk.build(prop);
  g.name = 'plane-v2';
  return { group: g, prop };
}

export const planeV2 = (p = {}) => withLOD((lod) => buildPlaneV2({ lod }).group, p.lod, [0, 80, 300]);

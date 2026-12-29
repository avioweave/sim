// v2 airplane (Blueprint Hold model v2, and the airplane the sim flies): a generic four-seat high-wing trainer of the
// type most US pilots learn on. Shape and numbers follow published figures for that type (owner's-manual three-view
// notes and maintenance-manual dimensions: span 36 ft 1 in = 11.0 m, length 26 ft 11 in = 8.2 m, height 8 ft 11 in =
// 2.72 m with the beacon, wheelbase 65 in = 1.65 m, main track 100.4 in = 2.55 m, prop clearance about 11 in). The
// real type's name, logo and paint scheme stay out: generic paint, made-up registration.
// Same frame as the sim's vehicles: forward -z, +y up, wheels on y = 0.
//
// Built as continuous surfaces: the fuselage is one loft through monotone-cubic section curves (top, bottom,
// waterline, half width, squareness) sampled on rings whose angles bend around the window and door outlines, so the
// windshield, door and rear windows are cut from the same skin (flush, following the curve). NACA 2412 wing with a
// constant-chord inner panel and tapered outer panel, continuous over the cabin roof with a root fillet; flaps,
// ailerons, elevator and rudder on hinge pivots; two cabin doors hinged at the front edge; steerable nose wheel;
// nav, double-flash strobe, beacon, tail and landing lights with night glows; pitot, stall-warning inlet, static port,
// com whips, transponder blade, ELT antenna, fuel caps.
//
//   buildPlaneV2({lod, doorsOpen, flaps, lights, registration, pattern, colors}) -> { group, prop, rig }
//   liveryFromSeed(seed) -> { registration, pattern, colors }  same seed, same plane (parked rows, traffic, contests)
//   applyPlaneState(rig, state)  state: elevator/aileron/rudder/steer -1..1, flaps deg, doors 0..1, prop rad,
//                                rpm (running prop: blades cross-fade into a faint disc, prop-disc.js),
//                                t s (flash clock), night, strobes, beacon, nav, landing (booleans)
//   planeV2LOD(opts) -> THREE.LOD (hero / near / mid / far) with .setPlaneState(state) and .rigs
import * as THREE from 'three';
import { V, lam, phong, xf, rodGeo, loft, Kit } from './kit.js';

import { buildPropDisc, applyPropBlend } from './prop-disc.js';

export const REGISTRATION = 'N0WRN';   // impossible-real: US marks never start with 0
const DETAIL = { hero: 0, near: 1, mid: 2, far: 3 };
export const PLANE_LOD_NAMES = ['hero', 'near', 'mid', 'far'];
export const PLANE_LOD_DIST = [0, 30, 120, 400];   // metres from the camera where each level starts
const SEG = [1.35, 1, 0.6, 0.35];
const sg = (n, d, min = 3) => Math.max(min, Math.round(n * SEG[d]));
// lod: 'hero' | 'near' | 'mid' | 'far', or the kit's numeric 0 near / 1 mid / 2 far
export function planeDetail(lod) {
  if (typeof lod === 'string' && lod in DETAIL) return DETAIL[lod];
  if (lod === 0 || lod === 1 || lod === 2) return lod + 1;
  return 1;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------ airfoils and lifting surfaces
// NACA 4-digit section (m camber, p camber position, t thickness) between chord fractions f0..f1 as a closed loop
function airfoil(m, p, t, f0, f1, n) {
  const up = [], lo = [];
  for (let i = 0; i <= n; i++) {
    const b = Math.PI * (i / n), x = f0 + (f1 - f0) * (1 - Math.cos(b)) / 2;
    const yt = thick(t, x);
    const yc = m === 0 ? 0 : x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * x - x * x);
    up.push([x, yc + yt]); lo.push([x, yc - yt]);
  }
  return [...up, ...lo.reverse()];
}
const camber2412 = (x) => (x < 0.4 ? (0.02 / 0.16) * (0.8 * x - x * x) : (0.02 / 0.36) * (0.2 + 0.8 * x - x * x));
function thick(t, x) { return 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4); }

// a lifting surface through span stations [{x, y, zLE, chord}] running toward +x (vertical: x is the height)
function surface(stations, sec, { capStart = true, capEnd = true, vertical = false } = {}) {
  const pos = [], idx = [];
  const n = sec.length;
  for (const s of stations) for (const [cx, cy] of sec) {
    const z = s.zLE + cx * s.chord, h = cy * s.chord;
    if (vertical) pos.push(h, s.x, z); else pos.push(s.x, s.y + h, z);
  }
  for (let i = 0; i < stations.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n;
    if (vertical) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const cap = (i, flip) => {
    const base = pos.length / 3;
    for (let j = 0; j < n; j++) pos.push(pos[(i * n + j) * 3], pos[(i * n + j) * 3 + 1], pos[(i * n + j) * 3 + 2]);
    for (let j = 1; j < n - 1; j++) (flip !== vertical) ? idx.push(base, base + j + 1, base + j) : idx.push(base, base + j, base + j + 1);
  };
  if (capStart) cap(0, true);
  if (capEnd) cap(stations.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed(); ng.computeVertexNormals();   // crisp trailing edge and caps
  return ng;
}

// wing planform: constant chord 1.63 m out to 2.6 m, then tapering (1.16 m at the 5.38 m tip cap; span over the
// strobes 11.0 m as published); dihedral 1.7 deg outboard
// of the cabin; continuous over the roof (stations start at the centreline)
const WING_Y = 2.3, WING_LE = -2.02;
function wingAt(x) {
  const ax = Math.abs(x);
  const chord = ax < 2.6 ? 1.63 : 1.63 - (ax - 2.6) / (5.5 - 2.6) * 0.5;
  return { x, y: WING_Y + Math.max(0, ax - 0.55) * Math.tan(1.7 * Math.PI / 180), zLE: WING_LE + (1.63 - chord) * 0.25, chord };
}
function wingStations(sx, x0, x1, extra = [1.4, 2.6, 4.0]) {
  const xs = [x0];
  for (const x of [0.55, ...extra]) if (x > x0 + 1e-3 && x < x1 - 1e-3) xs.push(x);
  xs.push(x1);
  return (sx < 0 ? xs.reverse() : xs).map((x) => wingAt(sx * x));
}
// wing surface point: chord fraction f, upper/lower
function wingPoint(x, f, upper) {
  const s = wingAt(x), c = camber2412(f), t = thick(0.12, f);
  return V(x, s.y + (upper ? c + t : c - t) * s.chord, s.zLE + f * s.chord);
}

// ------------------------------------------------------------------ fuselage sections
// monotone cubic (Fritsch-Carlson) through keyframes: smooth, no overshoot between stations
function monotone(xs, ys) {
  const n = xs.length, d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
// z, top, bottom, waterline (widest), half width, squareness top / bottom. The cowl top rises gently to the
// windshield base (z -2.62, y 1.95); the windshield rakes up to the roof under the wing (y 2.28); behind the wing
// the top slopes down into the tail cone while the bottom sweeps up.
const K = [
  [-3.58, 1.56, 1.04, 1.30, 0.30, 2.2, 2.2],
  [-3.48, 1.68, 0.94, 1.30, 0.41, 2.4, 2.4],
  [-3.20, 1.81, 0.88, 1.34, 0.50, 2.6, 2.5],
  [-2.62, 1.95, 0.89, 1.42, 0.555, 2.8, 2.6],
  [-2.30, 2.13, 0.93, 1.50, 0.57, 3.0, 2.8],
  [-1.98, 2.27, 0.95, 1.56, 0.578, 3.4, 3.0],
  [-1.40, 2.28, 0.96, 1.58, 0.58, 3.6, 3.0],
  [-0.70, 2.28, 0.98, 1.58, 0.575, 3.6, 3.0],
  [-0.39, 2.27, 1.00, 1.58, 0.56, 3.4, 2.9],
  [0.30, 2.12, 1.10, 1.60, 0.50, 3.0, 2.7],
  [1.20, 1.96, 1.30, 1.65, 0.36, 2.6, 2.5],
  [2.30, 1.88, 1.52, 1.72, 0.22, 2.3, 2.3],
  [3.40, 1.84, 1.68, 1.77, 0.11, 2.2, 2.2],
  [4.02, 1.82, 1.76, 1.79, 0.04, 2.0, 2.0],
];
const KZ = K.map((r) => r[0]);
const SEC = [1, 2, 3, 4, 5, 6].map((c) => monotone(KZ, K.map((r) => r[c])));
function section(z) { return { top: SEC[0](z), bot: SEC[1](z), wl: SEC[2](z), hw: SEC[3](z), sqT: SEC[4](z), sqB: SEC[5](z) }; }
// point on the skin: a = -pi/2 (keel) .. 0 (waterline) .. pi/2 (top), side = +1 right / -1 left; inset moves inward
function fusPoint(z, a, side = 1, inset = 0) {
  const s = section(z), c = Math.max(0, Math.cos(a)), sn = Math.sin(a);
  const sq = sn > 0 ? s.sqT : s.sqB, hh = sn > 0 ? s.top - s.wl : s.wl - s.bot;
  let x = s.hw * Math.pow(c, 2 / sq), y = Math.sign(sn) * hh * Math.pow(Math.abs(sn), 2 / sq);
  if (inset) { x *= Math.max(0, 1 - inset / s.hw); y *= Math.max(0, 1 - inset / hh); }
  return [side * x, s.wl + y, z];
}
// half width of the skin at station z and height y (for paint and marks laid on the sides)
function fusHalfWidth(z, y) {
  const s = section(z);
  const up = y > s.wl, hh = up ? s.top - s.wl : s.wl - s.bot, sq = up ? s.sqT : s.sqB;
  const sn = Math.pow(Math.min(0.999, Math.abs(y - s.wl) / hh), sq / 2);
  return s.hw * Math.pow(Math.sqrt(1 - sn * sn), 2 / sq);
}

// outline of the cabin openings, as section angles (a) and stations (z)
const A_DB = -0.75;             // door bottom (y ~1.10)
const A_SILL = 0.08;            // window sill (y ~1.75)
const A_WT = 0.86;              // window top (y ~2.18)
const A_RT = 1.09;              // door top / roof edge under the wing (y ~2.235)
const Z_WB = -2.62;             // windshield base (firewall)
const PILLAR = 0.03;            // A-pillar width along z (thin: 3 cm of skin + the 2.5 cm door frame)
const Z_DR = -0.95, Z_B1 = -0.90;   // door rear edge, B-post rear (rear side window front)
const Z_TE = -0.36;             // rear top window front (just behind the wing trailing edge at -0.39)
const Z_RW1 = 0.55;             // rear side window tapers to a point here
const Z_RT1 = 1.15;             // rear top window tapers to a point on the top centreline here
const DOOR_FRAME = 0.025;
// the A-pillar / door front edge leans back going up, like the windshield: z of the windshield's side edge per angle
const pillarZ = (a) => -2.0 - (A_RT - clamp(a, A_DB, A_RT)) * 0.32;
const aSill = (z) => (z <= Z_B1 ? A_SILL : lerp(A_SILL, A_WT, smooth((z - Z_B1) / (Z_RW1 - Z_B1))));
const aRT = (z) => (z <= Z_TE ? A_RT : lerp(A_RT, Math.PI / 2, smooth((z - Z_TE) / (Z_RT1 - Z_TE))));
const DOOR_Z0 = (a) => pillarZ(a) + PILLAR;

// ring layout per detail: [kind, param] where kind 'z' = constant station, 'ws' = between the windshield base and
// the pillar (fraction), 'p0'/'p1' = pillar edges, 'door' = between the door front and rear edges (fraction)
function ringsFor(d) {
  const cowl = [[-3.58, -3.52, -3.45, -3.34, -3.2, -3.0, -2.8], [-3.58, -3.5, -3.38, -3.2, -2.95], [-3.58, -3.46, -3.2, -2.9], [-3.58, -3.4, -3.0]][d];
  const wsN = [3, 2, 1, 0][d], doorN = [4, 3, 2, 1][d];
  const tail = [[-0.62, Z_TE, -0.1, 0.2, Z_RW1, 0.85, Z_RT1, 1.5, 1.9, 2.3, 2.75, 3.2, 3.6, 3.85, 4.02],
    [-0.62, Z_TE, 0.1, Z_RW1, 0.85, Z_RT1, 1.6, 2.1, 2.7, 3.3, 3.75, 4.02],
    [Z_TE, 0.1, Z_RW1, Z_RT1, 1.8, 2.6, 3.4, 4.02],
    [Z_TE, Z_RW1, Z_RT1, 2.2, 3.3, 4.02]][d];
  const r = cowl.map((z) => ['z', z]);
  r.push(['z', Z_WB]);
  for (let i = 1; i <= wsN; i++) r.push(['ws', i / (wsN + 1)]);
  r.push(['p0', 0], ['p1', 0]);
  for (let i = 1; i <= doorN; i++) r.push(['door', i / (doorN + 1)]);
  r.push(['z', Z_DR], ['z', Z_B1]);
  for (const z of tail) r.push(['z', z]);
  return r;
}
function ringZ(ring, a) {
  const [k, p] = ring;
  if (k === 'z') return p;
  if (k === 'ws') return lerp(Z_WB, pillarZ(a), p);
  if (k === 'p0') return pillarZ(a);
  if (k === 'p1') return DOOR_Z0(a);
  return lerp(DOOR_Z0(a), Z_DR, p);
}
const ringNominal = (ring) => (ring[0] === 'z' ? ring[1] : -1.5);
// one side's angles (keel -> top) for a ring at nominal station z; block b of cell k: 0 belly, 1 door lower,
// 2 window, 3 roof edge band, 4 roof / rear top window
function sideAngles(z, d) {
  const n = [[5, 3, 3, 2, 4], [4, 2, 3, 1, 3], [3, 2, 2, 1, 2], [2, 1, 1, 1, 1]][d];
  const bounds = [-Math.PI / 2, A_DB, aSill(z), A_WT, Math.max(A_WT + 0.04, aRT(z)), Math.PI / 2];
  const a = [], blk = [];
  for (let b = 0; b < 5; b++) for (let i = 0; i < n[b]; i++) { a.push(lerp(bounds[b], bounds[b + 1], i / n[b])); blk.push(b); }
  a.push(Math.PI / 2);
  return { a, blk };
}

// grid geometry from point rows P[i][j] (ring i, ring index j, wrap in j), keeping cells where keep(i, j) is true
function gridGeo(P, keep, { flip = false, wrap = true } = {}) {
  const R = P.length, N = P[0].length;
  const pos = new Float32Array(R * N * 3), uv = new Float32Array(R * N * 2), idx = [];
  for (let i = 0; i < R; i++) for (let j = 0; j < N; j++) { pos.set(P[i][j], (i * N + j) * 3); uv[(i * N + j) * 2] = j / N; uv[(i * N + j) * 2 + 1] = i / (R - 1); }
  const J = wrap ? N : N - 1;
  for (let i = 0; i < R - 1; i++) for (let j = 0; j < J; j++) {
    if (!keep(i, j)) continue;
    const a = i * N + j, b = i * N + ((j + 1) % N), c = a + N, dd = b + N;
    flip ? idx.push(a, c, b, b, c, dd) : idx.push(a, b, c, b, dd, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// the fuselage grid for a detail level: points (outer or inset) and a region per cell
function fuselageGrid(d, inset = 0) {
  const rings = ringsFor(d);
  const P = [], BL = [];
  for (const ring of rings) {
    const { a, blk } = sideAngles(ringNominal(ring), d);
    const M = a.length, row = [], brow = [];
    for (let k = 0; k < M; k++) { row.push(fusPoint(ringZ(ring, a[k]), a[k], 1, inset)); brow.push(blk[k] ?? 4); }
    for (let k = M - 2; k >= 1; k--) { row.push(fusPoint(ringZ(ring, a[k]), a[k], -1, inset)); brow.push(blk[k - 1]); }
    P.push(row); BL.push(brow);
  }
  const iOf = (pred) => rings.findIndex(pred);
  const I = {
    WB: iOf((r) => r[0] === 'z' && r[1] === Z_WB), P0: iOf((r) => r[0] === 'p0'), P1: iOf((r) => r[0] === 'p1'),
    DR: iOf((r) => r[0] === 'z' && r[1] === Z_DR), B1: iOf((r) => r[0] === 'z' && r[1] === Z_B1),
    TE: iOf((r) => r[0] === 'z' && r[1] === Z_TE), RW1: iOf((r) => r[0] === 'z' && r[1] === Z_RW1), RT1: iOf((r) => r[0] === 'z' && r[1] === Z_RT1),
  };
  const region = (i, j) => {
    const b = BL[i][j];
    if (i >= I.WB && i < I.P0 && b >= 2) return 'ws';
    if (i >= I.P1 && i < I.DR && b >= 1 && b <= 3) return 'door';
    if (i >= I.B1 && i < I.RW1 && b === 2) return 'rearSide';
    if (i >= I.TE && i < I.RT1 && b === 4) return 'rearTop';
    return 'skin';
  };
  return { P, I, region, rings };
}

// registration marks (14 CFR 45.25(b)(2) / 45.29): on both sides of the fuselage between the wing trailing edge and
// the stabilizer leading edge, 12 in (0.305 m) high, characters 2/3 as wide as high, stroke ~1/6, gaps >= 1/4 width.
// Drawn into per-character cells (each glyph scaled to its cell) and laid on the curved skin as a conformal patch.
export const MARK_H = 0.305, MARK_W = MARK_H * 2 / 3, MARK_GAP = MARK_W * 0.3;
function marksTexture(text, color = '#1d2a58') {
  const ch = [...text], cellW = 128, cellH = 192, gap = Math.round(cellW * MARK_GAP / MARK_W), pad = 8;
  const W = ch.length * cellW + (ch.length - 1) * gap, c = document.createElement('canvas');
  c.width = W + 2 * pad; c.height = cellH + 2 * pad;
  const g = c.getContext('2d');
  g.clearRect?.(0, 0, c.width, c.height);
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = `bold ${Math.round(cellH * 1.38)}px sans-serif`;   // cap height ~0.72 of the font size
  ch.forEach((k, i) => {
    const m = g.measureText?.(k) || {};
    const w = (m.actualBoundingBoxLeft !== undefined ? m.actualBoundingBoxLeft + m.actualBoundingBoxRight : m.width) || cellW;
    const cw = k === '1' ? cellW / 4 : cellW;
    g.save?.(); g.translate?.(pad + i * (cellW + gap) + cellW / 2, pad + cellH); g.scale?.(cw / w, 1); g.fillText(k, 0, 0); g.restore?.();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return { tex: t, len: (ch.length * MARK_W + (ch.length - 1) * MARK_GAP) * c.width / W, h: MARK_H * c.height / cellH };
}
function marksPatch(sx, zc, yc, len, h, nz = 10, ny = 3) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nz; i++) for (let j = 0; j <= ny; j++) {
    const u = i / nz, v = j / ny, z = zc - len / 2 + len * u, y = yc - h / 2 + h * v;
    pos.push(sx * (fusHalfWidth(z, y) + 0.008), y, z);
    uv.push(sx > 0 ? 1 - u : u, v);   // reads left to right from either side (right side: nose is to the viewer's right)
  }
  for (let i = 0; i < nz; i++) for (let j = 0; j < ny; j++) {
    const a = i * (ny + 1) + j, b = a + ny + 1;
    sx > 0 ? idx.push(a, a + 1, b, b, a + 1, b + 1) : idx.push(a, b, a + 1, b, b + 1, a + 1);   // faces outward
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ liveries
// Paint is a texture laid on the fuselage skin (and the doors' outer skin) in side-view coordinates: u along the
// length (z), v = height between the keel and the top of the local section (0 keel .. 1 top). The same picture
// therefore follows the cowl, the cabin and the tapering tail cone on every LOD, costs no triangles and moves with
// the doors. Bands are drawn as polygons from y(z) edge curves in metres (pure functions, also used by the tests).
// Patterns are our own simple shapes; colors are generic. Defaults reproduce the original red-over-navy cheat lines.
export const LIVERY_PATTERNS = ['stripes', 'swoosh', 'two-tone', 'ribbon', 'chevron'];
export const LIVERY_PALETTES = [
  { name: 'red and navy', base: 0xf2f2ee, primary: 0x9c0d12, accent: 0x1d2a58 },
  { name: 'blue and gold', base: 0xf4f4ef, primary: 0x1d3c78, accent: 0xc9a227 },
  { name: 'teal and ochre', base: 0xf5f7f4, primary: 0x176b72, accent: 0xd0a446 },
  { name: 'brown and harvest gold', base: 0xf3ead2, primary: 0x6e3a1c, accent: 0xd9a22b },
  { name: 'green and copper', base: 0xeeeae0, primary: 0x2f5c3c, accent: 0xb06a30 },
  { name: 'charcoal and orange', base: 0xf0f0ee, primary: 0x363b42, accent: 0xe0702a },
];
export const DEFAULT_LIVERY = { pattern: 'stripes', colors: LIVERY_PALETTES[0] };
const PZ0 = -3.62, PZ1 = 4.08;   // painted length (u 0..1)
// edge curves: f = fraction of the lower half below the waterline (0 waterline .. 1 keel); s = fraction of the whole
// section height (0 keel .. 1 top); hgt(h0) = band height that shrinks with the tail cone (as the original stripes)
const yF = (f) => (z) => { const q = section(z); return q.wl - f * (q.wl - q.bot); };
const yS = (s) => (z) => { const q = section(z); return q.bot + s * (q.top - q.bot); };
const hgt = (h0) => (z) => h0 * Math.min(1, (section(z).top - section(z).bot) / 1.0);
const ramp = (z, a, b) => smooth((z - a) / (b - a));
// a band from its centre curve and height, between z0 and z1 (optional pointed ends over tip metres)
function band(c, h, z0, z1, key, { tip0 = 0, tip1 = 0 } = {}) {
  const k = (z) => (tip0 ? ramp(z, z0, z0 + tip0) : 1) * (tip1 ? 1 - ramp(z, z1 - tip1, z1) : 1);
  return { z0, z1, key, lo: (z) => c(z) - h(z) * k(z) / 2, hi: (z) => c(z) + h(z) * k(z) / 2 };
}
// per pattern: bands painted in order (later over earlier); fin: also paint the fin; spinner: spinner color
function patternBands(pattern) {
  switch (pattern) {
    case 'swoosh': {   // starts as a point behind the spinner at the waterline, sweeps down past the door, runs under the
      // marks and climbs the tail cone into the painted fin
      const c = (z) => z < 0.4 ? lerp(yF(0.05)(z), yF(0.5)(z), ramp(z, -3.4, -1.2)) : lerp(yF(0.5)(z), yF(0.66)(z), ramp(z, 0.4, 1.4));
      const cs = (z) => lerp(c(z), yS(0.7)(z), ramp(z, 2.15, 3.9));
      const hs = (z) => lerp(0.2, 0.13, ramp(z, -0.5, 1.2)) * Math.min(1, (section(z).top - section(z).bot) / 1.0) * (1 + 0.6 * ramp(z, 2.15, 3.6));
      const cA = (z) => cs(z) - hs(z) / 2 - 0.035 * Math.min(1, (section(z).top - section(z).bot) / 1.0);
      return { fin: true, spinner: 'primary', bands: [
        band(cs, hs, -3.45, 4.02, 'primary', { tip0: 1.6 }),
        band(cA, hgt(0.03), -2.6, 3.95, 'accent', { tip0: 1.0, tip1: 0.25 }),
      ] };
    }
    case 'two-tone': {   // lower body in the primary color up to a line under the cabin, accent pinstripe on the edge
      const edge = (z) => lerp(yF(0.35)(z), yF(0.68)(z), ramp(z, -0.6, 0.7));
      return { spinner: 'primary', bands: [
        { z0: PZ0, z1: PZ1, key: 'primary', lo: (z) => section(z).bot - 0.2, hi: edge },
        band((z) => edge(z) + 0.03, hgt(0.03), -3.5, 3.95, 'accent'),
      ] };
    }
    case 'ribbon': {   // a ribbon that twists along the side (its height swells and pinches), a thin accent line through it
      const ph = (z) => (z + 3.4) / 7.3 * 2.5 * Math.PI, H = (z) => Math.min(1, (section(z).top - section(z).bot) / 1.0);
      const c = (z) => lerp(yF(0.45)(z), yF(0.67)(z), ramp(z, -0.4, 0.6)) + 0.03 * Math.sin(ph(z)) * H(z);
      return { bands: [
        band(c, (z) => (0.05 + 0.14 * Math.abs(Math.cos(ph(z)))) * H(z), -3.35, 3.9, 'primary', { tip0: 0.3, tip1: 0.3 }),
        band(c, hgt(0.02), -3.3, 3.85, 'accent', { tip0: 0.2, tip1: 0.2 }),
      ] };
    }
    case 'chevron': {   // a cheat line that kinks up to a point at the door's rear edge, accent line under it
      const peak = (z) => Math.max(0, 1 - Math.abs(z < -0.95 ? (z + 0.95) / 2.4 : (z + 0.95) / 1.7));
      const c = (z) => yF(0.74)(z) + 0.36 * peak(z) ** 1.3 * Math.min(1, (section(z).top - section(z).bot) / 1.1);
      return { bands: [
        band(c, hgt(0.12), -3.4, 3.9, 'primary'),
        band((z) => c(z) - hgt(0.12)(z) / 2 - 0.035, hgt(0.03), -3.4, 3.9, 'accent'),
      ] };
    }
    default:   // stripes: the original cheat lines (primary over accent) rising toward the tail
      return { bands: [band(yF(0.6), hgt(0.09), -3.35, 3.85, 'primary'), band(yF(0.78), hgt(0.04), -3.35, 3.85, 'accent')] };
  }
}
export function normLivery({ pattern, colors } = {}) {
  const p = LIVERY_PATTERNS.includes(pattern) ? pattern : DEFAULT_LIVERY.pattern;
  return { pattern: p, colors: { ...DEFAULT_LIVERY.colors, ...(colors || {}) } };
}
// which paint is at (z, y) on the side: 'base' | 'primary' | 'accent' (the texture is drawn from the same bands)
export function liveryPaintAt(livery, z, y) {
  const { pattern } = normLivery(livery);
  let key = 'base';
  for (const b of patternBands(pattern).bands) if (z >= b.z0 && z <= b.z1 && y >= b.lo(z) && y <= b.hi(z)) key = b.key;
  return key;
}
const hexCss = (h) => '#' + (h >>> 0).toString(16).padStart(6, '0');
const lum = (h) => (0.2126 * ((h >> 16) & 255) + 0.7152 * ((h >> 8) & 255) + 0.0722 * (h & 255)) / 255;
// registration color: the darkest of the livery colors, so it contrasts with the base (14 CFR 45.21(c))
export const marksColor = (colors) => [colors.accent, colors.primary, 0x1d2a58].filter((c) => lum(colors.base) - lum(c) > 0.45).sort((a, b) => lum(a) - lum(b))[0] ?? 0x1d2a58;
const PAINT = new Map();   // one texture per livery, shared by every LOD level and every copy
function paintTexture(livery) {
  const { pattern, colors } = livery, key = `${pattern}|${colors.base}|${colors.primary}|${colors.accent}`;
  if (PAINT.has(key)) return PAINT.get(key);
  const W = 1024, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = hexCss(colors.base); g.fillRect(0, 0, W, H);
  const px = (z, y) => { const q = section(z); return [(z - PZ0) / (PZ1 - PZ0) * W, (1 - (y - q.bot) / (q.top - q.bot)) * H]; };
  for (const b of patternBands(pattern).bands) {
    const n = Math.max(8, Math.ceil((b.z1 - b.z0) / 0.03)), zs = [];
    for (let i = 0; i <= n; i++) zs.push(b.z0 + (b.z1 - b.z0) * i / n);
    g.fillStyle = hexCss(colors[b.key]); g.beginPath();
    zs.forEach((z, i) => { const [x, y] = px(z, b.lo(z)); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    for (let i = zs.length - 1; i >= 0; i--) { const [x, y] = px(zs[i], b.hi(zs[i])); g.lineTo(x, y); }
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  const mat = new THREE.MeshLambertMaterial({ map: t });
  PAINT.set(key, mat);
  return mat;
}
// side-view paint coordinates for fuselage skin geometry (model-frame rest positions)
function paintUV(geo) {
  const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), q = section(z);
    uv[i * 2] = (z - PZ0) / (PZ1 - PZ0); uv[i * 2 + 1] = clamp((p.getY(i) - q.bot) / (q.top - q.bot), 0, 1);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
// made-up registration: N0 + 2 digits + a letter, five characters like N0WRN (US marks never start with 0, so it
// can't be a real one; same length, so the marks keep their place between the wing and the stabilizer)
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // no I or O, as on US marks
function hashSeed(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return h >>> 0;
}
export function registrationFromSeed(seed) {
  const h = hashSeed('reg:' + seed);
  return `N0${String(10 + (h % 90))}${LETTERS[(h >>> 8) % 24]}`;
}
export function liveryFromSeed(seed) {
  const h = hashSeed(seed);
  return { registration: registrationFromSeed(seed), pattern: LIVERY_PATTERNS[h % LIVERY_PATTERNS.length], colors: { ...LIVERY_PALETTES[(h >>> 7) % LIVERY_PALETTES.length] } };
}

// ------------------------------------------------------------------ lights
let GLOW_TEX = null;
function glowTex() {
  if (GLOW_TEX) return GLOW_TEX;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  GLOW_TEX = new THREE.CanvasTexture(c);
  return GLOW_TEX;
}
function glowPoints(list, size) {   // list: [[x, y, z, hex]]
  const pos = [], col = [];
  for (const [x, y, z, hex] of list) { pos.push(x, y, z); const c = new THREE.Color(hex); col.push(c.r, c.g, c.b); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ size, map: glowTex(), vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false, fog: false }));
  p.frustumCulled = false; p.visible = false; p.renderOrder = 5; p.userData.size0 = size;
  return p;
}
// light positions (model frame); the sim reads LIGHTS.landing for its beam
export const LIGHTS = {
  navL: [-5.47, 2.46, -1.84], navR: [5.47, 2.46, -1.84], strobeL: [-5.48, 2.46, -1.62], strobeR: [5.48, 2.46, -1.62],
  tail: [0, 1.83, 4.3], beacon: [0, 2.8, 3.92], landing: [-2.35, 2.3, -2.03],
};
// strobe: double flash every 1.2 s (two 50 ms flashes 140 ms apart); beacon: one 120 ms flash per second
export const strobeOn = (t) => { const p = ((t % 1.2) + 1.2) % 1.2; return p < 0.05 || (p > 0.14 && p < 0.19); };
export const beaconOn = (t) => { const p = (((t + 0.5) % 1.0) + 1.0) % 1.0; return p < 0.12; };

// ------------------------------------------------------------------ hinged parts
// a pivot group at p0 turning about the axis p0 -> p1; geometry built in model coordinates goes in its kit
function hinge(parent, p0, p1, max) {
  const g = new THREE.Group(); g.position.copy(p0);
  const inner = new THREE.Group(); inner.position.copy(p0).multiplyScalar(-1); g.add(inner);
  parent.add(g);
  return { g, inner, p0: p0.clone(), axis: new THREE.Vector3().subVectors(p1, p0).normalize(), max, kit: new Kit() };
}
const turn = (h, ang) => { if (h) h.g.quaternion.setFromAxisAngle(h.axis, ang); };
// flaps run aft and down on their tracks as they lower (single-slotted, like the type's electric flaps), so a slot
// opens behind the wing at 20-30 deg instead of the flap just pivoting about the spar
const FLAP_SLIDE = new THREE.Vector3(0, -0.035, 0.15);   // at full travel (30 deg): 15 cm aft, 3.5 cm down
const slide = (h, t) => { if (h && h.slide) h.g.position.copy(h.p0).addScaledVector(h.slide, t); };

// ------------------------------------------------------------------ the model
export function buildPlaneV2({ lod = 'near', doorsOpen = 0, flaps = 0, lights = false, registration = REGISTRATION, pattern, colors } = {}) {
  const d = planeDetail(lod);
  const g = new THREE.Group();
  const k = new Kit();
  const livery = normLivery({ pattern, colors }), pb = patternBands(livery.pattern), C = livery.colors;
  const paint = paintTexture(livery);   // fuselage skin + door skins (side-view texture, see liveries)
  const white = lam(C.base), red = lam(C.primary), dark = lam(0x2a2d31), black = phong(0x141414, { shininess: 30 });
  const interior = lam(0x57534c), seat = lam(0x3f444c);
  const glass = phong(0x172636, { shininess: 120, specular: 0xcccccc, transparent: true, opacity: 0.78, depthWrite: false });
  const metal = phong(0xb8bcc2, { shininess: 90, specular: 0xdddddd });
  const rig = { detail: PLANE_LOD_NAMES[d], hinges: {}, doors: {}, lights: {}, livery: { ...livery, registration } };

  // ---- fuselage: one skin with the windshield, rear windows and door openings cut from it
  const F = fuselageGrid(d);
  k.add(paint, paintUV(gridGeo(F.P, (i, j) => F.region(i, j) === 'skin')));
  k.add(glass, gridGeo(F.P, (i, j) => F.region(i, j) === 'ws'));
  k.add(glass, gridGeo(F.P, (i, j) => F.region(i, j) === 'rearSide'));
  k.add(glass, gridGeo(F.P, (i, j) => F.region(i, j) === 'rearTop'));
  // nose cap (cowl front face) with the two round inlets beside the spinner
  {
    const z = K[0][0], ring = F.P[0], N = ring.length;
    const pos = [0, 1.3, z], idx = [];
    for (const p of ring) pos.push(p[0], p[1], p[2]);
    for (let j = 0; j < N; j++) idx.push(0, 1 + ((j + 1) % N), 1 + j);
    const cap = new THREE.BufferGeometry(); cap.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); cap.setIndex(idx); cap.computeVertexNormals();
    k.add(paint, paintUV(cap));
    for (const sx of [-1, 1]) k.add(black, xf(new THREE.CircleGeometry(0.085, sg(14, d, 8)), sx * 0.17, 1.42, z - 0.004, 0, Math.PI, 0));
  }
  // cabin interior (seen through the glass, from the cockpit and through open doors): liner with the same openings,
  // instrument panel and glare shield, seats; inward-facing so the cockpit camera sees it from inside
  if (d <= 2) {
    const L = fuselageGrid(d, 0.025);
    const iMax = d <= 1 ? L.I.RT1 : L.I.TE;
    k.add(interior, gridGeo(L.P, (i, j) => i >= L.I.WB && i < iMax && L.region(i, j) === 'skin', { flip: true }));
    const ring = L.P[iMax], N = ring.length, zc = ring[0][2];   // rear bulkhead (faces forward)
    const pos = [0, section(zc).wl, zc], idx = [];
    for (const p of ring) pos.push(p[0], p[1], p[2]);
    for (let j = 0; j < N; j++) idx.push(0, 1 + j, 1 + ((j + 1) % N));
    const bh = new THREE.BufferGeometry(); bh.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); bh.setIndex(idx); bh.computeVertexNormals();
    k.add(interior, bh);
    {   // firewall (faces aft, glare-shield dark): the cowl skin is one-sided, so without it the pilot saw the hub and
      // the lower prop through the inside of the cowl below the windshield base
      const fw = L.P[L.I.WB], zf = fw[0][2], M = fw.length, fp = [0, section(zf).wl, zf], fi = [];
      for (const p of fw) fp.push(p[0], p[1], p[2]);
      for (let j = 0; j < M; j++) fi.push(0, 1 + j, 1 + ((j + 1) % M));
      const fwg = new THREE.BufferGeometry(); fwg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3)); fwg.setIndex(fi); fwg.computeVertexNormals();
      k.add(dark, fwg);
    }
    k.add(dark, xf(new THREE.BoxGeometry(1.04, 0.46, 0.06), 0, 1.58, -2.3));     // instrument panel
    k.add(dark, xf(new THREE.BoxGeometry(1.04, 0.025, 0.2), 0, 1.82, -2.37));    // glare shield
    if (d <= 1) {
      for (const sx of [-1, 1]) {
        k.add(seat, xf(new THREE.BoxGeometry(0.44, 0.1, 0.46), sx * 0.27, 1.26, -1.35));
        k.add(seat, xf(new THREE.BoxGeometry(0.44, 0.62, 0.09), sx * 0.27, 1.6, -1.08, -0.18, 0, 0));
        k.add(dark, rodGeo(V(sx * 0.27, 1.5, -2.27), V(sx * 0.27, 1.5, -2.08), 0.012, 0.012, 5));   // yokes
        k.add(dark, xf(new THREE.BoxGeometry(0.26, 0.05, 0.03), sx * 0.27, 1.52, -2.07));
      }
      k.add(seat, xf(new THREE.BoxGeometry(0.98, 0.1, 0.46), 0, 1.3, -0.5));
      k.add(seat, xf(new THREE.BoxGeometry(0.98, 0.6, 0.09), 0, 1.62, -0.24, -0.15, 0, 0));
    }
  }
  // ---- doors: left and right, hinged at the front edge (leaning with the A-pillar), window moving with them
  const edgeMat = lam(0xd8d8d2, { side: THREE.DoubleSide });
  for (const sx of [-1, 1]) {
    const pTop = V(...fusPoint(DOOR_Z0(A_RT), A_RT, sx)), pBot = V(...fusPoint(DOOR_Z0(A_DB), A_DB, sx));
    const h = hinge(g, pTop, pBot, 1.15);
    const { a } = sideAngles(-1.5, d);
    const rows = a.filter((v) => v >= A_DB - 1e-6 && v <= A_RT + 1e-6);
    const nIn = [4, 3, 2, 1][d];
    const cols = (aa) => { const z0 = DOOR_Z0(aa), z1 = Z_DR, c = [z0, z0 + DOOR_FRAME]; for (let i = 1; i <= nIn; i++) c.push(lerp(z0 + DOOR_FRAME, z1 - DOOR_FRAME, i / (nIn + 1))); c.push(z1 - DOOR_FRAME, z1); return c; };
    const mk = (inset) => rows.map((aa) => cols(aa).map((z) => fusPoint(z, aa, sx, inset)));
    const O = mk(0), Iw = mk(0.03);
    const C = O[0].length, R = rows.length;
    const isWin = (r, c) => rows[r] >= A_SILL - 1e-6 && rows[r + 1] <= A_WT + 1e-6 && c >= 1 && c < C - 2;
    // rows run up, columns aft: on the right side (row x col) points inward, so flip there
    h.kit.add(paint, paintUV(gridGeo(O, (r, c) => !isWin(r, c), { flip: sx > 0, wrap: false })));
    h.kit.add(glass, gridGeo(O, (r, c) => isWin(r, c), { flip: sx > 0, wrap: false }));
    if (d <= 2) {
      h.kit.add(interior, gridGeo(Iw, (r, c) => !isWin(r, c), { flip: sx < 0, wrap: false }));
      // door edge (its thickness) all round
      const loop = [];
      for (let r = 0; r < R; r++) loop.push([O[r][0], Iw[r][0]]);
      for (let c = 1; c < C; c++) loop.push([O[R - 1][c], Iw[R - 1][c]]);
      for (let r = R - 2; r >= 0; r--) loop.push([O[r][C - 1], Iw[r][C - 1]]);
      for (let c = C - 2; c >= 0; c--) loop.push([O[0][c], Iw[0][c]]);
      const pos = [], idx = [];
      loop.forEach(([o, i]) => pos.push(...o, ...i));
      for (let q = 0; q < loop.length - 1; q++) { const b = q * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
      const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); eg.setIndex(idx); eg.computeVertexNormals();
      h.kit.add(edgeMat, eg);
      if (d <= 1) h.kit.add(metal, xf(new THREE.BoxGeometry(0.02, 0.025, 0.12), sx * (fusHalfWidth(-1.1, 1.62) + 0.015), 1.62, -1.1));   // handle
    }
    h.kit.build(h.inner);
    rig.doors[sx < 0 ? 'L' : 'R'] = { ...h, side: sx };
  }

  // ---- wing: continuous over the roof; main box to 74 % chord; flaps inboard, ailerons outboard; red tips
  const n = sg(14, d, 6), nAft = Math.max(3, n >> 1);
  const secMain = airfoil(0.02, 0.4, 0.12, 0, 0.74, n), secAft = airfoil(0.02, 0.4, 0.12, 0.75, 1, nAft);
  for (const sx of [-1, 1]) {
    k.add(white, surface(wingStations(sx, 0, 5.38), secMain, sx < 0 ? { capEnd: false } : { capStart: false }));
    k.add(white, surface(wingStations(sx, 0, 0.6), secAft, sx < 0 ? { capEnd: false } : { capStart: false }));   // fixed piece over the cabin
    k.add(red, surface(wingStations(sx, 5.38, 5.47), airfoil(0.02, 0.4, 0.12, 0, 1, n)));
    const side = sx < 0 ? 'L' : 'R';
    for (const [name, x0, x1, max] of [['flap', 0.62, 3.0, 0.52], ['aileron', 3.05, 5.25, 0.35]]) {
      const hp = (x) => wingPoint(sx * x, 0.75, true).lerp(wingPoint(sx * x, 0.75, false), 0.5);
      const hh = hinge(g, hp(x0), hp(x1), max);
      hh.kit.add(white, surface(wingStations(sx, x0, x1), secAft));
      hh.kit.build(hh.inner);
      rig.hinges[name + side] = { ...hh, side: sx, slide: name === 'flap' ? FLAP_SLIDE : null };
    }
    // lift strut (streamlined) from the lower fuselage below the door to the wing, and the jury strut
    const s0 = V(sx * (fusHalfWidth(-1.22, 1.04) - 0.02), 1.04, -1.22), s1 = wingPoint(sx * 2.7, 0.3, false).add(V(0, -0.02, 0));
    k.add(white, loft([{ p: s0.toArray(), rx: 0.05, ry: 0.02 }, { p: s1.toArray(), rx: 0.045, ry: 0.018 }], d <= 1 ? 8 : 6, { up: V(0, 0, 1) }));
    if (d <= 2) k.add(white, rodGeo(s0.clone().lerp(s1, 0.55), wingPoint(sx * 1.6, 0.3, false), 0.014, 0.014, 4));
    // root fillet: closes the crevice between the cabin roof shoulder and the wing underside
    const nf = sg(8, d, 3), fp = [];
    for (let i = 0; i <= nf; i++) {
      const f = lerp(0.04, 0.96, i / nf), w = wingAt(0), z = w.zLE + f * w.chord;
      const pr = fusPoint(z, A_RT, sx), wy = wingPoint(0.62, f, false).y;
      fp.push([pr, [lerp(pr[0], sx * 0.62, 0.5), lerp(pr[1], wy, 0.75), z], [sx * 0.62, wy - 0.004, z]]);
    }
    k.add(white, gridGeo(fp, () => true, { wrap: false, flip: sx > 0 }));
    k.add(new THREE.MeshBasicMaterial({ color: sx < 0 ? 0xff2020 : 0x20ff40 }), xf(new THREE.SphereGeometry(0.045, 8, 6), ...LIGHTS[sx < 0 ? 'navL' : 'navR']));
    if (d <= 2) {   // fuel filler cap on top of each wing near the root
      const fc = wingPoint(sx * 1.9, 0.3, true);
      k.add(dark, rodGeo(fc, fc.clone().add(V(0, 0.025, 0)), 0.035, 0.035, sg(10, d, 6)));
    }
  }
  const strobeMat = new THREE.MeshBasicMaterial({ color: 0xbfc4c8 });
  for (const s of ['strobeL', 'strobeR']) k.add(strobeMat, xf(new THREE.SphereGeometry(0.035, 6, 4), ...LIGHTS[s]));
  const landingMat = new THREE.MeshBasicMaterial({ color: 0xd9d4c0 });
  if (d <= 2) k.add(landingMat, xf(new THREE.CircleGeometry(0.07, 10), ...LIGHTS.landing, 0, Math.PI, 0));
  // sensors on the left wing: pitot tube under the wing, stall-warning inlet in the leading edge
  if (d <= 1) {
    const pm = wingPoint(-3.2, 0.2, false);
    k.add(metal, xf(new THREE.BoxGeometry(0.02, 0.09, 0.08), pm.x, pm.y - 0.045, pm.z));
    k.add(metal, rodGeo(V(pm.x, pm.y - 0.09, pm.z + 0.03), V(pm.x, pm.y - 0.09, pm.z - 0.32), 0.008, 0.008, 6));
    const sw = wingPoint(-1.55, 0.0, true);
    k.add(black, xf(new THREE.BoxGeometry(0.09, 0.022, 0.02), sw.x, sw.y - 0.012, sw.z - 0.004));
  }

  // ---- tail: stabilizer + elevator, swept fin with a dorsal fillet, rudder
  const nT = Math.max(4, n >> 1);
  const hsAt = (x) => { const c = 1.15 - (Math.abs(x) / 1.75) * 0.35; return { x, y: 1.79, zLE: 3.2 + (1.15 - c) * 0.5, chord: c }; };
  for (const sx of [-1, 1]) {
    const st = [0.04, 1.75].map((x) => hsAt(sx * x));
    k.add(white, surface(sx < 0 ? st.reverse() : st, airfoil(0, 0.4, 0.1, 0, 0.62, nT)));
    const hp = (x) => { const s = hsAt(sx * x); return V(sx * x, s.y, s.zLE + 0.63 * s.chord); };
    const hh = hinge(g, hp(0.08), hp(1.72), 0.4);
    const est = [0.08, 1.72].map((x) => hsAt(sx * x));
    hh.kit.add(red, surface(sx < 0 ? est.reverse() : est, airfoil(0, 0.4, 0.1, 0.64, 1, nT)));
    hh.kit.build(hh.inner);
    rig.hinges['elevator' + (sx < 0 ? 'L' : 'R')] = hh;
  }
  const finSt = [{ x: 1.8, zLE: 3.22, chord: 0.8 }, { x: 2.3, zLE: 3.52, chord: 0.52 }, { x: 2.74, zLE: 3.8, chord: 0.24 }];
  k.add(pb.fin ? red : white, surface(finSt, airfoil(0, 0.4, 0.1, 0, 1, nT), { vertical: true }));
  {   // dorsal fillet: a low thin blade ahead of the fin, blended into the tail-cone top
    const pts = [[2.35, 0], [3.0, 0.07], [3.3, 0.18], [3.45, 0.26], [3.45, 0]];
    const pos = [], idx = [], m = pts.length;
    for (const sxx of [-1, 1]) for (const [z, hgt] of pts) pos.push(sxx * Math.max(0.006, 0.03 * (1 - hgt / 0.3)), section(z).top - 0.02 + hgt, z);
    for (let i = 0; i < m - 1; i++) idx.push(i, i + 1, m + i, i + 1, m + i + 1, m + i);
    for (let i = 1; i < m - 2; i++) { idx.push(0, i, i + 1); idx.push(m, m + i + 1, m + i); }
    const df = new THREE.BufferGeometry(); df.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); df.setIndex(idx);
    const dn = df.toNonIndexed(); dn.computeVertexNormals();
    k.add(edgeMat, dn);
  }
  {
    const hh = hinge(g, V(0, 2.72, 4.04), V(0, 1.8, 4.02), 0.4);
    hh.kit.add(red, surface([{ x: 1.8, zLE: 4.02, chord: 0.27 }, { x: 2.72, zLE: 4.04, chord: 0.2 }], airfoil(0, 0.4, 0.12, 0, 1, nT), { vertical: true }));
    hh.kit.build(hh.inner);
    rig.hinges.rudder = hh;
  }
  k.add(new THREE.MeshBasicMaterial({ color: 0xffffff }), xf(new THREE.SphereGeometry(0.03, 6, 4), ...LIGHTS.tail));
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x8a1810 });
  k.add(beaconMat, xf(new THREE.CylinderGeometry(0.035, 0.04, 0.08, 8), ...LIGHTS.beacon));

  // ---- exhaust stack, static port; antennas
  if (d <= 2) k.add(metal, rodGeo(V(0.16, 0.96, -2.95), V(0.18, 0.86, -2.85), 0.028, 0.028, 6));
  if (d <= 1) {
    k.add(black, xf(new THREE.CircleGeometry(0.018, 8), -(fusHalfWidth(-2.45, 1.5) + 0.002), 1.5, -2.45, 0, -Math.PI / 2, 0));   // static port
    const roof = wingPoint(0, 0.55, true);
    k.add(dark, rodGeo(roof, roof.clone().add(V(0, 0.42, 0.22)), 0.01, 0.004, 4));                  // com 1 whip (cabin top)
    const belly = V(0, section(-0.4).bot, -0.4);
    k.add(dark, rodGeo(belly, belly.clone().add(V(0, -0.3, 0.16)), 0.009, 0.004, 4));                // com 2 whip (belly)
    k.add(dark, xf(new THREE.BoxGeometry(0.012, 0.09, 0.05), 0, section(0.6).bot - 0.04, 0.6, 0.35, 0, 0));   // transponder blade
    const elt = V(0, section(1.9).top, 1.9);
    k.add(dark, rodGeo(elt, elt.clone().add(V(0, 0.2, 0.08)), 0.008, 0.004, 4));                     // ELT whip on the tail cone
  }

  // ---- landing gear: spring-steel main legs, nose oleo + steerable fork, wheels with fairings
  // published: wheelbase 65 in (1.65 m), track 100.4 in (2.55 m); nose strut on the firewall
  const wheel = (kit, x, y, z, rw, wid) => {
    kit.add(black, xf(new THREE.CylinderGeometry(rw, rw, wid, sg(18, d, 8)), x, y, z, 0, 0, Math.PI / 2));
    kit.add(metal, xf(new THREE.CylinderGeometry(rw * 0.45, rw * 0.45, wid + 0.02, sg(10, d, 6)), x, y, z, 0, 0, Math.PI / 2));
    if (d <= 2) {
      kit.add(white, loft([
        { p: [x, y + 0.03, z - rw * 1.5], rx: 0.04, ry: 0.04 },
        { p: [x, y + 0.04, z - rw * 0.9], rx: wid * 0.75, ry: rw * 0.8 },
        { p: [x, y + 0.05, z + rw * 0.2], rx: wid * 0.85, ry: rw * 0.88 },
        { p: [x, y + 0.07, z + rw * 1.4], rx: wid * 0.5, ry: rw * 0.5 },
        { p: [x, y + 0.09, z + rw * 2.1], rx: 0.02, ry: 0.03 },
      ], sg(12, d, 6)));
    }
  };
  const MAIN_Z = -1.15, MAIN_X = 1.275, MAIN_R = 0.22, NOSE_Z = -2.8, NOSE_R = 0.18;
  for (const sx of [-1, 1]) {
    k.add(metal, loft([{ p: [sx * 0.36, section(-1.22).bot + 0.04, -1.22], rx: 0.055, ry: 0.03 }, { p: [sx * (MAIN_X - 0.1), MAIN_R + 0.02, MAIN_Z], rx: 0.04, ry: 0.022 }], 6, { up: V(0, 0, 1) }));
    wheel(k, sx * MAIN_X, MAIN_R, MAIN_Z, MAIN_R, 0.15);
  }
  const noseTop = V(0, section(-2.68).bot + 0.05, -2.68), noseBot = V(0, 0.44, -2.78);
  k.add(metal, rodGeo(noseTop, noseBot, 0.04, 0.035, 8));
  {
    const hh = hinge(g, noseBot, noseTop, 0.5);   // steering about the oleo axis
    for (const fx of [-0.06, 0.06]) hh.kit.add(metal, rodGeo(V(fx, 0.45, -2.78), V(fx, NOSE_R, NOSE_Z), 0.016, 0.016, 5));
    hh.kit.add(metal, xf(new THREE.BoxGeometry(0.16, 0.04, 0.08), 0, 0.46, -2.78));
    wheel(hh.kit, 0, NOSE_R, NOSE_Z, NOSE_R, 0.12);
    hh.kit.build(hh.inner);
    rig.hinges.nose = hh;
  }
  rig.gear = { wheelbase: MAIN_Z - NOSE_Z, track: 2 * MAIN_X, mainZ: MAIN_Z, noseZ: NOSE_Z, mainR: MAIN_R, noseR: NOSE_R };
  if (d <= 1) for (const sx of [-1, 1]) k.add(metal, rodGeo(V(sx * 0.5, 1.02, -1.0), V(sx * 0.68, 0.74, -1.0), 0.014, 0.014, 4));   // steps

  k.build(g);

  // ---- registration marks on both sides of the aft fuselage (14 CFR 45.25(b)(2), 45.29(b)(1): 12 in)
  if (d <= 2) {
    const { tex, len, h } = marksTexture(registration, hexCss(marksColor(C)));
    const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.3, polygonOffset: true, polygonOffsetFactor: -2 });
    const zc = 1.35, yc = 1.735;   // glyphs y 1.58..1.89, above the stripes
    for (const sx of [-1, 1]) g.add(new THREE.Mesh(marksPatch(sx, zc, yc, len, h, sg(12, d, 6), 3), mat));
    rig.marks = { z0: zc - len / 2, z1: zc + len / 2, height: MARK_H, charWidth: MARK_W, gap: MARK_GAP };
  }

  // ---- propeller: spinner + two twisted, tapered blades (spins about z); about 75 in diameter
  const prop = new THREE.Group(); prop.position.set(0, 1.3, -3.6); g.add(prop);
  const pk = new Kit(), bk = new Kit();   // spinner (always solid) / blades (fade out into the disc, prop-disc.js)
  const bladeMat = phong(0x141414, { shininess: 30, transparent: true }), tipMat = lam(0xd8c020, { transparent: true });
  pk.add(pb.spinner ? red : white, xf(new THREE.ConeGeometry(0.19, 0.34, sg(16, d, 8)), 0, 0, -0.17, -Math.PI / 2, 0, 0));
  for (const s of [-1, 1]) {
    const blade = new THREE.BoxGeometry(0.88, 0.035, 0.13, d <= 1 ? 8 : 3, 1, 1);
    const p = blade.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + 0.51, t = x / 0.95;
      const width = 1.0 - 0.45 * t * t, twist = (0.55 - 0.4 * t) * s;
      const y = p.getY(i), z = p.getZ(i) * width - 0.06;
      p.setXYZ(i, s * x, y * Math.cos(twist) - z * Math.sin(twist), y * Math.sin(twist) + z * Math.cos(twist));
    }
    blade.computeVertexNormals();
    bk.add(bladeMat, blade);
    if (d <= 2) bk.add(tipMat, xf(new THREE.BoxGeometry(0.06, 0.04, 0.1), s * 0.92, 0, -0.06));
  }
  pk.build(prop);
  rig.prop = prop;
  rig.propBlades = bk.build(); rig.propBlades.userData.mats = [bladeMat, tipMat]; rig.propBlades.userData.mat = bladeMat;
  prop.add(rig.propBlades);
  rig.propDisc = buildPropDisc(d); rig.propDisc.position.set(0, 1.3, -3.66); g.add(rig.propDisc);

  // ---- light glows (night: nav + tail steady, strobes double flash, beacon flash, landing light)
  const sz = [1, 1, 1.4, 2.2][d];
  rig.lights = {
    nav: glowPoints([[...LIGHTS.navL, 0xff2a20], [...LIGHTS.navR, 0x30ff50], [...LIGHTS.tail, 0xffffff]], 1.6 * sz),
    strobe: glowPoints([[...LIGHTS.strobeL, 0xffffff], [...LIGHTS.strobeR, 0xffffff]], 4.5 * sz),
    beacon: glowPoints([[...LIGHTS.beacon, 0xff2a1a]], 3.2 * sz),
    landing: glowPoints([[LIGHTS.landing[0], LIGHTS.landing[1], LIGHTS.landing[2] - 0.05, 0xfff2d0]], 2.6 * sz),
    strobeMat, beaconMat, landingMat,
  };
  for (const kk of ['nav', 'strobe', 'beacon', 'landing']) g.add(rig.lights[kk]);
  // pilot's eye (left seat): over the seat, 46 in aft of the firewall (published front-seat arm 37 in, range 34-46,
  // is the occupant's centre of mass; hips and eyes sit a few inches aft of it) and 0.76 m over the cushion (median
  // seated eye height); 2.3 m from the prop hub, about 7 deg over the nose, about 0.17 m under the headliner
  rig.cockpit = V(-0.27, 2.07, -1.45);
  g.name = 'plane-v2';
  g.userData.rig = rig;
  applyPlaneState(rig, { flaps, doors: doorsOpen, night: !!lights, strobes: !!lights, beacon: !!lights, nav: !!lights, landing: !!lights, t: 0 });
  return { group: g, prop, rig };
}

// pose the moving parts and switch the lights; missing fields keep their neutral value
export function applyPlaneState(rig, s = {}) {
  const H = rig.hinges;
  const el = clamp(s.elevator || 0, -1, 1), ai = clamp(s.aileron || 0, -1, 1), ru = clamp(s.rudder || 0, -1, 1);
  const sgx = (h) => Math.sign(h.axis.x) || 1;
  // elevator: pull (elevator > 0) = trailing edge up
  for (const kk of ['elevatorL', 'elevatorR']) if (H[kk]) turn(H[kk], -el * H[kk].max * sgx(H[kk]));
  // roll right (aileron > 0): right aileron up, left aileron down (down travel a little less, like the real one)
  if (H.aileronR) turn(H.aileronR, -ai * (ai > 0 ? 1 : 0.75) * H.aileronR.max * sgx(H.aileronR));
  if (H.aileronL) turn(H.aileronL, ai * (ai > 0 ? 0.75 : 1) * H.aileronL.max * sgx(H.aileronL));
  const fl = clamp((s.flaps || 0) * Math.PI / 180, 0, 0.53);
  if (H.flapL) { turn(H.flapL, fl * sgx(H.flapL)); slide(H.flapL, Math.sqrt(fl / 0.5236)); }
  if (H.flapR) { turn(H.flapR, fl * sgx(H.flapR)); slide(H.flapR, Math.sqrt(fl / 0.5236)); }
  // rudder right = trailing edge to the right (+x); the nose wheel steers with the pedals
  if (H.rudder) turn(H.rudder, -ru * H.rudder.max);
  if (H.nose) turn(H.nose, clamp(s.steer || 0, -1, 1) * H.nose.max);
  const dr = clamp(s.doors || 0, 0, 1);
  for (const D of Object.values(rig.doors)) turn(D, -dr * D.max * D.side);
  if (rig.prop && s.prop !== undefined) rig.prop.rotation.z = s.prop;
  if (s.rpm !== undefined) applyPropBlend(rig, s.rpm, s.prop || 0);   // running: blades blur into a faint disc
  const L = rig.lights, t = s.t || 0, night = !!s.night;
  if (L.nav) {
    const st = !!s.strobes && strobeOn(t), bc = !!s.beacon && beaconOn(t);
    L.nav.visible = !!s.nav && night;
    L.strobe.visible = st;
    L.strobe.material.size = L.strobe.userData.size0 * (night ? 1 : 0.45);   // smaller by day, still seen
    L.beacon.visible = bc && night;
    L.landing.visible = !!s.landing && night;
    L.strobeMat.color.setHex(st ? 0xffffff : 0xbfc4c8);
    L.beaconMat.color.setHex(bc ? 0xff3020 : 0x8a1810);
    L.landingMat.color.setHex(s.landing ? 0xfffbe8 : 0xd9d4c0);
  }
}

// the four detail levels in one THREE.LOD; state set once is applied to the visible level as the LOD updates
export function planeV2LOD(opts = {}) {
  const lod = new THREE.LOD();
  lod.rigs = [];
  PLANE_LOD_NAMES.forEach((name, i) => {
    const b = buildPlaneV2({ ...opts, lod: name });
    lod.addLevel(b.group, (opts.dists || PLANE_LOD_DIST)[i]);
    lod.rigs.push(b.rig);
  });
  lod.planeState = {};
  lod.setPlaneState = (s) => { lod.planeState = s; for (const r of lod.rigs) applyPlaneState(r, s); };
  const up = lod.update.bind(lod);
  lod.update = (camera) => {
    up(camera);
    const r = lod.rigs[lod.getCurrentLevel()];
    if (r) applyPlaneState(r, lod.planeState);
  };
  lod.name = 'plane-v2-lod';
  return lod;
}

// Blueprint Hold builder: lod 'auto' = all four levels (THREE.LOD), or one pinned level
export const planeV2 = (p = {}) => {
  const liv = p.seed ? liveryFromSeed(p.seed) : {};
  const opts = { doorsOpen: p.doorsOpen ?? 0, flaps: p.flaps ?? 0, lights: !!p.lights, registration: p.registration || liv.registration || REGISTRATION,
    pattern: p.pattern || liv.pattern, colors: p.colors || liv.colors };
  if (p.lod && p.lod !== 'auto') return buildPlaneV2({ ...opts, lod: p.lod }).group;
  const l = planeV2LOD(opts);
  l.setPlaneState({ flaps: opts.flaps, doors: opts.doorsOpen, night: opts.lights, nav: opts.lights, strobes: opts.lights, beacon: opts.lights, landing: opts.lights, t: 0 });
  return l;
};

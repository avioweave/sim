// v2 train (Blueprint Hold model v2): a generic six-axle diesel road switcher and four freight cars (boxcar, covered
// hopper, tank car, boxcar) in the same frame as the sim's Train cars: forward -z, +y up, y = 0 at the top of the rail.
// Locomotive 20 m (v1's length), cars 16 m. Trucks with side frames, springs and wheelsets, knuckle couplers, end
// platforms, steps, ladders, handrails, cab windows, headlights, ditch lights and number boards, radiator fans,
// fuel tank and air reservoirs. Made-up road name, no real railroad names, logos or reporting marks.
//   buildLocoV2({lod}) -> Group     buildFreightCarV2(i, {lod}) -> Group     (i = 0..3 as v1's cars[1..4])
//   buildTrackV2(length, {lod}) -> Group  (a short display track: rails, tie plates, ties, ballast)
import * as THREE from 'three';
import { V, lam, phong, xf, rodGeo, loft, profileGeo, Kit, withLOD, textTexture, decal } from './kit.js';

const SEG = [1, 0.6, 0.35];
const sg = (n, lod, min = 3) => Math.max(min, Math.round(n * SEG[lod]));
export const ROAD_NAME = 'WARREN VALLEY';
const GAUGE = 1.435;

const MAT = {
  blue: lam(0x1f2a36), cream: lam(0xd8d2c0), deck: lam(0x2b2d30), black: lam(0x151618), steel: phong(0x5c6066, { shininess: 50 }),
  wheel: phong(0x3a3a3c, { shininess: 60, specular: 0x888888 }), yellow: lam(0xe0b21a), glass: phong(0x2a4256, { shininess: 110, specular: 0xbbbbbb }),
  lamp: lam(0xfff1b0, { emissive: 0x887040 }), ditch: lam(0xfff6d8, { emissive: 0x806a40 }), red: lam(0xa01010, { emissive: 0x300000 }),
  grille: lam(0x0e0f10), rail: phong(0x8e8f92, { shininess: 80 }), tie: lam(0x4a3b2e), ballast: lam(0x7b7066),
};
const CAR = [
  { type: 'boxcar', color: 0x6b3b2a, number: '51225' },
  { type: 'hopper', color: 0x31523e, number: '60412' },
  { type: 'tank', color: 0x5d5a55, number: '72031' },
  { type: 'boxcar', color: 0x6b3b2a, number: '51807' },
];

// ---------------------------------------------------------------- shared running gear
function wheelset(k, z, lod, r = 0.46) {
  for (const sx of [-1, 1]) {
    k.add(MAT.wheel, xf(new THREE.CylinderGeometry(r, r, 0.14, sg(18, lod, 8)), sx * GAUGE / 2, r, z, 0, 0, Math.PI / 2));
    if (lod < 2) k.add(MAT.wheel, xf(new THREE.CylinderGeometry(r + 0.035, r + 0.035, 0.03, sg(18, lod, 8)), sx * (GAUGE / 2 - 0.08), r, z, 0, 0, Math.PI / 2));   // flange
  }
  k.add(MAT.steel, xf(new THREE.CylinderGeometry(0.08, 0.08, GAUGE + 0.3, 8), 0, r, z, 0, 0, Math.PI / 2));
}

// a truck (bogie): side frames with spring nests and journal boxes, bolster, n axles at the given spacing
function truck(k, zc, n, spacing, lod, r = 0.46) {
  const half = (n - 1) * spacing / 2;
  for (let i = 0; i < n; i++) wheelset(k, zc - half + i * spacing, lod, r);
  for (const sx of [-1, 1]) {
    const x = sx * (GAUGE / 2 + 0.2);
    k.add(MAT.steel, xf(new THREE.BoxGeometry(0.16, 0.24, 2 * half + 1.1), x, r + 0.12, zc));
    if (lod === 2) continue;
    k.add(MAT.steel, xf(new THREE.BoxGeometry(0.16, 0.18, 2 * half + 0.6), x, r + 0.38, zc));
    for (let i = 0; i < n; i++) k.add(MAT.black, xf(new THREE.BoxGeometry(0.22, 0.26, 0.3), x, r, zc - half + i * spacing));   // journal boxes
    if (lod === 0) for (const dz of n === 2 ? [0] : [-spacing / 2, spacing / 2]) for (const ox of [-0.07, 0.07]) {
      k.add(MAT.yellow, xf(new THREE.CylinderGeometry(0.06, 0.06, 0.22, 8), x + ox * 0.3, r + 0.26, zc + dz + ox));     // springs
    }
  }
  k.add(MAT.steel, xf(new THREE.BoxGeometry(GAUGE + 0.5, 0.22, 0.5), 0, r + 0.42, zc));   // bolster
}

// knuckle coupler with its shank and an uncoupling lever
function coupler(k, z, dir, y, lod) {
  k.add(MAT.steel, xf(new THREE.BoxGeometry(0.2, 0.18, 0.7), 0, y, z + dir * 0.35));
  k.add(MAT.steel, xf(new THREE.BoxGeometry(0.32, 0.3, 0.22), 0, y, z + dir * 0.75));
  if (lod === 0) {
    k.add(MAT.steel, xf(new THREE.CylinderGeometry(0.06, 0.06, 0.32, 8), 0.1, y, z + dir * 0.86));
    k.add(MAT.yellow, rodGeo(V(-1.0, y + 0.35, z + dir * 0.2), V(0, y + 0.3, z + dir * 0.2), 0.015, 0.015, 4));
  }
}

// ladder: two stiles + rungs, flat against a face; p0 bottom, up the y axis; across = 'x' or 'z'
function ladder(k, mat, x, y0, y1, z, across, w, lod, rungs = 7) {
  const off = (s) => (across === 'z' ? V(x, 0, z + s) : V(x + s, 0, z));
  for (const s of [-w / 2, w / 2]) { const a = off(s); k.add(mat, rodGeo(V(a.x, y0, a.z), V(a.x, y1, a.z), 0.018, 0.018, 4)); }
  if (lod === 2) return;
  for (let i = 0; i < rungs; i++) {
    const y = y0 + 0.15 + (i * (y1 - y0 - 0.25)) / (rungs - 1);
    const a = off(-w / 2), b = off(w / 2);
    k.add(mat, rodGeo(V(a.x, y, a.z), V(b.x, y, b.z), 0.012, 0.012, 4));
  }
}

function stencil(g, text, w, h, x, y, z, side, fg = '#f2ead2', font) {
  const d = decal(textTexture(text, { w: 512, h: 64, fg, font: font || 'bold 46px sans-serif' }), w, h);
  d.position.set(x, y, z); d.rotation.y = side * Math.PI / 2;
  g.add(d);
}

// ---------------------------------------------------------------- locomotive
export function buildLocoV2({ lod = 0 } = {}) {
  const g = new THREE.Group();
  const k = new Kit();
  const DY = 1.45;                              // top of the deck
  const ZF = -9.5, ZR = 9.5;
  // frame/deck, end sills and pilots (plows) both ends
  k.add(MAT.deck, xf(new THREE.BoxGeometry(3.1, 0.3, ZR - ZF), 0, DY - 0.15, 0));
  k.add(MAT.yellow, xf(new THREE.BoxGeometry(3.12, 0.08, ZR - ZF + 0.02), 0, DY - 0.33, 0));        // safety-striped sill edge
  for (const [z, dir] of [[ZF, -1], [ZR, 1]]) {
    k.add(MAT.blue, xf(new THREE.BoxGeometry(3.1, 0.6, 0.25), 0, DY - 0.6, z));
    k.add(MAT.black, loft([{ p: [0, 0.35, z + dir * 0.05], rx: 1.45, ry: 0.28, sq: 5 }, { p: [0, 0.3, z + dir * 0.4], rx: 1.2, ry: 0.2, sq: 5 }], 10));   // plow
    coupler(k, z, dir, 0.88, lod);
    // end railings and steps at the four corners
    for (const sx of [-1, 1]) {
      if (lod < 2) {
        for (let i = 0; i < 3; i++) k.add(MAT.yellow, xf(new THREE.BoxGeometry(0.5, 0.03, 0.22), sx * 1.32, 0.45 + i * 0.32, z - dir * 0.35));
        k.add(MAT.yellow, rodGeo(V(sx * 1.07, 0.35, z - dir * 0.35), V(sx * 1.07, DY, z - dir * 0.35), 0.02, 0.02, 4));
        k.add(MAT.yellow, rodGeo(V(sx * 1.55, 0.35, z - dir * 0.35), V(sx * 1.55, DY, z - dir * 0.35), 0.02, 0.02, 4));
      }
      k.add(MAT.yellow, rodGeo(V(sx * 1.5, DY, z), V(sx * 1.5, DY + 1.0, z), 0.025, 0.025, 5));
      k.add(MAT.yellow, rodGeo(V(sx * 0.6, DY + 1.0, z), V(sx * 1.5, DY + 1.0, z), 0.025, 0.025, 5));
      if (lod < 2) k.add(MAT.yellow, rodGeo(V(sx * 0.6, DY, z), V(sx * 0.6, DY + 1.0, z), 0.025, 0.025, 5));
    }
  }
  // short hood (nose), cab, long hood
  k.add(MAT.blue, loft([{ p: [0, DY + 0.75, -9.2], rx: 0.9, ry: 0.72, sq: 5 }, { p: [0, DY + 0.8, -7.6], rx: 1.0, ry: 0.8, sq: 5 }], 12));
  k.add(MAT.blue, xf(new THREE.BoxGeometry(3.0, 2.85, 2.5), 0, DY + 1.425, -6.35));
  k.add(MAT.blue, loft([{ p: [0, DY + 2.95, -7.62], rx: 1.55, ry: 0.15, sq: 3 }, { p: [0, DY + 2.95, -5.08], rx: 1.55, ry: 0.15, sq: 3 }], 12));   // cab roof
  k.add(MAT.blue, loft([{ p: [0, DY + 1.3, -5.1], rx: 1.05, ry: 1.3, sq: 6 }, { p: [0, DY + 1.3, 9.1], rx: 1.05, ry: 1.3, sq: 6 }], 14));
  // cream band along the hoods and cab (v1's stripe), road name and number
  k.add(MAT.cream, xf(new THREE.BoxGeometry(2.14, 0.3, 14.1), 0, 2.1, 2.0));
  k.add(MAT.cream, xf(new THREE.BoxGeometry(3.04, 0.3, 2.5), 0, 2.1, -6.35));
  k.add(MAT.cream, xf(new THREE.BoxGeometry(2.04, 0.3, 1.6), 0, 2.1, -8.4));
  // cab windows: two windshields, side sliders, rear windows; number boards and headlights on the nose and cab
  for (const sx of [-1, 1]) {
    k.add(MAT.glass, xf(new THREE.BoxGeometry(1.0, 0.85, 0.04), sx * 0.75, DY + 2.25, -7.62));
    k.add(MAT.glass, xf(new THREE.BoxGeometry(0.04, 0.85, 1.5), sx * 1.51, DY + 2.2, -6.4));
    k.add(MAT.glass, xf(new THREE.BoxGeometry(0.7, 0.75, 0.04), sx * 1.05, DY + 2.2, -5.08));
    if (lod < 2) k.add(MAT.black, xf(new THREE.BoxGeometry(0.05, 0.9, 0.05), sx * 1.53, DY + 2.2, -6.4));    // window slider post
    if (lod < 2) k.add(MAT.black, xf(new THREE.BoxGeometry(0.45, 0.2, 0.06), sx * 0.55, DY + 1.5, -9.24));   // number boards
  }
  k.add(MAT.lamp, xf(new THREE.BoxGeometry(0.55, 0.25, 0.08), 0, DY + 1.35, -9.24));                     // nose headlights
  k.add(MAT.lamp, xf(new THREE.BoxGeometry(0.55, 0.25, 0.08), 0, DY + 2.95, -7.66));                     // cab headlight
  k.add(MAT.lamp, xf(new THREE.BoxGeometry(0.55, 0.25, 0.08), 0, DY + 2.3, 9.14));                       // rear headlight
  for (const sx of [-1, 1]) k.add(MAT.ditch, xf(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 10), sx * 1.2, DY - 0.15, ZF - 0.1, Math.PI / 2, 0, 0));   // ditch lights
  // long-hood details: access doors and louvres, dynamic brake blister, radiator grilles and fans, exhaust, horn
  if (lod < 2) {
    for (const sx of [-1, 1]) for (let i = 0; i < (lod === 0 ? 9 : 4); i++) {
      const z = -4.4 + i * (lod === 0 ? 1.45 : 3.2);
      k.add(MAT.black, xf(new THREE.BoxGeometry(0.02, 1.9, 0.02), sx * 1.055, DY + 1.25, z));            // door seams
      if (lod === 0 && i % 2 === 0) for (let j = 0; j < 5; j++) k.add(MAT.grille, xf(new THREE.BoxGeometry(0.02, 0.04, 0.5), sx * 1.06, DY + 2.15 + j * 0.08, z + 0.7));   // louvres
    }
    for (const sx of [-1, 1]) k.add(MAT.grille, xf(new THREE.BoxGeometry(0.03, 1.1, 2.6), sx * 1.06, DY + 1.4, 7.4));            // radiator grilles
    k.add(MAT.blue, xf(new THREE.BoxGeometry(2.2, 0.35, 2.6), 0, DY + 2.75, -2.2));                                                // dynamic brake blister
    if (lod === 0) for (const sx of [-1, 1]) k.add(MAT.grille, xf(new THREE.BoxGeometry(0.03, 0.25, 2.2), sx * 1.105, DY + 2.75, -2.2));
    for (const z of [6.4, 7.6, 8.8]) {
      k.add(MAT.grille, xf(new THREE.CylinderGeometry(0.5, 0.5, 0.06, sg(16, lod, 8)), 0, DY + 2.62, z));
      if (lod === 0) for (let b = 0; b < 4; b++) k.add(MAT.steel, xf(new THREE.BoxGeometry(0.9, 0.02, 0.08), 0, DY + 2.66, z, 0, b * Math.PI / 4, 0));
    }
    k.add(MAT.black, xf(new THREE.BoxGeometry(0.4, 0.25, 0.9), 0, DY + 2.7, 1.2));                                                 // exhaust stack
    k.add(MAT.steel, rodGeo(V(0.3, DY + 3.1, -6.0), V(0.3, DY + 3.3, -6.0), 0.03, 0.03, 5));
    for (const a of [-0.3, 0, 0.3]) k.add(MAT.steel, xf(new THREE.CylinderGeometry(0.05, 0.09, 0.35, 8), 0.3 + a * 0.3, DY + 3.35, -6.0 + a * 0.2, Math.PI / 2, 0, 0));   // horn bells
  }
  // walkway handrails along both sides (stanchions + top rail)
  for (const sx of [-1, 1]) {
    const x = sx * 1.48, n = lod === 0 ? 9 : lod === 1 ? 5 : 2;
    for (let i = 0; i < n; i++) { const z = -4.9 + (i * 13.6) / (n - 1); k.add(MAT.yellow, rodGeo(V(x, DY, z), V(x, DY + 1.0, z), 0.022, 0.022, 4)); }
    k.add(MAT.yellow, rodGeo(V(x, DY + 1.0, -5.0), V(x, DY + 1.0, 8.8), 0.022, 0.022, 4));
    if (lod < 2) k.add(MAT.yellow, rodGeo(V(x, DY + 0.5, -5.0), V(x, DY + 0.5, 8.8), 0.018, 0.018, 4));
    if (lod < 2) for (const z of [-8.3, -9.1]) k.add(MAT.yellow, rodGeo(V(x, DY, z), V(x, DY + 1.0, z), 0.022, 0.022, 4));
  }
  // underframe: fuel tank, air reservoirs, trucks (three axles, 2.0 m spacing)
  k.add(MAT.black, loft([{ p: [0, 0.98, -3.4], rx: 1.3, ry: 0.42, sq: 3.5 }, { p: [0, 0.98, 3.4], rx: 1.3, ry: 0.42, sq: 3.5 }], sg(14, lod, 8)));
  if (lod < 2) for (const sx of [-1, 1]) k.add(MAT.steel, xf(new THREE.CylinderGeometry(0.18, 0.18, 2.4, 10), sx * 1.38, 1.0, 4.4, Math.PI / 2, 0, 0));
  if (lod === 0) for (const sx of [-1, 1]) k.add(MAT.cream, xf(new THREE.BoxGeometry(0.02, 0.08, 6.6), sx * 1.31, 1.2, 0));
  truck(k, -6.3, 3, 2.0, lod, 0.5);
  truck(k, 6.3, 3, 2.0, lod, 0.5);
  k.build(g);
  if (lod < 2) {
    for (const sx of [-1, 1]) {
      stencil(g, ROAD_NAME, 5.6, 0.7, sx * 1.07, DY + 1.25, 2.0, sx);
      stencil(g, '2026', 1.3, 0.5, sx * 1.52, DY + 1.25, -6.35, sx);
    }
  }
  g.name = 'loco-v2';
  return g;
}

// ---------------------------------------------------------------- freight cars
export function buildFreightCarV2(i = 0, { lod = 0 } = {}) {
  const spec = CAR[((i % 4) + 4) % 4];
  const g = new THREE.Group();
  const k = new Kit();
  const body = lam(spec.color);
  const L = 15.4, ZF = -L / 2, ZR = L / 2;
  // underframe: center sill, side sills, end platforms, couplers, trucks
  k.add(MAT.black, xf(new THREE.BoxGeometry(0.5, 0.4, L + 0.4), 0, 1.15, 0));
  for (const [z, dir] of [[ZF - 0.2, -1], [ZR + 0.2, 1]]) coupler(k, z, dir, 0.88, lod);
  truck(k, -5.6, 2, 1.75, lod);
  truck(k, 5.6, 2, 1.75, lod);
  const y0 = 1.3;
  if (spec.type === 'boxcar') {
    const H = 3.0, W2 = 1.52;
    k.add(body, xf(new THREE.BoxGeometry(2 * W2, H, L), 0, y0 + H / 2, 0));
    k.add(body, loft([{ p: [0, y0 + H, ZF], rx: W2 + 0.03, ry: 0.12, sq: 3 }, { p: [0, y0 + H, ZR], rx: W2 + 0.03, ry: 0.12, sq: 3 }], 10));   // roof
    if (lod < 2) {
      const n = lod === 0 ? 17 : 8;
      for (const sx of [-1, 1]) {
        for (let j = 0; j <= n; j++) {
          const z = ZF + 0.25 + (j * (L - 0.5)) / n;
          if (Math.abs(z) < 1.7) continue;                                    // door opening
          k.add(body, xf(new THREE.BoxGeometry(0.06, H - 0.1, 0.1), sx * (W2 + 0.03), y0 + H / 2, z));   // side posts
        }
        // sliding door with top/bottom tracks, lock bars, door stop
        k.add(body, xf(new THREE.BoxGeometry(0.08, H - 0.2, 3.2), sx * (W2 + 0.07), y0 + H / 2 - 0.05, 0));
        k.add(MAT.steel, xf(new THREE.BoxGeometry(0.1, 0.08, 6.6), sx * (W2 + 0.1), y0 + H - 0.02, 1.4));
        k.add(MAT.steel, xf(new THREE.BoxGeometry(0.1, 0.06, 6.6), sx * (W2 + 0.1), y0 + 0.06, 1.4));
        if (lod === 0) for (const dz of [-1.1, 1.1]) k.add(MAT.steel, rodGeo(V(sx * (W2 + 0.13), y0 + 0.2, dz), V(sx * (W2 + 0.13), y0 + H - 0.2, dz), 0.02, 0.02, 4));
      }
      for (const z of [ZF - 0.02, ZR + 0.02]) for (let j = 0; j < (lod === 0 ? 7 : 3); j++) k.add(body, xf(new THREE.BoxGeometry(2 * W2 - 0.1, 0.1, 0.06), 0, y0 + 0.3 + j * (lod === 0 ? 0.42 : 1.0), z));   // end ribs
    }
  } else if (spec.type === 'hopper') {
    const W2 = 1.55;
    k.add(body, loft([{ p: [0, 3.0, ZF + 0.3], rx: W2, ry: 1.05, sq: 3.2 }, { p: [0, 3.0, ZR - 0.3], rx: W2, ry: 1.05, sq: 3.2 }], sg(16, lod, 8)));
    for (const z of [-4.6, 0, 4.6]) k.add(body, xf(new THREE.CylinderGeometry(1.5, 0.35, 1.5, 4, 1), 0, 1.55, z, 0, Math.PI / 4, 0, 1.45, 1, 1.45));   // bays
    for (const z of [ZF + 0.3, ZR - 0.3]) k.add(body, xf(new THREE.BoxGeometry(2 * W2, 2.1, 0.12), 0, 2.95, z));   // end bulkheads
    if (lod < 2) {
      k.add(MAT.steel, xf(new THREE.BoxGeometry(0.7, 0.12, L - 1.2), 0, 4.1, 0));                                  // trough hatch
      for (const sx of [-1, 1]) {
        k.add(body, xf(new THREE.BoxGeometry(0.1, 0.25, L - 0.6), sx * (W2 + 0.02), 2.05, 0));                    // side sill
        if (lod === 0) for (let j = 0; j < 12; j++) k.add(body, xf(new THREE.BoxGeometry(0.06, 1.9, 0.09), sx * (W2 + 0.02), 3.0, ZF + 1.0 + j * 1.22));   // side posts
      }
      for (const z of [-4.6, 0, 4.6]) k.add(MAT.black, xf(new THREE.BoxGeometry(0.6, 0.2, 0.6), 0, 0.75, z));     // discharge gates
    }
  } else {   // tank car
    const R = 1.4;
    k.add(body, xf(new THREE.CylinderGeometry(R, R, L - 1.6, sg(24, lod, 10), 1, true), 0, 2.75, 0, Math.PI / 2, 0, 0));
    for (const [z, s] of [[-(L - 1.6) / 2, -1], [(L - 1.6) / 2, 1]]) k.add(body, xf(new THREE.SphereGeometry(R, sg(24, lod, 10), sg(10, lod, 5), 0, Math.PI * 2, 0, Math.PI / 2), 0, 2.75, z, s * Math.PI / 2, 0, 0, 1, 0.55, 1));   // heads
    for (const z of [ZF + 1.0, ZR - 1.0]) k.add(MAT.black, xf(new THREE.BoxGeometry(1.6, 0.7, 0.6), 0, 1.45, z));   // saddles on the stub sills
    if (lod < 2) {
      for (const z of [-4.5, -1.5, 1.5, 4.5]) k.add(MAT.black, xf(new THREE.TorusGeometry(R + 0.01, 0.025, 4, sg(24, lod, 10)), 0, 2.75, z));   // bands
      k.add(MAT.steel, xf(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 14), 0, 4.25, 0));                         // manway dome
      k.add(MAT.steel, xf(new THREE.BoxGeometry(1.6, 0.05, 1.6), 0, 4.15, 0));                                    // platform
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.add(MAT.yellow, rodGeo(V(sx * 0.78, 4.15, sz * 0.78), V(sx * 0.78, 5.0, sz * 0.78), 0.02, 0.02, 4));
      for (const sx of [-1, 1]) k.add(MAT.yellow, rodGeo(V(sx * 0.78, 5.0, -0.78), V(sx * 0.78, 5.0, 0.78), 0.02, 0.02, 4));
      ladder(k, MAT.yellow, 1.45, 1.4, 4.15, 0.6, 'z', 0.45, lod, 8);
      ladder(k, MAT.yellow, -1.45, 1.4, 4.15, -0.6, 'z', 0.45, lod, 8);
      k.add(MAT.steel, xf(new THREE.BoxGeometry(2.4, 0.06, 1.2), 0, 1.55, ZR + 0.1));                              // end platform
    }
  }
  // corner ladders (side + end), brake wheel at the B end, end platforms with grab irons
  if (lod < 2 && spec.type !== 'tank') {
    const top = spec.type === 'boxcar' ? 4.2 : 3.9;
    for (const [sx, z, dir] of [[1, ZF + 0.35, -1], [-1, ZR - 0.35, 1]]) {
      ladder(k, MAT.yellow, sx * 1.62, 1.1, top, z, 'z', 0.42, lod, 8);
      ladder(k, MAT.yellow, sx * 1.1, 1.1, top, z + dir * 0.32 + (spec.type === 'hopper' ? dir * 0.05 : 0), 'x', 0.42, lod, 8);
    }
    k.add(MAT.steel, xf(new THREE.BoxGeometry(2.6, 0.05, 0.6), 0, 1.4, ZR + 0.05));
    k.add(MAT.steel, xf(new THREE.BoxGeometry(2.6, 0.05, 0.6), 0, 1.4, ZF - 0.05));
  }
  if (lod < 2) {
    const zb = spec.type === 'tank' ? ZR + 0.15 : ZR + 0.12, yb = spec.type === 'tank' ? 2.0 : 3.6;
    k.add(MAT.black, xf(new THREE.TorusGeometry(0.26, 0.02, 4, 14), 0.5, yb, zb));
    if (lod === 0) for (let s = 0; s < 3; s++) k.add(MAT.black, xf(new THREE.BoxGeometry(0.5, 0.02, 0.02), 0.5, yb, zb, 0, 0, s * Math.PI / 3));
    k.add(MAT.black, rodGeo(V(0.5, 1.4, zb - 0.05), V(0.5, yb, zb - 0.05), 0.02, 0.02, 4));
  }
  k.build(g);
  if (lod < 2) {
    const hy = spec.type === 'tank' ? 2.75 : spec.type === 'hopper' ? 3.25 : 3.4;
    const hx = spec.type === 'tank' ? 1.42 : spec.type === 'hopper' ? 1.6 : 1.6;
    for (const sx of [-1, 1]) {
      stencil(g, ROAD_NAME, 4.6, 0.55, sx * hx, hy, spec.type === 'boxcar' ? -4.2 : -3.0, sx);
      stencil(g, spec.number, 2.0, 0.42, sx * hx, hy - 0.6, spec.type === 'boxcar' ? -4.2 : -3.0, sx);
    }
  }
  g.name = `freight-${spec.type}-v2`;
  return g;
}

// ---------------------------------------------------------------- display track
export function buildTrackV2(length = 22, { lod = 0 } = {}) {
  const g = new THREE.Group();
  const k = new Kit();
  // ballast: trapezoid prism; ties every 0.6 m; rails with head, web, base on tie plates
  k.add(MAT.ballast, profileGeo([[-length / 2, -0.55], [length / 2, -0.55], [length / 2, -0.2], [-length / 2, -0.2]], 4.2, 0).translate(0, 0, 0));
  const nt = Math.floor(length / 0.6);
  for (let i = 0; i < nt; i++) k.add(MAT.tie, xf(new THREE.BoxGeometry(2.6, 0.18, 0.23), 0, -0.29, -length / 2 + 0.3 + i * 0.6));
  for (const sx of [-1, 1]) {
    const x = sx * (GAUGE / 2 + 0.036);
    k.add(MAT.rail, xf(new THREE.BoxGeometry(0.072, 0.045, length), x, -0.0225, 0));   // head (top at y 0)
    k.add(MAT.rail, xf(new THREE.BoxGeometry(0.018, 0.1, length), x, -0.095, 0));       // web
    k.add(MAT.rail, xf(new THREE.BoxGeometry(0.14, 0.015, length), x, -0.152, 0));      // base
    if (lod === 0) for (let i = 0; i < nt; i++) k.add(MAT.steel, xf(new THREE.BoxGeometry(0.3, 0.012, 0.18), x, -0.165, -length / 2 + 0.3 + i * 0.6));   // tie plates
  }
  k.build(g);
  g.name = 'track-v2';
  return g;
}

const withTrack = (obj, len, p) => {
  if (p.track === false) return obj;
  const g = new THREE.Group(); g.add(obj); g.add(buildTrackV2(len, { lod: 0 })); return g;
};
export const locoV2 = (p = {}) => withTrack(withLOD((lod) => buildLocoV2({ lod }), p.lod, [0, 80, 300]), 22, p);
export const freightCarV2 = (p = {}) => withTrack(withLOD((lod) => buildFreightCarV2(p.car ?? 0, { lod }), p.lod, [0, 80, 300]), 18, p);

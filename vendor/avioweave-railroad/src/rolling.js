// Rolling stock: low-poly, parametric North American equipment. Each unit is merged static geometry per material
// (shared by every car of a type), trucks that pivot under the body with wheelsets that turn, couplers at the
// standard height, ladders and grab irons, and a per-car decal with the reporting marks and number, weathering and
// (seeded) graffiti, so cars of one type look alike but no two are the same. A far LOD keeps the silhouette.
// Railroad names are fictional (WCVR = "Warren County Valley Railway"); no real logos or marks.
import * as THREE from 'three';
import { ROLLING_STOCK, COUPLER } from './constants.js';
import { Parts, lambert, mergeGeometries } from './kit.js';
import { blankImage, drawText, fillRect, blend, textWidth, makeTexture } from './texture.js';
import { mulberry32, hash32, toSeed, strSeed } from './random.js';

const L = (c, o = {}) => lambert(c, o);
const MAT = {
  steel: L(0x2a2c2f), truck: L(0x1c1d1f), wheel: L(0x3b3530), yellow: L(0xf2c12e),
  glass: new THREE.MeshLambertMaterial({ color: 0x1d2a36, emissive: 0x05080c, transparent: true, opacity: 0.45, depthWrite: false }),
  grille: L(0x1a1b1d), white: L(0xe8e8e2), black: L(0x0e0e10), safety: L(0xe8e2d0), hose: L(0x111111), roof: L(0x55595d),
  window: L(0x1a2229), stainless: L(0xb9bcc0), wood: L(0x6b5a44), lamp: new THREE.MeshBasicMaterial({ color: 0xfff1cc }), red: L(0xb3261e),
};
const bodyMat = (c) => L(c);

const GEO = new Map();
const cached = (key, build) => { if (!GEO.has(key)) GEO.set(key, build()); return GEO.get(key); };

/** Paint palettes per type (body colors), chosen per road so a railroad's cars of one type match. */
export const PAINT = {
  'road-switcher': [[0x2d3f57, 0xf2a623], [0x7a1f1a, 0xe8e2d0], [0x1f3b2c, 0xf2c12e], [0x222426, 0xd8d8d0]],
  'road-6': [[0x2d3f57, 0xf2a623], [0x7a1f1a, 0xe8e2d0], [0x1f3b2c, 0xf2c12e]],
  boxcar: [0x6b3b2a, 0x31523e, 0x7a4a24, 0x2f4a6b, 0x8a2f22],
  hopper: [0x2b2b2b, 0x4a3426, 0x3a3f44, 0x5a2a20],
  'covered-hopper': [0x9ea3a6, 0xb8b2a2, 0x5b6770, 0x7a7262],
  tank: [0x15171a, 0x15171a, 0x8a8f94],
  flatcar: [0x2d3236, 0x6b3b2a, 0x3a3f44],
  gondola: [0x3b2f28, 0x2d3236, 0x4b3a2c],
  caboose: [0xa32a1e, 0xd8a12a, 0x2f4a6b],
  coach: [0xb9bcc0, 0x2d3f57, 0x6b2a2a],
  centerbeam: [0x6b5a45, 0x4a4f55],
  intermodal: [0x2d3236, 0x4a4f55],
};
const CONTAINER = [0xb03a2e, 0x2e5fa0, 0x7d8a2e, 0xd2a12f, 0x5e5e60, 0xe1e1dc];
export const CAR_TYPES = ['boxcar', 'hopper', 'covered-hopper', 'tank', 'flatcar', 'gondola', 'caboose', 'coach', 'centerbeam', 'intermodal'];
export const LOCO_MODELS = ['road-switcher', 'road-6'];
const ALIASES = { box: 'boxcar', covered: 'covered-hopper', flat: 'flatcar', loco: 'road-switcher', locomotive: 'road-switcher', 'gp': 'road-switcher', 'sd': 'road-6' };
export const canonicalType = (t) => ALIASES[t] || t;

// ---------------------------------------------------------------------------------------------- decals
// reporting marks + capacity + weathering streaks + graffiti on a transparent decal, pure JS (deterministic)
export function decalImage({ marks, sub, w = 512, h = 128, weathering = 0.5, graffiti = 0, seed = 1, ink = [240, 240, 232, 235], marksAt = [0.06, 0.14] }) {
  const img = blankImage(w, h);
  const r = mulberry32(seed);
  // grime: vertical streaks from the roof and the sills, a darker band toward the bottom
  for (let i = 0; i < 90 * weathering; i++) {
    const x = r() * w, len = h * (0.2 + r() * 0.8), wd = 2 + r() * 6, a = (0.05 + r() * 0.14) * 255;
    const c = [60 + r() * 40, 45 + r() * 25, 30 + r() * 20, a];
    if (r() < 0.6) fillRect(img, x, h - len, wd, len, c); else fillRect(img, x, 0, wd, len * 0.5, c);
  }
  for (let y = Math.floor(h * 0.62); y < h; y++) {
    const a = ((y - h * 0.62) / (h * 0.38)) * 90 * weathering;
    for (let x = 0; x < w; x++) blend(img, x, y, [70, 55, 40, a]);
  }
  // graffiti: one to three tags, thick strokes with an outline and a drip or two
  const tags = graffiti > 0 && r() < graffiti ? 1 + Math.floor(r() * 3) : 0;
  const PAL = [[240, 70, 150], [60, 150, 235], [90, 205, 90], [245, 150, 40], [235, 235, 235], [170, 90, 220], [240, 220, 60]];
  for (let t = 0; t < tags; t++) {
    const fill = PAL[Math.floor(r() * PAL.length)], line = r() < 0.6 ? [16, 16, 18] : PAL[Math.floor(r() * PAL.length)];
    const cx = w * (0.15 + r() * 0.7), cy = h * (0.45 + r() * 0.3), sw = h * (0.06 + r() * 0.05), span = w * (0.12 + r() * 0.18);
    const letters = 3 + Math.floor(r() * 4);
    const strokes = [];
    for (let k = 0; k < letters; k++) {
      const x0 = cx - span / 2 + (span * k) / letters;
      const pts = []; let x = x0 + r() * 4, y = cy + (r() - 0.5) * h * 0.3;
      for (let j = 0; j < 4; j++) { pts.push([x, y]); x += (r() - 0.3) * span / letters; y += (r() - 0.5) * h * 0.35; }
      strokes.push(pts);
    }
    for (const [pass, rad, col] of [[0, sw * 0.8, [...line, 230]], [1, sw * 0.55, [...fill, 240]]]) {
      void pass;
      for (const pts of strokes) for (let j = 0; j < pts.length - 1; j++) {
        const [ax, ay] = pts[j], [bx, by] = pts[j + 1], n = Math.ceil(Math.hypot(bx - ax, by - ay) / 1.5);
        for (let k = 0; k <= n; k++) disc(img, ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, rad, col);
      }
    }
    for (let d = 0; d < 2; d++) fillRect(img, cx + (r() - 0.5) * span, cy + sw, 2, h * (0.05 + r() * 0.12), [...fill, 200]);
  }
  // reporting marks and number, capacity line (stenciled 5x7 font)
  const sc = Math.max(1, Math.floor(Math.min((w * 0.5) / Math.max(1, textWidth(marks)), (h * 0.2) / 7)));
  drawText(img, marks, Math.floor(w * marksAt[0]), Math.floor(h * marksAt[1]), sc, ink);
  if (sub) drawText(img, sub, Math.floor(w * marksAt[0]), Math.floor(h * marksAt[1] + sc * 9), Math.max(1, Math.floor(sc / 2)), ink);
  return img;
}
function disc(img, cx, cy, r, col) {
  for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) blend(img, x, y, col);
}
function decals(group, len, height, y, halfW, img) {
  const tex = makeTexture(img, { anisotropy: 4 });
  tex.flipY = true;
  const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const geo = new THREE.PlaneGeometry(len, height);
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(geo, mat);
    p.position.set(s * (halfW + 0.012), y, 0); p.rotation.y = s * Math.PI / 2;
    p.name = 'decal';
    group.add(p);
  }
  group.userData.decalTexture = tex;
}

// ---------------------------------------------------------------------------------------------- trucks
function truck(axles, spacing, r, key = 'truck') {
  const g = new THREE.Group();
  g.name = 'truck';
  const geo = cached(`truck${axles}:${spacing}:${r}`, () => {
    const P = new Parts();
    const len = spacing * (axles - 1) + 1.4;
    for (const s of [-1, 1]) {
      P.box(key, 0.22, 0.42, len, s * 1.05, r + 0.05, 0);
      for (let i = 0; i < axles; i++) {
        const z = -spacing * (axles - 1) / 2 + i * spacing;
        P.box('steel', 0.3, 0.22, 0.3, s * 1.05, r - 0.02, z);
        if (i < axles - 1 || axles === 2) P.cyl('steel', 0.09, 0.09, 0.32, s * 1.05, r + 0.42, z + (axles === 2 ? 0 : spacing / 2), 0, 0, 0, 8);
        P.cyl('steel', 0.11, 0.11, 0.24, s * 1.27, r + 0.12, z + 0.3, 0, 0, Math.PI / 2, 8);
      }
    }
    P.box(key, 2.0, 0.3, 0.5, 0, r + 0.2, 0);
    return P.merged();
  });
  for (const [k, gg] of Object.entries(geo)) g.add(new THREE.Mesh(gg, MAT[k]));
  const wgeo = cached(`wheelset${r}`, () => {
    const P = new Parts();
    for (const s of [-1, 1]) P.cyl('wheel', r, r, 0.14, s * 0.75, 0, 0, 0, 0, Math.PI / 2, 14);
    P.cyl('steel', 0.08, 0.08, 1.6, 0, 0, 0, 0, 0, Math.PI / 2, 6);
    for (const s of [-1, 1]) P.box('steel', 0.03, r * 1.4, 0.08, s * 0.83, 0, 0);
    return P.merged();
  });
  g.userData.wheels = [];
  for (let i = 0; i < axles; i++) {
    const w = new THREE.Group(); w.position.set(0, r, -spacing * (axles - 1) / 2 + i * spacing);
    for (const [k, gg] of Object.entries(wgeo)) w.add(new THREE.Mesh(gg, MAT[k]));
    g.add(w); g.userData.wheels.push(w);
  }
  g.userData.r = r;
  return g;
}

function farBox(len, w, h, color, floor = 0.9) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h - floor, len), bodyMat(color));
  m.position.y = floor + (h - floor) / 2;
  m.name = 'far';
  return m;
}

function unitShell(kind, spec, near, color, farH, extra = {}) {
  const unit = new THREE.Group();
  unit.name = kind;
  const lod = new THREE.LOD();
  lod.addLevel(near, 0);
  lod.addLevel(farBox(spec.len - 1.4, Math.min(3.1, spec.width), farH ?? spec.height, color), extra.farAt ?? 300);
  unit.add(lod);
  return unit;
}

// coupler, end sill, cut lever, air hose at both ends of a car body (z = +-half)
function couplers(P, half, y = COUPLER.height) {
  for (const s of [-1, 1]) {
    const z = s * half;
    P.box('steel', 0.3, 0.3, 0.7, 0, y, z + s * 0.15);                // coupler shank + knuckle
    P.box('steel', 0.42, 0.34, 0.16, 0, y, z + s * 0.42);
    P.cyl('hose', 0.035, 0.035, 0.55, 0.45, y - 0.15, z + s * 0.2, 0.6 * s, 0, 0, 6);
    P.box('steel', 1.4, 0.04, 0.04, -0.45, y + 0.35, z + s * 0.05);   // cut lever
  }
}
function ladders(P, half, x, steps = 5, y0 = 1.4) {
  for (const s of [-1, 1]) for (const z of [-1, 1]) for (let k = 0; k < steps; k++) P.box('safety', 0.42, 0.035, 0.035, s * x, y0 + k * 0.4, z * (half - 0.35));
}

// ---------------------------------------------------------------------------------------------- locomotives
function road6Geometry() {
  return cached('loco:road-6', () => {
    const P = new Parts();
    P.box('steel', 3.1, 0.38, 21.2, 0, 1.6, 0);
    P.box('steel', 2.6, 1.05, 6.2, 0, 0.95, 0.2);
    P.box('body', 3.1, 1.35, 1.7, 0, 2.47, -9.9);
    P.box('body', 3.1, 0.25, 1.4, 0, 3.25, -9.75, -0.35);
    P.box('body', 3.1, 2.75, 3.3, 0, 3.15, -7.4);
    P.box('steel', 3.2, 0.12, 3.4, 0, 4.56, -7.4);
    P.box('body', 2.45, 2.55, 11.2, 0, 3.05, -0.2);
    P.box('body', 2.95, 2.75, 4.2, 0, 3.15, 7.9);
    P.box('grille', 2.97, 1.4, 3.6, 0, 3.3, 7.9);
    P.box('steel', 2.2, 0.35, 3.6, 0, 4.42, -2.2);
    P.box('grille', 2.25, 0.2, 3.2, 0, 4.62, -2.2);
    for (const x of [-0.7, 0.7]) P.cyl('grille', 0.55, 0.55, 0.12, x, 4.58, 8.7, 0, 0, 0, 14);
    P.cyl('steel', 0.22, 0.26, 0.5, 0, 4.5, 1.6, 0, 0, 0, 10);
    for (const z of [-0.18, 0, 0.18]) P.cyl('steel', 0.05, 0.08, 0.4, 0.35 + z, 4.8, -7.9, Math.PI / 2, 0, 0, 8);
    P.cyl('steel', 0.13, 0.17, 0.2, 0, 3.0, -10.85, 0, 0, 0, 10);
    P.box('glass', 3.12, 0.85, 1.3, 0, 3.9, -8.05);
    P.box('glass', 2.7, 0.8, 0.06, 0, 3.95, -9.06);
    for (const z of [-11.15, 11.15]) {
      P.box('steel', 3.0, 0.9, 0.25, 0, 0.75, z);
      P.box('steel', 0.3, 0.3, 0.6, 0, COUPLER.height, z + Math.sign(z) * 0.2);       // coupler at the standard height
      P.box('steel', 0.42, 0.34, 0.16, 0, COUPLER.height, z + Math.sign(z) * 0.42);
      for (const x of [-0.9, 0.9]) P.cyl('hose', 0.04, 0.04, 0.6, x, 1.0, z + Math.sign(z) * 0.1, 0.5 * Math.sign(z), 0, 0, 6);
    }
    P.box('steel', 3.0, 0.5, 0.4, 0, 0.45, -11.3, 0.6);
    for (const s of [-1, 1]) {
      P.box('safety', 0.05, 0.05, 15.8, s * 1.48, 2.85, 2.6);
      for (let z = -5.2; z <= 10.6; z += 1.6) P.box('safety', 0.04, 1.05, 0.04, s * 1.48, 2.33, z);
      for (const z of [-10.6, 10.6]) for (let k = 0; k < 3; k++) P.box('yellow', 0.5, 0.05, 0.25, s * 1.3, 0.55 + k * 0.38, z);
    }
    for (const x of [-1.0, 1.0]) P.box('black', 0.6, 0.18, 0.03, x * 0.75, 4.25, -9.08);
    return P.merged();
  });
}

function roadSwitcherGeometry() {
  const S = ROLLING_STOCK['road-switcher'];
  const half = (S.len - 1.0) / 2;       // over the end sills
  return cached('loco:road-switcher', () => {
    const P = new Parts();
    const deck = 1.5;
    P.box('steel', 3.0, 0.32, half * 2 - 0.2, 0, deck, 0);                          // frame / walkway deck
    P.box('steel', 2.4, 1.0, 4.6, 0, 0.95, 0.4);                                    // fuel tank
    P.box('steel', 0.9, 0.6, 1.2, 1.0, 1.0, -2.6);                                  // air reservoirs
    // short hood (front), cab, long hood (rear): hood narrower than the deck so the walkways show
    const hw = 1.95, cabZ = -half + 3.2;
    P.box('body', hw, 2.0, 2.4, 0, deck + 1.16, -half + 1.4);                         // short hood
    P.box('body', 3.0, 2.55, 2.4, 0, deck + 1.43, cabZ);                             // cab
    P.box('roof', 3.1, 0.12, 2.6, 0, deck + 2.76, cabZ);
    P.box('glass', 3.02, 0.8, 1.6, 0, deck + 2.0, cabZ - 0.2);
    P.box('glass', 2.2, 0.75, 0.05, 0, deck + 2.05, cabZ - 1.22);
    P.box('glass', 2.2, 0.75, 0.05, 0, deck + 2.05, cabZ + 1.22);
    const lh0 = cabZ + 1.2, lh1 = half - 0.4;
    P.box('body', hw, 2.55, lh1 - lh0, 0, deck + 1.43, (lh0 + lh1) / 2);              // long hood
    for (let z = lh0 + 0.6; z < lh1 - 3.5; z += 1.1) for (const s of [-1, 1]) P.box('grille', 0.02, 1.6, 0.9, s * (hw / 2 + 0.005), deck + 1.4, z);   // engine room doors
    P.box('grille', hw + 0.02, 1.2, 2.6, 0, deck + 1.8, lh1 - 1.6);                  // radiator grilles
    for (const z of [lh1 - 0.9, lh1 - 2.3]) P.cyl('grille', 0.5, 0.5, 0.1, 0, deck + 2.74, z, 0, 0, 0, 14);   // radiator fans
    P.cyl('steel', 0.18, 0.22, 0.4, 0, deck + 2.85, lh0 + 3.0, 0, 0, 0, 10);          // exhaust stack
    P.box('steel', 1.4, 0.3, 2.4, 0, deck + 2.85, lh0 + 5.6);                         // dynamic brake blister
    for (const z of [-0.16, 0, 0.16]) P.cyl('steel', 0.04, 0.07, 0.34, 0.3 + z, deck + 2.95, cabZ + 0.3, Math.PI / 2, 0, 0, 8);   // horn
    P.cyl('steel', 0.12, 0.15, 0.18, 0.5, deck + 2.25, -half + 0.4, 0, 0, 0, 10);     // bell on the short hood
    P.box('black', 0.5, 0.16, 0.03, 0, deck + 1.95, -half + 0.19);                     // number board
    P.box('lamp', 0.36, 0.18, 0.03, 0, deck + 1.65, -half + 0.19);                     // headlight
    P.box('lamp', 0.36, 0.18, 0.03, 0, deck + 1.9, half - 0.39);
    for (const s of [-1, 1]) {
      const z = s * half;
      P.box('steel', 3.0, 0.8, 0.22, 0, 0.95, z);                                     // pilot
      P.box('steel', 0.3, 0.3, 0.6, 0, COUPLER.height, z + s * 0.2);                  // coupler shank
      P.box('steel', 0.42, 0.34, 0.16, 0, COUPLER.height, z + s * 0.42);              // knuckle: face 0.5 m out
      for (const x of [-0.8, 0.8]) P.cyl('hose', 0.04, 0.04, 0.55, x, 1.0, z + s * 0.1, 0.5 * s, 0, 0, 6);
      for (const x of [-1, 1]) for (let k = 0; k < 3; k++) P.box('yellow', 0.5, 0.05, 0.25, x * 1.25, 0.55 + k * 0.32, z - s * 0.4);   // steps
      for (const x of [-1, 1]) P.box('lamp', 0.16, 0.16, 0.03, x * 1.05, 1.25, z + s * 0.12);                    // ditch lights
    }
    P.box('steel', 3.0, 0.45, 0.35, 0, 0.45, -half - 0.1, 0.6);                        // snowplow
    for (const s of [-1, 1]) {                                                         // handrails and stanchions
      P.box('safety', 0.04, 0.04, half * 2 - 0.6, s * 1.45, deck + 1.0, 0);
      for (let z = -half + 0.4; z <= half - 0.3; z += 1.5) P.box('safety', 0.04, 1.0, 0.04, s * 1.45, deck + 0.5, z);
    }
    return P.merged();
  });
}

/**
 * A locomotive. opts: model ('road-switcher' | 'road-6'), number, paint ([body, stripe]), seed, road (reporting
 * marks, default WCVR), weathering 0-1.
 */
export function createLocomotive(opts = {}) {
  const model = opts.model === 'road-6' ? 'road-6' : 'road-switcher';
  const S = ROLLING_STOCK[model];
  const seed = toSeed(opts.seed, 4417);
  const road = opts.road || 'WCVR';
  const pal = PAINT[model];
  const [body, stripe] = opts.paint || pal[hash32(strSeed(road), 1) % pal.length];
  const number = opts.number ?? (model === 'road-6' ? 4400 : 2300) + (seed % 97);
  const near = new THREE.Group();
  const geo = model === 'road-6' ? road6Geometry() : roadSwitcherGeometry();
  const mats = { ...MAT, body: bodyMat(body) };
  for (const [k, g] of Object.entries(geo)) near.add(new THREE.Mesh(g, mats[k]));
  const len = S.len - 1.0;
  if (model === 'road-6') {
    const st = new THREE.Mesh(new THREE.BoxGeometry(3.14, 0.32, 21.0), bodyMat(stripe)); st.position.y = 2.05; near.add(st);
    const ch = new THREE.Mesh(new THREE.BoxGeometry(3.12, 0.3, 0.05), bodyMat(stripe)); ch.position.set(0, 2.6, -10.76); near.add(ch);
    decals(near, 3.0, 1.0, 3.35, 1.55, decalImage({ marks: `${road} ${number}`, w: 256, h: 96, weathering: opts.weathering ?? 0.3, seed, ink: [245, 240, 220, 242] }));
  } else {
    const st = new THREE.Mesh(new THREE.BoxGeometry(3.04, 0.28, len - 0.3), bodyMat(stripe)); st.position.y = 1.5; near.add(st);
    decals(near, 7.0, 1.6, 2.9, 0.99, decalImage({ marks: `${road} ${number}`, w: 512, h: 128, weathering: opts.weathering ?? 0.35, seed, ink: [245, 240, 220, 242], marksAt: [0.3, 0.2] }));
  }
  const r = S.wheel / 2;
  const ft = truck(S.axles, S.wheelbase, r), rt = truck(S.axles, S.wheelbase, r);
  ft.position.z = -S.truckCenters / 2; rt.position.z = S.truckCenters / 2;
  near.add(ft, rt);
  const unit = unitShell(model, S, near, body, S.height, { farAt: 350 });
  const deck = model === 'road-6' ? 1.6 : 1.5;
  unit.userData = { kind: model, loco: true, len, truckC: S.truckCenters / 2, trucks: [ft, rt], couplerHeight: COUPLER.height, number, road,
    lamps: model === 'road-6'
      ? { head: [0, 3.15, -10.8], ditchL: [-1.15, 1.35, -11.32], ditchR: [1.15, 1.35, -11.32], cab: [-0.75, 3.95, -8.5] }
      : { head: [0, deck + 1.65, -len / 2 - 0.2], ditchL: [-1.05, 1.25, -len / 2 - 0.15], ditchR: [1.05, 1.25, -len / 2 - 0.15], cab: [-0.7, deck + 2.0, -len / 2 + 3.0] } };
  return unit;
}

// ---------------------------------------------------------------------------------------------- cars
function carGeometry(kind, S) {
  return cached('car:' + kind, () => {
    const P = new Parts();
    const len = S.len - 1.0, half = len / 2;
    const W = Math.min(3.2, S.width);
    if (kind !== 'coach' && kind !== 'caboose') {
      P.box('steel', 2.9, 0.3, len - 0.6, 0, 1.15, 0);                                // underframe / center sill
      for (const s of [-1, 1]) P.box('steel', 2.8, 0.35, 0.2, 0, 1.0, s * (half - 0.2));
      couplers(P, half);
    }
    if (kind === 'hopper') {
      P.box('body', W - 0.05, 2.45, len - 1.2, 0, 2.6, 0);
      for (const z of [-len / 4, 0, len / 4]) {
        P.box('body', 2.4, 0.8, 2.0, 0, 1.05, z);                                     // discharge bays
        for (const s of [-1, 1]) P.box('body', 2.4, 0.08, 1.4, 0, 1.6, z + s * 1.2, s * 0.7);   // slope sheets
      }
      P.box('load', W - 0.25, 0.35, len - 1.5, 0, 3.72, 0);
      for (let z = -len / 2 + 1.4; z < len / 2 - 1; z += 1.3) for (const s of [-1, 1]) P.box('body', 0.08, 2.35, 0.12, s * (W / 2 + 0.02), 2.6, z);
      ladders(P, half, 1.35);
    } else if (kind === 'covered-hopper') {
      P.box('body', 3.1, 3.0, len - 1.0, 0, 2.95, 0);
      P.add('body', new THREE.CylinderGeometry(1.55, 1.55, len - 1.0, 12, 1, false, -Math.PI / 2, Math.PI), 0, 4.45, 0, Math.PI / 2, 0, 0);
      for (const z of [-len / 3, 0, len / 3]) P.box('body', 2.0, 0.8, 1.8, 0, 1.1, z);
      P.box('steel', 0.7, 0.05, len - 2, 0, 6.0 - 0.95, 0);
      for (const z of [-len / 3, -len / 9, len / 9, len / 3]) P.cyl('steel', 0.35, 0.35, 0.08, 0, 5.05, z, 0, 0, 0, 10);   // hatches
      ladders(P, half, 1.35);
    } else if (kind === 'boxcar') {
      P.box('body', W, 3.45, len - 0.9, 0, 3.08, 0);
      P.box('roof', W + 0.06, 0.1, len - 0.8, 0, 4.85, 0);
      for (const s of [-1, 1]) {
        P.box('body', 0.06, 3.0, 3.05, s * (W / 2 + 0.03), 2.95, 0);                  // plug / sliding door
        P.box('steel', 0.06, 0.08, 3.6, s * (W / 2 + 0.05), 4.55, 0);                  // door track
        P.box('steel', 0.07, 3.0, 0.08, s * (W / 2 + 0.05), 2.95, 1.5);
        for (let z = -half + 1.0; z < half - 0.6; z += 0.9) if (Math.abs(z) > 1.7) P.box('body', 0.05, 3.3, 0.08, s * (W / 2 + 0.02), 3.05, z);   // ribs
      }
      ladders(P, half, 1.38);
      P.add('steel', new THREE.TorusGeometry(0.3, 0.03, 6, 14), 0.6, 3.5, half - 0.42);   // brake wheel
    } else if (kind === 'tank') {
      const shell = len - 1.2 - 2 * 1.5;          // heads inside the car length
      P.cyl('body', 1.5, 1.5, shell, 0, 2.75, 0, Math.PI / 2, 0, 0, 16);
      for (const z of [-shell / 2, shell / 2]) P.add('body', new THREE.SphereGeometry(1.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 2.75, z, Math.sign(z) * Math.PI / 2, 0, 0);
      P.cyl('steel', 0.45, 0.45, 0.3, 0, 4.3, 0, 0, 0, 0, 12);                     // manway / valves
      P.box('steel', 1.6, 0.05, 2.2, 0, 4.27, 0);
      for (const s of [-1, 1]) P.box('safety', 0.04, 0.3, 0.04, s * 0.78, 4.43, 0);     // platform railing posts
      ladders(P, half, 1.35, 3);
    } else if (kind === 'flatcar') {
      P.box('steel', 0.5, 0.65, len - 2.5, 0, 0.92, 0);                              // fishbelly center sill
      P.box('deck', 3.0, 0.12, len - 0.4, 0, 1.08 + 0.06, 0);                        // wood deck
      for (const s of [-1, 1]) P.box('steel', 0.1, 0.3, len - 0.4, s * 1.5, 1.05, 0);   // side sills
      for (let z = -half + 1.2; z < half - 1; z += 1.5) for (const s of [-1, 1]) P.box('steel', 0.12, 0.12, 0.12, s * 1.52, 1.0, z);   // stake pockets
      P.box('load', 2.4, 1.1, len - 3.5, 0, 1.75, 0);                                 // lumber load
      for (let z = -half + 2.5; z < half - 2; z += 2.6) P.box('band', 2.46, 1.14, 0.06, 0, 1.75, z);   // banding
      P.add('steel', new THREE.TorusGeometry(0.3, 0.03, 6, 14), 0.6, 1.6, half - 0.3, Math.PI / 2, 0, 0);
    } else if (kind === 'gondola') {
      for (const s of [-1, 1]) P.box('body', 0.12, 1.5, len - 0.8, s * 1.5, 2.0, 0);
      for (const z of [-1, 1]) P.box('body', 3.1, 1.5, 0.12, 0, 2.0, z * (half - 0.4));
      for (let z = -half + 1; z < half - 0.6; z += 1.4) for (const s of [-1, 1]) P.box('body', 0.06, 1.5, 0.1, s * 1.57, 2.0, z);   // side stakes
      P.box('steel', 2.9, 0.1, len - 0.8, 0, 1.3, 0);
      P.box('load', 2.6, 0.35, len - 1.6, 0, 1.6, 0);
      ladders(P, half, 1.35, 3);
    } else if (kind === 'centerbeam') {
      P.box('steel', 0.3, 3.6, len - 1.2, 0, 3.0, 0);
      P.box('steel', 3.0, 0.2, 0.3, 0, 4.85, 0);
      for (const z of [-1, 1]) P.box('steel', 3.0, 3.8, 0.2, 0, 3.05, z * (half - 0.6));
      for (const s of [-1, 1]) P.box('load', 1.25, 3.2, len - 1.8, s * 0.8, 2.9, 0);
    } else if (kind === 'intermodal') {
      P.box('steel', 0.3, 1.0, len - 1.0, -1.35, 1.0, 0); P.box('steel', 0.3, 1.0, len - 1.0, 1.35, 1.0, 0);
    } else if (kind === 'caboose') {
      // cupola caboose: body on a frame, end platforms with railings, cupola with windows, smoke jack
      P.box('steel', 2.9, 0.3, len - 0.4, 0, 1.15, 0);
      couplers(P, half);
      const bl = len - 3.6;
      P.box('body', 2.95, 2.3, bl, 0, 2.45, 0);
      P.box('roof', 3.1, 0.1, bl + 0.2, 0, 3.62, 0);
      P.box('body', 2.3, 0.9, 2.6, 0, 4.1, 0);                                        // cupola
      P.box('roof', 2.45, 0.1, 2.8, 0, 4.58, 0);
      for (const s of [-1, 1]) {
        P.box('window', 0.02, 0.45, 1.8, s * 1.16, 4.15, 0);                           // cupola windows
        P.box('window', 2.0, 0.45, 0.02, 0, 4.15, s * 1.31);
        for (const z of [-bl / 3, bl / 3]) P.box('window', 0.02, 0.6, 0.6, s * 1.49, 2.85, z);   // body windows
        P.box('window', 0.02, 1.7, 0.6, 0, 2.5, s * (bl / 2 + 0.01));                  // doors (end)
        P.box('door', 0.75, 1.9, 0.03, 0, 2.3, s * (bl / 2 + 0.02));
        P.box('deck', 2.8, 0.1, 1.7, 0, 1.35, s * (bl / 2 + 0.85));                    // end platforms
        for (const x of [-1.35, 1.35]) P.box('safety', 0.04, 1.0, 0.04, x, 1.9, s * (half - 0.15));
        P.box('safety', 2.7, 0.04, 0.04, 0, 2.4, s * (half - 0.15));
        P.box('safety', 0.04, 0.04, 1.6, -1.35, 2.4, s * (bl / 2 + 0.85)); P.box('safety', 0.04, 0.04, 1.6, 1.35, 2.4, s * (bl / 2 + 0.85));
        for (let k = 0; k < 3; k++) P.box('yellow', 0.6, 0.05, 0.25, s * 1.2 * 0 + 1.2, 0.55 + k * 0.3, s * (half - 0.5));
        P.box('lamp', 0.12, 0.12, 0.05, 1.3, 3.35, s * (bl / 2 + 0.05));               // marker lamps
      }
      P.cyl('steel', 0.1, 0.1, 0.5, -0.9, 3.9, bl / 3, 0, 0, 0, 8);                   // smoke jack
    } else if (kind === 'coach') {
      // single-level coach: smooth body with a window band, end doors, diaphragms, skirts
      const bl = len - 0.6;
      P.box('steel', 2.9, 0.35, bl, 0, 1.05, 0);
      couplers(P, half, COUPLER.height);
      P.box('body', W, 2.55, bl, 0, 2.48, 0);
      P.add('roof', new THREE.CylinderGeometry(W / 2, W / 2, bl, 14, 1, false, -Math.PI / 2, Math.PI), 0, 3.75, 0, Math.PI / 2, 0, 0, 1, 1, 0.25);
      for (const s of [-1, 1]) {
        P.box('window', 0.02, 0.75, bl - 6.5, s * (W / 2 + 0.005), 2.85, 0);             // window band
        for (let z = -bl / 2 + 3.6; z < bl / 2 - 3.4; z += 1.9) P.box('body', 0.025, 0.78, 0.18, s * (W / 2 + 0.01), 2.85, z);   // window posts
        for (const z of [-bl / 2 + 1.6, bl / 2 - 1.6]) P.box('door', 0.025, 2.0, 0.95, s * (W / 2 + 0.01), 2.1, z);   // side doors
        P.box('steel', 0.05, 0.55, bl - 7.5, s * (W / 2 - 0.05), 1.0, 0);               // skirts
        P.box('black', 2.4, 2.6, 0.35, 0, 2.6, s * (bl / 2 + 0.17));                    // diaphragm
      }
    }
    return P.merged();
  });
}

const SUBLINE = { boxcar: 'CAPY 200000  LD LMT 210000', hopper: 'CAPY 220000  LD LMT 223000', 'covered-hopper': 'CAPY 4750 CU FT', tank: 'CAPY 30000 GAL',
  flatcar: 'LD LMT 160000', gondola: 'CAPY 200000', caboose: '', coach: '', centerbeam: 'LD LMT 190000', intermodal: '' };

/**
 * A freight car, caboose or coach. opts: seed, number, road (reporting marks; default WCVX for freight, WCVR for
 * caboose and coach), weathering 0-1, graffiti 0-1 (chance of tags), load (true / false), color (override).
 */
export function createCar(type, opts = {}) {
  const kind = canonicalType(type);
  const S = ROLLING_STOCK[kind];
  if (!S || LOCO_MODELS.includes(kind)) throw new Error(`unknown car type "${type}" (one of ${CAR_TYPES.join(', ')})`);
  const seed = toSeed(opts.seed, 1);
  const r = mulberry32(seed ^ 0x51ab);
  const passenger = kind === 'caboose' || kind === 'coach';
  const road = opts.road || (passenger ? 'WCVR' : 'WCVX');
  const pal = PAINT[kind];
  // one color per road and type (cars of a type look alike), unless asked
  const color = opts.color ?? pal[hash32(strSeed(road), strSeed(kind)) % pal.length];
  const number = opts.number ?? (passenger ? (kind === 'coach' ? 800 : 900) + (seed % 90) : 100000 + (hash32(seed, 7) % 899999));
  const weathering = opts.weathering ?? (passenger ? 0.2 : 0.35 + r() * 0.5);
  const graffiti = opts.graffiti ?? (passenger ? 0 : 0.45);
  const len = S.len - 1.0, half = len / 2;
  const near = new THREE.Group();
  const geo = carGeometry(kind, S);
  const loadColor = kind === 'hopper' ? 0x111111 : kind === 'centerbeam' || kind === 'flatcar' ? 0xc8a46a : 0x5a4a3c;
  const mats = { ...MAT, body: bodyMat(color), load: bodyMat(loadColor), deck: MAT.wood, band: MAT.black, door: bodyMat(kind === 'coach' ? 0x8f9296 : 0x6b2a20) };
  for (const [k, g] of Object.entries(geo)) {
    if ((k === 'load' || k === 'band') && opts.load === false) continue;
    near.add(new THREE.Mesh(g, mats[k]));
  }
  if (kind === 'intermodal') {
    // double stack in the well: an 8 ft 6 in box on the well floor (about 9 in above the rail), a 9 ft 6 in high cube on top
    for (const [y, h, c] of [[0.45, 2.59, CONTAINER[seed % 6]], [3.06, 2.9, CONTAINER[(seed + 3) % 6]]]) {
      const ct = new THREE.Mesh(new THREE.BoxGeometry(2.45, h, len - 2.2), bodyMat(c)); ct.position.y = y + h / 2; near.add(ct);
    }
  }
  if (kind !== 'centerbeam' && kind !== 'intermodal') {
    const dec = {
      hopper: [len - 1.4, 2.3, 2.6, 1.61], 'covered-hopper': [len - 1.4, 2.8, 2.9, 1.56], boxcar: [len - 1.2, 3.2, 3.1, 1.62],
      tank: [len * 0.5, 1.2, 2.6, 1.52], flatcar: [len - 1, 0.3, 1.05, 1.56], gondola: [len - 1.0, 1.35, 2.0, 1.57],
      caboose: [len - 4, 1.2, 2.2, 1.48], coach: [len - 2, 0.6, 1.75, Math.min(3.2, S.width) / 2],
    }[kind];
    const [dl, dh, dy, hw] = dec;
    const tall = dh / dl > 0.12;
    decals(near, dl, dh, dy, hw, decalImage({ marks: kind === 'coach' ? `${road} ${number}` : `${road} ${number}`, sub: SUBLINE[kind], w: 512, h: tall ? 128 : 64,
      weathering, graffiti, seed: hash32(seed, 3), marksAt: kind === 'boxcar' || kind === 'covered-hopper' ? [0.04, 0.1] : kind === 'coach' ? [0.42, 0.15] : [0.05, 0.12] }));
  }
  const ft = truck(S.axles, S.wheelbase, S.wheel / 2), rt = truck(S.axles, S.wheelbase, S.wheel / 2);
  ft.position.z = -S.truckCenters / 2; rt.position.z = S.truckCenters / 2;
  near.add(ft, rt);
  const unit = unitShell(kind, S, near, color, kind === 'flatcar' ? 2.9 : S.height);
  unit.userData = { kind, len, truckC: S.truckCenters / 2, trucks: [ft, rt], couplerHeight: COUPLER.height, number, road, weathering,
    lamps: kind === 'caboose' ? { markerL: [1.3, 3.35, half - 1.75], markerR: [-1.3, 3.35, half - 1.75] } : {} };
  void mergeGeometries;
  return unit;
}

/** A locomotive or a car by type name. */
export function createUnit(type, opts = {}) {
  const t = canonicalType(type);
  return LOCO_MODELS.includes(t) ? createLocomotive({ ...opts, model: t }) : createCar(t, opts);
}

// ---------------------------------------------------------------------------------------------- consists
/** Parse 'road-switcher*2, boxcar*3, hopper, caboose' or [{ type, count, ...opts }] into a flat list of specs. */
export function parseConsist(spec) {
  const list = typeof spec === 'string'
    ? spec.split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [t, n] = x.split('*').map((y) => y.trim()); return { type: t, count: n ? parseInt(n, 10) : 1 }; })
    : spec;
  const out = [];
  for (const it of list) for (let i = 0; i < (it.count ?? 1); i++) out.push({ ...it, type: canonicalType(it.type) });
  return out;
}

/**
 * Put each unit on the path by its two truck centers (bodies chord the curve, trucks follow the rails), units
 * spaced len + coupler gap; wheelsets turn with the distance run. Position of the lead unit's front coupler = s.
 * dir +1 runs toward increasing s. Returns the lead unit's heading and position.
 */
export function placeConsist(cars, path, s, dir = 1, odometer = 0, railTop = 0.43) {
  let off = 0, lead = null;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i], u = c.userData;
    const sc = s - dir * (off + u.len / 2);
    const A = path.at(sc + dir * u.truckC), B = path.at(sc - dir * u.truckC);
    const dx = A.x - B.x, dz = A.z - B.z, hz = Math.hypot(dx, dz) || 1;
    const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(A.y - B.y, hz);
    c.position.set((A.x + B.x) / 2, (A.y + B.y) / 2 + railTop, (A.z + B.z) / 2);
    c.rotation.order = 'YXZ';
    c.rotation.set(pitch, yaw, 0);
    for (const [k, T] of u.trucks.entries()) {
      const P = k === 0 ? A : B;
      let d = Math.atan2(-P.tx * dir, -P.tz * dir) - yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      T.rotation.y = d;
      for (const w of T.userData.wheels) w.rotation.x = -odometer / T.userData.r;
    }
    if (i === 0) lead = { x: A.x, y: A.y, z: A.z, yaw, pitch };
    off += u.len + COUPLER.gap;
  }
  return lead;
}

export class Consist {
  constructor(spec, opts = {}) {
    const seed = toSeed(opts.seed, 1);
    this.specs = parseConsist(spec);
    this.cars = this.specs.map((sp, i) => createUnit(sp.type, { road: opts.road, weathering: opts.weathering, graffiti: opts.graffiti, ...sp, seed: sp.seed ?? hash32(seed, i, strSeed(sp.type)) }));
    this.group = new THREE.Group();
    this.group.name = 'consist';
    for (const c of this.cars) this.group.add(c);
    this.length = this.cars.reduce((a, c) => a + c.userData.len + COUPLER.gap, 0);
    this.odometer = 0;
    this._s = null;
  }
  place(path, s, dir = 1) {
    if (this._s != null) this.odometer += Math.abs(s - this._s) * Math.sign(dir || 1);
    this._s = s;
    return placeConsist(this.cars, path, s, dir, this.odometer);
  }
  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => { if (o.name === 'decal') { o.material.map?.dispose(); o.material.dispose(); } });
  }
}

export function createConsist(spec, opts) { return new Consist(spec, opts); }

// The traveling gold toilet, v2 ("the golden throne", after Lewis's description of the real one): a round-front
// two-piece toilet spray-painted a darker antique gold, unevenly, turned into a planter. No seat lid: the bowl is
// filled with dirt nearly to the rim and planted with low flowers (almost-white five-petal flowers with purple centres)
// on a dense mound of green leaves. The tank lid is gone (Lewis: "Tank lid should not appear at all.") and the tank holds soil with
// taller weedy leaves and stems and red frilly (carnation-like) flowers poking above ('2021' planting). The '2022'
// planting (Lewis, from the charity's 2022 posts) is one big red-leafed plant rising above the tank top and black
// seedling trays of white-flowered starter plants hanging over the open tank. A simple house outline (roof,
// walls, door) is painted on the tank front in blue and green: generic, no logo, no lettering. No sign stake (Lewis:
// "The sign with wooden post needs to be removed."); the laminated notice finders got ("GOLDEN THRONE", "You've been
// honored!"; makeNotice: in a wire card holder in the tank by default, taped to a window, or on a stake). No organization name, logo or trademark anywhere on the model.
// Real size of the toilet: about 0.50 m wide (the tank; the bowl rim is 0.37 m wide and 0.385 m high), 0.66 m deep
// (round bowl), 0.76 m to the open tank top; plants rise to about 1.1 m. Like a real two-piece toilet the tank sits
// on the bowl's rear deck (a shelf as wide and deep as the tank's base), with no gap. The v1 model (elongated bowl, seat and lid, bright gold) is frozen in gold-toilet-r0.js.
//
// Built as smooth lofts of superellipse sections merged per material: gold paint (vertex-coloured unevenness), the
// planter (soil, leaf and petal cards, the painted emblem; one double-sided vertex-coloured mesh), and the sign card
// and its wooden stake. Levels (THREE.LOD): near (to 25 m) / mid (to 120 m) / far (to 600 m) / nothing beyond (the
// glint carries it). A camera-facing glint sprite (opts.glint) near the tank top lets it be spotted from a car or a
// low pass on a sunny day; the sim fades it by sun, distance and a slow twinkle (goldtoilet/gold-toilet.js). Units
// metres, +y up, the bowl faces -z (model forward), the origin is on the floor under the middle of the footprint.
import * as THREE from 'three';

export const GOLD_TOILET_LEVELS = ['near', 'mid', 'far'];
export const GOLD_TOILET_LOD_DIST = [0, 25, 120, 600];
export const GOLD_TOILET_SIZE = { w: 0.5, d: 0.66, h: 0.76, plants: 1.1 };
export const MODEL_VERSION = 'v2';
// the laminated notice finders got (opts.notice / makeNotice): generic wording, no organization, prices or contacts
export const NOTICE_TEXT = "GOLDEN THRONE. You've been honored!";

const GOLD = [0.64, 0.45, 0.15];     // sRGB-ish base: darker antique / old gold spray paint (v1 was 0.93, 0.72, 0.29)
const RIM_Y = 0.385, SEAT_T = 0.026;
const SOIL_Y = RIM_Y - 0.02;         // bowl dirt, near the rim
const TANK_TOP = 0.758, TANK_SOIL_Y = 0.738;
const lin = (v) => Math.pow(v, 2.2); // vertex colours are linear in three.js

// ---------------------------------------------------------------- tiny geometry kit (indexed, position/normal/color)
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

// one superellipse section point: half-width w, front half-depth df (toward -z), rear dr, centre zc, exponent n
function secPt(st, t) {
  const c = Math.cos(t), s = Math.sin(t), e = 2 / (st.n ?? 2.2);
  return [(st.xc ?? 0) + st.w * spow(c, e), st.y, st.zc - (s >= 0 ? st.df : st.dr) * spow(s, e)];
}

class Builder {
  constructor() { this.pos = []; this.idx = []; this.tag = []; }
  get count() { return this.pos.length / 3; }
  // loft through sections (bottom to top or any order); outward = normals away from the section centre
  loft(sts, seg, inward = false, tag = 0) {
    const base = this.count;
    for (const st of sts) for (let j = 0; j < seg; j++) { this.pos.push(...secPt(st, (j / seg) * Math.PI * 2)); this.tag.push(tag); }
    const tris = [];
    for (let i = 0; i < sts.length - 1; i++) for (let j = 0; j < seg; j++) {
      const a = base + i * seg + j, b = base + i * seg + ((j + 1) % seg), c = a + seg, d = b + seg;
      tris.push([a, b, c], [b, d, c]);
    }
    this._orient(tris, sts, base, seg, inward);
    return { base, seg };
  }
  // fan cap over section k of the last loft (up = normal +y)
  cap(st, seg, up, tag = 0) {
    const c = this.count;
    this.pos.push(st.xc ?? 0, st.y, st.zc); this.tag.push(tag);
    const b0 = this.count;
    for (let j = 0; j < seg; j++) { this.pos.push(...secPt(st, (j / seg) * Math.PI * 2)); this.tag.push(tag); }
    for (let j = 0; j < seg; j++) {
      const t = [c, b0 + j, b0 + ((j + 1) % seg)];
      this.idx.push(...(this._ny(t) > 0 === up ? t : [t[0], t[2], t[1]]));
    }
  }
  // flat ring between an outer and an inner section at the same height (seat top, rim top)
  ring(outer, inner, seg, up, tag = 0) {
    const b0 = this.count;
    for (let j = 0; j < seg; j++) { this.pos.push(...secPt(outer, (j / seg) * Math.PI * 2)); this.tag.push(tag); }
    for (let j = 0; j < seg; j++) { this.pos.push(...secPt(inner, (j / seg) * Math.PI * 2)); this.tag.push(tag); }
    for (let j = 0; j < seg; j++) {
      const a = b0 + j, b = b0 + ((j + 1) % seg), c = a + seg, d = b + seg;
      for (const t of [[a, b, c], [b, d, c]]) this.idx.push(...(this._ny(t) > 0 === up ? t : [t[0], t[2], t[1]]));
    }
  }
  _ny(t) {
    const p = this.pos, A = t[0] * 3, B = t[1] * 3, C = t[2] * 3;
    const ux = p[B] - p[A], uz = p[B + 2] - p[A + 2], vx = p[C] - p[A], vz = p[C + 2] - p[A + 2];
    return uz * vx - ux * vz;   // y of (B-A) x (C-A)
  }
  _orient(tris, sts, base, seg, inward) {
    // compare the first quad's normal with the radial direction at j = 0 (+x side)
    const p = this.pos, [a, b, c] = tris[0];
    const A = new THREE.Vector3(p[a * 3], p[a * 3 + 1], p[a * 3 + 2]);
    const n = new THREE.Vector3(p[b * 3], p[b * 3 + 1], p[b * 3 + 2]).sub(A)
      .cross(new THREE.Vector3(p[c * 3], p[c * 3 + 1], p[c * 3 + 2]).sub(A));
    const out = A.x - (sts[0].xc ?? 0);
    const flip = (n.x * out > 0) === inward;
    for (const t of tris) this.idx.push(...(flip ? [t[0], t[2], t[1]] : t));
  }
  box(x0, y0, z0, x1, y1, z1, tag = 0) {
    const b = this.count;
    for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) { this.pos.push(x, y, z); this.tag.push(tag); }
    // vertex i = x + 2y + 4z; faces outward
    const F = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    for (const [a, bb, c, d] of F) this.idx.push(b + a, b + bb, b + c, b + a, b + c, b + d);
  }
  transform(from, m) {
    const v = new THREE.Vector3();
    for (let i = from; i < this.count; i++) {
      v.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).applyMatrix4(m);
      this.pos[i * 3] = v.x; this.pos[i * 3 + 1] = v.y; this.pos[i * 3 + 2] = v.z;
    }
  }
  geometry(colorFn) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    if (colorFn) {
      const col = new Float32Array(this.pos.length);
      for (let i = 0; i < this.count; i++) colorFn(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2], this.tag[i], col, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    g.computeBoundingSphere();
    return g;
  }
}

// ---------------------------------------------------------------- the toilet (gold)
// section tables (y, half-width w, front/rear half-depth, centre z, superellipse exponent). Round-front bowl: the rim
// outline is 0.36 m wide by 0.42 m long (an elongated bowl is about 0.48 long), nearly a circle in front.
const BOWL_OUT = [
  { y: 0.0, w: 0.124, df: 0.15, dr: 0.15, zc: -0.03, n: 2.4 },       // foot on the floor
  { y: 0.04, w: 0.118, df: 0.145, dr: 0.145, zc: -0.03, n: 2.4 },
  { y: 0.13, w: 0.108, df: 0.14, dr: 0.13, zc: -0.035, n: 2.3 },     // waist
  { y: 0.22, w: 0.142, df: 0.2, dr: 0.14, zc: -0.055, n: 2.1 },
  { y: 0.31, w: 0.177, df: 0.258, dr: 0.15, zc: -0.07, n: 2.0 },
  { y: 0.365, w: 0.188, df: 0.274, dr: 0.152, zc: -0.075, n: 2.0 },
  { y: RIM_Y, w: 0.185, df: 0.27, dr: 0.15, zc: -0.075, n: 2.0 },    // rim edge: 0.37 m wide, 0.385 m high
];
const RIM_IN = { y: RIM_Y, w: 0.143, df: 0.224, dr: 0.105, zc: -0.08, n: 2.0 };
const BOWL_IN = [RIM_IN, { ...RIM_IN, y: SOIL_Y - 0.03, w: 0.13, df: 0.21, dr: 0.098 }];   // wall down into the dirt
// the bowl's rear body: rises from the foot behind the bowl and widens into the deck the tank stands on (as wide and
// deep as the tank's base, top at DECK_Y), so the tank sits on it like a real two-piece toilet: no gap under the tank
const DECK_Y = RIM_Y + 0.012;
const DECK = [
  { y: 0.0, w: 0.105, df: 0.09, dr: 0.09, zc: 0.05, n: 3 },
  { y: 0.16, w: 0.112, df: 0.09, dr: 0.1, zc: 0.08, n: 3.2 },
  { y: 0.3, w: 0.17, df: 0.11, dr: 0.115, zc: 0.16, n: 3.8 },
  { y: DECK_Y - 0.012, w: 0.222, df: 0.13, dr: 0.098, zc: 0.205, n: 5 },
  { y: DECK_Y, w: 0.226, df: 0.132, dr: 0.1, zc: 0.205, n: 5 },
];
const TN = 8, TZ = 0.208;
const TANK = [   // 0.50 m wide at the top, a little narrower at its base, which stands on the deck (DECK_Y)
  { y: DECK_Y, w: 0.224, df: 0.09, dr: 0.09, zc: TZ, n: TN },
  { y: DECK_Y + 0.03, w: 0.242, df: 0.094, dr: 0.094, zc: TZ, n: TN },
  { y: 0.745, w: 0.25, df: 0.095, dr: 0.095, zc: TZ, n: TN },
  { y: TANK_TOP, w: 0.247, df: 0.092, dr: 0.092, zc: TZ, n: TN },
];
const TANK_IN = [
  { y: TANK_TOP, w: 0.232, df: 0.078, dr: 0.078, zc: TZ, n: TN },
  { y: TANK_SOIL_Y - 0.03, w: 0.231, df: 0.077, dr: 0.077, zc: TZ, n: TN },
];
const SEAT_OUT = { w: 0.183, df: 0.275, dr: 0.13, zc: -0.075, n: 2.0 };
const SEAT_IN = { w: 0.115, df: 0.19, dr: 0.07, zc: -0.085, n: 2.0 };

const at = (st, y, d = 0) => ({ ...st, y, w: st.w + d, df: st.df + d, dr: st.dr + d });

function addSeat(B, seg) {    // optional open seat ring (no lid); off by default
  const y0 = RIM_Y + 0.004, y1 = RIM_Y + SEAT_T;
  B.loft([at(SEAT_OUT, y0, -0.004), at(SEAT_OUT, y0 + 0.008), at(SEAT_OUT, y1 - 0.006), at(SEAT_OUT, y1, -0.006)], seg, false, 2);
  B.ring(at(SEAT_OUT, y1, -0.006), at(SEAT_IN, y1, 0.006), seg, true, 2);
  B.loft([at(SEAT_IN, y0, 0.002), at(SEAT_IN, y1 - 0.006), at(SEAT_IN, y1, 0.006)], seg, true, 2);
}

function toiletBuilder(lod, opts) {
  const B = new Builder();
  const seg = [36, 18, 8][lod];
  if (lod === 2) {
    // far: bowl as three sections, an open tank box (the planter's green tops cover them; a few dozen triangles)
    B.loft([BOWL_OUT[0], BOWL_OUT[2], BOWL_OUT[5]], seg, false, 0);
    B.loft([BOWL_OUT[0], DECK[2], DECK[4]].map((st) => ({ ...st, n: 3 })), seg, false, 0);   // rear body
    B.box(-0.247, DECK_Y, 0.113, 0.247, TANK_TOP, 0.303, 0);
    return B;
  }
  const outer = lod === 0 ? BOWL_OUT : [BOWL_OUT[0], BOWL_OUT[2], BOWL_OUT[3], BOWL_OUT[4], BOWL_OUT[6]];
  B.loft(outer, seg, false, 0);
  B.ring(BOWL_OUT[6], RIM_IN, seg, true, 0);
  B.loft(BOWL_IN, seg, true, 1);
  B.loft(DECK, 12, false, 0);
  B.cap(DECK[DECK.length - 1], 12, true, 0);              // the connector's top face (it was open: Lewis saw inside)
  const tseg = lod === 0 ? 28 : 16;
  B.loft(lod === 0 ? TANK : [TANK[0], TANK[2], TANK[3]], tseg, false, 0);
  B.ring(TANK[3], TANK_IN[0], tseg, true, 0);            // open tank: the wall's top lip
  B.loft(TANK_IN, tseg, true, 1);                         // and its inside, down into the soil
  if (opts.seat) addSeat(B, seg);
  if (lod === 0) {
    // flush lever on the tank front, on the viewer's left facing the toilet (+x): the round-ish mount sits inboard and
    // the lever arm points OUT toward the tank's front corner, in front of the face (Lewis: it was backwards, the arm
    // pointed in toward the middle); then two bolt caps at the foot
    B.box(0.15, 0.692, 0.104, 0.172, 0.714, 0.1135, 4);    // mount on the face
    B.box(0.158, 0.697, 0.097, 0.226, 0.709, 0.105, 4);    // arm, out toward the corner
    for (const sx of [-1, 1]) {
      B.loft([{ y: 0.0, w: 0.016, df: 0.016, dr: 0.016, zc: -0.005, xc: sx * 0.118, n: 2 },
        { y: 0.022, w: 0.013, df: 0.013, dr: 0.013, zc: -0.005, xc: sx * 0.118, n: 2 }], 8, false, 0);
      B.cap({ y: 0.03, w: 0.006, df: 0.006, dr: 0.006, zc: -0.005, xc: sx * 0.118, n: 2 }, 8, true, 0);
    }
  }
  return B;
}

// spray paint: darker antique gold with soft low-frequency patchiness, a few thin spots where the dull primer shows,
// a heavier, darker coat near the floor; inside walls (tag 1) in shadow and dirt-stained
function paint(seed) {
  const r = rng(seed);
  const ph = Array.from({ length: 6 }, () => r() * 6.283);
  const fr = Array.from({ length: 6 }, () => 9 + r() * 14);
  return (x, y, z, tag, out, o) => {
    let n = 0;
    for (let k = 0; k < 3; k++) n += Math.sin(x * fr[k] + ph[k]) * Math.sin(z * fr[k + 3] + y * fr[k] * 0.7 + ph[k + 3]);
    n /= 3;                                           // -1..1
    const thin = Math.max(0, Math.sin(x * 31 + ph[0]) * Math.sin(y * 23 + ph[1]) * Math.sin(z * 27 + ph[2]) - 0.5) * 1.8;
    const run = y < 0.12 ? (0.12 - y) * 0.9 : 0;
    const k = 1 + 0.09 * n - run * 0.5;
    let c = GOLD.map((v) => v * k);
    if (thin > 0) c = c.map((v, i) => v + ([0.62, 0.55, 0.42][i] - v) * Math.min(0.55, thin));   // dull primer showing
    if (tag === 1) c = c.map((v, i) => v * (i === 2 ? 0.45 : 0.55));
    if (tag === 4) c = c.map((v) => v * 0.9);
    out[o] = lin(c[0]); out[o + 1] = lin(c[1]); out[o + 2] = lin(c[2]);
  };
}

// ---------------------------------------------------------------- the planter (soil, leaves, flowers, emblem)
// one double-sided vertex-coloured mesh per level: low-poly cards merged into a single draw
class Cards {
  constructor() { this.pos = []; this.col = []; this.idx = []; }
  get count() { return this.pos.length / 3; }
  v(x, y, z, c) { this.pos.push(x, y, z); this.col.push(lin(c[0]), lin(c[1]), lin(c[2])); return this.count - 1; }
  // triangle wound so its face normal points along dir (lighting; the material is double-sided anyway)
  tri(a, b, c, dir = [0, 1, 0]) {
    const p = this.pos, A = a * 3, B = b * 3, C = c * 3;
    const ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2];
    const vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    this.idx.push(...(nx * dir[0] + ny * dir[1] + nz * dir[2] >= 0 ? [a, b, c] : [a, c, b]));
  }
  quad(a, b, c, d, dir) { this.tri(a, b, c, dir); this.tri(a, c, d, dir); }
  get tris() { return this.idx.length / 3; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const SOIL = [0.3, 0.21, 0.13], SOIL_DARK = [0.2, 0.14, 0.09];
const LEAF = [[0.2, 0.44, 0.13], [0.27, 0.53, 0.17], [0.33, 0.58, 0.2], [0.17, 0.38, 0.12]];
const WEED = [[0.2, 0.4, 0.12], [0.3, 0.5, 0.16], [0.38, 0.55, 0.18]];
const PETAL = [0.96, 0.94, 0.99], PETAL_LAV = [0.88, 0.83, 0.96], EYE = [0.42, 0.14, 0.55], EYE_DARK = [0.28, 0.07, 0.38];
const RED = [0.82, 0.07, 0.1], RED_DEEP = [0.55, 0.03, 0.07], RED_TIP = [0.93, 0.24, 0.24];
// house emblem on the tank front, in blue and green (a generic house outline; no logo, no lettering)
export const EMBLEM = { blue: [0.13, 0.36, 0.72], green: [0.16, 0.56, 0.26] };

// bowl surface: the dirt is a low dome inside the rim; the leaf mound rises over it toward the middle
const BOWL_SOIL = at(RIM_IN, SOIL_Y, -0.004);
function bowlPoint(r, t) {   // r 0..1 from the middle to the soil edge, t angle
  const p = secPt(BOWL_SOIL, t);
  return [p[0] * r, p[2] * r + BOWL_SOIL.zc * (1 - r)];
}
const bowlSoilY = (r) => SOIL_Y + 0.022 * (1 - r * r);
const moundY = (r) => bowlSoilY(r) + 0.045 * (1 - r * r) + 0.012;

function soilCap(P, sec, rise, seg, rnd) {
  const c = P.v(sec.xc ?? 0, sec.y + rise, sec.zc, mix(SOIL, SOIL_DARK, rnd() * 0.5));
  const mid = [], edge = [];
  for (let j = 0; j < seg; j++) {
    const t = (j / seg) * Math.PI * 2, e = secPt(sec, t);
    const m = [(sec.xc ?? 0) + (e[0] - (sec.xc ?? 0)) * 0.55, sec.y + rise * 0.7, sec.zc + (e[2] - sec.zc) * 0.55];
    mid.push(P.v(...m, mix(SOIL, SOIL_DARK, rnd())));
    edge.push(P.v(...e, mix(SOIL, SOIL_DARK, 0.3 + rnd() * 0.7)));
  }
  for (let j = 0; j < seg; j++) {
    const k = (j + 1) % seg;
    P.tri(c, mid[j], mid[k]);
    P.quad(mid[j], edge[j], edge[k], mid[k]);
  }
}

// one leaf card: base, two side points, tip (folded along the midrib), tilted up from the surface
function leaf(P, x, y, z, yaw, tilt, len, wid, col) {
  const dx = Math.sin(yaw), dz = Math.cos(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
  const tip = [x + dx * len * ct, y + len * st, z + dz * len * ct];
  const mx = x + dx * len * 0.45 * ct, my = y + len * 0.45 * st, mz = z + dz * len * 0.45 * ct;
  const sx = dz * wid * 0.5, sz = -dx * wid * 0.5, drop = wid * 0.18;
  const b = P.v(x, y, z, mix(col, [0.1, 0.22, 0.06], 0.35));
  const l = P.v(mx + sx, my - drop, mz + sz, col), r = P.v(mx - sx, my - drop, mz - sz, col);
  const t = P.v(...tip, mix(col, [0.45, 0.65, 0.25], 0.25));
  P.tri(b, l, t); P.tri(b, t, r);
}

// Lewis: "Leaves appear to be poking out of the bowl." Bowl foliage must stay inside the bowl: every point of a leaf
// lower than just above the rim top must lie inside the inner rim outline (mounding over the rim is fine, piercing the
// porcelain is not). Leaves that don't fit are shortened (same random draws, so nothing else in the planting moves).
const OVER_RIM = RIM_Y + 0.03;
export function insideBowl(x, y, z, margin = 0.97) {
  if (y >= OVER_RIM) return true;
  const st = RIM_IN, dz = z - st.zc, d = dz < 0 ? st.df : st.dr;
  return Math.hypot(x / st.w, dz / d) <= margin;
}
function leafPoints(x, y, z, yaw, tilt, len, wid) {
  const dx = Math.sin(yaw), dz = Math.cos(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
  const mx = x + dx * len * 0.45 * ct, my = y + len * 0.45 * st, mz = z + dz * len * 0.45 * ct;
  const sx = dz * wid * 0.5, sz = -dx * wid * 0.5, drop = wid * 0.18;
  return [[x, y, z], [mx + sx, my - drop, mz + sz], [mx - sx, my - drop, mz - sz], [x + dx * len * ct, y + len * st, z + dz * len * ct]];
}
function fitBowlLeaf(x, y, z, yaw, tilt, len, wid) {
  const zc = RIM_IN.zc;
  for (let k = 0; k < 16; k++) {
    if (leafPoints(x, y, z, yaw, tilt, len, wid).every((q) => insideBowl(...q))) break;
    if (k < 6) { len *= 0.85; wid *= 0.92; } else { x *= 0.9; z = zc + (z - zc) * 0.9; }   // then step in from the edge
  }
  return [x, z, len, wid];
}

// a low five-petal flower facing up: almost-white petals (a lavender tint toward the middle), purple eye
function whiteFlower(P, x, y, z, rot, size, rnd, lod, eye = null) {
  const pet = eye ? mix(PETAL, [1, 1, 0.94], rnd()) : mix(PETAL, PETAL_LAV, rnd() * 0.6);
  if (lod === 1) {   // mid: a five-point star fan and a purple centre
    const c = P.v(x, y + 0.002, z, eye ? pet : mix(EYE, PETAL_LAV, 0.2)), ring = [];
    for (let k = 0; k < 10; k++) {
      const a = rot + (k / 10) * Math.PI * 2, r = k % 2 ? size * 0.45 : size;
      ring.push(P.v(x + Math.cos(a) * r, y + (k % 2 ? 0 : 0.004), z + Math.sin(a) * r, pet));
    }
    for (let k = 0; k < 10; k++) P.tri(c, ring[k], ring[(k + 1) % 10]);
    return;
  }
  for (let k = 0; k < 5; k++) {
    const a = rot + (k / 5) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), w = size * 0.42;
    const b = P.v(x + ca * size * 0.12, y + 0.001, z + sa * size * 0.12, mix(pet, PETAL_LAV, 0.6));
    const l = P.v(x + ca * size * 0.6 - sa * w, y + 0.004, z + sa * size * 0.6 + ca * w, pet);
    const r = P.v(x + ca * size * 0.6 + sa * w, y + 0.004, z + sa * size * 0.6 - ca * w, pet);
    const t = P.v(x + ca * size, y + 0.007, z + sa * size, mix(pet, [1, 1, 1], 0.4));
    P.quad(b, l, t, r);
  }
  const c = P.v(x, y + 0.006, z, eye ? mix(eye, [0.6, 0.5, 0.2], 0.3) : EYE_DARK), e = size * (eye ? 0.14 : 0.2), ring = [];
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; ring.push(P.v(x + Math.cos(a) * e, y + 0.004, z + Math.sin(a) * e, eye || EYE)); }
  for (let k = 0; k < 6; k++) P.tri(c, ring[k], ring[(k + 1) % 6]);
}

// a red frilly (carnation / zinnia-like) head: stacked rings of ruffled, jagged petals, cupped up, tilted a little
function redFlower(P, x, y, z, size, tilt, yaw, rnd, lod) {
  const layers = lod === 0 ? 3 : 1, M = lod === 0 ? 12 : 8;
  const tx = Math.sin(yaw) * Math.sin(tilt), tz = Math.cos(yaw) * Math.sin(tilt);   // head axis lean
  const put = (dx, dy, dz) => [x + dx + tx * dy * 3, y + dy, z + dz + tz * dy * 3];
  for (let k = 0; k < layers; k++) {
    const r = size * (1 - 0.27 * k), h = 0.007 * k, rot = k * 0.45 + rnd() * 0.5;
    const c = P.v(...put(0, h - 0.004, 0), RED_DEEP), ring = [];
    for (let j = 0; j < M; j++) {
      const a = rot + (j / M) * Math.PI * 2, rr = r * (j % 2 ? 0.74 : 1) * (0.92 + rnd() * 0.16);
      const lift = (j % 2 ? 0.004 : 0.011) * (1 - 0.25 * k) + (rnd() - 0.5) * 0.006;
      ring.push(P.v(...put(Math.cos(a) * rr, h + lift, Math.sin(a) * rr), j % 2 ? mix(RED, RED_DEEP, 0.3 + k * 0.15) : mix(RED, RED_TIP, rnd() * 0.6)));
    }
    for (let j = 0; j < M; j++) P.tri(c, ring[j], ring[(j + 1) % M]);
  }
  if (lod === 0) {   // green calyx under the head
    const b = P.v(...put(0, -0.022, 0), WEED[0]), ring = [];
    for (let j = 0; j < 4; j++) { const a = (j / 4) * Math.PI * 2 + 0.4; ring.push(P.v(...put(Math.cos(a) * size * 0.35, -0.004, Math.sin(a) * size * 0.35), WEED[1])); }
    for (let j = 0; j < 4; j++) P.tri(b, ring[j], ring[(j + 1) % 4], [0, -1, 0]);
  }
}

// a thin stem: two crossed strips from (x, y, z) to the top point
function stem(P, a, b, w, col) {
  for (const [ox, oz] of [[w, 0], [0, w]]) {
    const q = [P.v(a[0] - ox, a[1], a[2] - oz, mix(col, [0.1, 0.2, 0.05], 0.3)), P.v(a[0] + ox, a[1], a[2] + oz, mix(col, [0.1, 0.2, 0.05], 0.3)),
      P.v(b[0] + ox * 0.6, b[1], b[2] + oz * 0.6, col), P.v(b[0] - ox * 0.6, b[1], b[2] - oz * 0.6, col)];
    P.quad(q[0], q[1], q[2], q[3], [oz, 0, -ox]);
  }
}

// a long weedy blade arching up and out of the tank soil (three segments, narrowing to a tip)
function blade(P, x, y, z, yaw, len, wid, lean, col) {
  const dx = Math.sin(yaw), dz = Math.cos(yaw), sx = dz * wid * 0.5, sz = -dx * wid * 0.5;
  const pts = [0, 0.4, 0.75, 1].map((t) => {
    const out = len * (lean * t * t), up = len * (t - 0.35 * lean * t * t * t);
    return [x + dx * out, y + up, z + dz * out, t];
  });
  const ids = pts.map(([px, py, pz, t], i) => {
    const w = i === 3 ? 0 : 1 - t * 0.7, c = mix(col, [0.45, 0.62, 0.22], t * 0.3);
    return i === 3 ? [P.v(px, py, pz, c)] : [P.v(px - sx * w, py, pz - sz * w, c), P.v(px + sx * w, py, pz + sz * w, c)];
  });
  const fwd = [dx, 0.3, dz];
  for (let i = 0; i < 2; i++) P.quad(ids[i][0], ids[i][1], ids[i + 1][1], ids[i + 1][0], fwd);
  P.tri(ids[2][0], ids[2][1], ids[3][0], fwd);
}

// the painted house: walls (blue outline), roof (green outline), door (blue), a green ground stroke; on the tank front
function emblem(P) {
  const z = TZ - 0.095 - 0.0018, F = [0, 0, -1];
  const line = (x0, y0, x1, y1, w, col) => {
    const L = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / L * w / 2, ny = (x1 - x0) / L * w / 2;
    const ex = (x1 - x0) / L * w / 2, ey = (y1 - y0) / L * w / 2;
    P.quad(P.v(x0 - ex + nx, y0 - ey + ny, z, col), P.v(x1 + ex + nx, y1 + ey + ny, z, col), P.v(x1 + ex - nx, y1 + ey - ny, z, col), P.v(x0 - ex - nx, y0 - ey - ny, z, col), F);
  };
  const { blue, green } = EMBLEM, s = 0.0085, x0 = -0.075, x1 = 0.045, yb = 0.5, yt = 0.592, xc = (x0 + x1) / 2;
  line(x0, yb, x0, yt, s, blue); line(x1, yb, x1, yt, s, blue); line(x0, yb, x1, yb, s, blue);
  line(x0 - 0.02, yt - 0.006, xc, 0.665, s, green); line(xc, 0.665, x1 + 0.02, yt - 0.006, s, green);
  line(x0 - 0.02, yt - 0.006, x1 + 0.02, yt - 0.006, s * 0.8, green);
  const d0 = xc - 0.014, d1 = xc + 0.014, dt = yb + 0.055;   // door, filled
  P.quad(P.v(d0, yb, z, blue), P.v(d1, yb, z, blue), P.v(d1, dt, z, blue), P.v(d0, dt, z, blue), F);
  line(x0 - 0.03, yb - 0.012, x1 + 0.03, yb - 0.012, s * 0.8, green);
}

const PLANT_COUNTS = [   // near / mid (far is drawn as tops only)
  { leaves: 190, flowers: 18, blades: 20, stems: 9, heads: 7, soilSeg: 28 },
  { leaves: 56, flowers: 10, blades: 8, stems: 5, heads: 5, soilSeg: 12 },
];

function planter2021(lod, o) {
  const P = new Cards();
  if (lod === 2) {
    // far: a green mound over the bowl with a few pale dots, a green tank top and one crossed tuft with red tops
    const sec = BOWL_SOIL, c = P.v(0, moundY(0), sec.zc, LEAF[1]), ring = [];
    for (let j = 0; j < 8; j++) { const p = secPt(sec, (j / 8) * Math.PI * 2); ring.push(P.v(p[0], SOIL_Y + 0.01, p[2], LEAF[3])); }
    for (let j = 0; j < 8; j++) P.tri(c, ring[j], ring[(j + 1) % 8]);
    for (let k = 0; k < 3; k++) { const a = k * 2.1, x = Math.cos(a) * 0.06, z = sec.zc + Math.sin(a) * 0.08, y = moundY(0.4) + 0.006;
      P.tri(P.v(x - 0.02, y, z, PETAL), P.v(x + 0.02, y, z, PETAL), P.v(x, y, z + 0.03, PETAL)); }
    const t = TANK_TOP + 0.004;
    P.quad(P.v(-0.232, t, TZ - 0.078, WEED[0]), P.v(0.232, t, TZ - 0.078, WEED[0]), P.v(0.232, t, TZ + 0.078, WEED[0]), P.v(-0.232, t, TZ + 0.078, WEED[0]));
    for (const [ox, oz] of [[0.14, 0], [0, 0.06]]) {
      const lo = WEED[1], hi = RED;
      P.quad(P.v(-ox, t, TZ - oz, lo), P.v(ox, t, TZ + oz, lo), P.v(ox * 0.8, t + 0.3, TZ + oz, hi), P.v(-ox * 0.8, t + 0.3, TZ - oz, hi), [oz, 0, -ox]);
    }
    emblem(P);
    return P;
  }
  const N = PLANT_COUNTS[lod], up = lod === 1 ? 1.7 : 1;   // mid: fewer, bigger cards
  const rL = rng(o.seed * 7 + 101), rF = rng(o.seed * 7 + 202), rT = rng(o.seed * 7 + 303), rC = rng(o.seed * 7 + 404);
  // bowl: dirt, then a dense leaf mound (outer leaves lean out over the rim a little), flowers on top
  soilCap(P, BOWL_SOIL, 0.022, N.soilSeg, rC);
  for (let i = 0; i < N.leaves; i++) {
    const r = Math.sqrt((i + rL()) / N.leaves) * 0.97, t = rL() * Math.PI * 2;
    const [x, z] = bowlPoint(r, t);
    const yaw = Math.atan2(x, z - BOWL_SOIL.zc) + (rL() - 0.5) * 1.6;
    const tilt = 0.12 + rL() * 0.55 - r * 0.3, len = (0.05 + rL() * 0.035 + r * 0.02) * up, wid = (0.026 + rL() * 0.016) * up;
    const ly = moundY(r) - 0.03 + rL() * 0.012, [fx, fz, fl, fw] = fitBowlLeaf(x, ly, z, yaw, tilt, len, wid);
    leaf(P, fx, ly, fz, yaw, tilt, fl, fw, LEAF[Math.floor(rL() * LEAF.length)]);
  }
  for (let i = 0; i < N.flowers; i++) {
    const r = Math.sqrt((i + rF()) / N.flowers) * 0.85, t = rF() * Math.PI * 2 + i * 2.4;
    const [x, z] = bowlPoint(r, t);
    whiteFlower(P, x, moundY(r) + 0.012 + rF() * 0.01, z, rF() * 6.3, (0.024 + rF() * 0.008) * (lod === 1 ? 1.3 : 1), rF, lod);
  }
  // tank: soil, long weedy blades, a few taller stems with leaves; red frilly heads on top of most stems
  soilCap(P, { ...TANK_IN[0], y: TANK_SOIL_Y, w: 0.229, df: 0.075, dr: 0.075 }, 0.008, lod === 0 ? 16 : 8, rC);
  const tankPt = (rnd) => [(rnd() - 0.5) * 0.4, TZ + (rnd() - 0.5) * 0.12];
  for (let i = 0; i < N.blades; i++) {
    const [x, z] = tankPt(rT), yaw = Math.atan2(x, z - TZ) + (rT() - 0.5) * 2.2;
    blade(P, x, TANK_SOIL_Y, z, yaw, (0.1 + rT() * 0.13) * (lod === 1 ? 1.1 : 1), (0.02 + rT() * 0.012) * (lod === 1 ? 1.4 : 1), 0.25 + rT() * 0.45, WEED[Math.floor(rT() * WEED.length)]);
  }
  for (let i = 0; i < N.stems; i++) {
    const [x, z] = tankPt(rT), h = 0.26 + rT() * 0.16, lx = (rT() - 0.5) * 0.08, lz = (rT() - 0.5) * 0.06;
    const top = [x + lx, TANK_SOIL_Y + h, z + lz];
    stem(P, [x, TANK_SOIL_Y, z], top, 0.0035 * (lod === 1 ? 1.5 : 1), WEED[1]);
    const nl = lod === 0 ? 3 : 1;
    for (let k = 0; k < nl; k++) {
      const f = 0.3 + k * 0.22, yaw = rT() * 6.3;
      leaf(P, x + lx * f, TANK_SOIL_Y + h * f, z + lz * f, yaw, 0.35 + rT() * 0.4, (0.06 + rT() * 0.04) * up, 0.022 * up, WEED[Math.floor(rT() * WEED.length)]);
    }
    if (i < N.heads) redFlower(P, ...top, (0.04 + rT() * 0.012) * (lod === 1 ? 1.15 : 1), 0.35 + rT() * 0.4, Math.atan2(lx, lz), rT, lod);
  }
  emblem(P);
  return P;
}


// ---- 2022 style (Lewis, from the charity's 2022 posts): one big red-leafed plant (coleus / canna-like broad leaves)
// in the bowl rising above the tank top, and small black seedling trays of white-flowered starter plants sitting on
// the open tank and hanging over its edges
const COLEUS = [[0.56, 0.07, 0.12], [0.64, 0.1, 0.13], [0.48, 0.05, 0.14], [0.7, 0.16, 0.14]];
const COLEUS_EDGE = [0.36, 0.5, 0.16], TRAY = [0.06, 0.06, 0.07];
export const PLANTINGS = ['2021', '2022'];
// planting by sim year: odd years like 2021 (bowl of white flowers, red frilly flowers in the tank), even years like 2022
export const plantingForYear = (y) => (Math.abs(Math.round(y)) % 2 ? '2021' : '2022');

// a broad ovate leaf: base, two shoulders, two upper sides, tip (folded along the midrib), drooping toward the tip
function broadLeaf(P, x, y, z, yaw, rise, len, wid, col, edge, lod, fit = false) {
  const dx = Math.sin(yaw), dz = Math.cos(yaw), sx = dz, sz = -dx;
  if (fit) {   // bowl leaves: shrink until every outline point is inside the bowl or above the rim
    const pts = () => [0.35, 0.5, 0.55, 0.72, 1].flatMap((t) => [-1, 0, 1].map((side) => {
      const out = len * t, up = len * (rise * t - 0.55 * t * t), w = wid * side * (t < 0.5 ? 0.9 * Math.sin(t * Math.PI) + 0.1 : Math.sin(t * Math.PI));
      return [x + dx * out + sx * w, y + up - Math.abs(w) * 0.25, z + dz * out + sz * w];
    }));
    for (let k = 0; k < 10 && !pts().every((q) => insideBowl(...q)); k++) { len *= 0.85; wid *= 0.85; }
  }
  const at2 = (t, side) => {
    const out = len * t, up = len * (rise * t - 0.55 * t * t), w = wid * side * (t < 0.5 ? 0.9 * Math.sin(t * Math.PI) + 0.1 : Math.sin(t * Math.PI));
    return [x + dx * out + sx * w, y + up - Math.abs(w) * 0.25, z + dz * out + sz * w];
  };
  const b = P.v(x, y, z, mix(col, [0.25, 0.05, 0.06], 0.4)), t = P.v(...at2(1, 0), mix(col, edge, 0.35));
  if (lod === 1) { const l = P.v(...at2(0.5, 1), mix(col, edge, 0.3)), r = P.v(...at2(0.5, -1), mix(col, edge, 0.3)); P.tri(b, l, t); P.tri(b, t, r); return; }
  const l1 = P.v(...at2(0.35, 1), mix(col, edge, 0.25)), r1 = P.v(...at2(0.35, -1), mix(col, edge, 0.25));
  const l2 = P.v(...at2(0.72, 1), mix(col, edge, 0.5)), r2 = P.v(...at2(0.72, -1), mix(col, edge, 0.5));
  const m = P.v(...at2(0.55, 0), col);
  P.tri(b, l1, m); P.tri(l1, l2, m); P.tri(m, l2, t);
  P.tri(b, m, r1); P.tri(r1, m, r2); P.tri(m, t, r2);
}

// a black seedling tray (open shallow box) with a grid of starter plants: green leaves and white flowers, outer ones
// leaning out over the tray rim
function seedTray(P, cx, cz, yaw, L, Wd, H, y0, nx, nz, rnd, lod) {
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const T = (u, v, y) => [cx + u * c + v * sn, y, cz - u * sn + v * c];
  const q = (pts, dir) => { const ids = pts.map((pt) => P.v(...pt, TRAY)); P.quad(ids[0], ids[1], ids[2], ids[3], dir); };
  const u0 = -L / 2, u1 = L / 2, v0 = -Wd / 2, v1 = Wd / 2, y1 = y0 + H;
  q([T(u0, v0, y0), T(u1, v0, y0), T(u1, v1, y0), T(u0, v1, y0)], [0, -1, 0]);   // floor
  for (const [a, b] of [[[u0, v0], [u1, v0]], [[u1, v0], [u1, v1]], [[u1, v1], [u0, v1]], [[u0, v1], [u0, v0]]])
    q([T(a[0], a[1], y0), T(b[0], b[1], y0), T(b[0], b[1], y1), T(a[0], a[1], y1)]);
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const u = u0 + (i + 0.5) * L / nx, v = v0 + (k + 0.5) * Wd / nz;
    const edgeU = (i === 0 ? -1 : i === nx - 1 ? 1 : 0), edgeV = (k === 0 ? -1 : k === nz - 1 ? 1 : 0);
    const [px, , pz] = T(u, v, 0), base = y1 - 0.01;
    const lean = T(u + edgeU * 0.03, v + edgeV * 0.03, 0);
    const ox = lean[0] - px, oz = lean[2] - pz;
    const nl = lod === 0 ? 3 : 1;
    for (let j = 0; j < nl; j++) leaf(P, px, base, pz, rnd() * 6.3, 0.3 + rnd() * 0.4, (0.045 + rnd() * 0.02) * (lod ? 1.4 : 1), 0.024 * (lod ? 1.4 : 1), LEAF[Math.floor(rnd() * LEAF.length)]);
    // starter plants: a little mass of white flowers each (pale yellow eyes), the edge ones spilling over the rim
    const spill = edgeU || edgeV ? 1 : 0, nf = lod === 0 ? 2 : 1;
    for (let f = 0; f < nf; f++) {
      const jx = (rnd() - 0.5) * 0.025, jz = (rnd() - 0.5) * 0.025;
      const fy = base + 0.045 + rnd() * 0.02 - spill * 0.03;
      whiteFlower(P, px + ox * 1.8 + jx, fy, pz + oz * 1.8 + jz, rnd() * 6.3, (0.024 + rnd() * 0.006) * (lod ? 1.3 : 1), rnd, lod, [0.95, 0.9, 0.6]);
    }
  }
}

const COUNTS_2022 = [
  { leaves: 46, stems: 5, cells: [3, 5], soilSeg: 28 },
  { leaves: 18, stems: 3, cells: [2, 3], soilSeg: 12 },
];

function planter2022(lod, o) {
  const P = new Cards();
  const rS = rng(o.seed * 7 + 505), rC = rng(o.seed * 7 + 404), rT = rng(o.seed * 7 + 606);
  if (lod === 2) {
    // far: a red crossed tuft rising from the bowl above the tank, a white tray top on the tank
    const zc = BOWL_SOIL.zc;
    for (const [ox, oz] of [[0.16, 0], [0, 0.16]]) {
      P.quad(P.v(-ox * 0.4, SOIL_Y, zc - oz * 0.4, COLEUS[2]), P.v(ox * 0.4, SOIL_Y, zc + oz * 0.4, COLEUS[2]),
        P.v(ox, 0.85, zc + oz, COLEUS[1]), P.v(-ox, 0.85, zc - oz, COLEUS[1]), [oz, 0, -ox]);
      P.tri(P.v(-ox, 0.85, zc - oz, COLEUS[1]), P.v(ox, 0.85, zc + oz, COLEUS[1]), P.v(0, 1.02, zc, COLEUS[3]), [oz, 0, -ox]);
    }
    const t = TANK_TOP + 0.05;
    P.quad(P.v(-0.24, t, TZ - 0.13, PETAL), P.v(0.24, t, TZ - 0.13, PETAL), P.v(0.24, t, TZ + 0.13, PETAL), P.v(-0.24, t, TZ + 0.13, PETAL));
    emblem(P);
    return P;
  }
  const N = COUNTS_2022[lod];
  soilCap(P, BOWL_SOIL, 0.022, N.soilSeg, rC);
  // the big red plant: a few stems from the middle of the bowl, broad leaves in loose whorls, the top above the tank
  const zc = BOWL_SOIL.zc + 0.02, tops = [];
  for (let i = 0; i < N.stems; i++) {
    const a = (i / N.stems) * Math.PI * 2 + rS(), h = 0.45 + rS() * 0.2 - (i ? 0 : -0.08);
    const top = [Math.cos(a) * 0.07 * (i ? 1 : 0.2), SOIL_Y + h, zc + Math.sin(a) * 0.06 * (i ? 1 : 0.2)];
    stem(P, [Math.cos(a) * 0.015, SOIL_Y, zc + Math.sin(a) * 0.015], top, 0.006 * (lod ? 1.4 : 1), [0.42, 0.12, 0.1]);
    tops.push(top);
  }
  for (let i = 0; i < N.leaves; i++) {
    const s0 = tops[i % tops.length], f = 0.15 + 0.85 * Math.pow(rS(), 0.7);
    const x = s0[0] * f, z = zc + (s0[2] - zc) * f, y = SOIL_Y + (s0[1] - SOIL_Y) * f;
    const yaw = rS() * 6.3, len = (0.12 + rS() * 0.08) * (1.15 - f * 0.4) * (lod ? 1.2 : 1);
    const col = COLEUS[Math.floor(rS() * COLEUS.length)], edge = rS() < 0.45 ? COLEUS_EDGE : [0.8, 0.25, 0.2];
    broadLeaf(P, x, y, z, yaw, 0.9 + f * 0.6, len, len * (0.32 + rS() * 0.1), col, edge, lod, true);
  }
  // tank: soil, then two black seedling trays across the open top, hanging over the front, back and sides
  soilCap(P, { ...TANK_IN[0], y: TANK_SOIL_Y, w: 0.229, df: 0.075, dr: 0.075 }, 0.008, lod === 0 ? 16 : 8, rC);
  const [nx, nz] = N.cells;
  seedTray(P, -0.115 - rT() * 0.02, TZ + (rT() - 0.5) * 0.02, 0.08 + rT() * 0.06, 0.27, 0.16, 0.05, TANK_TOP + 0.002, nz, nx, rT, lod);
  seedTray(P, 0.125 + rT() * 0.02, TZ + (rT() - 0.5) * 0.03, -0.05 - rT() * 0.06, 0.27, 0.16, 0.05, TANK_TOP + 0.004, nz, nx, rT, lod);
  emblem(P);
  return P;
}

function planterBuilder(lod, o) { return o.planting === '2022' ? planter2022(lod, o) : planter2021(lod, o); }

let _planter = null;
export function planterMaterial() {
  return (_planter ||= new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, name: 'planter' }));
}

// a small equirect sky/ground map so the metal paint reads as gold without the scene having an environment
let _env = null;
export function goldEnvMap() {
  if (_env) return _env;
  const W = 32, H = 16, d = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const v = 1 - j / (H - 1);                      // 1 = up, 0 = down
    const sky = [150, 185, 225], hor = [235, 238, 240], gnd = [95, 90, 70];
    const c = v > 0.5 ? hor.map((h, k) => h + (sky[k] - h) * Math.pow((v - 0.5) * 2, 0.7))
      : gnd.map((g, k) => g + (hor[k] - g) * Math.pow(v * 2, 3));
    const o = (j * W + i) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
  }
  _env = new THREE.DataTexture(d, W, H);
  _env.mapping = THREE.EquirectangularReflectionMapping;
  _env.colorSpace = THREE.SRGBColorSpace;
  _env.magFilter = _env.minFilter = THREE.LinearFilter;
  _env.needsUpdate = true;
  return _env;
}

let _gold = null;
export function goldMaterial() {
  return (_gold ||= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.78, roughness: 0.36, envMap: goldEnvMap(), envMapIntensity: 1.0, name: 'gold-paint' }));
}

// ---------------------------------------------------------------- shared small-prop materials (notice)
const _signMats = new Map();
// the notice finders got: a laminated letter-size sheet in LANDSCAPE (11 x 8.5 in = 0.279 wide x 0.216 m tall), glossy
// white: big "GOLDEN THRONE", "You've been honored!" and a few grey lines of small print (unreadable at any distance;
// no organization, contacts or prices). The back is plain laminate (Lewis: "The back of the sign has backwards text"):
// the front and back are two meshes on one geometry, the printed one front-side only, the plain one back-side only.
// Three ways to show it (Lewis, from the 2022 photos and his notes after the first live look):
//   makeNotice('holder') = on a florist-style wire card holder: a thin dark metal rod stuck in the soil at the back of
//                          the tank with two small round wire rings 8 in apart; the lower one is empty, 16 in above the
//                          tank top, and the top one grips the sheet's BOTTOM edge, so the sheet stands up above it
//                          and waves in the wind ("the bottom of the paper is held by the top ring, so that it waves
//                          in the wind"; flutterNotice bends its free top edge). Faces the street (model coordinates).
//   makeNotice('sheet')  = the sheet alone with two bits of tape, for taping to a window or wall (front faces -z,
//                          origin at its centre); no flutter
//   makeNotice('stake')  = the sheet stapled to a thin stake (origin on the ground)
export const NOTICE_SIZE = { w: 0.279, h: 0.216 };
export const NOTICE_KINDS = ['holder', 'sheet', 'stake'];
// wire card holder (Lewis): lower, empty ring 16 in (0.406 m) above the tank top, the used ring 8 in (0.203 m) above it
export const HOLDER = { lowerRing: 0.406, ringGap: 0.203 };
// how far the free top edge swings (m) at full wind, and the sheet's grid (cheap: 7 x 5 vertices)
export const FLUTTER = { amp: 0.045, seg: [6, 4] };
function noticeTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas'); c.width = 279; c.height = 216;
  const g = c.getContext('2d');
  g.fillStyle = '#fbfaf5'; g.fillRect(0, 0, 279, 216);
  g.fillStyle = '#8a6514'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const fit = (text, weight, size, y) => {   // shrink the font until the line fits inside the margins
    do { g.font = `${weight} ${size}px Georgia, serif`; size -= 1; } while (size > 12 && g.measureText(text).width > 251);
    g.fillText(text, 139.5, y);
  };
  fit('GOLDEN THRONE', 800, 34, 44);
  g.fillStyle = '#2d2a24';
  fit("You've been honored!", 'italic 600', 22, 88);
  g.fillStyle = '#a7a299';
  for (let i = 0; i < 6; i++) g.fillRect(30, 122 + i * 13, 219 - (i === 5 ? 90 : (i * 17) % 40), 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function noticeMats() {
  let paper = _signMats.get('notice');
  if (!paper) {
    paper = new THREE.MeshStandardMaterial({ color: 0xffffff, map: noticeTexture(), roughness: 0.18, metalness: 0, side: THREE.FrontSide, name: 'notice-laminated' });
    _signMats.set('notice', paper);
  }
  let back = _signMats.get('notice-back');
  if (!back) {
    back = new THREE.MeshStandardMaterial({ color: 0xf6f4ee, roughness: 0.2, metalness: 0, side: THREE.BackSide, name: 'notice-back' });
    _signMats.set('notice-back', back);
  }
  const wire = _signMats.get('wire') || new THREE.MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.6, roughness: 0.45, name: 'notice-wire' });
  _signMats.set('wire', wire);
  return { paper, back, wire };
}
// the sheet: printed front + plain back sharing one geometry, in a group named 'notice-sheet' (faces -z). anchor 'bottom'
// puts the origin on the middle of the bottom edge (held by the ring), 'centre' in the middle.
function noticeSheet(anchor, segs) {
  const { paper, back } = noticeMats();
  const geo = new THREE.PlaneGeometry(NOTICE_SIZE.w, NOTICE_SIZE.h, segs[0], segs[1]);
  if (anchor === 'bottom') geo.translate(0, NOTICE_SIZE.h / 2, 0);
  geo.userData.base = Float32Array.from(geo.attributes.position.array);
  const s = new THREE.Group(); s.name = 'notice-sheet';
  const front = new THREE.Mesh(geo, paper); front.name = 'notice-front';
  const rear = new THREE.Mesh(geo, back); rear.name = 'notice-back';
  s.add(front, rear);
  s.rotation.y = Math.PI;   // PlaneGeometry faces +z; the notice faces -z
  return s;
}
export function makeNotice(kind = 'holder', lod = 0) {
  const g = new THREE.Group(); g.name = 'notice';
  const { wire } = noticeMats();
  if (kind === 'holder') {
    // the rod (3.5 mm, dark metal) goes down into the soil at the back of the tank and up to the top ring; the top
    // ring grips the sheet's bottom edge and the sheet stands up above it, facing the street
    const x = 0.03, z = TZ + 0.05, y0 = TANK_SOIL_Y - 0.05;
    const lower = TANK_TOP + HOLDER.lowerRing, upper = lower + HOLDER.ringGap, top = upper + 0.012;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.00175, 0.00175, top - y0, lod ? 3 : 5, 1), wire);
    rod.position.set(x, (top + y0) / 2, z + 0.006); rod.name = 'notice-rod'; g.add(rod);
    const sheet = noticeSheet('bottom', lod ? [3, 2] : FLUTTER.seg);
    sheet.position.set(x, upper - 0.008, z); sheet.rotation.set(0, Math.PI, 0.015);
    sheet.userData.flutter = true;
    g.add(sheet);
    if (lod === 0) {
      for (const [y, name] of [[upper, 'notice-ring'], [lower, 'notice-ring-empty']]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0016, 4, 14), wire);
        ring.position.set(x, y, z + 0.003); ring.name = name;   // loops stand in the sheet's plane
        g.add(ring);
      }
    }
  } else if (kind === 'stake') {
    const wood = _signMats.get('wood') || new THREE.MeshLambertMaterial({ color: 0x8a6a45 });
    _signMats.set('wood', wood);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.5, 0.018), wood);
    post.position.set(0, 0.25, 0.012); g.add(post);
    const sheet = noticeSheet('centre', [1, 1]);
    sheet.position.set(0, 0.42, 0); sheet.rotation.set(-0.08, Math.PI, 0.03);
    g.add(sheet);
  } else {
    g.add(noticeSheet('centre', [1, 1]));
    const tape = _signMats.get('tape') || new THREE.MeshLambertMaterial({ color: 0xe8e4d4, transparent: true, opacity: 0.75 });
    _signMats.set('tape', tape);
    for (const sx of [-1, 1]) {
      const t = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.018), tape);
      t.position.set(sx * 0.115, NOTICE_SIZE.h / 2 - 0.004, -0.001); t.rotation.set(0, Math.PI, sx * 0.6);
      g.add(t);
    }
  }
  g.userData.text = NOTICE_TEXT;
  g.userData.kind = kind;
  return g;
}

// wind on the held sheet: the bottom edge stays in the ring, the free top edge swings back and forth and ripples a
// little across (bend grows with height squared). t in seconds, wind 0..1. Cheap: 35 vertices per sheet, and the
// caller only runs it when the throne is near and visible. Returns how many sheets moved.
export function flutterNotice(root, t, wind = 1) {
  let n = 0;
  root.traverse((o) => {
    if (!o.userData.flutter) return;
    const geo = o.children[0]?.geometry, base = geo?.userData.base;
    if (!base) return;
    const pos = geo.attributes.position.array, H = NOTICE_SIZE.h, W = NOTICE_SIZE.w;
    const sway = Math.sin(t * 2.1) * 0.65 + Math.sin(t * 3.7 + 1.1) * 0.35;
    for (let i = 0; i < pos.length; i += 3) {
      const x = base[i], y = base[i + 1], v = Math.max(0, y / H), u = x / W;
      const bend = v * v * (sway + 0.25 * Math.sin(t * 6.3 + u * 7.5 + v * 2));
      const twist = 0.35 * v * u * Math.sin(t * 2.9 + 0.7);   // the free corners lag each other a little
      pos[i] = x; pos[i + 1] = y - Math.abs(bend) * 0.12 * FLUTTER.amp * wind; pos[i + 2] = (bend + twist) * FLUTTER.amp * wind;
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    n++;
  });
  return n;
}

// ---------------------------------------------------------------- glint (a soft four-point star, additive)
let _glintTex = null;
export function glintTexture() {
  if (_glintTex) return _glintTex;
  const N = 64, d = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i + 0.5) / N * 2 - 1, y = (j + 0.5) / N * 2 - 1, r = Math.hypot(x, y);
    const core = Math.exp(-r * r * 40);
    const rays = Math.exp(-Math.abs(x) * 26) * Math.max(0, 1 - Math.abs(y)) + Math.exp(-Math.abs(y) * 26) * Math.max(0, 1 - Math.abs(x));
    const diag = 0.35 * (Math.exp(-Math.abs(x - y) * 30) + Math.exp(-Math.abs(x + y) * 30)) * Math.max(0, 1 - r * 1.3);
    const a = Math.min(1, core + rays * 0.8 * Math.max(0, 1 - r) + diag);
    const o = (j * N + i) * 4; d[o] = 255; d[o + 1] = 236; d[o + 2] = 180; d[o + 3] = Math.round(a * 255);   // warm white
  }
  _glintTex = new THREE.DataTexture(d, N, N);
  _glintTex.magFilter = _glintTex.minFilter = THREE.LinearFilter;
  _glintTex.needsUpdate = true;
  return _glintTex;
}
export function makeGlint() {
  const m = new THREE.SpriteMaterial({ map: glintTexture(), color: 0xffffff, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: false, fog: false });
  const s = new THREE.Sprite(m);
  s.name = 'glint'; s.scale.setScalar(0.03); s.position.set(0.05, 0.8, 0.12);
  s.renderOrder = 3;
  return s;
}

// ---------------------------------------------------------------- public builder
function level(lod, o) {
  const g = new THREE.Group(); g.name = 'gold-toilet:' + GOLD_TOILET_LEVELS[lod];
  const geo = toiletBuilder(lod, o).geometry(paint(o.seed));
  const mesh = new THREE.Mesh(geo, goldMaterial()); mesh.name = 'toilet';
  g.add(mesh);
  if (o.plants !== false) {
    const pm = new THREE.Mesh(planterBuilder(lod, o).geometry(), planterMaterial()); pm.name = 'planter';
    g.add(pm);
  }
  if (o.notice === 'holder' && lod < 2) g.add(makeNotice('holder', lod));   // wire card holder in the tank
  if (o.notice === 'stake' && lod === 0) {
    const n = makeNotice('stake');
    n.position.set(-0.42, 0, -0.3); n.rotation.y = 0.3;
    g.add(n);
  }
  g.userData.tris = 0;
  g.traverse((m) => { if (m.isMesh) g.userData.tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; });
  return g;
}

// opts: { lod: 'auto' | 'near' | 'mid' | 'far', seat: bool (open seat ring, default
//         false), notice: 'holder' (default: in a wire card holder in the tank,
//         near + mid) | 'stake' (near) | 'none',
//         planting: '2021' | '2022' (default '2021'; the sim picks by year, plantingForYear), plants: bool (default
//         true), glint: bool, seed: paint and planting pattern }. v1's `lid` option no longer exists (no seat lid); it is ignored.
export function goldToilet(opts = {}) {
  const o = { seat: false, notice: 'holder', seed: 7, glint: false, plants: true, ...opts };
  delete o.sign;      // no sign stake any more (Lewis); the old option is accepted and ignored
  delete o.tankLid;   // no tank lid any more (Lewis); the old option is accepted and ignored
  if (o.notice === true) o.notice = 'holder';
  if (!['holder', 'stake'].includes(o.notice)) o.notice = 'none';   // 'sheet' (taped to a wall) is the sim's job
  if (!PLANTINGS.includes(String(o.planting))) o.planting = '2021';
  o.planting = String(o.planting);
  o.seed = Math.max(0, Math.floor(Number(o.seed) || 0));
  const pin = GOLD_TOILET_LEVELS.indexOf(o.lod);
  let obj;
  if (pin >= 0) obj = level(pin, o);
  else {
    obj = new THREE.LOD();
    for (let k = 0; k < 3; k++) obj.addLevel(level(k, o), GOLD_TOILET_LOD_DIST[k]);
    obj.addLevel(new THREE.Group(), GOLD_TOILET_LOD_DIST[3]);   // beyond 600 m only the glint shows
  }
  obj.name = 'gold-toilet';
  obj.userData.modelVersion = MODEL_VERSION; obj.userData.planting = o.planting;
  if (o.glint) obj.add(makeGlint());
  return obj;
}

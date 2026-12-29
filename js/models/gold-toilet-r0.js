// FROZEN COPY (v1): the traveling gold toilet as first built (models/gold-toilet.js at commit 50ff7b9, 2026-12-26),
// kept unchanged so Blueprint Hold can show it next to v2 (county-gold-toilet, param model v1). Do not edit; the sim
// and v2 use gold-toilet.js.
//
// The traveling gold toilet: an ordinary two-piece toilet (pedestal bowl, seat, lid, tank with its lid and a flush
// lever) spray-painted metallic gold, slightly uneven and glossy, with an optional little sign stake beside it (plain
// or "Flush for a cause"). A local charity fundraiser moves one from place to place; this model is generic: no
// organization name, logo or trademark anywhere on it. Real size: about 0.44 m wide, 0.71 m deep, 0.79 m tall
// (lid down; standard two-piece elongated bowl, 15 in rim, 30 in tank top).
//
// Built as smooth lofts of superellipse sections (the bowl's egg-shaped rim narrows to a waisted pedestal; the tank
// is a soft-cornered box), merged per material: gold (vertex-coloured paint unevenness), the sign card and its wooden
// stake. Levels (THREE.LOD): near (to 25 m) / mid (to 120 m) / far (to 600 m) / nothing beyond (the glint carries it).
// A camera-facing glint sprite (opts.glint) at the tank top lets it be spotted from a car or a low pass on a sunny day;
// the sim fades it by sun, distance and a slow twinkle (goldtoilet/gold-toilet.js). Units metres, +y up, the bowl faces
// -z (model forward), the origin is on the floor under the middle of the footprint.
import * as THREE from 'three';

export const GOLD_TOILET_LEVELS = ['near', 'mid', 'far'];
export const GOLD_TOILET_LOD_DIST = [0, 25, 120, 600];
export const GOLD_TOILET_SIZE = { w: 0.44, d: 0.71, h: 0.79 };
export const SIGN_TEXT = 'Flush for a cause';

const GOLD = [0.93, 0.72, 0.29];     // sRGB-ish base of metallic gold spray paint
const RIM_Y = 0.385, SEAT_T = 0.026, LID_T = 0.022;
const HINGE = { y: RIM_Y + SEAT_T, z: 0.088 };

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

// ---------------------------------------------------------------- the toilet
// section tables (y, half-width w, front/rear half-depth, centre z, superellipse exponent)
const BOWL_OUT = [
  { y: 0.0, w: 0.118, df: 0.175, dr: 0.16, zc: -0.035, n: 2.6 },     // foot on the floor
  { y: 0.04, w: 0.112, df: 0.168, dr: 0.155, zc: -0.035, n: 2.6 },
  { y: 0.13, w: 0.098, df: 0.16, dr: 0.14, zc: -0.04, n: 2.4 },      // waist
  { y: 0.22, w: 0.13, df: 0.235, dr: 0.15, zc: -0.06, n: 2.3 },
  { y: 0.31, w: 0.168, df: 0.305, dr: 0.155, zc: -0.07, n: 2.2 },
  { y: 0.365, w: 0.181, df: 0.328, dr: 0.155, zc: -0.072, n: 2.2 },
  { y: RIM_Y, w: 0.178, df: 0.324, dr: 0.152, zc: -0.072, n: 2.2 },  // rim edge
];
const RIM_IN = { y: RIM_Y, w: 0.135, df: 0.262, dr: 0.10, zc: -0.08, n: 2.1 };
const BOWL_IN = [
  RIM_IN,
  { y: 0.35, w: 0.128, df: 0.245, dr: 0.09, zc: -0.08, n: 2.1 },
  { y: 0.28, w: 0.095, df: 0.17, dr: 0.07, zc: -0.07, n: 2.0 },
  { y: 0.235, w: 0.065, df: 0.11, dr: 0.05, zc: -0.06, n: 2.0 },     // water line
];
const DECK = [   // rear deck under the tank (joins bowl and tank)
  { y: 0.26, w: 0.085, df: 0.05, dr: 0.05, zc: 0.07, n: 3 },
  { y: RIM_Y + 0.012, w: 0.11, df: 0.065, dr: 0.065, zc: 0.1, n: 4 },
];
const TANK = (n) => [
  { y: RIM_Y + 0.01, w: 0.19, df: 0.08, dr: 0.08, zc: 0.208, n },
  { y: RIM_Y + 0.04, w: 0.205, df: 0.093, dr: 0.093, zc: 0.208, n },
  { y: 0.745, w: 0.208, df: 0.095, dr: 0.095, zc: 0.208, n },
  { y: 0.758, w: 0.205, df: 0.092, dr: 0.092, zc: 0.208, n },
];
const TANK_LID = (n) => [
  { y: 0.755, w: 0.218, df: 0.104, dr: 0.104, zc: 0.208, n },
  { y: 0.778, w: 0.22, df: 0.106, dr: 0.106, zc: 0.208, n },
  { y: 0.79, w: 0.212, df: 0.099, dr: 0.099, zc: 0.208, n },
];
const SEAT_OUT = { w: 0.183, df: 0.334, dr: 0.13, zc: -0.072, n: 2.2 };
const SEAT_IN = { w: 0.112, df: 0.235, dr: 0.06, zc: -0.085, n: 2.0 };
const LID_SEC = { w: 0.18, df: 0.33, dr: 0.12, zc: -0.074, n: 2.2 };

const at = (st, y, d = 0) => ({ ...st, y, w: st.w + d, df: st.df + d, dr: st.dr + d });

function addSeat(B, seg, lod) {
  const y0 = RIM_Y + 0.004, y1 = RIM_Y + SEAT_T;
  if (lod === 2) { B.loft([at(SEAT_OUT, y0), at(SEAT_OUT, y1)], seg, false, 2); B.ring(at(SEAT_OUT, y1), at(SEAT_IN, y1), seg, true, 2); return; }
  B.loft([at(SEAT_OUT, y0, -0.004), at(SEAT_OUT, y0 + 0.008), at(SEAT_OUT, y1 - 0.006), at(SEAT_OUT, y1, -0.006)], seg, false, 2);
  B.ring(at(SEAT_OUT, y1, -0.006), at(SEAT_IN, y1, 0.006), seg, true, 2);
  B.loft([at(SEAT_IN, y0, 0.002), at(SEAT_IN, y1 - 0.006), at(SEAT_IN, y1, 0.006)], seg, true, 2);
  B.ring(at(SEAT_OUT, y0, -0.004), at(SEAT_IN, y0, 0.002), seg, false, 2);
}

// lid as a slab hinged at HINGE; open = radians lifted (0 = down on the seat)
function addLid(B, seg, lod, open) {
  const from = B.count;
  const y0 = HINGE.y + 0.002, y1 = y0 + LID_T;
  if (lod === 2) { B.loft([at(LID_SEC, y0), at(LID_SEC, y1)], seg, false, 3); B.cap(at(LID_SEC, y1), seg, true, 3); }
  else {
    B.loft([at(LID_SEC, y0, -0.004), at(LID_SEC, y0 + 0.006), at(LID_SEC, y1 - 0.006), at(LID_SEC, y1, -0.012)], seg, false, 3);
    B.cap({ ...at(LID_SEC, y1 + 0.004, -0.06) }, seg, true, 3);
    B.ring(at(LID_SEC, y1, -0.012), at(LID_SEC, y1 + 0.004, -0.06), seg, true, 3);
    B.cap(at(LID_SEC, y0, -0.004), seg, false, 3);
  }
  if (open) {
    const m = new THREE.Matrix4().makeTranslation(0, HINGE.y, HINGE.z)
      .multiply(new THREE.Matrix4().makeRotationX(open))
      .multiply(new THREE.Matrix4().makeTranslation(0, -HINGE.y, -HINGE.z));
    B.transform(from, m);
  }
}

function toiletBuilder(lod, opts) {
  const B = new Builder();
  const seg = [36, 18, 8][lod];
  const open = opts.lid === 'up' ? (88 * Math.PI) / 180 : 0;
  if (lod === 2) {
    // far: bowl as three sections, a tank box and lid slab (a few dozen triangles)
    B.loft([BOWL_OUT[0], BOWL_OUT[2], BOWL_OUT[5]], seg, false, 0);
    B.cap(BOWL_OUT[5], seg, true, 0);
    B.box(-0.208, RIM_Y, 0.113, 0.208, 0.79, 0.303, 0);
    if (open) addLid(B, seg, 2, open);
    return B;
  }
  const outer = lod === 0 ? BOWL_OUT : [BOWL_OUT[0], BOWL_OUT[2], BOWL_OUT[3], BOWL_OUT[4], BOWL_OUT[6]];
  B.loft(outer, seg, false, 0);
  B.ring(BOWL_OUT[6], RIM_IN, seg, true, 0);
  B.loft(lod === 0 ? BOWL_IN : [BOWL_IN[0], BOWL_IN[2], BOWL_IN[3]], seg, true, 1);
  B.cap(BOWL_IN[BOWL_IN.length - 1], seg, true, 1);            // water (darker, tag 1)
  B.loft(DECK, 12, false, 0);
  const tn = 8, tseg = lod === 0 ? 28 : 16;
  B.loft(lod === 0 ? TANK(tn) : [TANK(tn)[0], TANK(tn)[2]], tseg, false, 0);
  B.loft(TANK_LID(tn), tseg, false, 0);
  B.cap(TANK_LID(tn)[2], tseg, true, 0);
  B.cap(TANK_LID(tn)[0], tseg, false, 0);
  addSeat(B, seg, lod);
  addLid(B, seg, lod, open);
  if (lod === 0) {
    // flush lever (on the viewer's left facing the toilet = +x), two bolt caps at the foot
    B.box(0.12, 0.695, 0.105, 0.17, 0.71, 0.116, 4);
    B.box(0.148, 0.692, 0.098, 0.172, 0.714, 0.108, 4);
    for (const sx of [-1, 1]) {
      B.loft([{ y: 0.0, w: 0.016, df: 0.016, dr: 0.016, zc: -0.005, xc: sx * 0.118, n: 2 },
        { y: 0.022, w: 0.013, df: 0.013, dr: 0.013, zc: -0.005, xc: sx * 0.118, n: 2 }], 8, false, 0);
      B.cap({ y: 0.03, w: 0.006, df: 0.006, dr: 0.006, zc: -0.005, xc: sx * 0.118, n: 2 }, 8, true, 0);
    }
  }
  return B;
}

// spray paint: gold with soft low-frequency patchiness, a few thin (paler) patches and runs toward the bottom
function paint(seed) {
  const r = rng(seed);
  const ph = Array.from({ length: 6 }, () => r() * 6.283);
  const fr = Array.from({ length: 6 }, () => 9 + r() * 14);
  return (x, y, z, tag, out, o) => {
    let n = 0;
    for (let k = 0; k < 3; k++) n += Math.sin(x * fr[k] + ph[k]) * Math.sin(z * fr[k + 3] + y * fr[k] * 0.7 + ph[k + 3]);
    n /= 3;                                           // -1..1
    const thin = Math.max(0, Math.sin(x * 31 + ph[0]) * Math.sin(y * 23 + ph[1]) * Math.sin(z * 27 + ph[2]) - 0.55) * 1.8;
    const run = y < 0.12 ? (0.12 - y) * 0.9 : 0;      // heavier coat near the floor
    let k = 1 + 0.07 * n - run * 0.4;
    let c = GOLD.map((v) => v * k);
    if (thin > 0) c = c.map((v, i) => v + (0.86 - v) * Math.min(0.5, thin) * (i === 2 ? 1.2 : 1));   // primer showing
    if (tag === 1) c = c.map((v) => v * 0.55);         // water in the bowl: a darker gold
    if (tag === 4) c = c.map((v) => v * 0.9);
    // vertex colours are linear in three.js: convert from the sRGB-ish values above (else the gold washes out pale)
    out[o] = Math.pow(c[0], 2.2); out[o + 1] = Math.pow(c[1], 2.2); out[o + 2] = Math.pow(c[2], 2.2);
  };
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
  return (_gold ||= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.82, roughness: 0.3, envMap: goldEnvMap(), envMapIntensity: 1.0, name: 'gold-paint' }));
}

// ---------------------------------------------------------------- sign stake
function signTexture(text) {
  if (typeof document === 'undefined' || !text) return null;
  const c = document.createElement('canvas'); c.width = 256; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f1e8'; g.fillRect(0, 0, 256, 160);
  g.strokeStyle = '#c9a43a'; g.lineWidth = 8; g.strokeRect(6, 6, 244, 148);
  g.fillStyle = '#3a3226'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '600 38px system-ui, sans-serif';
  const words = text.split(' '), mid = Math.ceil(words.length / 2);
  g.fillText(words.slice(0, mid).join(' '), 128, 58); g.fillText(words.slice(mid).join(' '), 128, 104);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const _signMats = new Map();
function signParts(kind, lod) {
  const g = new THREE.Group(); g.name = 'sign';
  const wood = _signMats.get('wood') || new THREE.MeshLambertMaterial({ color: 0x8a6a45 });
  _signMats.set('wood', wood);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.62, 0.035), wood);
  post.position.set(0, 0.31, 0); g.add(post);
  const key = 'card:' + kind;
  let card = _signMats.get(key);
  if (!card) {
    const map = kind === 'text' ? signTexture(SIGN_TEXT) : null;
    const face = new THREE.MeshLambertMaterial({ color: 0xffffff, map });
    const edge = new THREE.MeshLambertMaterial({ color: 0xf0ede4 });
    card = [edge, edge, edge, edge, face, edge];   // BoxGeometry groups: +x -x +y -y +z -z; the face looks +z... flipped below
    _signMats.set(key, card);
  }
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.21, lod === 0 ? 0.012 : 0.01), card);
  board.position.set(0, 0.63, 0); board.rotation.y = Math.PI;   // face toward -z (the street side, like the bowl)
  g.add(board);
  g.userData.text = kind === 'text' ? SIGN_TEXT : '';
  return g;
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
  if (o.sign !== 'none' && lod < 2) {
    const s = signParts(o.sign, lod);
    s.position.set(0.5, 0, -0.18); s.rotation.y = -0.25;
    g.add(s);
  }
  g.userData.tris = 0;
  g.traverse((m) => { if (m.isMesh) g.userData.tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; });
  return g;
}

// opts: { lod: 'auto' | 'near' | 'mid' | 'far', lid: 'down' | 'up', sign: 'none' | 'plain' | 'text', glint: bool,
//         seed: paint seed }
export function goldToilet(opts = {}) {
  const o = { lid: 'down', sign: 'text', seed: 7, glint: false, ...opts };
  if (!['none', 'plain', 'text'].includes(o.sign)) o.sign = o.sign ? 'text' : 'none';
  const pin = GOLD_TOILET_LEVELS.indexOf(o.lod);
  let obj;
  if (pin >= 0) obj = level(pin, o);
  else {
    obj = new THREE.LOD();
    for (let k = 0; k < 3; k++) obj.addLevel(level(k, o), GOLD_TOILET_LOD_DIST[k]);
    obj.addLevel(new THREE.Group(), GOLD_TOILET_LOD_DIST[3]);   // beyond 600 m only the glint shows
  }
  obj.name = 'gold-toilet';
  if (o.glint) obj.add(makeGlint());
  return obj;
}

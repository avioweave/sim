// Track: ballast prism, ties, tie plates, rails and joints along a TrackPath, at three distance tiers, with wear by
// usage (active / light / disused) and seeded per-tie variation; TrackLayer streams a whole graph around the camera,
// with turnouts (long switch ties, moving points, frog, guard rails, switch stands), bumping posts and bridges.
import * as THREE from 'three';
import { TRACK, TIE_TYPES, RAIL_SECTIONS, TURNOUTS, USAGE, usageOf, trackQuality } from './constants.js';
import { trackPath, TrackPath } from './path.js';
import { railGraph, RailGraph } from './graph.js';
import { seedFromLocation, mulberry32, hash32, toSeed } from './random.js';
import { cachedTexture, ballastImage, normalImage, woodImage, concreteImage, tieBandImage, weedImage, makeTexture } from './texture.js';
import { seasonUniforms, applySeason } from './season.js';
import { lambert, disposeObject, BOX } from './kit.js';
import { createBumper } from './bumper.js';
import { buildBridge } from './bridge.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, f) => a + (b - a) * f;

/** Heights of the track parts above the formation level for a rail section and tie type. */
export function trackHeights(rail = '136RE', ties = 'wood') {
  const R = RAIL_SECTIONS[rail] || RAIL_SECTIONS['136RE'], T = TIE_TYPES[ties] || TIE_TYPES.wood;
  const railTop = TRACK.railTop, railBase = railTop - R.height, tieTop = railBase - T.plate;
  return { railTop, railBase, tieTop, tieBottom: tieTop - T.height, ballastTop: tieTop - 0.02, crib: tieTop - 0.03, rail: R, tie: T };
}

// ---------------------------------------------------------------------------------------------- materials
/** One set of track materials for a layer (its own season uniforms). */
export function trackMaterials(opts = {}) {
  const q = trackQuality(opts.quality);
  const size = q.tex;
  const season = opts.seasonUniforms || seasonUniforms(opts.season);
  const ballast = {};
  for (const u of Object.keys(USAGE)) {
    const U = USAGE[u];
    const key = `ballast:${u}:${size}`;
    const tex = cachedTexture(key, () => ballastImage(size, 7, U.fouling, U.weeds).albedo);
    const nor = cachedTexture(key + ':n', () => { const b = ballastImage(size, 7, U.fouling, U.weeds); return normalImage(b.height, size, 2.5); }, { srgb: false });
    ballast[u] = applySeason(new THREE.MeshLambertMaterial({ map: tex, normalMap: nor, normalScale: new THREE.Vector2(0.9, 0.9), vertexColors: true }), season);
  }
  const wood = cachedTexture('wood:tie', () => woodImage(256, 64, 11, [96, 76, 58]));
  const conc = cachedTexture('concrete:tie', () => concreteImage(128, 3));
  const M = {
    season,
    ballast,
    tie: { wood: applySeason(new THREE.MeshLambertMaterial({ map: wood }), season), concrete: applySeason(new THREE.MeshLambertMaterial({ map: conc }), season),
      bridge: applySeason(new THREE.MeshLambertMaterial({ map: wood }), season) },
    plate: new THREE.MeshLambertMaterial({ color: 0x3a3430 }),
    rail: new THREE.MeshLambertMaterial({ vertexColors: true }),
    joint: new THREE.MeshLambertMaterial({ color: 0x3b3936 }),
    weeds: applySeason(new THREE.MeshLambertMaterial({ map: cachedTexture('weed', () => weedImage(64, 64, 9, 0.2)), alphaTest: 0.5, side: THREE.DoubleSide }), season),
    band: {
      wood: applySeason(new THREE.MeshLambertMaterial({ map: cachedTexture('band:wood', () => tieBandImage(32, 32, 0.46, false)), alphaTest: 0.5 }), season),
      concrete: applySeason(new THREE.MeshLambertMaterial({ map: cachedTexture('band:concrete', () => tieBandImage(32, 32, 0.46, true)), alphaTest: 0.5 }), season),
    },
    far: applySeason(new THREE.MeshLambertMaterial({ vertexColors: true }), season),
    steel: lambert(0x4d5257), dark: lambert(0x2a2b2d),
    green: new THREE.MeshBasicMaterial({ color: 0x18c040 }), red: new THREE.MeshBasicMaterial({ color: 0xd8261c }),
    stand: lambert(0x2b2b2b),
  };
  return M;
}

let DEFAULT_MATS = null;
function defaultMats() { return (DEFAULT_MATS ||= trackMaterials()); }

// ---------------------------------------------------------------------------------------------- geometry helpers
// samples of a path between s0 and s1: the stored path samples inside, plus both ends exactly
function samplesOf(path, s0, s1, every = 1) {
  const out = [path.at(s0)];
  let k = 0;
  for (let i = 0; i < path.n; i++) if (path.s[i] > s0 + 0.05 && path.s[i] < s1 - 0.05 && (k++ % every === 0)) out.push(path.at(path.s[i]));
  out.push(path.at(s1));
  // long straight stretches: add points so curves in height stay smooth and UVs stay in range
  const res = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1], b = out[i], gap = b.s - a.s;
    const n = Math.floor(gap / 12);
    for (let k2 = 1; k2 <= n; k2++) res.push(path.at(a.s + (gap * k2) / (n + 1)));
    res.push(b);
  }
  return res;
}

// cross-section ribbon: prof(sample) -> [[offset (+ = left), y, shade], ...]
function profileRibbon(S, prof, uvScale = 1.6, color = [1, 0.98, 0.95]) {
  const pos = [], uv = [], col = [], idx = [];
  let cols = 0;
  for (const a of S) {
    const P = prof(a);
    cols = P.length;
    let u = 0;
    for (let k = 0; k < P.length; k++) {
      const [o, y, sh] = P[k];
      if (k) u += Math.hypot(o - P[k - 1][0], y - P[k - 1][1]);
      pos.push(a.x + a.nx * o, y, a.z + a.nz * o);
      uv.push(u / uvScale, a.s / uvScale);
      col.push(sh * color[0], sh * color[1], sh * color[2]);
    }
  }
  for (let r = 0; r < S.length - 1; r++) for (let k = 0; k < cols - 1; k++) {
    const a = r * cols + k, b = a + 1, c = a + cols, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Rail cross-section (x lateral, y up from the rail base) as a closed polygon, counter-clockwise from the base. */
export function railProfile(section = '136RE') {
  const R = RAIL_SECTIONS[section] || RAIL_SECTIONS['136RE'];
  const b = R.base / 2, w = R.web / 2, h = R.head / 2, H = R.height, hd = R.headDepth, bt = R.height * 0.06, fl = R.height * 0.1;
  return [[-b, 0], [b, 0], [b, bt], [w, bt + fl], [w, H - hd], [h, H - hd + 0.006], [h, H - 0.007], [h - 0.006, H], [-h + 0.006, H],
    [-h, H - 0.007], [-h, H - hd + 0.006], [-w, H - hd], [-w, bt + fl], [-b, bt]];
}

// extrude the rail profile along samples at lateral offset `off`; vertex colors: shiny head top, rusty sides
function railGeometry(S, off, baseY, section, usage, out) {
  const prof = railProfile(section);
  const U = USAGE[usage];
  const top = new THREE.Color().setRGB(lerp(0.42, 0.78, U.shine), lerp(0.3, 0.78, U.shine), lerp(0.22, 0.8, U.shine));
  const side = new THREE.Color().setRGB(lerp(0.36, 0.34, U.rust), lerp(0.31, 0.2, U.rust), lerp(0.28, 0.12, U.rust));
  const { pos, nor, col, idx } = out;
  // segments 1..n-1 (skip the base bottom, it lies on the plates)
  for (let k = 1; k < prof.length; k++) {
    const p0 = prof[k], p1 = prof[(k + 1) % prof.length];
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1], el = Math.hypot(ex, ey) || 1;
    const lnx = ey / el, lny = -ex / el;       // outward 2D normal of a CCW polygon
    const isTop = p0[1] > prof[4][1] + 0.01 && p1[1] > prof[4][1] + 0.01 && Math.abs(lny) > 0.9;
    const c = isTop ? top : side;
    const start = pos.length / 3;
    for (const a of S) {
      for (const p of [p0, p1]) {
        const o = off + p[0];
        pos.push(a.x + a.nx * o, a.y + baseY + p[1], a.z + a.nz * o);
        nor.push(a.nx * lnx, lny, a.nz * lnx);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let r = 0; r < S.length - 1; r++) {
      const a0 = start + r * 2, b0 = a0 + 1, a1 = a0 + 2, b1 = a0 + 3;
      idx.push(a0, b0, a1, b0, b1, a1);
    }
  }
}

function bufferGeo(pos, nor, col, idx, uv) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (nor) g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (idx) g.setIndex(idx);
  if (!nor) g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// unit ties: wood box (length 1 along x, so instances scale to any length), concrete prism narrowing to the top
const TIE_GEO = new Map();
function tieGeometry(type) {
  if (TIE_GEO.has(type)) return TIE_GEO.get(type);
  const T = TIE_TYPES[type];
  let g;
  if (type === 'concrete') {
    const shape = new THREE.Shape();
    const wb = T.width / 2, wt = T.topWidth / 2, h = T.height;
    shape.moveTo(-wb, 0); shape.lineTo(wb, 0); shape.lineTo(wt, h); shape.lineTo(-wt, h); shape.closePath();
    g = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
    g.translate(0, -h / 2, -0.5);
    g.rotateY(Math.PI / 2);       // extrusion (z) -> x (tie length)
    // texture coordinates: world-ish box projection
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 2, p.getY(i) * 3 + p.getZ(i) * 3);
  } else {
    g = new THREE.BoxGeometry(1, T.height, T.width);
  }
  TIE_GEO.set(type, g);
  return g;
}
const PLATE_GEO = new THREE.BoxGeometry(0.19, 1, 0.36);       // 7.5 x 14 in tie plate (height scaled per tie type)
const CLIP_GEO = new THREE.BoxGeometry(0.2, 0.03, 0.12);       // concrete-tie clip and pad
const WEED_GEO = (() => {
  const a = new THREE.PlaneGeometry(1, 1); a.translate(0, 0.5, 0);
  const b = a.clone(); b.rotateY(Math.PI / 2);
  const g = new THREE.BufferGeometry();
  const ga = a.toNonIndexed(), gb = b.toNonIndexed();
  for (const k of ['position', 'normal', 'uv']) {
    const A = ga.attributes[k].array, B = gb.attributes[k].array, C = new Float32Array(A.length + B.length);
    C.set(A); C.set(B, A.length);
    g.setAttribute(k, new THREE.BufferAttribute(C, ga.attributes[k].itemSize));
  }
  // weeds point up: shade them like the ground under them
  const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
})();
const JOINT_GEO = new THREE.BoxGeometry(0.03, 0.09, 0.61);       // 24 in joint bar

// ---------------------------------------------------------------------------------------------- one chunk
/**
 * Build one chunk of track from s0 to s1 along `path` at a tier.
 * opts: tier ('near' | 'mid' | 'far'), usage, ties ('wood' | 'concrete'), rail, seed, ground(x, z, yHint), bridge
 * (open deck: no ballast, bridge ties), jointed, mats (from trackMaterials), turnout (internal: switch-tie zones),
 * weeds (density factor).
 */
export function buildTrackPiece(path, s0 = 0, s1 = path.length, opts = {}) {
  path = trackPath(path);
  const tier = opts.tier || 'near';
  const usage = usageOf(opts.usage);
  const U = USAGE[usage];
  const bridge = !!opts.bridge;
  const tieType = bridge ? 'bridge' : opts.ties === 'concrete' ? 'concrete' : 'wood';
  const rail = RAIL_SECTIONS[opts.rail] ? opts.rail : '136RE';
  const H = trackHeights(rail, tieType);
  const off = TRACK.railOffset(rail);
  const M = opts.mats || defaultMats();
  const seed = toSeed(opts.seed);
  const grp = new THREE.Group();
  grp.name = `track:${tier}`;
  const zone = opts.turnout || null;    // { at(s) -> null | { skip } | { extend, side } , ballastDrop(s) }
  const S = samplesOf(path, s0, s1, tier === 'far' ? 3 : tier === 'mid' ? 2 : 1);
  const ground = opts.ground;
  const toe = (a, o) => {
    const x = a.x + a.nx * o, z = a.z + a.nz * o;
    const g = ground ? ground(x, z, a.y - 3.5) : a.y - 0.6;
    return Math.min(a.y - 0.6, (Number.isFinite(g) ? g : a.y - 0.6) - 0.3);
  };
  const T = H.tie;
  const half = T.length / 2 + TRACK.ballastShoulder;           // shoulder edge
  const slopeW = (H.ballastTop + 0.45) * TRACK.ballastSlope;      // 2:1 down to 0.45 below formation
  const crib = U.fouling > 0.5 ? 0.62 + 0.15 * U.fouling : 0.72;  // oil-darkened band between the rails (active)
  const sunk = U.sunk * 0.04;                                      // disused: ballast settles away from the tie tops

  if (tier === 'far') {
    // one flat colored ribbon: ballast, darker tie band, dark rail lines
    const c = (k) => [0.39 * k, 0.37 * k, 0.34 * k];
    const tb = tieType === 'concrete' ? [0.55, 0.54, 0.5] : [0.3, 0.25, 0.2];
    const prof = [[-half - slopeW, -0.45, c(0.85)], [-half, H.ballastTop, c(1)], [-T.length / 2, H.ballastTop + 0.005, tb], [-off - 0.04, H.tieTop, tb],
      [-off, H.railTop, [0.3, 0.27, 0.25]], [-off + 0.04, H.tieTop, tb], [off - 0.04, H.tieTop, tb], [off, H.railTop, [0.3, 0.27, 0.25]], [off + 0.04, H.tieTop, tb],
      [T.length / 2, H.ballastTop + 0.005, tb], [half, H.ballastTop, c(1)], [half + slopeW, -0.45, c(0.85)]];
    const pos = [], col = [], idx = [];
    for (const a of S) for (const [o, y, cc] of prof) {
      const oo = -o;      // profile listed right to left in offset sign: flip to + = left
      pos.push(a.x + a.nx * oo, a.y + (bridge && Math.abs(o) > T.length / 2 ? H.tieBottom : y), a.z + a.nz * oo);
      col.push(...cc);
    }
    const cols = prof.length;
    for (let r = 0; r < S.length - 1; r++) for (let k = 0; k < cols - 1; k++) { const a = r * cols + k, b = a + 1, c2 = a + cols, d = c2 + 1; idx.push(a, b, c2, b, d, c2); }
    const m = new THREE.Mesh(bufferGeo(pos, null, col, idx), M.far);
    m.name = 'far';
    grp.add(m);
    grp.userData = { tier, ties: 0 };
    return grp;
  }

  // ballast prism (none on an open-deck bridge)
  if (!bridge) {
    const drop = (a) => (zone ? zone.ballastDrop(a.s) : 0);
    const bt = H.ballastTop - sunk;
    const prof = tier === 'mid'
      ? (a) => { const y = a.y - drop(a), g = toe(a, 6.5); return [[6.5, g, 0.78], [half + slopeW, y - 0.45, 0.9], [half, y + bt, 1.0], [off, y + H.crib - sunk, crib], [-off, y + H.crib - sunk, crib], [-half, y + bt, 1.0], [-half - slopeW, y - 0.45, 0.9], [-6.5, toe(a, -6.5), 0.78]]; }
      : (a) => { const y = a.y - drop(a); return [[6.5, toe(a, 6.5), 0.78], [half + slopeW, y - 0.45, 0.9], [half, y + bt, 1.0], [T.length / 2 - 0.1, y + bt, 0.97], [off, y + H.crib - sunk, crib], [-off, y + H.crib - sunk, crib], [-(T.length / 2 - 0.1), y + bt, 0.97], [-half, y + bt, 1.0], [-half - slopeW, y - 0.45, 0.9], [-6.5, toe(a, -6.5), 0.78]]; };
    const m = new THREE.Mesh(profileRibbon(S, prof), M.ballast[usage]);
    m.name = 'ballast';
    grp.add(m);
  }

  // rails
  if (tier === 'mid') {
    // flat railhead strips and a dark web strip at the tie tops: one mesh with vertex colors
    const pos = [], col = [], idx = [];
    const top = USAGE[usage].shine > 0.4 ? [0.72, 0.72, 0.74] : [0.42, 0.3, 0.22];
    const strip = (o, w, y, c) => {
      const st = pos.length / 3;
      for (const a of S) for (const d of [w / 2, -w / 2]) { pos.push(a.x + a.nx * (o + d), a.y + y, a.z + a.nz * (o + d)); col.push(...c); }
      for (let r = 0; r < S.length - 1; r++) { const a0 = st + r * 2; idx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2); }
    };
    for (const o of [off, -off]) { strip(o, H.rail.head, H.railTop, top); strip(o, H.rail.base * 1.1, H.tieTop + 0.012, [0.24, 0.2, 0.17]); }
    const rm = new THREE.Mesh(bufferGeo(pos, null, col, idx), M.rail);
    rm.name = 'rails';
    grp.add(rm);
    // ties as a texture band (one tie spacing per texture repeat)
    const bp = [], buv = [], bidx = [];
    for (const a of S) for (const [d, u] of [[T.length / 2, 0], [-T.length / 2, 1]]) { bp.push(a.x + a.nx * d, a.y + H.tieTop + 0.002, a.z + a.nz * d); buv.push(u, a.s / T.spacing); }
    for (let r = 0; r < S.length - 1; r++) { const a0 = r * 2; bidx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2); }
    const band = new THREE.Mesh(bufferGeo(bp, null, null, bidx, buv), M.band[tieType === 'concrete' ? 'concrete' : 'wood']);
    band.name = 'tieband';
    grp.add(band);
    grp.userData = { tier, ties: 0 };
    return grp;
  }

  const out = { pos: [], nor: [], col: [], idx: [] };
  for (const o of [off, -off]) railGeometry(S, o, H.railBase, rail, usage, out);
  const rails = new THREE.Mesh(bufferGeo(out.pos, out.nor, out.col, out.idx), M.rail);
  rails.name = 'rails';
  grp.add(rails);

  // ties: on a fixed grid of arc length (k * spacing), so they never move when chunks are cut differently
  const sp = T.spacing;
  const k0 = Math.ceil((s0 + 1e-6) / sp), k1 = Math.floor((s1 - 1e-6) / sp);
  const mats = [], plates = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const cols = [];
  for (let k = k0; k <= k1; k++) {
    const s = k * sp;
    const a = path.at(s);
    const r = mulberry32(seedFromLocation(a.x, a.z, 0.25, seed ^ 0x7e5));
    const rv = [r(), r(), r(), r(), r(), r(), r()];
    if (rv[0] < U.missing && !bridge) continue;
    let len = T.length, shift = 0;
    if (zone) {
      const z = zone.at(s, a);
      if (z && z.skip) continue;
      if (z && z.extend) { len += z.extend; shift = (z.extend / 2) * z.side; }
    }
    const yaw = Math.atan2(a.tx, a.tz) + (rv[1] - 0.5) * 2 * U.skew;
    const dy = rv[2] < U.sunk ? -(0.02 + rv[3] * 0.07) : 0;
    q.setFromAxisAngle(up, yaw);
    p.set(a.x + a.nx * shift, a.y + H.tieTop - T.height / 2 + dy, a.z + a.nz * shift);
    sc.set(len, 1, 1);
    mats.push(m4.compose(p, q, sc).clone());
    // color: new ties dark brown, old ones gray; disused gray and checked
    const age = clamp(rv[4] * 0.7 + U.rust * 0.5, 0, 1);
    const v = tieType === 'concrete' ? 0.9 + rv[5] * 0.15 - U.rust * 0.15 : 0.7 + rv[5] * 0.45;
    cols.push(tieType === 'concrete' ? [v, v * 0.99, v * 0.96] : [v * lerp(1, 1.05, age), v * lerp(0.9, 1.0, age), v * lerp(0.8, 0.98, age)]);
    // plates (wood, bridge) or clips (concrete) at both rails, following the tie's own yaw and drop
    for (const o of [off, -off]) {
      const cx = a.x + a.nx * o, cz = a.z + a.nz * o;
      p.set(cx, a.y + H.tieTop + T.plate / 2 + dy, cz);
      plates.push({ m: m4.compose(p, q, sc.set(1, tieType === 'concrete' ? 1 : T.plate, 1)).clone() });
    }
  }
  if (mats.length) {
    const ties = new THREE.InstancedMesh(tieGeometry(tieType), M.tie[tieType], mats.length);
    const c = new THREE.Color();
    mats.forEach((m, i) => { ties.setMatrixAt(i, m); ties.setColorAt(i, c.setRGB(...cols[i])); });
    ties.computeBoundingSphere();
    ties.name = 'ties';
    grp.add(ties);
    const pl = new THREE.InstancedMesh(tieType === 'concrete' ? CLIP_GEO : PLATE_GEO, M.plate, plates.length);
    plates.forEach((x, i) => pl.setMatrixAt(i, x.m));
    pl.computeBoundingSphere();
    pl.name = 'plates';
    grp.add(pl);
  }

  // joints: bolted rail every 39 ft (staggered between the two rails) on jointed track
  const jointed = opts.jointed ?? U.jointed;
  if (jointed) {
    const L = TRACK.jointedRailLength, js = [];
    for (const [o, ph] of [[off, 0], [-off, L / 2]]) {
      for (let j = Math.ceil((s0 - ph) / L); j * L + ph < s1; j++) {
        const s = j * L + ph; if (s < s0) continue;
        const a = path.at(s);
        for (const side of [1, -1]) {
          const oo = o + side * (H.rail.web / 2 + 0.018);
          p.set(a.x + a.nx * oo, a.y + H.railBase + H.rail.height * 0.45, a.z + a.nz * oo);
          q.setFromAxisAngle(up, Math.atan2(a.tx, a.tz));
          js.push(m4.compose(p, q, sc.set(1, 1, 1)).clone());
        }
      }
    }
    if (js.length) {
      const jm = new THREE.InstancedMesh(JOINT_GEO, M.joint, js.length);
      js.forEach((m, i) => jm.setMatrixAt(i, m));
      jm.computeBoundingSphere();
      jm.name = 'joints';
      grp.add(jm);
    }
  }

  // weeds through the ballast (light: at the shoulders; disused: everywhere, between the rails too)
  const wd = (opts.weeds ?? 1) * U.weeds;
  if (wd > 0 && !bridge) {
    const r = mulberry32(seedFromLocation(S[0].x, S[0].z, 1, seed ^ 0x3eed));
    const n = Math.round((s1 - s0) * wd * (usage === 'disused' ? 2.2 : 0.9));
    const wm = [];
    const wc = [];
    for (let i = 0; i < n; i++) {
      const s = lerp(s0, s1, r()), a = path.at(s);
      let o = (r() - 0.5) * 2 * (half + 0.6);
      if (usage !== 'disused' && Math.abs(o) < T.length / 2) o = Math.sign(o || 1) * (T.length / 2 + r() * 0.8);
      const hgt = 0.12 + r() * (usage === 'disused' ? 0.4 : 0.22);
      const y = Math.abs(o) > half ? a.y + H.ballastTop - (Math.abs(o) - half) / TRACK.ballastSlope : a.y + H.ballastTop - sunk;
      p.set(a.x + a.nx * o, y - 0.02, a.z + a.nz * o);
      q.setFromAxisAngle(up, r() * Math.PI);
      wm.push(m4.compose(p, q, sc.set(hgt * (0.8 + r() * 0.6), hgt, hgt)).clone());
      const g = 0.75 + r() * 0.4; wc.push([g, g, g * (0.85 + r() * 0.2)]);
    }
    if (wm.length) {
      const im = new THREE.InstancedMesh(WEED_GEO, M.weeds, wm.length);
      const c = new THREE.Color();
      wm.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, c.setRGB(...wc[i])); });
      im.computeBoundingSphere();
      im.name = 'weeds';
      grp.add(im);
    }
  }
  grp.userData = { tier, ties: mats.length };
  return grp;
}

// ---------------------------------------------------------------------------------------------- turnouts
// Long switch ties under both tracks of a turnout, ties of the diverging track left out where they would overlap,
// and the diverging track's ballast a little lower so the through track's ballast wins (no z-fighting).
function turnoutZones(graph) {
  const zones = new Map();      // edge id -> [{ s0, s1, other: path, role }]
  const add = (id, z) => { if (!zones.has(id)) zones.set(id, []); zones.get(id).push(z); };
  for (const sw of graph.switches) {
    const [st, dv] = sw.legs.map((id) => graph.edges.get(id));
    if (!st || !dv) continue;
    const Z = 55;
    const zr = (e) => (e.a === sw.node ? [0, Math.min(Z, e.path.length)] : [Math.max(0, e.path.length - Z), e.path.length]);
    add(st.id, { range: zr(st), other: dv.path, role: 'straight' });
    add(dv.id, { range: zr(dv), other: st.path, role: 'div' });
  }
  return zones;
}

function zoneFor(list, tie) {
  if (!list || !list.length) return null;
  return {
    at(s, a) {
      for (const z of list) {
        if (s < z.range[0] || s > z.range[1]) continue;
        const nr = z.other.nearest(a.x, a.z);
        if (z.role === 'div') { if (nr.d < tie.length + 0.25) return { skip: true }; continue; }
        if (nr.d < tie.length + 0.3 && nr.d > 0.05) {
          // which side of this track the other one lies on
          const px = z.other.at(nr.s);
          const side = Math.sign((px.x - a.x) * a.nx + (px.z - a.z) * a.nz) || 1;
          return { extend: nr.d, side };
        }
      }
      return null;
    },
    ballastDrop(s) { for (const z of list) if (z.role === 'div' && s >= z.range[0] - 1 && s <= z.range[1] + 1) return 0.025; return 0; },
  };
}

// switch points, frog, guard rails and the switch stand of one graph switch
function buildSwitchParts(graph, sw, M, rail, H) {
  const grp = new THREE.Group();
  grp.name = 'switch:' + sw.node;
  const off = TRACK.railOffset(rail);
  const legs = sw.legs.map((id) => graph.edges.get(id));
  const trunk = graph.edges.get(sw.trunk);
  const T = TURNOUTS[sw.number <= 9 ? 8 : sw.number <= 12 ? 10 : sw.number <= 17 ? 15 : 20] || TURNOUTS[10];
  // a point d meters from the switch node along leg e, o meters to the left of travel away from the node
  const at = (e, d, o) => {
    const fromA = e.a === sw.node;
    const s = clamp(fromA ? d : e.path.length - d, 0, e.path.length);
    const a = e.path.at(s), sg = fromA ? 1 : -1;
    return new THREE.Vector3(a.x + a.nx * o * sg, a.y + H.railTop - 0.04, a.z + a.nz * o * sg);
  };
  const blades = [];
  for (let i = 0; i < 2; i++) { const b = new THREE.Mesh(BOX, M.steel); b.userData.sharedGeo = true; b.name = 'point'; grp.add(b); blades.push(b); }
  // frog: where the inner rails cross (centerline separation = 2 x rail offset)
  let frogD = null;
  for (let d = 2; d < Math.min(80, legs[1].path.length); d += 0.5) {
    const p = at(legs[1], d, 0), nr = legs[0].path.nearest(p.x, p.z);
    if (nr.d >= 2 * off) { frogD = d; break; }
  }
  const parts = [];
  if (frogD != null) {
    const a = at(legs[0], frogD, 0), b = at(legs[1], frogD, 0);
    const c = a.clone().lerp(b, 0.5);
    const dir0 = at(legs[0], frogD + 1, 0).sub(a), dir1 = at(legs[1], frogD + 1, 0).sub(b);
    const dir = dir0.add(dir1).normalize();
    const frog = new THREE.Mesh(BOX, M.dark); frog.userData.sharedGeo = true; frog.name = 'frog';
    frog.position.set(c.x, c.y - 0.03, c.z);
    frog.scale.set(0.32, 0.09, 4.2);
    frog.rotation.y = Math.atan2(dir.x, dir.z);
    grp.add(frog);
    // guard rails inside the outer rails, opposite the frog
    // + = the diverging track lies to the left looking away from the points
    const side = Math.sign(b.clone().sub(a).dot(at(legs[0], frogD, 1).sub(a))) || 1;
    const g = H.rail.head + 0.048;      // flangeway 1 7/8 in plus half a head on each side
    for (const [e, o] of [[legs[0], -side * (off - g)], [legs[1], side * (off - g)]]) {
      const p0 = at(e, frogD - 2.3, o), p1 = at(e, frogD + 2.3, o);
      const gr = new THREE.Mesh(BOX, M.steel); gr.userData.sharedGeo = true; gr.name = 'guard';
      gr.position.copy(p0).lerp(p1, 0.5); gr.scale.set(0.07, 0.08, p0.distanceTo(p1)); gr.lookAt(p1);
      grp.add(gr);
      parts.push(gr);
    }
  }
  // switch stand: beside the points on the side away from the diverging track, a little beyond the tie ends
  const p0 = at(legs[0], 0.6, 0), pdv = at(legs[1], 8, 0);
  const tdir = at(legs[0], 3, 0).sub(p0).normalize();
  const left = new THREE.Vector3(tdir.z, 0, -tdir.x);
  const divSide = Math.sign(pdv.clone().sub(p0).dot(left)) || 1;
  const sp = p0.clone().addScaledVector(left, -divSide * (TIE_TYPES.wood.length / 2 + 1.2));
  const groundY = p0.y - H.railTop + 0.04 + H.ballastTop;
  const post = new THREE.Mesh(BOX, M.stand); post.userData.sharedGeo = true; post.position.set(sp.x, groundY + 0.7, sp.z); post.scale.set(0.12, 1.4, 0.12); grp.add(post);
  const base = new THREE.Mesh(BOX, M.stand); base.userData.sharedGeo = true; base.position.set(sp.x, groundY + 0.15, sp.z); base.scale.set(0.5, 0.3, 0.5); grp.add(base);
  const tgt = new THREE.Group(); tgt.position.set(sp.x, groundY + 1.55, sp.z); grp.add(tgt);
  const disc = new THREE.CircleGeometry(0.22, 14);
  const g1 = new THREE.Mesh(disc, M.green); g1.position.z = 0.01; tgt.add(g1);
  const g2 = new THREE.Mesh(disc, M.green); g2.rotation.y = Math.PI; g2.position.z = -0.01; tgt.add(g2);
  const r1 = new THREE.Mesh(BOX, M.red); r1.userData.sharedGeo = true; r1.scale.set(0.02, 0.44, 0.44); tgt.add(r1);
  const baseYaw = Math.atan2(tdir.x, tdir.z);
  void trunk;
  return { grp, blades, tgt, baseYaw, at, legs, off, points: T.points, frogD };
}

function placeSwitchParts(sp, f, normal) {
  for (let i = 0; i < 2; i++) {
    const o = i ? sp.off : -sp.off;
    const tip = sp.at(sp.legs[0], 0.4, o).lerp(sp.at(sp.legs[1], 0.4, o), f);
    const heel = sp.at(sp.legs[0], sp.points, o).lerp(sp.at(sp.legs[1], sp.points, o), f);
    const b = sp.blades[i];
    b.position.copy(tip).lerp(heel, 0.5);
    b.scale.set(0.07, 0.08, tip.distanceTo(heel));
    b.lookAt(heel);
  }
  // target: green disc square to the track when lined normal, turned 90 degrees when reversed
  sp.tgt.rotation.y = sp.baseYaw + Math.abs(f - normal) * Math.PI / 2;
}

// ---------------------------------------------------------------------------------------------- the layer
export class TrackLayer {
  constructor(input, opts = {}) {
    this.opts = opts;
    this.q = trackQuality(opts.quality);
    this.radius = opts.radius || this.q.radius;
    this.chunkLen = opts.chunk || this.q.chunk;
    this.rail = RAIL_SECTIONS[opts.rail] ? opts.rail : '136RE';
    this.seed = toSeed(opts.seed);
    this.mats = opts.mats || trackMaterials(opts);
    this.group = new THREE.Group();
    this.group.name = 'railroad-track';
    let graph;
    if (input instanceof RailGraph || (input && (input.edges && input.nodes))) graph = railGraph(input, opts);
    else {
      const path = trackPath(input, opts.pathOptions);
      graph = new RailGraph();
      graph.edges.set('t0', { id: 't0', a: 'a', b: 'b', path, type: 'main', usage: usageOf(opts.usage), bridge: false });
      graph.link();
    }
    this.graph = graph;
    this.zones = turnoutZones(graph);
    this.tracks = [];
    for (const e of graph.edges.values()) {
      const n = Math.max(1, Math.ceil(e.path.length / this.chunkLen - 0.25));
      const step = e.path.length / n;
      const chunks = [];
      for (let k = 0; k < n; k++) {
        const s0 = k * step, s1 = (k + 1) * step, c = e.path.at((s0 + s1) / 2);
        const b = e.path.bounds(e.path.indexAt(s0), Math.min(e.path.n - 1, e.path.indexAt(s1) + 1));
        chunks.push({ s0, s1, cx: c.x, cz: c.z, r: Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2 + 3, tier: null, obj: null, key: `${e.id}:${k}` });
      }
      const ties = opts.ties === 'concrete' || (opts.ties === 'auto' && e.type === 'main' && e.usage === 'active') ? 'concrete' : 'wood';
      this.tracks.push({ e, chunks, ties, bridge: !!graph.bridgeOf.get(e.id), zone: zoneFor(this.zones.get(e.id), TIE_TYPES[ties]) });
    }
    // switch states: normal = lined for the main track when one leg is a service track
    this.state = new Map();
    for (const s of graph.switches) {
      const [a, b] = s.legs.map((id) => graph.edges.get(id));
      const svc = (e) => !['main', 'branch'].includes(e.type);
      s.normal = !svc(a) && svc(b) ? 0 : svc(a) && !svc(b) ? 1 : 0;
      this.state.set(s.node, { target: s.normal, anim: s.normal });
    }
    this.sw = new Map(); this.bumpers = new Map(); this.bridges = new Map();
    this.pending = 0;
    this.H = trackHeights(this.rail, 'wood');
  }

  /** chunks, tiers and instance counts currently built */
  stats() {
    const st = { chunks: 0, near: 0, mid: 0, far: 0, ties: 0, drawCalls: 0, switches: this.sw.size, bridges: this.bridges.size, bumpers: this.bumpers.size, pending: this.pending };
    for (const t of this.tracks) for (const c of t.chunks) if (c.obj) {
      st.chunks++; st[c.tier]++; st.ties += c.obj.userData.ties || 0;
      c.obj.traverse((o) => { if (o.isMesh && o.visible) st.drawCalls++; });
    }
    return st;
  }

  tierFor(c, x, z) {
    const d = Math.hypot(c.cx - x, c.cz - z) - c.r;
    const [t0, t1] = this.q.tier;
    const hy = 1.08;     // hysteresis: keep the current tier a little past its edge
    if (d > this.radius * (c.tier ? hy : 1)) return null;
    if (d < t0 * (c.tier === 'near' ? hy : 1)) return 'near';
    if (d < t1 * (c.tier === 'mid' || c.tier === 'near' ? hy : 1)) return 'mid';
    return 'far';
  }

  /**
   * Stream around the camera (a THREE.Camera / Object3D, or {x, z}). opts.budget = chunk builds this call
   * (default from quality; Infinity builds everything at once).
   */
  update(cam, opts = {}) {
    const x = cam.position ? cam.position.x : cam.x, z = cam.position ? cam.position.z : cam.z;
    const budget = opts.budget ?? this.q.builds;
    const todo = [];
    for (const t of this.tracks) for (const c of t.chunks) {
      const want = this.tierFor(c, x, z);
      if (want === c.tier) continue;
      if (!want) { this.drop(c); continue; }
      todo.push({ t, c, want, d: Math.hypot(c.cx - x, c.cz - z) });
    }
    todo.sort((a, b) => a.d - b.d);
    let built = 0;
    for (const w of todo) {
      if (built >= budget) break;
      this.build(w.t, w.c, w.want);
      built++;
    }
    this.pending = todo.length - built;
    this.updateStructures(x, z);
    return this.pending;
  }

  build(t, c, tier) {
    const obj = buildTrackPiece(t.e.path, c.s0, c.s1, {
      tier, usage: t.e.usage, ties: t.ties, rail: this.rail, seed: this.seed, ground: this.opts.ground, bridge: t.bridge,
      jointed: this.opts.jointed, mats: this.mats, turnout: t.zone, weeds: this.q.weeds * (this.opts.weeds ?? 1),
    });
    obj.name = 'chunk:' + c.key;
    this.drop(c);
    c.obj = obj; c.tier = tier;
    this.group.add(obj);
  }

  drop(c) {
    if (!c.obj) return;
    this.group.remove(c.obj);
    disposeObject(c.obj);
    c.obj = null; c.tier = null;
  }

  updateStructures(x, z) {
    const g = this.graph;
    if (this.opts.switches !== false) for (const s of g.switches) {
      const node = g.nodes.get(s.node) || g.edges.get(s.legs[0]).path.at(0);
      const near = Math.hypot(node.x - x, node.z - z) < Math.min(900, this.q.tier[1]);
      if (near && !this.sw.has(s.node)) { const p = buildSwitchParts(g, s, this.mats, this.rail, this.H); this.sw.set(s.node, p); this.group.add(p.grp); }
      else if (!near && this.sw.has(s.node)) { const p = this.sw.get(s.node); this.group.remove(p.grp); disposeObject(p.grp); this.sw.delete(s.node); }
    }
    for (const [node, p] of this.sw) placeSwitchParts(p, this.switchPosition(node), g.switchAt.get(node).normal);
    if (this.opts.bumpers !== false) for (const end of g.ends) {
      if (!end.bumper) continue;
      const e = g.edges.get(end.edge), s = end.atA ? end.inset : e.path.length - end.inset;
      const a = e.path.at(s);
      const near = Math.hypot(a.x - x, a.z - z) < 1500;
      if (near && !this.bumpers.has(end.node)) {
        const b = createBumper();
        b.position.set(a.x, a.y + this.H.railTop, a.z);
        // local -z faces back along the track toward the open end
        const yaw = Math.atan2(-a.tx, -a.tz);
        b.rotation.y = end.atA ? yaw : yaw + Math.PI;
        b.name = 'bumper:' + end.node;
        this.bumpers.set(end.node, b); this.group.add(b);
      } else if (!near && this.bumpers.has(end.node)) { const b = this.bumpers.get(end.node); this.group.remove(b); this.bumpers.delete(end.node); }
    }
    if (this.opts.bridges !== false) for (const b of g.bridges) {
      const near = Math.hypot(b.at[0] - x, b.at[1] - z) < this.radius + b.length / 2;
      if (near && !this.bridges.has(b.id)) {
        const obj = buildBridge(this.bridgePath(b), b, this.opts.ground || ((xx, zz, y) => y - 8), { seed: this.seed });
        this.bridges.set(b.id, obj); this.group.add(obj);
      } else if (!near && this.bridges.has(b.id)) { const obj = this.bridges.get(b.id); this.group.remove(obj); disposeObject(obj); this.bridges.delete(b.id); }
    }
  }

  bridgePath(b) {
    if (b._path) return b._path;
    const pts = [];
    // chain the bridge edges end to end
    let prev = null;
    for (const id of b.edges) {
      const e = this.graph.edges.get(id);
      let p = e.path.points();
      if (prev && Math.hypot(p[0][0] - prev[0], p[0][2] - prev[2]) > Math.hypot(p[p.length - 1][0] - prev[0], p[p.length - 1][2] - prev[2])) p = p.reverse();
      for (const q of p) pts.push(q);
      prev = pts[pts.length - 1];
    }
    b._path = new TrackPath(pts, { spline: 'none' });
    return b._path;
  }

  /** 0 = lined for legs[0] (straight), 1 = legs[1]; animates between */
  switchPosition(node) {
    if (this.opts.switchPosition) return this.opts.switchPosition(node);
    return this.state.get(node)?.anim ?? 0;
  }
  switchState(node) { return this.state.get(node)?.target ?? null; }
  setSwitch(node, leg) { const s = this.state.get(node); if (s) s.target = leg ? 1 : 0; }
  /** move the points toward their lining (about 4 s for a full throw) */
  animate(dt) {
    for (const s of this.state.values()) if (s.anim !== s.target) s.anim = s.target > s.anim ? Math.min(s.target, s.anim + dt / 4) : Math.max(s.target, s.anim - dt / 4);
  }
  setSeason(season = {}) {
    if (season.snow != null) this.mats.season.uRrSnow.value = season.snow;
    if (season.leaves != null) this.mats.season.uRrLeaves.value = season.leaves;
  }
  /** drop every built piece (rebuilt near the camera on the next update); the layer group stays */
  refresh() {
    for (const t of this.tracks) for (const c of t.chunks) this.drop(c);
    for (const m of [this.bridges, this.bumpers]) { for (const o of m.values()) { this.group.remove(o); disposeObject(o); } m.clear(); }
    for (const p of this.sw.values()) { this.group.remove(p.grp); disposeObject(p.grp); }
    this.sw.clear();
  }
  dispose() { this.refresh(); this.group.removeFromParent(); }
}

/** Track for a RailGraph, a terrain / sim graph document, a TrackPath or a plain polyline. */
export function buildTrack(input, opts = {}) { return new TrackLayer(input, opts); }

export { hash32 as _hash32, makeTexture as _makeTexture };

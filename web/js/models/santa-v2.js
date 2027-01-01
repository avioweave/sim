// v2 Christmas team models (Blueprint Hold model v2): a seated Santa with a face, layered beard, fur trim, belt and
// boots; a burlap sack of presents; a paneled sleigh with scrollwork, curled runners and a tufted seat; reindeer with
// jointed legs, cloven hooves, branched antlers, a neck ruff and a harness with bells. Traditional public-domain
// figures only (no named characters): the lead is "the red-nosed lead reindeer".
//
// Same frame and API as santa.js v1 so the sim can swap them in: forward -z, +y up, ground at y = 0.
//   buildSleighV2({lod, santa}) -> { group, hands, santa }            (santa.js buildSleigh)
//   buildReindeerV2(lead, {lod}) -> { group, body, head, legs[{hip, knee, front, side}], collarLocal, chestLocal,
//                                     rumpLocal, nosePos }            (santa.js buildReindeer; same pivots)
// Parts sharing a material are merged (kit.js), so a v2 reindeer is ~12 draw calls (v1: 44).
// lod 0 = near (full detail), 1 = mid (fewer segments, no tines/bells/buttons), 2 = far (silhouette only).
import * as THREE from 'three';
import { V, lam, phong, xf, rodGeo, taperTube, loft, profileGeo, Kit, tint, hashNoise, withLOD } from './kit.js';

const SEG = [1, 0.6, 0.38];        // segment multiplier per LOD
const sg = (n, lod, min = 3) => Math.max(min, Math.round(n * SEG[lod]));
const srgb = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- materials (shared, like santa.js M)
const M = {
  coat: lam(0xb3121b, { emissive: 0x220204 }),
  fur: lam(0xf6f3ec, { emissive: 0x1c1c1a }),
  skin: lam(0xf1c3a3, { emissive: 0x1e0f08 }),
  cheek: lam(0xe7958a, { emissive: 0x1e0806 }),
  beard: lam(0xf4f2ee, { emissive: 0x1e1e1e }),
  black: phong(0x161616, { shininess: 60, specular: 0x555555 }),
  sole: lam(0x2c2420),
  eye: phong(0x1b1410, { shininess: 90, specular: 0xffffff }),
  white: lam(0xffffff, { emissive: 0x303030 }),
  gold: phong(0xd9a632, { emissive: 0x3a2a05, shininess: 80, specular: 0xffe7a0 }),
  sack: lam(0x8e6436, { emissive: 0x100800, vertexColors: true }),
  rope: lam(0xc9a76a),
  red: lam(0xc0141c, { emissive: 0x2a0204 }),
  redDark: lam(0x7e0c12, { emissive: 0x160204 }),
  velvet: lam(0x1f4f2a, { emissive: 0x050f06 }),
  wood: lam(0x5a3a22),
  steel: phong(0x9a9ea4, { shininess: 70, specular: 0xcccccc }),
  deer: lam(0xffffff, { vertexColors: true }),
  hoof: phong(0x231b15, { shininess: 30 }),
  antler: lam(0xffffff, { vertexColors: true }),
  harness: lam(0x9b1b1b, { emissive: 0x1a0303 }),
  nose: new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0 }),
  noseBlack: phong(0x111111, { shininess: 90, specular: 0x777777 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xffd890, emissive: 0xffd890, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0 }),
  glass: phong(0xfff0c0, { emissive: 0x806020, transparent: true, opacity: 0.8 }),
};
const GIFT = [0x2e8b57, 0x1f5fbf, 0xd23b3b, 0xe0b020, 0x8a3fbf, 0xf0f0f0].map((c) => lam(c, { emissive: 0x101010 }));

// ---------------------------------------------------------------- Santa (seated; santa-local frame of v1)
// v1's Santa group sits at sleigh (0, 0, 0.45); hands on the reins at (+-0.16, 1.62, -0.67).
export function buildSantaV2({ lod = 0 } = {}) {
  const k = new Kit();
  const r = sg(16, lod, 6);
  // coat body: vertical loft (path up y), the belly pushed forward
  const up = V(0, 0, 1);
  k.add(M.coat, loft([
    { p: [0, 1.22, 0.02], rx: 0.4, ry: 0.38 },
    { p: [0, 1.32, -0.03], rx: 0.44, ry: 0.43 },
    { p: [0, 1.46, -0.07], rx: 0.45, ry: 0.45 },
    { p: [0, 1.6, -0.06], rx: 0.43, ry: 0.41 },
    { p: [0, 1.76, -0.01], rx: 0.38, ry: 0.32 },
    { p: [0, 1.9, 0.01], rx: 0.36, ry: 0.26 },
    { p: [0, 2.0, 0.01], rx: 0.24, ry: 0.19 },
    { p: [0, 2.05, 0.01], rx: 0.13, ry: 0.12 },
  ], r, { up }));
  // fur hem, front placket and collar (lumpy white trim)
  const lump = (n, amt) => (a, i) => 1 + amt * (hashNoise(Math.round(a * n), i) - 0.5);
  k.add(M.fur, loft([   // fur hem: a narrow band hugging the coat's lower edge
    { p: [0, 1.23, 0.0], rx: 0.41, ry: 0.4 },
    { p: [0, 1.25, -0.01], rx: 0.455, ry: 0.445, rf: lump(14, 0.05) },
    { p: [0, 1.3, -0.03], rx: 0.46, ry: 0.45, rf: lump(14, 0.05) },
    { p: [0, 1.32, -0.03], rx: 0.44, ry: 0.43 },
  ], r, { up }));
  if (lod < 2) {
    const front = [V(0, 1.3, -0.48), V(0, 1.46, -0.53), V(0, 1.62, -0.5), V(0, 1.78, -0.34), V(0, 1.94, -0.27)];
    k.add(M.fur, xf(taperTube(front, 0.055, 0.045, sg(12, lod), sg(8, lod)), 0, 0, 0, 0, 0, 0, 1.6, 1, 0.7));
  }
  k.add(M.fur, loft([
    { p: [0, 1.96, 0.01], rx: 0.3, ry: 0.24, rf: lump(12, 0.1) },
    { p: [0, 2.02, 0.01], rx: 0.28, ry: 0.23, rf: lump(12, 0.1) },
    { p: [0, 2.08, 0.01], rx: 0.17, ry: 0.15 },
  ], r, { up }));
  // belt + gold buckle frame
  k.add(M.black, loft([{ p: [0, 1.42, -0.07], rx: 0.462, ry: 0.462 }, { p: [0, 1.52, -0.07], rx: 0.462, ry: 0.462 }], r, { up }));
  if (lod < 2) {
    for (const [x, y, w, h] of [[0, 1.515, 0.17, 0.025], [0, 1.425, 0.17, 0.025], [-0.075, 1.47, 0.025, 0.11], [0.075, 1.47, 0.025, 0.11]]) {
      k.add(M.gold, xf(new THREE.BoxGeometry(w, h, 0.03), x, y, -0.535));
    }
    if (lod === 0) k.add(M.gold, xf(new THREE.BoxGeometry(0.012, 0.1, 0.02), 0.02, 1.47, -0.54));
  }
  // legs: thighs forward along the seat, shins down, boots with fur cuffs, soles and heels
  for (const sx of [-1, 1]) {
    const hip = V(sx * 0.19, 1.34, -0.1), knee = V(sx * 0.2, 1.33, -0.55), ankle = V(sx * 0.2, 1.0, -0.62);
    k.add(M.coat, taperTube([hip, hip.clone().lerp(knee, 0.5).add(V(0, 0.02, 0)), knee], 0.15, 0.12, sg(8, lod), r));
    k.add(M.coat, taperTube([knee, knee.clone().lerp(ankle, 0.5).add(V(0, 0, -0.02)), ankle], 0.12, 0.1, sg(6, lod), r));
    k.add(M.coat, xf(new THREE.SphereGeometry(0.125, r, sg(8, lod)), knee.x, knee.y, knee.z));
    k.add(M.fur, loft([{ p: [ankle.x, 1.06, -0.62], rx: 0.125, ry: 0.13, rf: lump(10, 0.12) }, { p: [ankle.x, 1.13, -0.62], rx: 0.13, ry: 0.135, rf: lump(10, 0.12) }], r, { up }));
    // boot: shaft + foot pointing forward
    k.add(M.black, loft([
      { p: [ankle.x, 1.07, -0.61], rx: 0.11, ry: 0.115 },
      { p: [ankle.x, 0.95, -0.61], rx: 0.1, ry: 0.11 },
      { p: [ankle.x, 0.87, -0.62], rx: 0.1, ry: 0.12 },
    ], r, { up }));
    k.add(M.black, loft([
      { p: [ankle.x, 0.9, -0.54], rx: 0.09, ry: 0.07, sq: 3 },
      { p: [ankle.x, 0.9, -0.66], rx: 0.1, ry: 0.08, sq: 3 },
      { p: [ankle.x, 0.89, -0.8], rx: 0.085, ry: 0.065, sq: 2.6 },
      { p: [ankle.x, 0.88, -0.86], rx: 0.05, ry: 0.04 },
    ], r, { capStart: true }));
    k.add(M.sole, xf(new THREE.BoxGeometry(0.19, 0.035, 0.36), ankle.x, 0.83, -0.69));
    k.add(M.sole, xf(new THREE.BoxGeometry(0.17, 0.05, 0.08), ankle.x, 0.84, -0.54));
  }
  // arms to the reins: sleeves, fur cuffs, black gloves with thumbs
  for (const sx of [-1, 1]) {
    const sh = V(sx * 0.37, 1.9, 0), el = V(sx * 0.38, 1.6, -0.3), wr = V(sx * 0.21, 1.62, -0.56);
    k.add(M.coat, xf(new THREE.SphereGeometry(0.13, r, sg(8, lod)), sh.x, sh.y, sh.z, 0, 0, 0, 1, 0.9, 1));
    k.add(M.coat, taperTube([sh, sh.clone().lerp(el, 0.5).add(V(sx * 0.02, 0, 0)), el], 0.12, 0.1, sg(8, lod), r));
    k.add(M.coat, taperTube([el, el.clone().lerp(wr, 0.5), wr], 0.1, 0.09, sg(8, lod), r));
    const cuff = wr.clone().lerp(el, 0.08);
    k.add(M.fur, xf(new THREE.TorusGeometry(0.085, 0.035, sg(6, lod), r), cuff.x, cuff.y, cuff.z, 0, Math.atan2(el.x - wr.x, el.z - wr.z), 0));
    k.add(M.black, xf(new THREE.SphereGeometry(0.07, sg(10, lod), sg(8, lod)), sx * 0.16, 1.62, -0.66, 0, 0, 0, 1, 0.85, 1.25));
    if (lod < 2) k.add(M.black, xf(new THREE.CapsuleGeometry(0.022, 0.05, 2, 6), sx * 0.12, 1.66, -0.64, 0.6, 0, -sx * 0.6));
  }
  // head and face
  const hr = sg(18, lod, 8);
  k.add(M.skin, xf(new THREE.SphereGeometry(0.19, hr, sg(14, lod, 6)), 0, 2.3, 0, 0, 0, 0, 1, 1.06, 1));
  k.add(M.skin, xf(new THREE.SphereGeometry(0.05, sg(10, lod), sg(8, lod)), 0, 2.29, -0.195, 0, 0, 0, 1.05, 0.95, 1));    // nose
  for (const sx of [-1, 1]) {
    k.add(M.cheek, xf(new THREE.SphereGeometry(0.055, sg(10, lod), sg(8, lod)), sx * 0.095, 2.265, -0.155));
    k.add(M.skin, xf(new THREE.SphereGeometry(0.035, 8, 6), sx * 0.188, 2.3, 0.01, 0, 0, 0, 0.6, 1, 1));               // ears
    if (lod < 2) {
      k.add(M.white, xf(new THREE.SphereGeometry(0.024, 10, 8), sx * 0.066, 2.345, -0.168, 0, 0, 0, 1, 0.8, 0.6));
      k.add(M.eye, xf(new THREE.SphereGeometry(0.014, 8, 6), sx * 0.066, 2.345, -0.183));
      // bushy brows
      k.add(M.beard, taperTube([V(sx * 0.025, 2.385, -0.18), V(sx * 0.07, 2.4, -0.175), V(sx * 0.115, 2.385, -0.15)], 0.02, 0.012, 6, 6, true));
    }
    if (lod === 0) {   // round gold spectacles
      k.add(M.gold, xf(new THREE.TorusGeometry(0.038, 0.0045, 4, 16), sx * 0.066, 2.34, -0.19, 0, 0, 0));
      k.add(M.gold, rodGeo(V(sx * 0.104, 2.34, -0.19), V(sx * 0.18, 2.35, -0.06), 0.004, 0.004, 4));
    }
  }
  if (lod === 0) k.add(M.gold, xf(new THREE.TorusGeometry(0.014, 0.004, 4, 8, Math.PI), 0, 2.345, -0.195));
  // beard: lumpy curls from the cheeks down over the chest; moustache curls; hair around the back
  const curls = (n, amt) => (a, i) => 1 + amt * (Math.sin(a * n + i * 1.7) * 0.5 + (hashNoise(a * 7, i) - 0.5));
  k.add(M.beard, loft([   // starts below the cheeks so the face shows
    { p: [0, 2.21, -0.05], rx: 0.19, ry: 0.13, rf: curls(9, 0.05) },
    { p: [0, 2.14, -0.11], rx: 0.21, ry: 0.14, rf: curls(9, 0.09) },
    { p: [0, 2.05, -0.17], rx: 0.22, ry: 0.13, rf: curls(9, 0.12) },
    { p: [0, 1.93, -0.24], rx: 0.18, ry: 0.11, rf: curls(9, 0.14) },
    { p: [0, 1.83, -0.3], rx: 0.1, ry: 0.07, rf: curls(7, 0.14) },
    { p: [0, 1.77, -0.33], rx: 0.03, ry: 0.025 },
  ], hr, { up: V(0, 0, -1) }));
  if (lod < 2) k.add(M.cheek, xf(new THREE.SphereGeometry(0.022, 10, 6), 0, 2.212, -0.19, 0, 0, 0, 1.8, 0.6, 0.8));   // lower lip
  if (lod < 2) {
    for (const sx of [-1, 1]) {
      k.add(M.beard, taperTube([V(0, 2.245, -0.215), V(sx * 0.07, 2.24, -0.21), V(sx * 0.13, 2.215, -0.18), V(sx * 0.17, 2.245, -0.15)], 0.042, 0.014, sg(10, lod), sg(8, lod), true));
    }
  }
  k.add(M.beard, loft([
    { p: [0, 2.34, 0.04], rx: 0.205, ry: 0.19, rf: curls(11, 0.08) },
    { p: [0, 2.22, 0.06], rx: 0.2, ry: 0.17, rf: curls(11, 0.12) },
    { p: [0, 2.12, 0.06], rx: 0.15, ry: 0.13, rf: curls(11, 0.12) },
  ], hr, { up }));
  // hat: fur brim, drooping tapered cone, pom-pom
  k.add(M.fur, xf(new THREE.TorusGeometry(0.19, 0.055, sg(8, lod), hr), 0, 2.43, 0.02, Math.PI / 2 + 0.3, 0, 0, 1, 1, 1));
  // the hat droops to Santa's right, not back, so the over-the-shoulder camera (Santa's view) sees past it
  const hat = [V(0, 2.45, 0.03), V(0.02, 2.62, 0.05), V(0.1, 2.73, 0.07), V(0.24, 2.71, 0.09), V(0.32, 2.57, 0.1)];
  k.add(M.coat, taperTube(hat, 0.19, 0.03, sg(14, lod), hr, true));
  k.add(M.fur, xf(new THREE.IcosahedronGeometry(0.075, lod === 0 ? 2 : 1), 0.33, 2.53, 0.1));
  const g = k.build();
  g.name = 'santa-v2';
  return g;
}

// ---------------------------------------------------------------- sack of presents
export function buildSackV2({ lod = 0 } = {}) {
  const k = new Kit();
  const r = sg(18, lod, 7);
  const burlap = [0.55, 0.36, 0.19], shade = [0.36, 0.22, 0.11];
  const lumpy = (a, i) => 1 + 0.09 * Math.sin(a * 3 + i) + 0.06 * (hashNoise(a * 5, i) - 0.5);
  const sack = loft([
    { p: [0, 0.0, 0], rx: 0.25, ry: 0.22 },
    { p: [0, 0.08, 0], rx: 0.5, ry: 0.44, rf: lumpy },
    { p: [0, 0.3, 0], rx: 0.62, ry: 0.54, rf: lumpy },
    { p: [0, 0.55, 0], rx: 0.6, ry: 0.52, rf: lumpy },
    { p: [0, 0.78, 0], rx: 0.44, ry: 0.4, rf: lumpy },
    { p: [0, 0.92, 0], rx: 0.2, ry: 0.19 },
    { p: [0, 0.98, 0], rx: 0.17, ry: 0.16 },
    { p: [0, 1.08, 0], rx: 0.26, ry: 0.24, rf: (a) => 1 + 0.18 * Math.sin(a * 7) },
  ], r, { up: V(0, 0, 1), capEnd: false });
  tint(sack, (x, y, z) => mix3(burlap, shade, 0.5 + 0.5 * Math.sin(y * 40 + x * 6) * (hashNoise(x * 9, z * 9) * 0.6)));
  k.add(M.sack, sack);
  k.add(M.rope, xf(new THREE.TorusGeometry(0.19, 0.025, 6, sg(16, lod)), 0, 0.95, 0, Math.PI / 2, 0, 0));
  if (lod < 2) k.add(M.rope, taperTube([V(0.17, 0.95, -0.05), V(0.24, 0.85, -0.12), V(0.22, 0.7, -0.16)], 0.018, 0.014, 6, 5, true));
  // presents poking out of the neck: boxes with ribbons and bows
  const gifts = [[-0.1, 1.15, 0.0, 0.26, 0.2, 0, 0], [0.12, 1.12, 0.05, 0.22, -0.3, 0.2, 1], [0.0, 1.22, -0.1, 0.18, 0.5, -0.2, 2], [0.05, 1.08, 0.13, 0.2, 0.1, 0.4, 5]];
  for (const [x, y, z, s, ry, rz, i] of gifts.slice(0, lod === 2 ? 2 : 4)) {
    const q = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.15, ry, rz)), V(1, 1, 1));
    k.add(GIFT[i], new THREE.BoxGeometry(s, s, s).applyMatrix4(q));
    k.add(M.gold, new THREE.BoxGeometry(s + 0.01, s + 0.01, s * 0.16).applyMatrix4(q));
    k.add(M.gold, new THREE.BoxGeometry(s * 0.16, s + 0.01, s + 0.01).applyMatrix4(q));
    if (lod === 0) for (const sx of [-1, 1]) k.add(M.gold, xf(new THREE.TorusGeometry(s * 0.14, s * 0.035, 4, 10), sx * s * 0.13, s / 2 + s * 0.08, 0, 0, 0, sx * 0.6).applyMatrix4(q));
  }
  const g = k.build();
  g.name = 'sack-v2';
  return g;
}

// ---------------------------------------------------------------- sleigh
// side profile (u = model z, v = height): v1's outline, refined (front dash curl at -z, high backrest at +z)
const PROFILE = (() => {
  const s = new THREE.Shape();
  s.moveTo(1.35, 0.45);
  s.lineTo(1.5, 1.35);
  s.quadraticCurveTo(1.55, 1.78, 1.18, 1.72);
  s.quadraticCurveTo(0.95, 1.62, 0.85, 1.12);
  s.quadraticCurveTo(0.0, 1.0, -1.0, 1.02);
  s.quadraticCurveTo(-1.55, 1.02, -1.85, 1.45);
  s.quadraticCurveTo(-2.02, 1.88, -1.7, 1.88);
  s.quadraticCurveTo(-1.48, 1.84, -1.6, 1.6);
  s.quadraticCurveTo(-1.75, 1.1, -1.45, 0.75);
  s.quadraticCurveTo(-1.25, 0.45, -0.9, 0.45);
  s.lineTo(1.35, 0.45);
  return s.getPoints(14).map((p) => [p.x, p.y]);
})();

function spiral(cx, cy, z0, r0, turns, n, sx) {   // flat spiral in the y-z plane at x = cx (scrollwork)
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = t * turns * Math.PI * 2, r = r0 * (1 - 0.85 * t);
    pts.push(V(cx, cy + Math.sin(a) * r, z0 + Math.cos(a) * r * sx));
  }
  return pts;
}

export function buildSleighV2({ lod = 0, santa = true } = {}) {
  const g = new THREE.Group();
  const k = new Kit();
  const W = 1.5, T = 0.07;
  // side panels (red, beveled) and the body between them (dark red, a little lower so the sides stand proud)
  for (const sx of [-1, 1]) k.add(M.red, xf(profileGeo(PROFILE, T, lod < 2 ? 0.02 : 0, sg(8, lod)), sx * (W / 2 - T / 2), 0, 0));
  k.add(M.redDark, profileGeo(PROFILE.map(([u, v]) => [u * 0.985, v - (v > 0.6 ? 0.07 : 0)]), W - 2 * T + 0.01, 0, sg(8, lod)));
  // gold trim along the top edge of both sides, and a lower rub rail
  const top = [V(0, 1.4, 1.53), V(0, 1.74, 1.38), V(0, 1.58, 0.96), V(0, 1.13, 0.82), V(0, 1.02, -0.2), V(0, 1.04, -1.1), V(0, 1.42, -1.82), V(0, 1.87, -1.86), V(0, 1.72, -1.56)];
  const low = [V(0, 0.62, 1.38), V(0, 0.6, 0.2), V(0, 0.62, -1.0), V(0, 0.8, -1.5)];
  for (const sx of [-1, 1]) {
    const x = sx * (W / 2 + 0.01);
    k.add(M.gold, taperTube(top.map((p) => p.clone().setX(x)), 0.045, 0.045, sg(56, lod), sg(8, lod)));
    if (lod < 2) k.add(M.gold, taperTube(low.map((p) => p.clone().setX(x)), 0.025, 0.025, sg(24, lod), 6));
    // scrollwork: two spirals and a leaf curl on each side panel
    if (lod < 2) {
      const xo = x + sx * 0.01;
      k.add(M.gold, taperTube(spiral(xo, 0.82, -0.25, 0.24, 1.4, sg(40, lod), 1), 0.026, 0.012, sg(40, lod), 5, true));
      k.add(M.gold, taperTube(spiral(xo, 0.82, 0.45, 0.18, 1.3, sg(34, lod), -1), 0.022, 0.01, sg(34, lod), 5, true));
      k.add(M.gold, taperTube(spiral(xo, 1.45, -1.62, 0.13, 1.2, sg(28, lod), 1), 0.02, 0.009, sg(28, lod), 5, true));
      k.add(M.gold, taperTube(spiral(xo, 1.32, 1.27, 0.14, 1.2, sg(28, lod), -1), 0.02, 0.009, sg(28, lod), 5, true));
    }
  }
  // seat: tufted cushion and backrest (green velvet) with buttons
  k.add(M.velvet, loft([{ p: [0, 1.12, 0.18], rx: 0.66, ry: 0.1, sq: 5 }, { p: [0, 1.13, 0.5], rx: 0.68, ry: 0.11, sq: 5 }, { p: [0, 1.12, 0.84], rx: 0.66, ry: 0.1, sq: 5 }], sg(16, lod, 8), { up: V(0, 1, 0) }));
  k.add(M.velvet, xf(loft([{ p: [0, 1.25, 0], rx: 0.64, ry: 0.07, sq: 5 }, { p: [0, 1.6, 0], rx: 0.62, ry: 0.08, sq: 5 }, { p: [0, 1.66, 0], rx: 0.5, ry: 0.06, sq: 5 }], sg(16, lod, 8), { up: V(0, 0, 1) }), 0, 0, 0.98, -0.28, 0, 0));
  if (lod === 0) {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) k.add(M.gold, xf(new THREE.SphereGeometry(0.018, 6, 4), -0.45 + i * 0.3, 1.24, 0.35 + j * 0.3));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) k.add(M.gold, xf(new THREE.SphereGeometry(0.018, 6, 4), -0.45 + i * 0.3, 1.38 + j * 0.16, 0.95 - j * 0.04));
  }
  // dashboard board inside the front curl + footrest
  k.add(M.wood, xf(new THREE.BoxGeometry(W - 2 * T, 0.05, 0.5), 0, 1.0, -1.15, 0.35, 0, 0));
  k.add(M.wood, xf(new THREE.BoxGeometry(W - 2 * T, 0.04, 0.4), 0, 0.85, -0.75, -0.25, 0, 0));
  // runners: flat bars with a scrolled front curl, struts with knee braces, cross bars
  const runner = [V(0, 0.1, 1.85), V(0, 0.06, 1.4), V(0, 0.05, 0.2), V(0, 0.06, -1.2), V(0, 0.2, -2.05), V(0, 0.55, -2.38), V(0, 0.92, -2.25), V(0, 0.98, -2.0), V(0, 0.84, -1.86), V(0, 0.72, -1.96), V(0, 0.76, -2.08)];
  const rc = new THREE.CatmullRomCurve3(runner);
  const rs = rc.getSpacedPoints(sg(70, lod, 20));
  for (const sx of [-1, 1]) {
    const x = sx * 0.8;
    k.add(M.gold, loft(rs.map((p, i) => ({ p: [x, p.y, p.z], rx: 0.03, ry: i < rs.length * 0.55 ? 0.045 : 0.035, sq: 4 })), 6, { up: V(1, 0, 0) }));
    if (lod < 2) k.add(M.steel, loft(rs.slice(2, Math.round(rs.length * 0.45)).map((p) => ({ p: [x, p.y - 0.04, p.z], rx: 0.034, ry: 0.012, sq: 4 })), 6, { up: V(1, 0, 0) }));   // steel shoe
    for (const z of [1.15, 0.35, -0.45, -1.15]) {
      k.add(M.gold, rodGeo(V(x, 0.07, z), V(x * 0.92, 0.5, z), 0.03, 0.026, sg(8, lod)));
      if (lod === 0 && z > -1) k.add(M.gold, rodGeo(V(x, 0.08, z - 0.2), V(x * 0.94, 0.4, z), 0.016, 0.016, 6));
    }
  }
  if (lod < 2) for (const z of [1.0, -0.8]) k.add(M.gold, rodGeo(V(-0.74, 0.47, z), V(0.74, 0.47, z), 0.025, 0.025, 6));
  // back step
  k.add(M.wood, xf(new THREE.BoxGeometry(0.9, 0.04, 0.22), 0, 0.42, 1.62));
  // lantern on a post at the dash (cage, glass, cap)
  k.add(M.gold, rodGeo(V(0.6, 1.0, -1.0), V(0.6, 1.52, -1.1), 0.02, 0.018, 6));
  k.add(M.glass, xf(new THREE.CylinderGeometry(0.075, 0.075, 0.16, sg(10, lod)), 0.6, 1.62, -1.12));
  k.add(M.gold, xf(new THREE.ConeGeometry(0.1, 0.09, sg(10, lod)), 0.6, 1.745, -1.12));
  k.add(M.gold, xf(new THREE.CylinderGeometry(0.09, 0.09, 0.025, sg(10, lod)), 0.6, 1.53, -1.12));
  if (lod < 2) for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.4; k.add(M.gold, rodGeo(V(0.6 + Math.cos(a) * 0.08, 1.53, -1.12 + Math.sin(a) * 0.08), V(0.6 + Math.cos(a) * 0.08, 1.71, -1.12 + Math.sin(a) * 0.08), 0.008, 0.008, 4)); }
  k.add(M.lamp, xf(new THREE.SphereGeometry(0.045, 8, 6), 0.6, 1.62, -1.12));
  // sleigh bells on a leather strap along the front
  k.add(M.harness, taperTube([V(-0.7, 1.0, -1.25), V(0, 0.96, -1.3), V(0.7, 1.0, -1.25)], 0.018, 0.018, 10, 4));
  for (let i = 0; i < (lod === 2 ? 3 : 7); i++) {
    const t = lod === 2 ? i / 2 : i / 6, x = -0.6 + 1.2 * t;
    k.add(M.gold, xf(new THREE.SphereGeometry(0.055, sg(10, lod), sg(8, lod)), x, 0.92, -1.31));
    if (lod === 0) k.add(M.black, xf(new THREE.BoxGeometry(0.06, 0.008, 0.02), x, 0.9, -1.36));
  }
  k.build(g);
  const lampLight = new THREE.PointLight(0xffc878, 18, 14, 1.6); lampLight.position.set(0.3, 2.2, 0.2); g.add(lampLight);
  // the sack behind the seat
  const sack = buildSackV2({ lod }); sack.position.set(0, 1.12, 1.18); sack.rotation.y = 0.3; sack.scale.setScalar(0.95); g.add(sack);
  let s = null;
  if (santa) { s = buildSantaV2({ lod }); s.position.set(0, 0, 0.45); g.add(s); }
  g.name = 'sleigh-v2';
  return { group: g, hands: V(0, 1.62, 0.45 - 0.67), santa: s };
}

// ---------------------------------------------------------------- reindeer
const COAT_DARK = srgb('#5a3b22'), COAT = srgb('#8a6440'), BELLY = srgb('#d9c7a6'), RUMP = srgb('#f1ebdf'), SOCK = srgb('#e8e2d4');
function coatColor(x, y, z) {
  // dark along the back, lighter flanks, cream belly, white rump patch, darker face
  let c = mix3(BELLY, COAT, smooth(0.95, 1.18, y));
  c = mix3(c, COAT_DARK, smooth(1.3, 1.48, y) * 0.8);
  if (z > 0.62 && y > 1.0 && y < 1.36) c = mix3(c, RUMP, smooth(0.62, 0.8, z));
  return c;
}

export function buildReindeerV2(lead = false, { lod = 0 } = {}) {
  const r = new THREE.Group();
  const body = new THREE.Group(); r.add(body);
  const k = new Kit();
  const rad = sg(16, lod, 6);
  // body: barrel chest, tucked waist, rounded haunches
  const torso = loft([
    { p: [0, 1.2, -0.82], rx: 0.1, ry: 0.12 },
    { p: [0, 1.17, -0.74], rx: 0.22, ry: 0.28 },
    { p: [0, 1.15, -0.55], rx: 0.29, ry: 0.36 },
    { p: [0, 1.14, -0.3], rx: 0.31, ry: 0.37 },
    { p: [0, 1.14, 0.0], rx: 0.29, ry: 0.33 },
    { p: [0, 1.16, 0.3], rx: 0.27, ry: 0.31 },
    { p: [0, 1.19, 0.55], rx: 0.285, ry: 0.32 },
    { p: [0, 1.22, 0.75], rx: 0.23, ry: 0.27 },
    { p: [0, 1.24, 0.86], rx: 0.13, ry: 0.15 },
    { p: [0, 1.25, 0.9], rx: 0.03, ry: 0.03 },
  ], rad);
  k.add(M.deer, tint(torso, coatColor));
  // neck up to the head, with a shaggy pale ruff under it
  const neckPath = new THREE.CatmullRomCurve3([V(0, 1.28, -0.6), V(0, 1.48, -0.8), V(0, 1.7, -0.95), V(0, 1.82, -1.0)]);
  const np = neckPath.getSpacedPoints(sg(8, lod, 4));
  const neck = loft(np.map((p, i) => { const t = i / (np.length - 1); return { p: p.toArray(), rx: 0.17 - 0.07 * t, ry: 0.22 - 0.1 * t }; }), rad, { up: V(0, 0, 1) });
  k.add(M.deer, tint(neck, (x, y, z) => mix3(COAT, COAT_DARK, smooth(-0.85, -1.0, z) * 0.5 + 0.3)));
  if (lod < 2) {
    const shag = (a, i) => 1 + 0.22 * hashNoise(Math.round(a * 4), i) * (Math.sin(a) < 0 ? 1 : 0.3);
    const ruff = loft([
      { p: [0, 1.3, -0.68], rx: 0.2, ry: 0.24 },
      { p: [0, 1.42, -0.78], rx: 0.19, ry: 0.24, rf: shag },
      { p: [0, 1.56, -0.88], rx: 0.15, ry: 0.19, rf: shag },
      { p: [0, 1.66, -0.94], rx: 0.11, ry: 0.13 },
    ], rad, { up: V(0, 0, 1) });
    k.add(M.deer, tint(xf(ruff, 0, -0.02, -0.03), () => mix3(BELLY, RUMP, 0.4)));
  }
  // tail
  k.add(M.deer, tint(xf(new THREE.SphereGeometry(0.075, 8, 6), 0, 1.3, 0.9, 0.5, 0, 0, 0.8, 1.2, 0.6), () => RUMP));   // short fluffy tail
  // harness: collar with bells, breast strap, girth with a saddle pad, back strap
  const hk = new Kit();
  hk.add(M.harness, xf(new THREE.TorusGeometry(0.2, 0.045, sg(8, lod, 4), sg(18, lod, 8)), 0, 1.42, -0.78, 1.0, 0, 0, 1.05, 1, 1));
  hk.add(M.harness, taperTube([V(-0.27, 1.25, -0.52), V(-0.18, 1.2, -0.8), V(0, 1.18, -0.86), V(0.18, 1.2, -0.8), V(0.27, 1.25, -0.52)], 0.03, 0.03, sg(14, lod), 5));
  hk.add(M.harness, xf(new THREE.TorusGeometry(1, 0.1, sg(6, lod, 4), sg(24, lod, 10)), 0, 1.14, -0.36, 0, 0, 0, 0.325, 0.385, 0.4));   // girth around the barrel
  if (lod < 2) {
    hk.add(M.harness, loft([{ p: [0, 1.5, -0.55], rx: 0.2, ry: 0.03, sq: 4 }, { p: [0, 1.51, -0.36], rx: 0.22, ry: 0.035, sq: 4 }, { p: [0, 1.5, -0.17], rx: 0.2, ry: 0.03, sq: 4 }], 8));
    for (const sx of [-1, 1]) hk.add(M.gold, xf(new THREE.BoxGeometry(0.02, 0.02, 0.36), sx * 0.2, 1.53, -0.36));   // gold edging on the pad
    hk.add(M.harness, taperTube([V(0, 1.5, -0.17), V(0, 1.49, 0.3), V(0, 1.46, 0.7), V(0, 1.3, 0.9)], 0.02, 0.02, 12, 4));
  }
  const nb = lod === 0 ? 5 : lod === 1 ? 3 : 0;
  for (let i = 0; i < nb; i++) {
    const a = -0.9 + (1.8 * i) / Math.max(1, nb - 1);
    const p = V(Math.sin(a) * 0.21, 1.28 + (1 - Math.cos(a)) * 0.12, -0.92 + (1 - Math.cos(a)) * 0.1);
    hk.add(M.gold, xf(new THREE.SphereGeometry(0.038, 8, 6), p.x, p.y, p.z));
  }
  hk.build(body);
  k.build(body);
  // head group at the v1 pivot (the sim nods it): skull to muzzle loft, nose, eyes, ears, antlers
  const head = new THREE.Group(); head.position.set(0, 1.8, -1.0); body.add(head);
  const kh = new Kit();
  const skull = loft([
    { p: [0, 0.03, 0.12], rx: 0.06, ry: 0.06 },
    { p: [0, 0.03, 0.07], rx: 0.12, ry: 0.13 },
    { p: [0, 0.02, -0.03], rx: 0.13, ry: 0.13 },
    { p: [0, -0.01, -0.14], rx: 0.1, ry: 0.11 },
    { p: [0, -0.04, -0.25], rx: 0.08, ry: 0.088 },
    { p: [0, -0.055, -0.33], rx: 0.072, ry: 0.072 },
    { p: [0, -0.06, -0.37], rx: 0.045, ry: 0.05 },
  ], rad);
  kh.add(M.deer, tint(skull, (x, y, z) => mix3(COAT, COAT_DARK, smooth(-0.1, -0.3, z) * 0.7 + (y > 0.06 ? 0.2 : 0))));
  kh.add(M.deer, tint(xf(new THREE.SphereGeometry(0.06, 8, 6), 0, -0.1, -0.27, 0, 0, 0, 1.1, 0.6, 1.4), () => BELLY));   // chin
  const noseR = lead ? 0.07 : 0.045;
  kh.add(lead ? M.nose : M.noseBlack, xf(new THREE.SphereGeometry(noseR, sg(12, lod), sg(10, lod)), 0, -0.05, -0.36, 0, 0, 0, 1.15, 0.9, 1));
  for (const sx of [-1, 1]) {
    kh.add(M.eye, xf(new THREE.SphereGeometry(0.026, 10, 8), sx * 0.09, 0.05, -0.11, 0, 0, 0, 0.8, 1, 1.2));
    if (lod < 2) kh.add(M.deer, tint(xf(new THREE.TorusGeometry(0.028, 0.008, 4, 10), sx * 0.095, 0.05, -0.11, 0, Math.PI / 2, 0), () => COAT_DARK));
    // ears: cupped, angled out and back
    const ear = xf(new THREE.ConeGeometry(0.055, 0.2, sg(8, lod, 4), 1, true), 0, 0.1, 0, 0, 0, 0, 1, 1, 0.45);
    xf(ear, sx * 0.12, 0.08, 0.06, -0.5, 0, -sx * 1.15);
    kh.add(M.deer, tint(ear, () => COAT));
    // antlers: main beam up, back and out, curving forward at the top; brow, bez, rear and top tines
    if (lod === 2) {
      kh.add(M.antler, tint(taperTube([V(sx * 0.07, 0.12, 0.02), V(sx * 0.22, 0.5, 0.12), V(sx * 0.32, 0.95, -0.1)], 0.028, 0.012, 4, 4, true), () => srgb('#cbbf9f')));
      continue;
    }
    const beam = [V(sx * 0.065, 0.12, 0.02), V(sx * 0.14, 0.34, 0.11), V(sx * 0.25, 0.58, 0.1), V(sx * 0.33, 0.8, -0.02), V(sx * 0.31, 0.97, -0.15)];
    const tines = [
      [[V(sx * 0.09, 0.19, 0.05), V(sx * 0.1, 0.27, -0.06), V(sx * 0.07, 0.31, -0.18)], 0.018, 0.006],     // brow tine forward over the face
      [[V(sx * 0.17, 0.42, 0.11), V(sx * 0.17, 0.5, 0.0), V(sx * 0.14, 0.55, -0.1)], 0.015, 0.005],        // bez
      [[V(sx * 0.28, 0.66, 0.07), V(sx * 0.35, 0.73, 0.17), V(sx * 0.4, 0.78, 0.23)], 0.014, 0.005],       // rear
      [[V(sx * 0.33, 0.83, -0.04), V(sx * 0.42, 0.92, -0.01), V(sx * 0.46, 1.0, 0.02)], 0.013, 0.005],     // top, outward
      [[V(sx * 0.32, 0.88, -0.08), V(sx * 0.25, 0.97, -0.12), V(sx * 0.21, 1.03, -0.13)], 0.012, 0.004],   // top, inward
    ];
    const bone = (x, y) => mix3(srgb('#8a7458'), srgb('#e6dcc4'), smooth(0.1, 0.9, y));
    kh.add(M.antler, tint(taperTube(beam, 0.03, 0.011, sg(16, lod), sg(7, lod, 4), true), bone));
    for (const [pts, r0, r1] of lod === 1 ? tines.slice(0, 3) : tines) kh.add(M.antler, tint(taperTube(pts, r0, r1, sg(8, lod), 5, true), bone));
  }
  kh.build(head);
  // legs: same pivots as v1 (hip at y 1.05, knee 0.5 below); shaped upper leg, cannon, fetlock, pastern, cloven hoof
  const legs = [];
  for (const [x, z, front] of [[-0.2, -0.5, true], [0.2, -0.5, true], [-0.2, 0.55, false], [0.2, 0.55, false]]) {
    const hip = new THREE.Group(); hip.position.set(x, 1.05, z); body.add(hip);
    const ku = new Kit();
    const upper = front
      ? [{ p: [0, 0.12, 0], rx: 0.1, ry: 0.13 }, { p: [0, -0.1, -0.01], rx: 0.085, ry: 0.11 }, { p: [0, -0.32, 0.0], rx: 0.06, ry: 0.07 }, { p: [0, -0.5, 0], rx: 0.045, ry: 0.05 }]
      : [{ p: [0, 0.15, 0.02], rx: 0.12, ry: 0.17 }, { p: [0, -0.1, 0.05], rx: 0.1, ry: 0.14 }, { p: [0, -0.32, 0.04], rx: 0.065, ry: 0.08 }, { p: [0, -0.5, 0.02], rx: 0.045, ry: 0.055 }];
    ku.add(M.deer, tint(loft(upper, sg(10, lod, 5), { up: V(0, 0, 1) }), (px, py) => mix3(COAT, COAT_DARK, 0.3 + 0.3 * smooth(0, -0.5, py))));
    ku.build(hip);
    const knee = new THREE.Group(); knee.position.y = -0.5; hip.add(knee);
    const kl = new Kit();
    const sock = (px, py) => mix3(COAT_DARK, SOCK, smooth(-0.22, -0.34, py));
    kl.add(M.deer, tint(xf(new THREE.SphereGeometry(0.048, sg(8, lod, 5), sg(6, lod, 4)), 0, 0, 0.01), () => COAT_DARK));
    kl.add(M.deer, tint(loft([{ p: [0, 0, 0.01], rx: 0.04, ry: 0.045 }, { p: [0, -0.18, 0.0], rx: 0.03, ry: 0.036 }, { p: [0, -0.35, 0.0], rx: 0.032, ry: 0.036 }], sg(8, lod, 5), { up: V(0, 0, 1) }), sock));
    kl.add(M.deer, tint(xf(new THREE.SphereGeometry(0.04, sg(8, lod, 5), sg(6, lod, 4)), 0, -0.37, 0.005), () => SOCK));      // fetlock
    kl.add(M.deer, tint(rodGeo(V(0, -0.37, 0.0), V(0, -0.445, -0.04), 0.034, 0.036, sg(8, lod, 5)), () => SOCK));          // pastern
    for (const hx of [-0.022, 0.022]) {   // two halves of the cloven hoof
      kl.add(M.hoof, xf(new THREE.SphereGeometry(0.035, sg(8, lod, 5), sg(6, lod, 4), 0, Math.PI * 2, 0, Math.PI * 0.6), hx, -0.495, -0.055, 0, 0, 0, 0.75, 1.2, 1.5).rotateX(0));
    }
    if (lod === 0) for (const hx of [-0.025, 0.025]) kl.add(M.hoof, xf(new THREE.ConeGeometry(0.012, 0.04, 5), hx, -0.42, 0.04, 2.6, 0, 0));    // dewclaws
    kl.build(knee);
    legs.push({ hip, knee, front, side: x < 0 ? 0 : 1 });
  }
  r.name = lead ? 'reindeer-lead-v2' : 'reindeer-v2';
  return { group: r, body, head, legs, collarLocal: V(0, 1.42, -0.85), chestLocal: V(0, 1.2, -0.7), rumpLocal: V(0, 1.15, 0.85), nosePos: V(0, 1.75, -1.36) };
}

// ---------------------------------------------------------------- the team on a straight trail (catalog composite)
// santachain.js spacing; traces collar -> chest of the animal ahead, wheel pair -> sleigh, reins from Santa's hands
export function buildTeamV2({ lod = 0, N_PAIRS = 4, PAIR_SPACING = 3.0, PAIR_HALF = 0.75, SLEIGH_BACK = 16.4 } = {}) {
  const g = new THREE.Group();
  const deer = [];
  const lead = buildReindeerV2(true, { lod }); g.add(lead.group); deer.push({ d: lead, row: 0, side: 0 });
  for (let k = 1; k <= N_PAIRS; k++) for (const sx of [-1, 1]) {
    const d = buildReindeerV2(false, { lod }); d.group.position.set(sx * PAIR_HALF, 0, k * PAIR_SPACING); g.add(d.group); deer.push({ d, row: k, side: sx });
  }
  const sl = buildSleighV2({ lod }); sl.group.position.z = SLEIGH_BACK; g.add(sl.group);
  if (lod < 2) {
    const k = new Kit();
    const at = (d, y, z) => V(d.d.group.position.x, y, d.d.group.position.z + z);
    const line = (a, b) => { const m = a.clone().lerp(b, 0.5); m.y -= 0.08; k.add(M.gold, taperTube([a, m, b], 0.012, 0.012, 6, 4)); };
    const byRow = (r) => deer.filter((x) => x.row === r);
    for (const d of byRow(1)) line(at(d, 1.4, -0.8), at(deer[0], 1.2, -0.72));
    for (let r = 2; r <= N_PAIRS; r++) for (const d of byRow(r)) line(at(d, 1.4, -0.8), at(byRow(r - 1).find((x) => x.side === d.side), 1.2, -0.72));
    for (const d of byRow(N_PAIRS)) line(V(d.side * 0.35, 1.0, SLEIGH_BACK - 1.9), at(d, 1.2, -0.72));
    const hands = sl.hands.clone().add(V(0, 0, SLEIGH_BACK));
    for (const d of byRow(N_PAIRS)) line(hands.clone().add(V(d.side * 0.15, 0, 0)), at(d, 1.72, -1.05));
    line(hands, at(deer[0], 1.72, -1.05));
    k.build(g);
  }
  g.name = 'sleigh-team-v2';
  return g;
}

// catalog entry points (THREE.LOD when lod = 'auto')
export const santaV2 = (p = {}) => withLOD((lod) => buildSantaV2({ lod }), p.lod, [0, 25, 90]);
export const sleighV2 = (p = {}) => withLOD((lod) => buildSleighV2({ lod, santa: p.santa !== false }).group, p.lod, [0, 40, 140]);
export const reindeerV2 = (p = {}) => withLOD((lod) => buildReindeerV2(!!p.lead, { lod }).group, p.lod, [0, 35, 120]);
export const teamV2 = (p = {}) => withLOD((lod) => buildTeamV2({ lod, ...(p.chain || {}) }), p.lod, [0, 80, 250]);

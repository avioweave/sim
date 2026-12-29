// Trackside signs and buildings, parametric and seeded. The track runs along z at x = 0 (y = 0 = top of rail);
// signs and buildings stand on the field side (+x) and face the track (-x) unless noted.
import * as THREE from 'three';
import { Parts, lambert } from './kit.js';
import { blankImage, drawText, fillRect, textWidth, makeTexture, cachedTexture, woodImage } from './texture.js';
import { mulberry32, toSeed } from './random.js';
import { FT, IN } from './constants.js';
import { boxProjectUV } from './trestle.js';

const GROUND = -0.75;     // typical ground level next to the ballast toe, below the top of rail

function signTexture(text, w, h, fg = [16, 16, 16, 255], bg = [244, 244, 238, 255], border = true) {
  return cachedTexture(`sign:${text}:${w}x${h}:${fg}:${bg}`, () => {
    const img = blankImage(w, h, bg);
    if (border) { fillRect(img, 0, 0, w, 3, fg); fillRect(img, 0, h - 3, w, 3, fg); fillRect(img, 0, 0, 3, h, fg); fillRect(img, w - 3, 0, 3, h, fg); }
    const lines = String(text).split('\n');
    const sc = Math.max(1, Math.floor(Math.min((w * 0.84) / Math.max(...lines.map(textWidth)), (h * 0.8) / (lines.length * 9))));
    lines.forEach((ln, i) => drawText(img, ln, Math.floor((w - textWidth(ln) * sc) / 2), Math.floor((h - lines.length * 9 * sc) / 2 + i * 9 * sc + sc), sc, fg));
    return img;
  });
}

function signBoard(text, w, h, tex) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lambert(0xffffff, { map: tex, side: THREE.DoubleSide }));
  m.name = 'sign';
  return m;
}

/** Whistle post: a white sign with a black W (or X for the older crossbuck-style board), about 1/4 mile before a crossing. */
export function createWhistlePost(opts = {}) {
  const style = opts.style === 'X' ? 'X' : 'W';
  const g = new THREE.Group(); g.name = 'whistle-post';
  const x = opts.offset ?? 3.4;
  const P = new Parts();
  P.box('post', 0.1, 2.6, 0.1, x, GROUND + 1.3, 0);
  g.add(P.meshes({ post: lambert(0x8d9196) }));
  const s = signBoard(style, 0.6, 0.6, signTexture(style, 64, 64)); s.position.set(x, GROUND + 2.25, 0.06); g.add(s);
  return g;
}

/** Milepost: a white post with the mile number on both faces (seen from trains both ways). */
export function createMilepost(opts = {}) {
  const mile = String(opts.mile ?? 1);
  const g = new THREE.Group(); g.name = 'milepost';
  const x = opts.offset ?? 3.2;
  const P = new Parts();
  P.box('post', 0.12, 1.9, 0.12, x, GROUND + 0.95, 0);
  g.add(P.meshes({ post: lambert(0xd8d8d0) }));
  for (const [ry, z] of [[0, 0.07], [Math.PI, -0.07]]) {
    const s = signBoard(mile, 0.32, 0.5, signTexture(mile, 64, 96)); s.position.set(x, GROUND + 1.6, z); s.rotation.y = ry; g.add(s);
  }
  return g;
}

// a gable building: footprint w (across, x) by d (along, z), wall height h, roof pitch, overhang; centered at (cx, cz)
function gable(P, { cx, cz, w, d, h, y0, pitch = 0.45, over = 0.35, wall = 'wall', roof = 'roof', trim = 'trim' }) {
  P.box(wall, w, h, d, cx, y0 + h / 2, cz);
  P.box(trim, w + 0.06, 0.18, d + 0.06, cx, y0 + 0.09, cz);                        // water table
  const rise = (w / 2 + over) * pitch, slope = Math.hypot(w / 2 + over, rise);
  const ang = Math.atan2(rise, w / 2 + over);
  for (const s of [-1, 1]) P.box(roof, slope, 0.12, d + 2 * over, cx + s * (w / 4 + over / 2), y0 + h + ((w / 2 - over) * pitch) / 2 + 0.06, cz, 0, 0, -s * ang);
  // gable ends: triangles
  const tri = new THREE.BufferGeometry();
  const hw = w / 2;
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-hw, 0, 0, hw, 0, 0, 0, hw * pitch, 0], 3));
  tri.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
  for (const s of [-1, 1]) P.add(wall, tri, cx, y0 + h, cz + s * d / 2, 0, s > 0 ? 0 : Math.PI, 0);
}

const WALLS = [0xc9b98f, 0x8f3b2a, 0xd8d2c0, 0x6f7d5e, 0xb58a52];
const TRIMS = [0x3b4a3a, 0xe8e2d0, 0x5a2a20, 0x2d3f57];
const ROOFS = [0x4a4d52, 0x5a3328, 0x3b3d40, 0x6b6e70];

function palette(seed) {
  const r = mulberry32(toSeed(seed, 1));
  return { wall: WALLS[Math.floor(r() * WALLS.length)], trim: TRIMS[Math.floor(r() * TRIMS.length)], roof: ROOFS[Math.floor(r() * ROOFS.length)], r };
}

/** Section-crew tool shed: corrugated walls, gable roof, a door toward the track; opts.length / width, seed. */
export function createShed(opts = {}) {
  const pal = palette(opts.seed);
  const w = opts.width ?? 3.0, d = opts.length ?? 4.2, x = (opts.offset ?? 6) + w / 2;
  const P = new Parts();
  P.box('conc', w + 0.3, 0.3, d + 0.3, x, GROUND + 0.1, 0);
  gable(P, { cx: x, cz: 0, w, d, h: 2.4, y0: GROUND + 0.25, pitch: 0.35, over: 0.25 });
  P.box('door', 0.04, 2.0, 1.4, x - w / 2 - 0.02, GROUND + 1.25, 0);
  P.box('window', 0.04, 0.6, 0.8, x - w / 2 - 0.02, GROUND + 1.8, d / 2 - 0.8);
  const g = P.meshes({ wall: lambert(pal.wall), roof: lambert(pal.roof), trim: lambert(pal.trim), conc: lambert(0x9f9b92), door: lambert(pal.trim), window: lambert(0x1a2229) }, 'shed');
  return g;
}

/**
 * Small station / depot: a one-story board-and-batten building with wide eaves on brackets, an operator's bay
 * window facing the track, a name board at each end, and a low platform (8 in above the top of rail) between the
 * building and the track. opts: name, length, width, platform (length), seed.
 */
export function createDepot(opts = {}) {
  const pal = palette(opts.seed ?? 3);
  const w = opts.width ?? 6.4, d = opts.length ?? 16, pl = opts.platform ?? Math.max(d + 10, 40);
  const edge = opts.platformEdge ?? 5 * FT + 1 * IN;        // platform edge from the track centerline (low platform)
  const pw = 4.0;
  const x = edge + pw + w / 2;
  const P = new Parts();
  const platY = 8 * IN;                                       // low platform, 8 in above the top of rail
  P.box('plat', pw + w + 1.5, platY - GROUND, pl, edge + (pw + w + 1.5) / 2, (platY + GROUND) / 2, 0);
  P.box('edge', 0.3, 0.02, pl, edge + 0.15, platY + 0.01, 0);                     // tactile / painted edge
  gable(P, { cx: x, cz: 0, w, d, h: 3.4, y0: platY, pitch: 0.55, over: 1.4 });
  // bay window toward the track
  P.box('wall', 1.0, 2.6, 3.0, x - w / 2 - 0.5, platY + 1.3, 0);
  P.box('roof', 1.3, 0.12, 3.3, x - w / 2 - 0.55, platY + 2.7, 0);
  for (const z of [-1.0, 0, 1.0]) P.box('window', 0.03, 1.2, 0.7, x - w / 2 - 1.02, platY + 1.7, z);
  for (const s of [-1, 1]) {
    for (const z of [-d / 2 + 1.5, -d / 2 + 3.2, d / 2 - 3.2, d / 2 - 1.5]) P.box('window', 0.03, 1.5, 0.9, x + s * (w / 2 + 0.01), platY + 1.8, z);
    P.box('door', 0.03, 2.3, 1.1, x + s * (w / 2 + 0.01), platY + 1.15, s * d / 4);
    for (let z = -d / 2 + 0.8; z < d / 2; z += 2.4) P.box('trim', 0.6, 0.12, 0.12, x + s * (w / 2 + 0.3), platY + 3.15, z, 0, 0, s * 0.6);   // eave brackets
  }
  for (let z = -d / 2; z <= d / 2 + 1e-6; z += 0.4) for (const s of [-1, 1]) P.box('trim', 0.025, 3.3, 0.05, x + s * (w / 2 + 0.015), platY + 1.7, z);   // battens
  P.cyl('roof', 0.25, 0.25, 1.2, x + 1.2, platY + 3.4 + w * 0.3, d / 4, 0, 0, 0, 8);   // chimney
  const g = P.meshes({ plat: lambert(0x8e8a82), edge: lambert(0xe8d24a), wall: lambert(pal.wall), roof: lambert(pal.roof), trim: lambert(pal.trim), window: lambert(0x1a2229), door: lambert(pal.trim) }, 'depot');
  const name = String(opts.name || 'DEPOT').toUpperCase().slice(0, 14);
  for (const s of [-1, 1]) {
    const b = signBoard(name, Math.max(2.2, name.length * 0.32), 0.45, signTexture(name, 256, 48, [20, 20, 20, 255], [240, 236, 222, 255]));
    b.position.set(x, platY + 3.4 + w * 0.2, s * (d / 2 + 0.02)); b.rotation.y = s > 0 ? 0 : Math.PI;
    g.add(b);
  }
  g.userData = { platformHeight: platY, platformEdge: edge };
  return g;
}

/** Yard office / tower: two stories, the upper one glazed all round for the yardmaster, outside stairs. */
export function createYardTower(opts = {}) {
  const pal = palette(opts.seed ?? 5);
  const w = opts.width ?? 4.8, d = opts.length ?? 6.0, x = (opts.offset ?? 5.5) + w / 2;
  const P = new Parts();
  const y0 = GROUND + 0.2;
  P.box('conc', w + 0.4, 0.3, d + 0.4, x, GROUND + 0.05, 0);
  P.box('wall', w, 3.0, d, x, y0 + 1.5, 0);                                         // ground floor
  P.box('trim', w + 0.3, 0.25, d + 0.3, x, y0 + 3.1, 0);
  P.box('wall', w, 0.9, d, x, y0 + 3.65, 0);                                        // upper floor sill wall
  P.box('window', w + 0.02, 1.4, d + 0.02, x, y0 + 4.8, 0);                         // glazing all round
  for (const s of [-1, 1]) for (const t of [-1, 1]) P.box('trim', 0.12, 1.45, 0.12, x + s * w / 2, y0 + 4.8, t * d / 2);
  P.box('roof', w + 1.2, 0.25, d + 1.2, x, y0 + 5.65, 0);                            // flat roof with a wide overhang
  P.box('door', 0.03, 2.2, 1.0, x - w / 2 - 0.01, y0 + 1.1, d / 4);
  for (const z of [-d / 4, d / 4 - 1.4]) P.box('window', 0.03, 1.1, 1.0, x - w / 2 - 0.01, y0 + 1.7, z - 0.5);
  // stairs up the far end
  for (let k = 0; k < 14; k++) P.box('steel', 1.0, 0.05, 0.28, x + w / 2 + 0.6, y0 + 0.25 * k, -d / 2 + 0.3 + k * 0.26);
  P.box('steel', 1.2, 0.08, 1.2, x + w / 2 + 0.6, y0 + 3.5, d / 2 - 0.6);
  P.box('steel', 0.05, 1.0, 4.0, x + w / 2 + 1.12, y0 + 2.2, -d / 2 + 2.2, -0.68, 0, 0);
  const g = P.meshes({ conc: lambert(0x9f9b92), wall: lambert(pal.wall), trim: lambert(pal.trim), window: lambert(0x22303a), roof: lambert(pal.roof), door: lambert(pal.trim), steel: lambert(0x55595d) }, 'yard-tower');
  return g;
}

/** Signal / relay bungalow (instrument house) beside the track. */
export function createBungalow(opts = {}) {
  const w = 2.4, d = opts.length ?? 3.0, x = (opts.offset ?? 4.5) + w / 2;
  const P = new Parts();
  P.box('conc', w + 0.2, 0.3, d + 0.2, x, GROUND + 0.1, 0);
  P.box('wall', w, 2.6, d, x, GROUND + 1.55, 0);
  P.box('roof', w + 0.3, 0.12, d + 0.3, x, GROUND + 2.92, 0, 0, 0, 0.06);
  P.box('door', 0.03, 2.0, 0.9, x - w / 2 - 0.01, GROUND + 1.3, 0);
  void woodImage; void makeTexture; void boxProjectUV;
  return P.meshes({ conc: lambert(0x9f9b92), wall: lambert(0xb7bcc0), roof: lambert(0x8d9196), door: lambert(0x9ca1a6) }, 'bungalow');
}

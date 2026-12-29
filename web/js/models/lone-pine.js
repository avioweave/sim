// The Lone Pine as a model with levels of detail, built with the tree library's v2 mesh builder, seasonal material
// and atlas (trees/render.js, models/tree-v2.js), so phenology (May candles), snow and night lighting match the
// forest. The skeleton is trees/lone-pine.js (old exposed Eastern White Pine, wind-flagged crown).
//   hero: full skeleton, side shoots, satellite needle cards        (camera within ~150 m)
//   mid:  same skeleton, every other card, thin twigs culled          (150 m - 700 m)
//   far:  a few limbs and big pads, same silhouette                    (700 m - 2.5 km)
//   impostor: one camera-facing card with the far silhouette drawn on it (beyond 2.5 km)
// Units metres, +y up, x east, -z north (sim world frame); the base of the trunk is at the origin.
import * as THREE from 'three';
import { lonePineSkeleton, lonePineSilhouette, LONE_PINE_DEFAULTS } from '../trees/lone-pine.js';
import { buildGeometryV2, atlasV2 } from './tree-v2.js';
import { makeTreeMaterial } from '../trees/render.js';
import { treeState } from '../trees/phenology.js';
import SPECIES from '../trees/species.json' with { type: 'json' };

export const LONE_PINE_LOD_DIST = [0, 150, 700, 2500];
export const LONE_PINE_LEVELS = ['hero', 'mid', 'far', 'impostor'];
const WHITE_PINE = SPECIES.species.find((s) => s.key === 'white_pine');

// per-instance seasonal state (same packing as models/index.js treeInstanceAttrs; duplicated here so this module
// does not import index.js, which pulls in every vehicle)
function instanceAttrs(doy, snow) {
  const s = treeState(WHITE_PINE, doy, 200, 0.5, SPECIES, { small: false });
  const L = (c) => Math.pow(c, 2.2);
  return {
    iLeaf: [L(s.leaf[0]), L(s.leaf[1]), L(s.leaf[2]), 1.0],
    iSummer: [L(s.summer[0]), L(s.summer[1]), L(s.summer[2]), s.progress],
    iFlower: [L(s.flowerColor[0]), L(s.flowerColor[1]), L(s.flowerColor[2])],
    iState: [s.grow, s.flower, s.drop, snow ? 1 : 0],
  };
}

let _mat = null;
const material = () => (_mat ||= makeTreeMaterial(atlasV2()));

function meshLevel(opts, level, inst) {
  const H = opts.height;
  const sk = lonePineSkeleton(opts, level === 2 ? 2 : 0);
  const geo = buildGeometryV2(sk, WHITE_PINE, level);
  for (const [name, v] of Object.entries(inst)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(v), v.length));
  const im = new THREE.InstancedMesh(geo, material(), 1);
  im.setMatrixAt(0, new THREE.Matrix4().makeScale(H, H, H));
  im.computeBoundingSphere();
  im.name = `lone-pine:${LONE_PINE_LEVELS[level]}`;
  im.userData.tris = geo.userData.tris;
  return im;
}

// The impostor is drawn with an alpha test. GL's own box-filtered mipmaps average the sparse silhouette (14 % of the
// texels are solid) down to alpha < 0.35 by the 2 x 4 level, so at its true size of 2-4 px (3-5 km) every texel
// failed the test and the tree vanished. These mips keep the same share of texels passing at every level
// (alpha-coverage preserving, after Castano 2010) and never let a level lose the tree entirely.
export const IMPOSTOR_ALPHA_TEST = 0.35;
export function coverageMips(canvas, cut = IMPOSTOR_ALPHA_TEST) {
  const pass = (d, s, a = cut) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (Math.min(255, d[i] * s) >= a * 255) n++; return n; };
  const aim = Math.min(1, cut + 0.15);   // margin: 8-bit canvas rounding and bilinear blending with clear neighbours
  const d0 = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  if (d0.length !== canvas.width * canvas.height * 4) return null;   // no real 2D canvas (node tests)
  const share = pass(d0, 1) / (d0.length / 4);
  const mips = [canvas];
  let c = canvas;
  while (c.width > 1 || c.height > 1) {
    const n = document.createElement('canvas'); n.width = Math.max(1, c.width >> 1); n.height = Math.max(1, c.height >> 1);
    const g = n.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, n.width, n.height);
    const img = g.getImageData(0, 0, n.width, n.height), d = img.data, N = d.length / 4;
    const want = Math.max(1, Math.round(share * N));
    let lo = 0.25, hi = 64;
    for (let it = 0; it < 24; it++) { const m = (lo + hi) / 2; if (pass(d, m, aim) >= want) hi = m; else lo = m; }
    for (let i = 3; i < d.length; i += 4) d[i] = Math.min(255, Math.round(d[i] * hi));
    g.putImageData(img, 0, 0);
    mips.push(n); c = n;   // the next level is filtered from this one, like a GL mip chain
  }
  return mips;
}

// impostor texture: the far silhouette seen from `viewFrom` (compass degrees; default: from downtown Front Royal),
// dark needles with a sunlit upper edge, transparent background. One canvas per page.
const _imp = new Map();
export function impostorTexture(opts, viewFrom) {
  const k = `${opts.height}|${opts.crownW}|${opts.windFrom}|${opts.seed}|${viewFrom}`;
  if (_imp.has(k)) return _imp.get(k);
  const sil = lonePineSilhouette(opts, viewFrom);
  let umin = 0, umax = 0;
  for (const [u, , r] of sil.blobs) { umin = Math.min(umin, u - r); umax = Math.max(umax, u + r); }
  const half = Math.max(-umin, umax) * 1.05;
  const Hpx = 256, Wpx = Math.max(32, Math.ceil(Hpx * 2 * half / 1.08 / 4) * 4);
  const c = document.createElement('canvas'); c.width = Wpx; c.height = Hpx;
  const g = c.getContext('2d');
  const X = (u) => (u / (2 * half) + 0.5) * Wpx, Y = (v) => Hpx * (1 - v / 1.08);
  g.lineCap = 'round';
  g.strokeStyle = '#4a4038';
  for (const [u0, v0, u1, v1, r] of sil.lines) { g.lineWidth = Math.max(1, r * 2 * Hpx / 1.08 * 1.6); g.beginPath(); g.moveTo(X(u0), Y(v0)); g.lineTo(X(u1), Y(v1)); g.stroke(); }
  for (const pass of [0, 1]) {
    g.fillStyle = pass ? '#4f6e45' : '#26402a';
    for (const [u, v, r] of sil.blobs) {
      const rx = r * Hpx / 1.08, ry = rx * 0.42;
      g.beginPath(); g.ellipse(X(u), Y(v) - (pass ? ry * 0.35 : 0), rx * (pass ? 0.8 : 1), ry * (pass ? 0.55 : 1), 0, 0, Math.PI * 2); g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mips = coverageMips(c);
  if (mips) { tex.mipmaps = mips; tex.generateMipmaps = false; }
  tex.userData = { aspect: Wpx / Hpx, top: 1.08 };
  _imp.set(k, tex);
  return tex;
}

export function impostorSprite(opts, viewFrom = 300) {
  const tex = impostorTexture(opts, viewFrom);
  const mat = new THREE.SpriteMaterial({ map: tex, alphaTest: IMPOSTOR_ALPHA_TEST, transparent: false, depthWrite: true });
  const sp = new THREE.Sprite(mat);
  sp.center.set(0.5, 0);
  const H = opts.height * tex.userData.top;
  sp.scale.set(H * tex.userData.aspect, H, 1);
  sp.name = 'lone-pine:impostor';
  sp.userData.tris = 2;
  return sp;
}

// re-season a built pine in place (every mesh level): day of year and snow on the needles
export function setLonePineSeason(obj, doy, snow) {
  const inst = instanceAttrs(doy, !!snow);
  obj.traverse((o) => {
    if (!o.isInstancedMesh) return;
    for (const [name, v] of Object.entries(inst)) { const a = o.geometry.getAttribute(name); if (a) { a.array.set(v); a.needsUpdate = true; } }
  });
}

// lonePine({ lod: 'auto'|'hero'|'mid'|'far'|'impostor', doy, season, snow, height, crownW, windFrom, viewFrom })
export function lonePine(p = {}) {
  const opts = { ...LONE_PINE_DEFAULTS };
  for (const k of ['height', 'crownW', 'windFrom', 'seed', 'dbh']) if (Number.isFinite(p[k])) opts[k] = p[k];
  const doy = Number.isFinite(p.doy) ? p.doy : ({ spring: 116, summer: 190, fall: 295, winter: 15 })[p.season] ?? 116;
  const inst = instanceAttrs(doy, !!p.snow);
  const viewFrom = Number.isFinite(p.viewFrom) ? p.viewFrom : 300;
  const build = (i) => (i === 3 ? impostorSprite(opts, viewFrom) : meshLevel(opts, i, inst));
  const pin = typeof p.lod === 'number' ? p.lod : LONE_PINE_LEVELS.indexOf(p.lod);
  if (pin >= 0 && pin <= 3) { const g = new THREE.Group(); g.add(build(pin)); g.name = 'lone-pine'; return g; }
  const lod = new THREE.LOD();
  for (let i = 0; i < 4; i++) lod.addLevel(build(i), LONE_PINE_LOD_DIST[i]);
  lod.name = 'lone-pine';
  return lod;
}

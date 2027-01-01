// Material ground: shades the terrain per ground class (grass, forest, fields, asphalt, water, ...) from the
// AvioWeave maps collection (avioweave-maps; format in avioweave-terrain docs/FORMAT.md, format 1) instead of an
// aerial photo. The collection is addressed by coordinates alone: under a base URL, the material layer of the cell
// that holds tile z/x/y lives at  cells/z11/<x>/<y>/material.pmtiles  (levels 11-17, ancestor x >> (z - 11)) and the
// coarse overview at  cells/z7/<x>/<y>/material.pmtiles  (levels 7-10). Each archive is a PMTiles v3 file fetched
// whole (pmtiles-lite.js), kept in the browser Cache API, and evicted from memory when the camera is far away.
// index.json (generated in the maps repo) is optional: when present it says which cells exist, so the client never
// asks for a missing one. Missing cell or tile = fall back to the parent level, then to the old height/slope colours.
//
// Class tiles are 8-bit indexed PNGs whose palette index IS the class id (255 = no data); they are decoded here
// (inflate + PNG filters) so ids are exact, never guessed from colours.
import * as THREE from 'three';
import { tileBox, tileOfEnu } from './geo.js';
import { openArchive } from './pmtiles-lite.js';

export const FORMAT = 'avioweave-map-package';
export const FORMAT_VERSION = 1;
export const NODATA = 255;
export const MAX_CLASSES = 16;

// detail recipes the shader knows (legend `shader.detail`); anything else draws as plain noise
export const RECIPES = { fallback: 0, grass: 1, canopy: 2, rows: 3, soil: 4, water: 5, asphalt: 6, concrete: 7, gravel: 8, forest_floor: 9 };

// ------------------------------------------------------------------------------------------ PNG (indexed) decoding
async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream not available');
  const ds = new DecompressionStream('deflate');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

// Decode a non-interlaced indexed (color type 3) PNG, bit depth 1/2/4/8. Returns { width, height, data } where data
// holds one palette index per pixel, row 0 = top (north).
export async function decodeIndexedPng(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (b[i] !== sig[i]) throw new Error('not a PNG');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 8, width = 0, height = 0, depth = 0, ctype = 0, interlace = 0;
  const idat = [];
  while (p < b.length) {
    const len = dv.getUint32(p); const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const body = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { width = dv.getUint32(p + 8); height = dv.getUint32(p + 12); depth = b[p + 16]; ctype = b[p + 17]; interlace = b[p + 20]; }
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (ctype !== 3) throw new Error(`class tile must be an indexed PNG (color type 3), got ${ctype}`);
  if (interlace) throw new Error('interlaced PNG not supported');
  let n = 0; for (const c of idat) n += c.length;
  const z = new Uint8Array(n); n = 0; for (const c of idat) { z.set(c, n); n += c.length; }
  const raw = await inflate(z);
  const stride = Math.ceil((width * depth) / 8);
  const rows = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = rows.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i > 0 ? cur[i - 1] : 0, up = prev[i], c = i > 0 ? prev[i - 1] : 0;
      let v = src[i];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[i] = v & 255;
    }
    prev = cur;
  }
  if (depth === 8) return { width, height, data: rows };
  const data = new Uint8Array(width * height), per = 8 / depth, mask = (1 << depth) - 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const byte = rows[y * stride + Math.floor(x / per)];
    data[y * width + x] = (byte >> (8 - depth * (1 + (x % per)))) & mask;
  }
  return { width, height, data };
}

// ------------------------------------------------------------------------------------------ legend
// Format 1 material legend (same as the archives' metadata `legend`; used when no index.json is present)
export const DEFAULT_LEGEND = [
  [0, 'shadow', [52, 62, 44], 'forest_floor', 7, 0.3], [1, 'grass', [104, 128, 66], 'grass', 2, 0.18],
  [2, 'forest', [46, 70, 38], 'canopy', 7, 0.35], [3, 'crop', [124, 130, 72], 'rows', 1.5, 0.15],
  [4, 'soil', [128, 102, 76], 'soil', 3, 0.2], [5, 'water', [46, 72, 84], 'water', 12, 0.08],
  [6, 'asphalt_road', [62, 62, 64], 'asphalt', 0.6, 0.12], [7, 'asphalt_lot', [78, 78, 80], 'asphalt', 0.6, 0.12],
  [8, 'concrete', [150, 148, 140], 'concrete', 1, 0.08], [9, 'roof_dark', [90, 84, 80], 'concrete', 1, 0.08],
  [10, 'roof_light', [140, 138, 132], 'concrete', 1, 0.08], [11, 'gravel', [132, 122, 104], 'gravel', 0.8, 0.2],
].map(([id, key, rgb, detail, scale_m, contrast]) => ({ id, key, render_rgb: rgb, shader: { detail, scale_m, contrast } }));

// Uniform-ready legend: per class id (< 16) its linear render colour, recipe, scale and contrast. Ids missing from
// the legend stay "unknown" (drawn as no data).
export function legendTable(legend) {
  const known = new Array(MAX_CLASSES).fill(false);
  const color = new Array(MAX_CLASSES).fill(null).map(() => [0, 0, 0]);
  const recipe = new Array(MAX_CLASSES).fill(0), scale = new Array(MAX_CLASSES).fill(1), contrast = new Array(MAX_CLASSES).fill(0.1);
  const keys = new Array(MAX_CLASSES).fill('nodata'), veg = new Array(MAX_CLASSES).fill(0);
  for (const c of legend.classes || legend) {
    if (c.id >= MAX_CLASSES || !c.render_rgb) continue;
    known[c.id] = true;
    keys[c.id] = c.key;
    color[c.id] = c.render_rgb.map((v) => Math.pow(v / 255, 2.2));   // sRGB -> linear (terrain colours are linear)
    const sh = c.shader || {};
    recipe[c.id] = RECIPES[sh.detail] ?? 0;
    scale[c.id] = sh.scale_m || 2;
    contrast[c.id] = sh.contrast ?? 0.15;
    veg[c.id] = [1, 2, 3, 4, 9].includes(recipe[c.id]) ? 1 : 0;
  }
  return { known, color, recipe, scale, contrast, keys, veg };
}

// The class a pixel value draws as: its legend key, or 'nodata'.
export function classKey(table, id) {
  return id < MAX_CLASSES && table.known[id] ? table.keys[id] : 'nodata';
}

// ------------------------------------------------------------------------------------------ cell addressing
export const CELL_ZOOM = 11, OVERVIEW_ZOOM = 7, FINEST_ZOOM = 17;

// Archive path holding tile z/x/y of a layer, or null when z is coarser than the overview cells
export function cellPath(z, x, y, layer = 'material', cz = CELL_ZOOM, oz = OVERVIEW_ZOOM) {
  const c = z >= cz ? cz : z >= oz ? oz : -1;
  if (c < 0) return null;
  return `cells/z${c}/${x >> (z - c)}/${y >> (z - c)}/${layer}.pmtiles`;
}

// Candidate package tiles for terrain tile z/x/y, deepest first: [{ z, x, y, path }]
export function candidates(z, x, y, opts = {}) {
  const fin = opts.finest ?? FINEST_ZOOM, oz = opts.overviewZoom ?? OVERVIEW_ZOOM, cz = opts.cellZoom ?? CELL_ZOOM;
  const out = [];
  for (let zc = Math.min(z, fin); zc >= oz; zc--) {
    const d = z - zc, xc = x >> d, yc = y >> d;
    out.push({ z: zc, x: xc, y: yc, path: cellPath(zc, xc, yc, opts.layer || 'material', cz, oz) });
  }
  return out;
}

// Archives worth having for a camera at (e, n) moving at (ve, vn) m/s, `agl` m above ground: the overview cell and
// the z11 cell under the camera, plus cells along the direction of travel (look-ahead grows with speed and height).
export function prefetchCells(e, n, ve, vn, agl, opts = {}) {
  const cz = opts.cellZoom ?? CELL_ZOOM, oz = opts.overviewZoom ?? OVERVIEW_ZOOM, layer = opts.layer || 'material';
  const set = new Set();
  const add = (pe, pn, z) => { const [x, y] = tileOfEnu(pe, pn, z); set.add(`cells/z${z}/${x}/${y}/${layer}.pmtiles`); };
  add(e, n, oz);
  add(e, n, cz);
  const speed = Math.hypot(ve, vn);
  const ahead = Math.min(40000, speed * 60 + Math.max(0, agl) * 3);     // 1 min of travel + a view-distance term
  if (ahead > 500) {
    const ue = speed > 1 ? ve / speed : 0, un = speed > 1 ? vn / speed : 0;
    for (let d = 2500; d <= ahead; d += 2500) add(e + ue * d, n + un * d, cz);
    if (speed <= 1) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) add(e + a * ahead, n + b * ahead, cz);  // hovering high: ring
  }
  return [...set];
}

const resolveUrl = (base, u) => new URL(u, new URL(base, globalThis.location?.href || 'http://localhost/')).href;

// ------------------------------------------------------------------------------------------ archive + tile cache
export class MaterialMap {
  constructor(base, opts = {}) {
    this.base = base.endsWith('/') ? base : base + '/';
    this.index = opts.index || null;
    this.known = this.index ? new Set(this.index.archives.filter((a) => a.layer === 'material').map((a) => a.path)) : null;
    this.cellZoom = this.index?.cell_zoom ?? CELL_ZOOM;
    this.overviewZoom = this.index?.overview_cell_zoom ?? OVERVIEW_ZOOM;
    this.table = legendTable(this.index?.layers?.material?.legend || DEFAULT_LEGEND);
    this.archives = new Map();     // path -> { state, arc, used }
    this.tiles = new Map();        // 'z/x/y' -> { state, tex, used, size, data }
    this.maxArchives = opts.maxArchives || 14;
    this.maxTiles = opts.maxTiles || 220;
    this.active = 0;
    this.maxActive = opts.maxActive || 3;
    this.queue = [];
    this.frame = 0;
    this.stats = { archives: 0, archiveBytes: 0, archiveFailed: 0, cacheHits: 0, tilesDecoded: 0, evicted: 0 };
    this.fetch = opts.fetch || ((u) => fetch(u));
    this.cacheName = opts.cacheName ?? 'avioweave-maps-v1';
    this.vel = [0, 0];
  }

  // index.json is optional (it lets the client skip cells that do not exist); never throws
  static async load(base, opts = {}) {
    const f = opts.fetch || ((u) => fetch(u));
    let index = null;
    if (opts.useIndex !== false) {
      try {
        const r = await f(resolveUrl(base.endsWith('/') ? base : base + '/', 'index.json'));
        if (r.ok) { index = await r.json(); if ((index.map_format ?? index.format) !== FORMAT || Math.floor(index.format_version) !== FORMAT_VERSION) index = null; }
      } catch { index = null; }
    }
    return new MaterialMap(base, { ...opts, index });
  }

  exists(path) { return this.known ? this.known.has(path) : true; }

  archive(path, prio = 0) {
    if (!path || !this.exists(path)) return null;
    let a = this.archives.get(path);
    if (!a) { a = { path, state: 'new', used: this.frame }; this.archives.set(path, a); }
    a.used = this.frame;
    if (a.state === 'new') { a.state = 'queued'; this.queue.push({ kind: 'a', a, prio }); }
    return a.state === 'ready' ? a : null;
  }

  async fetchArchive(path) {
    const url = resolveUrl(this.base, path);
    const sha = this.index?.archives.find((x) => x.path === path)?.sha256;
    const key = sha ? `${url}?sha256=${sha}` : url;
    let cache = null;
    try { cache = this.cacheName && globalThis.caches ? await caches.open(this.cacheName) : null; } catch { cache = null; }
    let r = cache ? await cache.match(key) : null;
    if (r) this.stats.cacheHits++;
    else {
      r = await this.fetch(url);
      if (!r.ok) throw new Error(r.status);
      if (cache) { try { await cache.put(key, r.clone()); } catch { /* quota: keep going without the cache */ } }
    }
    const buf = await r.arrayBuffer();
    this.stats.archiveBytes += buf.byteLength;
    return openArchive(buf);
  }

  // best ready class tile for terrain tile z/x/y; requests archives and tiles it is missing (deepest first) and
  // meanwhile returns the deepest coarser tile that is ready, so detail only ever refines
  classFor(z, x, y, prio = 0) {
    for (const c of candidates(z, x, y, { cellZoom: this.cellZoom, overviewZoom: this.overviewZoom })) {
      const a = this.archive(c.path, prio);
      if (!a) continue;
      if (!a.arc.has(c.z, c.x, c.y)) continue;          // missing tile = use the parent
      const k = `${c.z}/${c.x}/${c.y}`;
      let t = this.tiles.get(k);
      if (!t) { t = { k, ...c, state: 'new', used: this.frame }; this.tiles.set(k, t); }
      t.used = this.frame; a.used = this.frame;
      if (t.state === 'ready') return t;                  // the deepest ready one (deeper ones are queued above)
      if (t.state === 'new') { t.state = 'queued'; this.queue.push({ kind: 't', t, a, prio }); }
    }
    return null;
  }

  async decodeTile(t, a) {
    const bytes = a.arc.get(t.z, t.x, t.y);
    const png = await decodeIndexedPng(bytes);
    const tex = new THREE.DataTexture(png.data, png.width, png.height, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    t.size = [png.width, png.height];
    t.data = png.data;            // kept for CPU lookups (classAt) and tests; 64 KB at 256 px
    this.stats.tilesDecoded++;
    return tex;
  }

  // per frame: camera position (local metres) drives prefetch along the direction of travel; runs the queue; evicts
  pump(cam = null) {
    this.frame++;
    if (cam) {
      const now = cam.t ?? (globalThis.performance?.now() || 0);
      if (this.lastCam) {
        const dt = Math.max(1e-3, (now - this.lastCam.t) / 1000);
        if (dt < 2) {
          const k = Math.min(1, dt / 1.5);
          this.vel[0] += ((cam.e - this.lastCam.e) / dt - this.vel[0]) * k;
          this.vel[1] += ((cam.n - this.lastCam.n) / dt - this.vel[1]) * k;
        }
      }
      this.lastCam = { e: cam.e, n: cam.n, t: now };
      if (this.frame % 20 === 1) {
        this.wanted = prefetchCells(cam.e, cam.n, this.vel[0], this.vel[1], cam.agl || 0, { cellZoom: this.cellZoom, overviewZoom: this.overviewZoom });
      }
      for (const [i, p] of (this.wanted || []).entries()) this.archive(p, 5 + i);   // after what is on screen
    }
    if (this.queue.length) {
      this.queue = this.queue.filter((j) => {
        const e = j.kind === 'a' ? j.a : j.t;
        if (e.used >= this.frame - 2) return true;
        e.state = 'new';
        return false;
      });
      this.queue.sort((p, q) => p.prio - q.prio);
      while (this.active < this.maxActive && this.queue.length) {
        const j = this.queue.shift();
        this.active++;
        if (j.kind === 'a') {
          j.a.state = 'loading';
          this.fetchArchive(j.a.path)
            .then((arc) => { j.a.arc = arc; j.a.state = 'ready'; this.stats.archives++; })
            .catch(() => { j.a.state = 'failed'; this.stats.archiveFailed++; })
            .finally(() => { this.active--; });
        } else {
          j.t.state = 'loading';
          this.decodeTile(j.t, j.a)
            .then((tex) => { if (this.tiles.has(j.t.k)) { j.t.tex = tex; j.t.state = 'ready'; } else tex.dispose(); })
            .catch(() => { j.t.state = 'failed'; })
            .finally(() => { this.active--; });
        }
      }
    }
    if (this.frame % 60 === 0) {
      if (this.tiles.size > this.maxTiles) {
        const old = [...this.tiles.values()].filter((e) => e.used < this.frame - 120 && e.state !== 'loading').sort((p, q) => p.used - q.used);
        for (const e of old.slice(0, this.tiles.size - Math.floor(this.maxTiles * 0.85))) { e.tex?.dispose(); this.tiles.delete(e.k); this.stats.evicted++; }
      }
      const ready = [...this.archives.values()].filter((a) => a.state === 'ready');
      if (ready.length > this.maxArchives) {
        const keep = new Set(this.wanted || []);
        const old = ready.filter((a) => !keep.has(a.path) && a.used < this.frame - 300).sort((p, q) => p.used - q.used);
        for (const a of old.slice(0, ready.length - this.maxArchives)) { this.archives.delete(a.path); }
      }
    }
  }

  pending() { return this.active + this.queue.length; }

  // class id at a local point from decoded tiles (deepest first); null if none. For tests and the debug HUD.
  classAt(e, n) {
    for (let z = FINEST_ZOOM; z >= this.overviewZoom; z--) {
      const [x, y] = tileOfEnu(e, n, z);
      const t = this.tiles.get(`${z}/${x}/${y}`);
      if (!t || t.state !== 'ready') continue;
      const [e0, n0, e1, n1] = tileBox(z, x, y);
      const px = Math.min(t.size[0] - 1, Math.floor(((e - e0) / (e1 - e0)) * t.size[0]));
      const py = Math.min(t.size[1] - 1, Math.floor(((n1 - n) / (n1 - n0)) * t.size[1]));
      return t.data[py * t.size[0] + px];
    }
    return null;
  }
}

// ------------------------------------------------------------------------------------------ terrain shader
const GLSL_HEAD = /* glsl */`
uniform sampler2D uCls; uniform vec4 uClsBox; uniform vec2 uClsSize; uniform float uMatOn;
uniform vec3 uPal[${MAX_CLASSES}]; uniform float uRecipe[${MAX_CLASSES}]; uniform float uScale[${MAX_CLASSES}];
uniform float uContrast[${MAX_CLASSES}]; uniform float uKnown[${MAX_CLASSES}]; uniform float uVeg[${MAX_CLASSES}];
varying vec3 vMatW;
float mHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float mNoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mHash(i), mHash(i + vec2(1.0, 0.0)), u.x), mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), u.x), u.y); }
float mFbm(vec2 p) { return 0.5 * mNoise(p) + 0.3 * mNoise(p * 2.03 + 7.1) + 0.2 * mNoise(p * 4.01 + 3.3); }
// colour of class id at world point w (metres, x east / y south) with pixel footprint px (metres)
vec3 mClassColor(int id, vec2 w, float px) {
  vec3 c = uPal[id]; float r = uRecipe[id]; float s = uScale[id]; float k = uContrast[id];
  float fine = 1.0 - smoothstep(s * 0.35, s * 1.5, px);          // detail finer than a pixel fades (no shimmer)
  float v = 1.0 + (mNoise(w / 70.0) - 0.5) * 0.22;                 // patchy large-scale variation for every class
  float n = mFbm(w / s) - 0.5;
  if (r == 3.0) {                                                  // field rows, direction per ~200 m cell
    float cell = mHash(floor(w / 190.0)); float a = cell * 3.14159; vec2 d = vec2(cos(a), sin(a));
    v += sin(dot(w, d) * 6.2832 / s) * k * fine + n * k * fine;
    c *= mix(vec3(1.0), vec3(1.07, 1.0, 0.84), cell);              // some fields riper / browner than others
  } else if (r == 2.0 || r == 9.0) {                               // tree crowns: blotchy, survives to mid distance
    float crowns = mFbm(w / s) - 0.5;
    v += crowns * 2.2 * k * (0.35 + 0.65 * fine) + (mNoise(w / (s * 0.3)) - 0.5) * k * fine;
  } else if (r == 1.0) {                                           // grass: fine noise + mown patches
    v += n * 2.0 * k * fine + (mNoise(w / 18.0) - 0.5) * 0.12;
  } else if (r == 5.0) {                                           // water: calm, slow ripples
    v += n * k * fine;
  } else {
    v += n * 2.0 * k * fine;
  }
  return c * v;
}
`;

const GLSL_COLOR = /* glsl */`
#include <color_fragment>
if (uMatOn > 0.5) {
  vec2 w = vec2(vMatW.x, vMatW.z);
  float px = max(length(fwidth(w)), 1e-3);
  vec2 uv = vec2((vMatW.x - uClsBox.x) / (uClsBox.z - uClsBox.x), (uClsBox.w + vMatW.z) / (uClsBox.w - uClsBox.y));
  vec2 jit = (vec2(mNoise(w * 0.45), mNoise(w * 0.45 + 17.0)) - 0.5) * 0.9;   // ragged class borders, not stairs
  vec2 p = uv * uClsSize - 0.5 + jit;
  ivec2 i0 = ivec2(floor(p)); vec2 f = smoothstep(0.3, 0.7, fract(p));   // crisp class borders (bilinear smeared them up close)
  ivec2 lim = ivec2(uClsSize) - 1;
  vec3 acc = vec3(0.0); float wsum = 0.0, veg = 0.0;
  for (int q = 0; q < 4; q++) {
    ivec2 o = ivec2(q & 1, q >> 1);
    float wt = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
    int id = int(texelFetch(uCls, clamp(i0 + o, ivec2(0), lim), 0).r * 255.0 + 0.5);
    if (id >= ${MAX_CLASSES} || uKnown[id] < 0.5) continue;
    acc += mClassColor(id, w, px) * wt; wsum += wt; veg += uVeg[id] * wt;
  }
  if (wsum > 0.0) {
    vec3 m = acc / wsum;
    diffuseColor.rgb = mix(diffuseColor.rgb, m, smoothstep(0.0, 1.0, wsum));
  }
}
`;

// A placeholder 1x1 "no data" class texture so a material can compile before its tile arrives.
let EMPTY = null;
function emptyTex() {
  if (!EMPTY) { EMPTY = new THREE.DataTexture(new Uint8Array([NODATA]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType); EMPTY.needsUpdate = true; }
  return EMPTY;
}

// Ground controller: owns the MaterialMap, builds terrain materials, binds class tiles to drawn tiles.
export class MaterialGround {
  constructor(map) {
    this.map = map;
    this.enabled = true;
    const T = map.table;
    this.shared = {
      uPal: { value: T.color.map((c) => new THREE.Vector3(...c)) },
      uRecipe: { value: T.recipe.slice() }, uScale: { value: T.scale.slice() }, uContrast: { value: T.contrast.slice() },
      uKnown: { value: T.known.map((k) => (k ? 1 : 0)) }, uVeg: { value: T.veg.slice() },
    };
  }

  // MeshStandardMaterial with vertex colours (the fallback ground) plus the class shading; was Lambert
  // (realism audit, 2027-01-01) -- this is the material most of the drawn terrain actually uses, so it's the
  // single biggest lever for "the road/ground reads flat" beyond the road ribbons themselves.
  material() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const u = {
      ...this.shared,
      uCls: { value: emptyTex() }, uClsBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uClsSize: { value: new THREE.Vector2(1, 1) },
      uMatOn: { value: 0 },
    };
    mat.userData.ground = u;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'varying vec3 vMatW;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvMatW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = GLSL_HEAD + sh.fragmentShader.replace('#include <color_fragment>', GLSL_COLOR);
    };
    mat.customProgramCacheKey = () => 'material-ground-v1';
    return mat;
  }

  // per drawn terrain tile, every frame: pick the best loaded class tile, set uniforms
  bind(t) {
    const u = t.mesh?.material?.userData?.ground;
    if (!u) return;
    const c = this.enabled ? this.map.classFor(t.z, t.x, t.y, t.prio || 0) : null;
    if (c) {
      if (u.uCls.value !== c.tex) {
        u.uCls.value = c.tex;
        const [e0, n0, e1, n1] = c.box ||= tileBox(c.z, c.x, c.y);
        u.uClsBox.value.set(e0, n0, e1, n1);
        u.uClsSize.value.set(c.size[0], c.size[1]);
      }
      u.uMatOn.value = 1;
      t.groundSrc = `${c.z}/${c.x}/${c.y}`;
    } else { u.uMatOn.value = 0; t.groundSrc = null; }
  }
}

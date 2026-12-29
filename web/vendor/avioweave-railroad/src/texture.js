// Procedural textures, drawn in pure JS on typed arrays (no canvas, no downloads), so node tests can byte-compare
// them and they look the same in every browser. Images are { width, height, data: Uint8Array RGBA }; makeTexture()
// turns one into a THREE.DataTexture.
import * as THREE from 'three';
import { mulberry32, hash32 } from './random.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cache = new Map();

/** Cached texture by key (the image function runs once per page). */
export function cachedTexture(key, make, opts = {}) {
  if (!cache.has(key)) cache.set(key, makeTexture(make(), opts));
  return cache.get(key);
}

export function makeTexture(img, opts = {}) {
  const t = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat);
  t.wrapS = opts.wrapS ?? THREE.RepeatWrapping;
  t.wrapT = opts.wrapT ?? THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = opts.anisotropy ?? 4;
  if (opts.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

function image(w, h) { return { width: w, height: h, data: new Uint8Array(w * h * 4) }; }

// periodic value noise (wraps at `period` cells)
function valueNoise(seed, period) {
  const v = (ix, iy) => hash32(((ix % period) + period) % period, ((iy % period) + period) % period, seed) / 4294967296;
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = v(ix, iy), b = v(ix + 1, iy), c = v(ix, iy + 1), d = v(ix + 1, iy + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

/**
 * Crushed-stone ballast: angular stones from a periodic jittered Voronoi (each cell one stone, edge distance = height),
 * granite / trap-rock grays with a few warm and dark stones. `fouling` (0-1) fills the gaps with brown fines and
 * dulls the stones; `weeds` (0-1) adds green patches. Returns { albedo, height (Float32Array) }.
 */
export function ballastImage(size = 256, seed = 7, fouling = 0, weeds = 0) {
  const cells = Math.round(size / 9);
  const R = mulberry32(seed);
  const pts = [], cols = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    pts.push([(i + 0.15 + R() * 0.7) / cells, (j + 0.15 + R() * 0.7) / cells]);
    const tone = R();
    const v = tone < 0.6 ? 112 + R() * 46 : tone < 0.86 ? 92 + R() * 30 : 60 + R() * 26;
    const warm = tone >= 0.6 && tone < 0.86 ? 8 + R() * 8 : R() * 4;
    cols.push([v + warm, v + warm * 0.4, v - warm * 0.3, 0.75 + R() * 0.25]);
  }
  const img = image(size, size), hgt = new Float32Array(size * size);
  const dirt = valueNoise(seed + 11, 8), grass = valueNoise(seed + 23, 6), fine = valueNoise(seed + 31, 32);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + 0.5) / size, v = (y + 0.5) / size;
    const ci = Math.floor(u * cells), cj = Math.floor(v * cells);
    let d1 = 9, d2 = 9, best = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      let i = ci + di, j = cj + dj, ou = 0, ov = 0;
      if (i < 0) { i += cells; ou = -1; } else if (i >= cells) { i -= cells; ou = 1; }
      if (j < 0) { j += cells; ov = -1; } else if (j >= cells) { j -= cells; ov = 1; }
      const k = j * cells + i, p = pts[k];
      // angular stones: Chebyshev-ish blend of distances gives flat facets
      const dx = Math.abs(p[0] + ou - u), dy = Math.abs(p[1] + ov - v);
      const d = 0.55 * Math.max(dx, dy) + 0.45 * Math.hypot(dx, dy);
      if (d < d1) { d2 = d1; d1 = d; best = k; } else if (d < d2) d2 = d;
    }
    const edge = (d2 - d1) * cells;           // 0 at the gap between stones
    const c = cols[best];
    const facet = 0.85 + 0.3 * (1 - d1 * cells * 1.2) * c[3];
    let r = c[0] * facet, g = c[1] * facet, b = c[2] * facet;
    const gap = clamp(1 - edge / 0.12, 0, 1);
    // gaps: dark shadow, or brown fines when fouled
    const fz = fouling * (0.55 + 0.9 * dirt(u * 8, v * 8));
    const fill = clamp(gap + fz * 0.6 - 0.1, 0, 1);
    const fr = 92 + fine(u * 32, v * 32) * 30, fg = 76 + fine(u * 32 + 5, v * 32) * 22, fb = 58 + fine(u * 32, v * 32 + 7) * 16;
    const sh = gap * (1 - fouling) * 0.55;
    r = r * (1 - sh) + 0; g *= 1 - sh; b *= 1 - sh;
    r = r * (1 - fill * fouling) + fr * fill * fouling; g = g * (1 - fill * fouling) + fg * fill * fouling; b = b * (1 - fill * fouling) + fb * fill * fouling;
    // dulled by dust
    const dust = fouling * 0.35; r = r * (1 - dust) + 104 * dust; g = g * (1 - dust) + 92 * dust; b = b * (1 - dust) + 78 * dust;
    // weeds: green patches where the fines are
    if (weeds > 0) {
      const wv = grass(u * 6, v * 6) * 0.8 + fine(u * 32, v * 32) * 0.35;
      const w = clamp((wv - (1.05 - weeds * 0.55)) * 5, 0, 1) * clamp(0.3 + gap + fouling, 0, 1);
      const gr = 60 + fine(u * 32 + 3, v * 32 + 3) * 50, gg = 88 + fine(u * 32 + 9, v * 32) * 60, gb = 34 + fine(u * 32, v * 32 + 1) * 20;
      r = r * (1 - w) + gr * w; g = g * (1 - w) + gg * w; b = b * (1 - w) + gb * w;
    }
    const o = (y * size + x) * 4;
    img.data[o] = clamp(r, 0, 255); img.data[o + 1] = clamp(g, 0, 255); img.data[o + 2] = clamp(b, 0, 255); img.data[o + 3] = 255;
    hgt[y * size + x] = clamp(edge / 0.25, 0, 1) * (1 - 0.7 * fill * fouling);
  }
  return { albedo: img, height: hgt };
}

/** Tangent-space normal map from a periodic height field (Sobel). */
export function normalImage(hgt, size, strength = 2.5) {
  const img = image(size, size);
  const H = (x, y) => hgt[(((y + size) % size) * size) + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x - 1, y) - H(x - 1, y + 1)) * strength / 4;
    const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x, y - 1) - H(x + 1, y - 1)) * strength / 4;
    const L = Math.hypot(dx, dy, 1), o = (y * size + x) * 4;
    img.data[o] = ((-dx / L) * 0.5 + 0.5) * 255; img.data[o + 1] = ((-dy / L) * 0.5 + 0.5) * 255; img.data[o + 2] = ((1 / L) * 0.5 + 0.5) * 255; img.data[o + 3] = 255;
  }
  return img;
}

/** Weathered wood (ties, timber): grain along u, checks, sun-bleached patches. */
export function woodImage(w = 256, h = 64, seed = 11, tone = [92, 72, 54]) {
  const img = image(w, h), R = mulberry32(seed);
  const n1 = valueNoise(seed, 16), n2 = valueNoise(seed + 5, 64);
  const lines = Array.from({ length: 34 }, () => [R() * h, 0.5 + R() * 1.6, 0.12 + R() * 0.3, R() * 6.28]);
  const checks = Array.from({ length: 8 }, () => [R() * w, R() * h, 18 + R() * 60, 0.6 + R() * 1.1]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h;
    let k = 0.86 + 0.22 * n1(u * 16, v * 4) + 0.08 * n2(u * 64, v * 16);
    for (const [ly, lw, ld, ph] of lines) {
      const yy = ly + Math.sin(u * 9 + ph) * 1.2;
      const d = Math.abs(((y - yy + h * 1.5) % h) - h / 2) - h / 2;
      if (Math.abs(d) < lw) k -= ld * (1 - Math.abs(d) / lw);
    }
    for (const [cx, cy, cl, cw] of checks) if (Math.abs(y - cy) < cw && x > cx && x < cx + cl) k -= 0.35;
    const o = (y * w + x) * 4;
    img.data[o] = clamp(tone[0] * k, 0, 255); img.data[o + 1] = clamp(tone[1] * k, 0, 255); img.data[o + 2] = clamp(tone[2] * k, 0, 255); img.data[o + 3] = 255;
  }
  return img;
}

/** Concrete (ties, platforms, foundations): fine aggregate speckle. */
export function concreteImage(size = 128, seed = 3, tone = [176, 172, 164]) {
  const img = image(size, size), n = valueNoise(seed, 8), f = valueNoise(seed + 2, 64);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const k = 0.9 + 0.12 * n(u * 8, v * 8) + 0.14 * (f(u * 64, v * 64) - 0.5) + ((hash32(x, y, seed) & 255) < 14 ? -0.18 : 0);
    const o = (y * size + x) * 4;
    img.data[o] = clamp(tone[0] * k, 0, 255); img.data[o + 1] = clamp(tone[1] * k, 0, 255); img.data[o + 2] = clamp(tone[2] * k, 0, 255); img.data[o + 3] = 255;
  }
  return img;
}

/**
 * One tie spacing of the mid-tier "tie band": u across the track (0..1 = tie length), v along (0..1 = one spacing).
 * The tie is opaque wood or concrete, the crib transparent (draw with alphaTest).
 */
export function tieBandImage(w = 64, h = 32, fill = 0.46, concrete = false, seed = 5) {
  const img = image(w, h), n = valueNoise(seed, 8);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = (y + 0.5) / h, u = (x + 0.5) / w;
    const inTie = Math.abs(v - 0.5) < fill / 2 && u > 0.01 && u < 0.99;
    const k = 0.85 + 0.25 * n(u * 8, v * 2);
    const c = concrete ? [170, 166, 158] : [86, 68, 52];
    const o = (y * w + x) * 4;
    img.data[o] = c[0] * k; img.data[o + 1] = c[1] * k; img.data[o + 2] = c[2] * k; img.data[o + 3] = inTie ? 255 : 0;
  }
  return img;
}

/** A tuft of grass / weeds on a transparent card (u across, v up). */
export function weedImage(w = 64, h = 64, seed = 9, dry = 0) {
  const img = image(w, h), R = mulberry32(seed);
  for (let i = 0; i < w * h; i++) img.data.set([96, 120, 60, 0], i * 4);      // transparent, but grass-colored (no dark mip fringes)
  for (let b = 0; b < 46; b++) {
    const x0 = w * (0.2 + R() * 0.6), lean = (R() - 0.5) * 0.9, top = h * (0.35 + R() * 0.6), wid = 1 + R() * 1.6;
    const g = 0.75 + R() * 0.35, d = dry * (0.4 + R() * 0.6);
    const col = [(86 + 70 * d) * g, (124 + 30 * d) * g, (50 + 24 * d) * g];
    for (let y = 0; y < top; y++) {
      const f = y / top, x = x0 + lean * y * (0.6 + f), ww = wid * (1 - f * 0.85);
      for (let xx = Math.floor(x - ww); xx <= Math.ceil(x + ww); xx++) {
        if (xx < 0 || xx >= w) continue;
        const yy = h - 1 - y, o = (yy * w + xx) * 4, sh = 0.75 + 0.35 * f;
        img.data[o] = clamp(col[0] * sh, 0, 255); img.data[o + 1] = clamp(col[1] * sh, 0, 255); img.data[o + 2] = clamp(col[2] * sh, 0, 255); img.data[o + 3] = 255;
      }
    }
  }
  return img;
}

/** Soft radial glow (lamp halos, LightRig sprites). */
export function glowImage(size = 64) {
  const img = image(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
    const a = r < 0.18 ? 1 - r * 0.3 : r < 0.45 ? 0.95 - (r - 0.18) * 2.48 : r < 1 ? 0.28 * (1 - (r - 0.45) / 0.55) : 0;
    const o = (y * size + x) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 255; img.data[o + 3] = clamp(a * 255, 0, 255);
  }
  return img;
}

// ---------------------------------------------------------------------------------------------- 5x7 stencil font
const FONT = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'], '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'], '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'], '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'], B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'], D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'], F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'], H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'], J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'], L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'], N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'], P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'], R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'], T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'], V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'], X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'], Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'], '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'], ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};
export const FONT_CHARS = Object.keys(FONT).join('');

/** Width in font pixels of a string at scale 1 (5 px glyph + 1 px space). */
export function textWidth(text) { return Math.max(0, String(text).length * 6 - 1); }

/** Stamp text into an RGBA image at (x, y) (top left), `scale` px per font pixel, color [r, g, b, a]. */
export function drawText(img, text, x, y, scale, color) {
  const s = String(text).toUpperCase();
  for (let c = 0; c < s.length; c++) {
    const gl = FONT[s[c]] || FONT[' '];
    for (let r = 0; r < 7; r++) for (let k = 0; k < 5; k++) {
      if (gl[r][k] !== '1') continue;
      for (let yy = 0; yy < scale; yy++) for (let xx = 0; xx < scale; xx++) blend(img, Math.floor(x + (c * 6 + k) * scale + xx), Math.floor(y + r * scale + yy), color);
    }
  }
}

export function blend(img, x, y, [r, g, b, a = 255]) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4, k = a / 255, ka = img.data[o + 3] / 255;
  const out = k + ka * (1 - k) || 1;
  img.data[o] = (r * k + img.data[o] * ka * (1 - k)) / out;
  img.data[o + 1] = (g * k + img.data[o + 1] * ka * (1 - k)) / out;
  img.data[o + 2] = (b * k + img.data[o + 2] * ka * (1 - k)) / out;
  img.data[o + 3] = Math.min(255, (k + ka * (1 - k)) * 255);
}

export function fillRect(img, x0, y0, w, h, color) {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(img.height, y0 + h); y++)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(img.width, x0 + w); x++) blend(img, x, y, color);
}

export function blankImage(w, h, color = [0, 0, 0, 0]) {
  const img = image(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(color, i * 4);
  return img;
}

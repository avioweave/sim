// random.js - deterministic, seedable numbers and tileable noise in plain JS (no DOM, no canvas), so every procedural
// texture is the same on every machine and node tests can check it byte for byte.
// Generalized from the copies in cockpit part-kit.js (valueNoise), hangar skein/textures.js (hash + lattice noise),
// hangar surface-detail.js (grain / noise2) and trees / sim (mulberry32, hash32).

/** A 32-bit integer hash of any number of integers (or strings). */
export function hash32(...values) {
  let h = 0x811c9dc5 >>> 0;
  for (const v of values) {
    if (typeof v === 'string') { for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619) >>> 0; continue; }
    let x = (Math.floor(v) | 0) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0; x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0; x ^= x >>> 16;
    h = Math.imul(h ^ x, 16777619) >>> 0;
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0; h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
/** hash32 scaled to 0..1 (never 1). */
export const hash01 = (...v) => hash32(...v) / 4294967296;

/** A seeded random generator (mulberry32): returns () => 0..1. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Tileable value noise on an N x M grid with `cells` lattice cells across (and `cellsY` down), values 0..1,
 * smoothstep-interpolated. Returns a Float32Array (row-major).
 */
export function valueNoise(N, cells, seed = 1, { M = N, cellsY = Math.max(1, Math.round(cells * M / N)) } = {}) {
  const out = new Float32Array(N * M);
  const at = (i, j) => hash01(((i % cells) + cells) % cells, ((j % cellsY) + cellsY) % cellsY, seed);
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
    const fx = (x / N) * cells, fy = (y / M) * cellsY, i = Math.floor(fx), j = Math.floor(fy);
    let u = fx - i, v = fy - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    out[y * N + x] = (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  }
  return out;
}

/** Tileable fbm: octaves of valueNoise, frequency doubling from `cells`. 0..1. */
export function fbm(N, { cells = 4, octaves = 4, gain = 0.5, seed = 1, M = N } = {}) {
  const out = new Float32Array(N * M);
  let amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const c = cells << o, n = valueNoise(N, c, seed + o * 101, { M });
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp; amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;

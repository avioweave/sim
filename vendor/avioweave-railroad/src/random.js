// Seeded randomness. Pure: no three.js, no DOM. The hash and the location seed are the same as
// @avioweave/surfaces (src/noise.js), so a railroad and the ground under it agree on what "this spot" is.

/** 32-bit integer hash of any number of integers (deterministic, platform independent). */
export function hash32(...v) {
  let h = 0x9e3779b9 ^ v.length;
  for (let i = 0; i < v.length; i++) {
    let k = Math.imul(v[i] | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * A stable seed for a place: hash of the world position quantized to `cell` meters plus a salt (the feature and the
 * caller's seed). Everything placed along the track takes its randomness from this, so a spot looks the same on every
 * visit whatever order chunks load in.
 */
export function seedFromLocation(x, z, cell = 1, salt = 0) {
  return hash32(Math.floor(x / cell), Math.floor(z / cell), Math.round(cell * 1000), salt | 0);
}

/** Hash to [0, 1). */
export const hash01 = (...v) => hash32(...v) / 4294967296;

/** Small fast seeded PRNG (returns a function giving [0, 1)). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed from a string (FNV-1a). */
export function strSeed(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Seed from anything a caller may pass (number, string, undefined). */
export function toSeed(v, fallback = 0) {
  if (typeof v === 'number' && Number.isFinite(v)) return v >>> 0;
  if (typeof v === 'string') return strSeed(v);
  return fallback >>> 0;
}

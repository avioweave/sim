// procedural.js - tileable surface maps drawn in plain JS (no canvas, no image files, nothing to license):
// small normal maps for molded plastic / paint / rubber, and color + roughness + normal sets for asphalt, concrete,
// brick, wood planks and woven fabric. Every maker is pure and seeded: same options, same bytes.
import { valueNoise, fbm, hash01, clamp, smoothstep } from '../core/random.js';
import { normalMapFromHeight, greyBytes, colorBytes } from '../core/heightmap.js';
import { cached, dataTexture } from '../core/texture.js';

// ------------------------------------------------------------------ small normal maps (cockpit part-kit.js)
/** Molded plastic pebble grain (cockpit grips, knobs, trim wheel): 128 px, 32 cells. */
export function grainNormalMap() {
  return cached('normal:grain', () => dataTexture(normalMapFromHeight(valueNoise(128, 32, 5), 128, 128, { strength: 10 }), 128, 128, { name: 'aw-grain-normal' }));
}
/** Fine noise (paint, rubber, cast metal): 64 px, 32 cells. */
export function fineNormalMap() {
  return cached('normal:fine', () => dataTexture(normalMapFromHeight(valueNoise(64, 32, 3), 64, 64, { strength: 4 }), 64, 64, { name: 'aw-fine-normal' }));
}
/** Brushed metal: long streaks along u. */
export function brushedNormalMap() {
  return cached('normal:brushed', () => {
    const N = 128, h = new Float32Array(N * N);
    const a = valueNoise(N, 128, 21, { cellsY: 1 }), b = valueNoise(N, 64, 22, { cellsY: 2 });
    for (let i = 0; i < N * N; i++) h[i] = 0.7 * a[i] + 0.3 * b[i];
    // streaks run along x: swap axes by sampling noise along y only
    const s = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) s[y * N + x] = h[x * N + y];
    return dataTexture(normalMapFromHeight(s, N, N, { strength: 3 }), N, N, { name: 'aw-brushed-normal' });
  });
}

// ------------------------------------------------------------------ surface sets
const set = (key, W, H, r, g, b, rough, height, strength) => cached(key, () => ({
  map: dataTexture(colorBytes(r, g, b, W, H), W, H, { srgb: true, name: `${key}-color` }),
  roughnessMap: dataTexture(greyBytes(rough, W, H), W, H, { name: `${key}-rough` }),
  normalMap: dataTexture(normalMapFromHeight(height, W, H, { strength }), W, H, { name: `${key}-normal` }),
}));

/** Asphalt: dark binder, light aggregate specks, a little tar sheen. ~1 m per tile. */
export function asphaltMaps({ size = 256, seed = 11 } = {}) {
  const N = size, n = N * N, r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), rough = new Float32Array(n), h = new Float32Array(n);
  const base = fbm(N, { cells: 8, octaves: 4, seed }), fine = valueNoise(N, 96, seed + 7);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, sp = hash01(x, y, seed), stone = sp > 0.86 ? (sp - 0.86) / 0.14 : 0;
    const v = 0.15 + 0.07 * base[i] + 0.05 * fine[i] + 0.22 * stone;
    r[i] = v; g[i] = v * 1.0; b[i] = v * 1.04;
    rough[i] = clamp(0.9 - 0.12 * stone - 0.05 * (1 - base[i]));
    h[i] = 0.6 * fine[i] + 0.8 * stone;
  }
  return set(`asphalt:${size}:${seed}`, N, N, r, g, b, rough, h, 2.2);
}

/** Concrete: pale grey with a soft mottle, pores and a faint trowel streak. ~2 m per tile. */
export function concreteMaps({ size = 256, seed = 23 } = {}) {
  const N = size, n = N * N, r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), rough = new Float32Array(n), h = new Float32Array(n);
  const mottle = fbm(N, { cells: 4, octaves: 5, seed }), grit = valueNoise(N, 128, seed + 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, pore = hash01(x, y, seed + 9) > 0.985 ? 1 : 0;
    const v = 0.56 + 0.1 * (mottle[i] - 0.5) + 0.03 * (grit[i] - 0.5) - 0.18 * pore;
    r[i] = v * 1.01; g[i] = v; b[i] = v * 0.97;
    rough[i] = clamp(0.84 + 0.08 * (grit[i] - 0.5) + 0.1 * pore);
    h[i] = 0.4 * grit[i] - 1.2 * pore + 0.3 * mottle[i];
  }
  return set(`concrete:${size}:${seed}`, N, N, r, g, b, rough, h, 1.4);
}

/**
 * Brick, running bond: one tile = 2 bricks wide x 6 courses (about 0.42 x 0.45 m with US modular bricks and 10 mm
 * joints). Each brick gets its own shade; the mortar is recessed and lighter.
 */
export function brickMaps({ size = 256, seed = 31, brick = [0.62, 0.27, 0.2], mortar = [0.72, 0.7, 0.66] } = {}) {
  const N = size, n = N * N, r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), rough = new Float32Array(n), h = new Float32Array(n);
  const grit = valueNoise(N, 64, seed + 1), blot = fbm(N, { cells: 8, octaves: 3, seed: seed + 2 });
  const courses = 6, across = 2, jv = 0.01 / 0.075, ju = 0.01 / 0.21;   // joint share of a course / a brick
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, cv = (y + 0.5) / N * courses, row = Math.floor(cv), fv = cv - row;
    const cu = (x + 0.5) / N * across + (row % 2) * 0.5, col = Math.floor(cu), fu = cu - col;
    const dj = Math.min(Math.min(fv, 1 - fv) / jv, Math.min(fu, 1 - fu) / ju);   // < 1 inside the joint
    const inBrick = smoothstep(0.7, 1.3, dj);
    const shade = 0.82 + 0.3 * (hash01(((col % across) + across) % across, row, seed) - 0.5) + 0.12 * (blot[i] - 0.5) + 0.06 * (grit[i] - 0.5);
    const m = 0.95 + 0.1 * (grit[i] - 0.5);
    r[i] = inBrick * brick[0] * shade + (1 - inBrick) * mortar[0] * m;
    g[i] = inBrick * brick[1] * shade + (1 - inBrick) * mortar[1] * m;
    b[i] = inBrick * brick[2] * shade + (1 - inBrick) * mortar[2] * m;
    rough[i] = clamp(0.78 + 0.12 * (1 - inBrick) + 0.06 * (grit[i] - 0.5));
    h[i] = inBrick * (1 + 0.15 * grit[i]) * 0.6;
  }
  return set(`brick:${size}:${seed}:${brick}:${mortar}`, N, N, r, g, b, rough, h, 3);
}

/** Wood planks: four boards per tile running along u, grain lines and knots-free rings, thin dark seams. */
export function woodMaps({ size = 256, seed = 41, tone = [0.55, 0.38, 0.22] } = {}) {
  const N = size, n = N * N, r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), rough = new Float32Array(n), h = new Float32Array(n);
  const warp = fbm(N, { cells: 2, octaves: 3, seed }), fine = valueNoise(N, 128, seed + 5, { cellsY: 8 });
  const boards = 4;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, bv = (y + 0.5) / N * boards, board = Math.floor(bv), fv = bv - board;
    const k = hash01(board, seed), ring = Math.sin((fv * 6 + warp[i] * 5 + k * 10 + (x / N) * 0.6) * Math.PI * 2);
    const grain = 0.5 + 0.5 * ring, seam = 1 - smoothstep(0, 0.035, Math.min(fv, 1 - fv));
    const shade = (0.78 + 0.22 * grain) * (0.88 + 0.24 * k) * (0.96 + 0.08 * fine[i]) * (1 - 0.55 * seam);
    r[i] = tone[0] * shade; g[i] = tone[1] * shade; b[i] = tone[2] * shade;
    rough[i] = clamp(0.62 + 0.1 * (1 - grain) + 0.2 * seam);
    h[i] = 0.25 * grain + 0.2 * fine[i] - 1.5 * seam;
  }
  return set(`wood:${size}:${seed}:${tone}`, N, N, r, g, b, rough, h, 2);
}

/** Woven fabric (basket weave, threads ~4 mm; hangar skein/textures.js nomexTile): normal + roughness only. */
export function weaveMaps({ size = 128, threads = 32 } = {}) {
  return cached(`weave:${size}:${threads}`, () => {
    const N = size, h = new Float32Array(N * N), rough = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const cx = (x + 0.5) / N * threads, cy = (y + 0.5) / N * threads, over = (Math.floor(cx) + Math.floor(cy)) % 2;
      const t = over ? Math.sin(Math.PI * (cx % 1)) : Math.sin(Math.PI * (cy % 1)), i = y * N + x;
      h[i] = t; rough[i] = 0.78 + 0.12 * (1 - t);
    }
    return {
      normalMap: dataTexture(normalMapFromHeight(h, N, N, { strength: 2.5 }), N, N, { name: 'aw-weave-normal' }),
      roughnessMap: dataTexture(greyBytes(rough, N, N), N, N, { name: 'aw-weave-rough' }),
    };
  });
}

/**
 * An instrument dial face (for the backlight demo and as a stand-in gauge): dark face, white tick ring with a long
 * tick every fifth, a white pointer. 256 px, sRGB.
 */
export function dialTexture() {
  return cached('dial', () => {
    const N = 256, d = new Uint8Array(N * N * 4), c = N / 2;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const dx = x + 0.5 - c, dy = c - (y + 0.5), r = Math.hypot(dx, dy) / c, a = Math.atan2(dx, dy);   // a = 0 up, clockwise
      let v = r < 0.98 ? 0.07 : r < 1 ? 0.35 : 0.12;
      const t = (((a / (Math.PI * 2)) * 50) % 1 + 1) % 1, k = Math.round((((a / (Math.PI * 2)) * 50) + 50) % 50);
      const long = k % 5 === 0, tickW = long ? 0.11 : 0.07;
      if (r > (long ? 0.72 : 0.8) && r < 0.92 && Math.min(t, 1 - t) < tickW) v = 0.92;
      const pa = 0.7, px = Math.sin(pa), py = Math.cos(pa), along = dx / c * px + dy / c * py, across = Math.abs(dx / c * py - dy / c * px);
      if (along > -0.12 && along < 0.75 && across < 0.025 * (1 - along * 0.6)) v = 0.97;
      if (r < 0.07) v = 0.25;
      const i = (y * N + x) * 4, g = Math.round(v * 255); d[i] = g; d[i + 1] = g; d[i + 2] = Math.min(255, g + 6); d[i + 3] = 255;
    }
    return dataTexture(d, N, N, { repeat: false, srgb: true, name: 'aw-dial' });
  });
}

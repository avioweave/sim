// heightmap.js - turn a height field into a tangent-space normal map and grey maps into RGBA bytes, in plain JS.
// Three repos carried their own copy of this (cockpit part-kit.js normalMapFrom, hangar skein/textures.js
// normalsFromHeight, hangar surface-detail.js packField); this one covers all three: wrap or clamp at the edges,
// strength per pixel or in meters (metersX / metersY = how many meters the tile spans), 8-bit or float output.
import { clamp } from './random.js';

/**
 * Height field (W x H, row-major, any units) -> RGBA tangent-space normal bytes (x right along u, y along v, OpenGL
 * convention: three.js' default). Options:
 *   strength  slope multiplier (with no meters given: per-pixel differences, as cockpit / hangar did)
 *   metersX, metersY   tile size in meters: heights are then meters and slopes are real (skein's convention)
 *   wrap      tileable edges (default true)
 *   float     Float32Array 0..1 output (smooth slopes would band in 8 bits)
 */
export function normalMapFromHeight(height, W, H, { strength = 1, metersX = 0, metersY = 0, wrap = true, float = false } = {}) {
  const out = float ? new Float32Array(W * H * 4) : new Uint8Array(W * H * 4);
  const q = float ? (v) => v : (v) => Math.round(v * 255);
  const at = wrap
    ? (x, y) => height[((y + H) % H) * W + ((x + W) % W)]
    : (x, y) => height[clamp(y, 0, H - 1) * W + clamp(x, 0, W - 1)];
  const sx = metersX ? W / (2 * metersX) : 0.5, sy = metersY ? H / (2 * metersY) : 0.5;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * sx, dy = (at(x, y + 1) - at(x, y - 1)) * sy;
    const nx = -dx * strength, ny = -dy * strength, l = Math.hypot(nx, ny, 1), i = (y * W + x) * 4;
    out[i] = q(nx / l * 0.5 + 0.5); out[i + 1] = q(ny / l * 0.5 + 0.5); out[i + 2] = q(1 / l * 0.5 + 0.5); out[i + 3] = q(1);
  }
  return out;
}

/** A grey field 0..1 -> RGBA bytes (roughness, AO, masks). */
export function greyBytes(values, W, H) {
  const o = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { const g = Math.round(clamp(values[i]) * 255); o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = g; o[i * 4 + 3] = 255; }
  return o;
}

/** Three 0..1 fields (r, g, b) -> sRGB color bytes. */
export function colorBytes(r, g, b, W, H) {
  const o = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { o[i * 4] = Math.round(clamp(r[i]) * 255); o[i * 4 + 1] = Math.round(clamp(g[i]) * 255); o[i * 4 + 2] = Math.round(clamp(b[i]) * 255); o[i * 4 + 3] = 255; }
  return o;
}

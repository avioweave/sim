// glow.js - soft round sprites drawn in plain JS: light glows, pinpoints, floor light pools, contact shadows, snow
// flakes and a four-point glint. At least fifteen files across the sim, hangar, trees and the device demos drew one of
// these with a canvas radial gradient; the stop lists below are theirs, named.
import { cached, dataTexture } from '../core/texture.js';
import { clamp } from '../core/random.js';

/** Alpha stops [r 0..1 from the center, alpha] per glow kind, and where each came from. */
export const GLOW_STOPS = Object.freeze({
  soft: [[0, 1], [0.2, 0.8], [0.5, 0.22], [1, 0]],                    // hangar needle/textures.js glowTexture (every nav / strobe light)
  lamp: [[0, 1], [0.25, 0.55], [1, 0]],                               // sim objects.js glowTexture (street lamps, signals)
  pinpoint: [[0, 1], [0.08, 0.7], [0.2, 0.22], [0.4, 0.04], [1, 0]],  // sim gas.js (far canopy lights read as points)
  halo: [[0, 1], [0.12, 0.95], [0.3, 0.35], [1, 0]],                   // trees lights.js (holiday bulbs)
  pool: [[0, 1], [0.45, 0.55], [1, 0]],                                // yoke / throttle-quadrant / switch-panel demos (landing light pools)
  flake: [[0, 1], [0.5, 0.6], [1, 0]],                                 // sim weather.js (snow flakes)
  shadow: [[0, 0.55], [0.55, 0.28], [1, 0]],                           // hotas / rudder-pedals / cockpit demos (soft contact shadow, black)
});

const sampleStops = (stops, r) => {
  if (r <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (r <= stops[i][0]) { const [r0, a0] = stops[i - 1], [r1, a1] = stops[i]; return a0 + (a1 - a0) * (r - r0) / (r1 - r0); }
  }
  return stops[stops.length - 1][1];
};

/** RGBA bytes of a radial glow: color (0..255 rgb) everywhere, alpha from the stops. Pure (node-testable). */
export function glowBytes(stops, size = 64, rgb = [255, 255, 255]) {
  const d = new Uint8Array(size * size * 4), c = size / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x + 0.5 - c, y + 0.5 - c) / c, i = (y * size + x) * 4;
    d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = Math.round(clamp(sampleStops(stops, r)) * 255);
  }
  return d;
}

/**
 * A shared glow texture: glowTexture('soft' | 'lamp' | 'pinpoint' | 'halo' | 'pool' | 'flake' | 'shadow', size).
 * White (black for 'shadow') with the falloff in alpha, like the canvas versions it replaces (use .a in custom shaders).
 */
export function glowTexture(kind = 'soft', size = 64) {
  const stops = GLOW_STOPS[kind];
  if (!stops) throw new Error(`glowTexture: unknown kind ${kind}`);
  return cached(`glow:${kind}:${size}`, () => dataTexture(glowBytes(stops, size, kind === 'shadow' ? [0, 0, 0] : [255, 255, 255]), size, size, { repeat: false, srgb: true, name: `aw-glow-${kind}` }));
}

/** A light cone's fade along its length (hangar needle/textures.js beamTexture): 4 x 128, bright at v = 0. */
export function beamTexture() {
  return cached('glow:beam', () => {
    const W = 4, H = 128, d = new Uint8Array(W * H * 4), stops = [[0, 0.9], [0.35, 0.3], [1, 0]];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(sampleStops(stops, (y + 0.5) / H) * 255); }
    return dataTexture(d, W, H, { repeat: false, srgb: true, mipmaps: false, name: 'aw-beam' });
  });
}

/** A four-point star with faint diagonals (sim models/gold-toilet.js glintTexture): sparkles on metal, water, snow. */
export function glintBytes(size = 64, rgb = [255, 236, 180]) {
  const d = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (i + 0.5) / size * 2 - 1, y = (j + 0.5) / size * 2 - 1, r = Math.hypot(x, y);
    const core = Math.exp(-r * r * 40);
    const rays = Math.exp(-Math.abs(x) * 26) * Math.max(0, 1 - Math.abs(y)) + Math.exp(-Math.abs(y) * 26) * Math.max(0, 1 - Math.abs(x));
    const diag = 0.35 * (Math.exp(-Math.abs(x - y) * 30) + Math.exp(-Math.abs(x + y) * 30)) * Math.max(0, 1 - r * 1.3);
    const a = Math.min(1, core + rays * 0.8 * Math.max(0, 1 - r) + diag);
    const o = (j * size + i) * 4; d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = Math.round(a * 255);
  }
  return d;
}
export function glintTexture(size = 64) {
  return cached(`glint:${size}`, () => dataTexture(glintBytes(size), size, size, { repeat: false, srgb: true, mipmaps: false, name: 'aw-glint' }));
}

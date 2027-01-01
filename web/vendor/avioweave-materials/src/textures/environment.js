// environment.js - small reflection environments drawn in code (no HDRI files, nothing to license). Bare metal needs
// something to reflect or it renders near black; two family repos drew their own:
//   studioEnvironment  hangar common/surface-detail.js environmentTexture: a dim hangar room with two soft boxes
//   skyEnvironment     sim models/gold-toilet.js goldEnvMap: sky, bright horizon, ground (outdoor props)
// Both are equirectangular DataTextures (mapping = EquirectangularReflectionMapping); three.js prefilters them
// (PMREM) the first time a MeshStandardMaterial uses one.
import * as THREE from 'three';
import { cached } from '../core/texture.js';
import { clamp } from '../core/random.js';

/** Pure bytes of the studio (256 x 128 RGBA, sRGB). */
export function studioBytes(W = 256, H = 128) {
  const d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI, lon = ((x + 0.5) / W) * Math.PI * 2;
    let c = lat > 0 ? 0.2 + 0.1 * Math.sin(lat) : 0.1 + 0.03 * Math.cos(lat);
    c += 0.06 * Math.exp(-(((lat - 0.02) / 0.07) ** 2));
    for (const [lo, la, s, k] of [[0.9, 0.75, 0.22, 1.5], [3.9, 0.55, 0.3, 0.9]]) {
      const dl = Math.atan2(Math.sin(lon - lo), Math.cos(lon - lo)), dd = Math.hypot(dl * Math.cos(la), lat - la);
      c += k * Math.exp(-((dd / s) ** 4));
    }
    const i = (y * W + x) * 4, v = Math.round(clamp(c / 1.6) * 255);
    d[i] = v; d[i + 1] = Math.round(v * 0.99); d[i + 2] = Math.min(255, Math.round(v * 1.03)); d[i + 3] = 255;
  }
  return d;
}

/** Pure bytes of a sky / horizon / ground gradient (W x H RGBA, sRGB). Colors are [r, g, b] 0..255. */
export function skyBytes({ W = 64, H = 32, sky = [150, 185, 225], horizon = [235, 238, 240], ground = [95, 90, 70] } = {}) {
  const d = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const v = 1 - j / (H - 1);   // 1 = up
    const c = v > 0.5 ? horizon.map((h, k) => h + (sky[k] - h) * Math.pow(Math.max(0, (v - 0.5) * 2), 0.7))
      : ground.map((g, k) => g + (horizon[k] - g) * Math.pow(Math.max(0, v * 2), 3));
    const o = (j * W + i) * 4; d[o] = Math.round(c[0]); d[o + 1] = Math.round(c[1]); d[o + 2] = Math.round(c[2]); d[o + 3] = 255;
  }
  return d;
}

const equirect = (data, W, H, name) => {
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  Object.assign(t, { colorSpace: THREE.SRGBColorSpace, mapping: THREE.EquirectangularReflectionMapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, flipY: true, name });
  t.needsUpdate = true;
  return t;
};

/** The hangar studio (shared texture). Use envMapIntensity ~0.5 on paint, 3-4.5 on bare metal (hangar's values). */
export function studioEnvironment() { return cached('env:studio', () => equirect(studioBytes(), 256, 128, 'aw-env-studio')); }

/** An outdoor sky / horizon / ground environment (shared per color set). */
export function skyEnvironment(opts = {}) {
  const key = `env:sky:${JSON.stringify(opts)}`;
  return cached(key, () => { const W = opts.W || 64, H = opts.H || 32; return equirect(skyBytes({ ...opts, W, H }), W, H, 'aw-env-sky'); });
}

/** Look up an environment by name: 'studio' | 'sky' | null. */
export function environmentByName(name) {
  if (!name) return null;
  if (name === 'studio') return studioEnvironment();
  if (name === 'sky') return skyEnvironment();
  throw new Error(`unknown environment ${name}`);
}

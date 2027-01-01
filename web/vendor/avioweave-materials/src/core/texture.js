// texture.js - wrap raw bytes in three.js DataTextures with sensible defaults, and a small cache so presets that share
// a procedural map (every chrome part, every grain-normal plastic) share one GPU texture.
import * as THREE from 'three';

/**
 * RGBA bytes (or Float32Array) -> DataTexture. repeat: RepeatWrapping (tiles) or clamp; srgb: color data (map,
 * emissiveMap) vs. linear data (normal, roughness); mipmaps on by default.
 */
export function dataTexture(data, W, H, { repeat = true, srgb = false, mipmaps = true, anisotropy = 4, flipY = false, name = '' } = {}) {
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, data instanceof Float32Array ? THREE.FloatType : THREE.UnsignedByteType);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = mipmaps;
  t.anisotropy = anisotropy;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.flipY = flipY;
  t.name = name;
  t.needsUpdate = true;
  return t;
}

const CACHE = new Map();
/** Build once per key: cached(key, () => texture). */
export function cached(key, make) {
  if (!CACHE.has(key)) CACHE.set(key, make());
  return CACHE.get(key);
}
/** Dispose every shared procedural texture (call when tearing down the whole scene). */
export function disposeSharedTextures() {
  for (const v of CACHE.values()) {
    if (v?.isTexture) v.dispose();
    else if (v && typeof v === 'object') for (const t of Object.values(v)) if (t?.isTexture) t.dispose();
  }
  CACHE.clear();
}
/** Number of cached shared textures (tests). */
export const sharedTextureCount = () => CACHE.size;

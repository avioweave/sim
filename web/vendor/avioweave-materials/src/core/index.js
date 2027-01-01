// Core: GLSL chunks, the material patcher, generic patches, seeded noise, height -> normal maps, DataTexture helpers.
export { HASH_GLSL, NOISE_GLSL, COLOR_GLSL, STOCHASTIC_GLSL, TRIPLANAR_GLSL, HEIGHT_BLEND_GLSL, DITHER_GLSL, FOG_GLSL, CHUNKS, glsl } from './glsl/chunks.js';
export { patchMaterial, patchesOf, previewPatch } from './patch.js';
export { heightFog, ditherFade, stochasticTiling } from './patches.js';
export { hash32, hash01, mulberry32, valueNoise, fbm, clamp, smoothstep, lerp } from './random.js';
export { normalMapFromHeight, greyBytes, colorBytes } from './heightmap.js';
export { dataTexture, cached, disposeSharedTextures, sharedTextureCount } from './texture.js';

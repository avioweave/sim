// catalog.js - every preset by id, and createMaterial(id, overrides) to build one. The presets are the JSON files in
// presets/ (collected into presets.js); FACTORIES turn a preset's params into a three.js material.
import * as THREE from 'three';
import { PRESETS } from './presets.js';
import { createSurface } from './surfaces/index.js';
import { lampMaterial, glowSpriteMaterial, glowPointsMaterial, lightPoolMaterial, instrumentFaceMaterial, nightWindows, holidayLightsMaterial } from './emissive/index.js';
import { waterMaterial, glintMaterial, snowCover, outlineMaterial, rimGlowMaterial } from './effects/index.js';
import { ditherFade, heightFog } from './core/patches.js';

export { PRESETS };
export const GROUPS = Object.freeze(['core', 'surfaces', 'emissive', 'effects']);

const strip = (p, ...keys) => { const o = { ...p }; for (const k of keys) delete o[k]; return o; };
const withBase = (p, patch) => { const m = createSurface(p.base || {}); m.userData.patch = patch(m, strip(p, 'base')); return m; };

/** factory name -> (params) => material */
export const FACTORIES = Object.freeze({
  surface: (p) => createSurface(p),
  lamp: (p) => lampMaterial(p),
  'glow-sprite': (p) => glowSpriteMaterial(strip(p, 'size')),
  'glow-points': (p) => glowPointsMaterial(p),
  'light-pool': (p) => lightPoolMaterial(p),
  'instrument-face': (p) => instrumentFaceMaterial(p),
  'night-windows': (p) => withBase(p, nightWindows),
  'holiday-lights': (p) => holidayLightsMaterial(strip(p, 'mode')),
  water: (p) => waterMaterial(p),
  glint: (p) => glintMaterial(strip(p, 'size')),
  'snow-cover': (p) => withBase(p, snowCover),
  outline: (p) => outlineMaterial(p),
  'rim-glow': (p) => rimGlowMaterial(p),
  'dither-fade': (p) => withBase(p, ditherFade),
  'height-fog': (p) => withBase(p, heightFog),
});

const BY_ID = new Map(PRESETS.map((p) => [p.id, p]));
/** A preset by id (frozen data: name, group, factory, params, tags, description, sources, demo). */
export function getPreset(id) { return BY_ID.get(id) || null; }
/** Presets of one group, in catalog order. */
export function presetsInGroup(group) { return PRESETS.filter((p) => p.group === group); }

/**
 * Build a material from a preset id (or a preset object), with params overridden:
 * createMaterial('chrome'), createMaterial('paint-gloss', { color: '#c8202a' }).
 * The material's userData carries { preset: id } (and the patch uniforms, for patched presets).
 */
export function createMaterial(idOrPreset, overrides = {}) {
  const preset = typeof idOrPreset === 'string' ? getPreset(idOrPreset) : idOrPreset;
  if (!preset) throw new Error(`@avioweave/materials: unknown preset ${idOrPreset}`);
  const make = FACTORIES[preset.factory];
  if (!make) throw new Error(`@avioweave/materials: preset ${preset.id} has unknown factory ${preset.factory}`);
  const params = mergeParams(preset.params, overrides);
  const m = make(params);
  m.name = m.name || preset.id;
  m.userData.preset = preset.id;
  return m;
}

function mergeParams(a, b) {
  const out = structuredClone(a);
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof THREE.Texture) && !v.isColor && out[k] && typeof out[k] === 'object' ? mergeParams(out[k], v) : v;
  }
  return out;
}

// @avioweave/materials - shared three.js materials and shader chunks for the AvioWeave family.
// Import from here, or from a group entry ('@avioweave/materials/core', '/surfaces', '/emissive', '/effects',
// '/textures', '/lighting') to pull in less.
export const VERSION = '0.1.1';
export * from './core/index.js';
export * from './textures/index.js';
export { createSurface } from './surfaces/index.js';
export * from './emissive/index.js';
export * from './effects/index.js';
export { LIGHTING_PRESETS, createLighting, applyLighting } from './lighting.js';
export { PRESETS, GROUPS, FACTORIES, getPreset, presetsInGroup, createMaterial } from './catalog.js';

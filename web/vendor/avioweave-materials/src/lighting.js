// lighting.js - three lighting presets shared by the catalog demo and handy for any family scene: day, sunset and
// night. Values follow AvioWeave Sim (main.js setTimeOfDay / setNightSky) and AvioWeave Trees (ACES 1.05, hemi
// 0xd6e6ff / 0x6d6450 at 1.35, sun 2.1).
import * as THREE from 'three';

export const LIGHTING_PRESETS = Object.freeze({
  day: { background: 0x9fbfdc, hemiSky: 0xd6e6ff, hemiGround: 0x6d6450, hemi: 1.35, sun: 0xfff4e0, sunIntensity: 2.1, sunDir: [-0.5, 0.8, 0.45], exposure: 1.05, envIntensity: 1, night: 0 },
  sunset: { background: 0xe8a878, hemiSky: 0x8fa3cf, hemiGround: 0x5a4636, hemi: 0.85, sun: 0xffb070, sunIntensity: 1.6, sunDir: [0.85, 0.2, 0.45], exposure: 1.05, envIntensity: 0.7, night: 0.35 },
  night: { background: 0x0b1424, hemiSky: 0x2b3c66, hemiGround: 0x101318, hemi: 0.35, sun: 0x9fb4e0, sunIntensity: 0.25, sunDir: [0.4, 0.6, -0.5], exposure: 1.05, envIntensity: 0.25, night: 1 },
});

/** Lights for a preset: { group, hemi, sun, preset }. Add group to the scene; call applyLighting to switch. */
export function createLighting(name = 'day') {
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  const group = new THREE.Group(); group.name = 'aw-lighting';
  group.add(hemi, sun, sun.target);
  const L = { group, hemi, sun, preset: null };
  applyLighting(L, name);
  return L;
}

/** Switch lights (and optionally the renderer's tone mapping and the scene background) to a preset. */
export function applyLighting(L, name, { renderer = null, scene = null } = {}) {
  const p = LIGHTING_PRESETS[name];
  if (!p) throw new Error(`unknown lighting preset ${name}`);
  L.hemi.color.setHex(p.hemiSky); L.hemi.groundColor.setHex(p.hemiGround); L.hemi.intensity = p.hemi;
  L.sun.color.setHex(p.sun); L.sun.intensity = p.sunIntensity; L.sun.position.set(...p.sunDir).multiplyScalar(10);
  L.preset = name;
  if (renderer) { renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = p.exposure; }
  if (scene) scene.background = new THREE.Color(p.background);
  return p;
}

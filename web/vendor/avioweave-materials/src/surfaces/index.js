// surfaces - PBR surface materials from JSON-friendly params (the preset files in presets/surfaces/ use the same
// shape). createSurface({ color: '#d8dbe0', roughness: 0.14, metalness: 1, envMap: 'studio', envMapIntensity: 4.5 }).
//
// Param keys (all optional) beyond the three.js material properties of the same name:
//   physical     true = MeshPhysicalMaterial (clearcoat, sheen, ...); implied by any physical-only key
//   envMap       'studio' | 'sky' (code-drawn environments) or a THREE.Texture
//   normalMap    'grain' | 'fine' | 'brushed' | 'weave' or a texture; normalScale a number or [x, y]
//   maps         'asphalt' | 'concrete' | 'brick' | 'wood' | 'weave': a procedural set (map / roughnessMap / normalMap);
//                mapOptions are passed to the maker (e.g. { tone: [0.5, 0.35, 0.2] } for wood)
//   repeat       [u, v] repeats for every map (textures are shared, so the material gets its own clones)
//   stochastic   sharpness: no-repeat (stochastic) tiling for map + roughnessMap
//   side         'front' | 'back' | 'double'
import * as THREE from 'three';
import { environmentByName } from '../textures/environment.js';
import { grainNormalMap, fineNormalMap, brushedNormalMap, asphaltMaps, concreteMaps, brickMaps, woodMaps, weaveMaps } from '../textures/procedural.js';
import { stochasticTiling } from '../core/patches.js';

const PHYSICAL_KEYS = ['clearcoat', 'clearcoatRoughness', 'sheen', 'sheenRoughness', 'sheenColor', 'transmission', 'ior', 'iridescence', 'specularIntensity', 'thickness', 'attenuationColor', 'attenuationDistance'];
const COLOR_KEYS = ['color', 'emissive', 'sheenColor', 'attenuationColor', 'specularColor'];
const SIDES = { front: THREE.FrontSide, back: THREE.BackSide, double: THREE.DoubleSide };
const NORMALS = { grain: grainNormalMap, fine: fineNormalMap, brushed: brushedNormalMap, weave: () => weaveMaps().normalMap };
const SETS = { asphalt: asphaltMaps, concrete: concreteMaps, brick: brickMaps, wood: woodMaps, weave: weaveMaps };
const MAP_SLOTS = ['map', 'roughnessMap', 'normalMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap'];

/** Build a MeshStandardMaterial (or MeshPhysicalMaterial) from surface params. Returns a new material each call. */
export function createSurface(params = {}) {
  const p = { ...params };
  const physical = p.physical || PHYSICAL_KEYS.some((k) => p[k] != null);
  const m = physical ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
  const { repeat, stochastic, maps, mapOptions, envMap, normalMap, normalScale, side, name } = p;
  for (const k of ['physical', 'repeat', 'stochastic', 'maps', 'mapOptions', 'envMap', 'normalMap', 'normalScale', 'side', 'name']) delete p[k];
  for (const [k, v] of Object.entries(p)) {
    if (v == null) continue;
    if (COLOR_KEYS.includes(k)) m[k].set(v);
    else if (k in m) m[k] = v;
  }
  if (maps) {
    const make = SETS[maps]; if (!make) throw new Error(`createSurface: unknown map set ${maps}`);
    const s = make(mapOptions || {});
    for (const slot of MAP_SLOTS) if (s[slot]) m[slot] = s[slot];
  }
  if (normalMap) m.normalMap = typeof normalMap === 'string' ? (NORMALS[normalMap] || bad('normal map', normalMap))() : normalMap;
  if (normalScale != null) m.normalScale.set(...(Array.isArray(normalScale) ? normalScale : [normalScale, normalScale]));
  if (envMap) m.envMap = typeof envMap === 'string' ? environmentByName(envMap) : envMap;
  if (side) m.side = SIDES[side] ?? side;
  if (name) m.name = name;
  if (repeat) {
    for (const slot of MAP_SLOTS) {
      if (!m[slot] || m[slot].wrapS !== THREE.RepeatWrapping) continue;
      const t = m[slot].clone(); t.repeat.set(repeat[0], repeat[1] ?? repeat[0]); t.needsUpdate = true; m[slot] = t;
    }
  }
  if (stochastic) m.userData.stochastic = stochasticTiling(m, { sharpness: stochastic });
  m.needsUpdate = true;
  return m;
}

function bad(what, v) { throw new Error(`createSurface: unknown ${what} ${v}`); }

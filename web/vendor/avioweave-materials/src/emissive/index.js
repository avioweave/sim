// emissive - things that glow: lamp lenses, glow sprites and point clouds, floor light pools, instrument backlight,
// lit windows at night and holiday light strings. Unlit glows are toneMapped: false (they stay saturated under ACES,
// as every family repo already does) and fog: false where distant lights must stay visible.
import * as THREE from 'three';
import { glowTexture } from '../textures/glow.js';
import { patchMaterial } from '../core/patch.js';
import { glsl, HASH_GLSL } from '../core/glsl/chunks.js';
import { createSurface } from '../surfaces/index.js';
import { dialTexture } from '../textures/procedural.js';

/** Named light colors used across the family (sim, hangar, rudder-pedals, parade floats, Santa). */
export const LIGHT_COLORS = Object.freeze({
  red: 0xff2a1a,        // signal / brake / beacon red: sim objects.js, rudder-pedals demo, parade-floats, santa
  redOff: 0x3a0d0a,     // the same lens unlit (sim objects.js)
  warm: 0xffd890,       // incandescent lamp: sim santa.js, santa-v2.js
  sodium: 0xffb868,     // window / lantern glow: sim burns-night.js
  window: 0xffc76b,     // lit window (sim features.js 1.0, 0.78, 0.42)
  navRed: 0xff2020, navGreen: 0x20ff40, strobe: 0xffffff,   // aircraft position lights: sim plane-v2.js, hangar
  landing: 0xfff4d8, taxi: 0xffe8c0,                         // yoke / throttle / switch-panel demos
  cool: 0xd8ecff,       // LED canopy light (sim gas.js)
});
const color = (c) => (typeof c === 'string' && c in LIGHT_COLORS ? LIGHT_COLORS[c] : c);

/** A lit lamp lens: unlit, full brightness, not tone mapped. intensity > 1 pushes it into bloom. */
export function lampMaterial({ color: c = 'warm', intensity = 1, side = THREE.FrontSide } = {}) {
  const m = new THREE.MeshBasicMaterial({ color: color(c), toneMapped: false, side });
  m.color.multiplyScalar(intensity);
  return m;
}

/** An additive glow sprite material (a Sprite's halo round a light). kind: a glowTexture kind. */
export function glowSpriteMaterial({ color: c = 'warm', kind = 'soft', opacity = 1, fog = false, depthTest = true } = {}) {
  return new THREE.SpriteMaterial({ map: glowTexture(kind), color: color(c), transparent: true, opacity, depthWrite: false, depthTest, blending: THREE.AdditiveBlending, toneMapped: false, fog });
}

/** A ready Sprite with glowSpriteMaterial, scaled to `size` meters (hangar glowSprite). */
export function glowSprite({ size = 1, ...opts } = {}) {
  const s = new THREE.Sprite(glowSpriteMaterial(opts));
  s.scale.set(size, size, 1); s.renderOrder = 5;
  return s;
}

/**
 * Additive glow points for many lights in one draw (street lamps, runway edge lights, parade bulbs):
 * size in meters (sizeAttenuation) or pixels; vertexColors true = per-point color attribute.
 */
export function glowPointsMaterial({ color: c = 0xffffff, size = 2, kind = 'lamp', vertexColors = false, sizeAttenuation = true, opacity = 1, fog = false } = {}) {
  return new THREE.PointsMaterial({ map: glowTexture(kind), color: color(c), size, vertexColors, sizeAttenuation, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog });
}

/**
 * A soft pool of light on the floor under a lamp (landing / taxi / nav light pools in the device demos, gas station
 * canopies, campfire): an additive plane, pulled forward with polygonOffset so it never z-fights the floor.
 */
export function lightPoolMaterial({ color: c = 'landing', opacity = 0.5, kind = 'pool' } = {}) {
  return new THREE.MeshBasicMaterial({ map: glowTexture(kind), color: color(c), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
}

/**
 * Instrument backlight on any lit material with a dial / panel map: bright markings glow in the backlight color, the
 * dark face stays dark (markings are light paint over a lamp, as on real panels). Returns { awBacklight,
 * awBacklightColor }: set awBacklight.value 0 (off) .. 1 (full) from the panel-lights dimmer.
 */
export function instrumentBacklight(material, { color: c = 0xffe2a8, intensity = 1, threshold = 0.35, uniforms = null } = {}) {
  const U = uniforms || { awBacklight: { value: intensity }, awBacklightColor: { value: new THREE.Color(c) }, awBacklightThreshold: { value: threshold } };
  patchMaterial(material, {
    key: 'instrument-backlight',
    uniforms: U,
    fragmentPars: 'uniform float awBacklight, awBacklightThreshold;\nuniform vec3 awBacklightColor;',
    fragment: {
      emissivemap_fragment: `{
  float awMark = smoothstep(awBacklightThreshold, min(awBacklightThreshold + 0.25, 1.0), dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
  totalEmissiveRadiance += awBacklightColor * awMark * awBacklight;
}`,
    },
  });
  return U;
}

/** A gauge face material with the backlight patch (the catalog tile; bring your own map in real panels). */
export function instrumentFaceMaterial({ map = dialTexture(), roughness = 0.55, metalness = 0, ...opts } = {}) {
  const m = createSurface({ roughness, metalness });
  m.map = map;
  m.userData.backlight = instrumentBacklight(m, opts);
  return m;
}

/**
 * Lit windows at night on any lit material, drawn per pixel in world space (sim features.js BuildingLayer): floors
 * every `floor` m, windows every `bay` m along the wall, a share `lit` of them on (hashed per window, stable), warm
 * color with a little variation. Walls only (faces within 60 degrees of vertical). Returns { awNight, ... }:
 * awNight 0 (day) .. 1 (night).
 */
export function nightWindows(material, { night = 1, lit = 0.4, floor = 3.2, bay = 3, color: c = 'window', uniforms = null } = {}) {
  const U = uniforms || {
    awNight: { value: night }, awWinLit: { value: lit }, awWinCell: { value: new THREE.Vector2(bay, floor) }, awWinColor: { value: new THREE.Color(color(c)) },
  };
  patchMaterial(material, {
    key: 'night-windows',
    uniforms: U,
    vertexPars: 'varying vec3 vAwWinPos; varying vec3 vAwWinNrm;',
    vertex: {
      begin_vertex: `{
  vec4 awWp = vec4(transformed, 1.0);
  vec3 awWn = objectNormal;
#ifdef USE_INSTANCING
  awWp = instanceMatrix * awWp; awWn = mat3(instanceMatrix) * awWn;
#endif
  vAwWinPos = (modelMatrix * awWp).xyz; vAwWinNrm = normalize(mat3(modelMatrix) * awWn);
}`,
    },
    fragmentPars: `varying vec3 vAwWinPos; varying vec3 vAwWinNrm;\nuniform float awNight, awWinLit;\nuniform vec2 awWinCell;\nuniform vec3 awWinColor;\n${glsl(HASH_GLSL)}`,
    fragment: {
      emissivemap_fragment: `if (awNight > 0.0 && abs(vAwWinNrm.y) < 0.5) {
  float awU = abs(vAwWinNrm.x) > abs(vAwWinNrm.z) ? vAwWinPos.z : vAwWinPos.x;
  vec2 awG = vec2(awU, vAwWinPos.y) / awWinCell;
  vec2 awCell = floor(awG), awF = fract(awG);
  float awIn = step(0.28, awF.x) * step(awF.x, 0.72) * step(0.38, awF.y) * step(awF.y, 0.78);
  float awOn = step(1.0 - awWinLit, awHash12(awCell + floor(vAwWinPos.xz / 40.0) * 7.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.25, awIn * awNight);
  totalEmissiveRadiance += awWinColor * (0.75 + 0.25 * awHash12(awCell * 1.7)) * awIn * awOn * awNight;
}`,
    },
  });
  return U;
}

/**
 * Holiday light strings as one additive point cloud (AvioWeave Trees lights.js): per-point `color`, `aPhase` (0..1)
 * and `aMode` (0 steady, 1 twinkle, 2 chase) attributes; uniforms uTime (s), uOn (0..1), uNight (0 day .. 1 night),
 * uScale (point size in px at 1 m). Use holidayLightsGeometry() to build the attributes.
 */
export function holidayLightsMaterial({ scale = 600, night = 1 } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uOn: { value: 1 }, uScale: { value: scale }, uMap: { value: glowTexture('halo') }, uNight: { value: night } },
    vertexShader: /* glsl */ `attribute vec3 color; attribute float aPhase; attribute float aMode;
uniform float uTime, uScale, uOn;
varying vec3 vCol; varying float vB;
#include <common>
#include <logdepthbuf_pars_vertex>
${HASH_GLSL}
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float b = 1.0;
  if (aMode > 0.5 && aMode < 1.5) { float k = floor(uTime * 2.5 + aPhase * 13.0); b = 0.25 + 0.75 * step(0.45, awHash11(k * 1.618 + aPhase * 78.233)); }
  else if (aMode > 1.5) b = 0.2 + 0.8 * step(fract(aPhase * 6.0 - uTime * 0.9), 0.34);
  vB = b * uOn; vCol = color;
  gl_PointSize = clamp(uScale * 1.1 / max(1.0, -mv.z), 3.0, 26.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `uniform sampler2D uMap; uniform float uNight;
varying vec3 vCol; varying float vB;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float a = texture2D(uMap, gl_PointCoord).a;
  vec3 c = vCol * (1.0 + 3.5 * a * a) * vB * mix(0.35, 2.2, uNight);
  gl_FragColor = vec4(c * a, a * vB);
}`,
  });
}

/** Geometry for holidayLightsMaterial: positions [x,y,z,...], colors [r,g,b,...] 0..1, phases, modes (per point). */
export function holidayLightsGeometry({ positions, colors, phases, modes }) {
  const n = positions.length / 3, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors || new Array(n * 3).fill(1), 3));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases || Array.from({ length: n }, (_, i) => (i * 0.618034) % 1), 1));
  g.setAttribute('aMode', new THREE.Float32BufferAttribute(modes || new Array(n).fill(0), 1));
  g.computeBoundingSphere();
  return g;
}

/** A spiral string of bulbs round a cone (a yard conifer), for demos: height h, base radius r, n bulbs. */
export function holidaySpiral({ h = 2, r = 0.8, n = 120, turns = 6, palette = [[1, 0.15, 0.1], [0.1, 0.9, 0.2], [0.2, 0.4, 1], [1, 0.8, 0.2]], mode = 1 } = {}) {
  const positions = [], colors = [], phases = [], modes = [];
  for (let i = 0; i < n; i++) {
    const f = i / n, y = h * 0.05 + h * 0.9 * f, rr = r * (1 - f) + 0.05, a = f * turns * Math.PI * 2;
    positions.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
    colors.push(...palette[i % palette.length]); phases.push(mode === 2 ? f * turns / 2 : (i * 0.618034) % 1); modes.push(mode);
  }
  return holidayLightsGeometry({ positions, colors, phases, modes });
}

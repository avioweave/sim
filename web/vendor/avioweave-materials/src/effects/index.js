// effects - water, glints, snow cover, outlines and rim glow.
import * as THREE from 'three';
import { patchMaterial } from '../core/patch.js';
import { glsl, NOISE_GLSL } from '../core/glsl/chunks.js';
import { createSurface } from '../surfaces/index.js';
import { glintTexture } from '../textures/glow.js';
import { mulberry32 } from '../core/random.js';

/**
 * Water for rivers, ponds and lakes: a calm, glossy, dark blue-green surface (the sim's river / pond / steamboat
 * water and the cockpit demo's lakes all landed near 0x2f5f74 .. 0x31607a), with moving ripples drawn as a normal
 * perturbation from two drifting noise fields. Made for horizontal surfaces (y up). Returns a MeshStandardMaterial;
 * material.userData.water = { awTime, awRipple, awRippleScale, awFlow }: advance awTime.value (s) every frame.
 */
export function waterMaterial({ color = 0x2f5f74, roughness = 0.08, metalness = 0, opacity = 0.9, ripple = 0.35, rippleScale = 0.35, flow = [0.4, 0.15], envMap = 'sky', envMapIntensity = 1 } = {}) {
  const m = createSurface({ color, roughness, metalness, transparent: opacity < 1, opacity, envMap, envMapIntensity });
  const U = { awTime: { value: 0 }, awRipple: { value: ripple }, awRippleScale: { value: rippleScale }, awFlow: { value: new THREE.Vector2(...flow) } };
  patchMaterial(m, {
    key: 'water-ripples',
    uniforms: U,
    vertexPars: 'varying vec3 vAwWaterPos;',
    vertex: { begin_vertex: `{
  vec4 awP = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  awP = instanceMatrix * awP;
#endif
  vAwWaterPos = (modelMatrix * awP).xyz;
}` },
    fragmentPars: `varying vec3 vAwWaterPos;\nuniform float awTime, awRipple, awRippleScale;\nuniform vec2 awFlow;\n${glsl(NOISE_GLSL)}
float awWaterH(vec2 p) {
  return awValueNoise2(p + awFlow * awTime) * 0.6 + awValueNoise2(p * 2.3 - awFlow.yx * awTime * 1.7) * 0.4;
}`,
    fragment: {
      normal_fragment_maps: `{
  vec2 awP = vAwWaterPos.xz * awRippleScale;
  float awE = 0.05;
  float awH = awWaterH(awP);
  vec2 awG = vec2(awWaterH(awP + vec2(awE, 0.0)) - awH, awWaterH(awP + vec2(0.0, awE)) - awH) / awE;
  vec3 awN = normalize(vec3(-awG.x * awRipple, 1.0, -awG.y * awRipple));
  normal = normalize((viewMatrix * vec4(awN, 0.0)).xyz);
}`,
    },
  });
  m.userData.water = U;
  return m;
}

/**
 * A sparkle sprite material (four-point star; the sim's gold-toilet glint): additive, not tone mapped. Animate the
 * opacity for a twinkle.
 */
export function glintMaterial({ color = 0xffffff, opacity = 1 } = {}) {
  return new THREE.SpriteMaterial({ map: glintTexture(), color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
}

/**
 * How bright a mirror-like fleck glints (0..1): its normal n, the direction TO the light l and the direction TO the
 * eye v (unit [x, y, z] arrays or Vector3s, world space). Peaks when v lines up with l reflected about n, so with a
 * fixed light the lit flecks move across a surface as it turns or the camera orbits, the way a real highlight does.
 */
export function glintStrength(n, l, v, sharpness = 160) {
  const [nx, ny, nz] = n.isVector3 ? [n.x, n.y, n.z] : n, [lx, ly, lz] = l.isVector3 ? [l.x, l.y, l.z] : l, [vx, vy, vz] = v.isVector3 ? [v.x, v.y, v.z] : v;
  const nl = nx * lx + ny * ly + nz * lz, nv = nx * vx + ny * vy + nz * vz;
  if (nl <= 0 || nv <= 0) return 0;
  const rv = (2 * nl * nx - lx) * vx + (2 * nl * ny - ly) * vy + (2 * nl * nz - lz) * vz;
  return Math.pow(Math.min(1, Math.max(0, rv)), sharpness);
}

/**
 * Glints pinned to a mesh's surface (metal flake, wet or icy sparkle): `count` small glint sprites sitting on seeded
 * points of the geometry, added as children of the mesh so they move and turn with it (object space, never screen
 * space). Each fleck gets a slightly tilted normal (`tilt` radians), so different flecks flash at different view
 * angles. Call update(camera, lightDir) every frame with the world direction TO a fixed light (e.g. the sun):
 * flecks swell when the eye lines up with that light's mirror direction and vanish otherwise.
 * Returns { group, flecks: [{ sprite, position, normal }], update(camera, lightDir) -> lit count, dispose() }.
 */
export function surfaceGlints(mesh, { count = 300, seed = 7, size = 0.12, sharpness = 60, tilt = 0.18, lift = 0.004, material = null, color = 0xffffff, opacity = 1 } = {}) {
  const pos = mesh.geometry.getAttribute('position'), nor = mesh.geometry.getAttribute('normal');
  if (!pos || !nor) throw new Error('surfaceGlints needs a geometry with position and normal attributes');
  const mat = material || glintMaterial({ color, opacity });
  const group = new THREE.Group(); group.name = 'aw-surface-glints';
  const rnd = mulberry32(seed), flecks = [];
  for (let i = 0; i < count; i++) {
    const k = Math.floor(rnd() * pos.count);
    const normal = new THREE.Vector3().fromBufferAttribute(nor, k).normalize();
    const position = new THREE.Vector3().fromBufferAttribute(pos, k).addScaledVector(normal, lift);
    const jitter = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(2 * tilt);
    normal.add(jitter.sub(normal.clone().multiplyScalar(jitter.dot(normal)))).normalize();
    const sprite = new THREE.Sprite(mat); sprite.position.copy(position); sprite.scale.setScalar(0); sprite.visible = false;
    group.add(sprite); flecks.push({ sprite, position, normal });
  }
  mesh.add(group);
  const P = new THREE.Vector3(), N = new THREE.Vector3(), V = new THREE.Vector3(), L = new THREE.Vector3(), E = new THREE.Vector3(), nm = new THREE.Matrix3();
  function update(camera, lightDir) {
    mesh.updateWorldMatrix(true, false); camera.updateWorldMatrix(true, false);
    nm.getNormalMatrix(mesh.matrixWorld); camera.getWorldPosition(E); L.copy(lightDir).normalize();
    let lit = 0;
    for (const f of flecks) {
      P.copy(f.position).applyMatrix4(mesh.matrixWorld); N.copy(f.normal).applyMatrix3(nm).normalize(); V.copy(E).sub(P).normalize();
      const s = glintStrength(N, L, V, sharpness);
      f.strength = s; f.sprite.visible = s > 0.02; f.sprite.scale.setScalar(size * Math.sqrt(s));
      if (f.sprite.visible) lit++;
    }
    return lit;
  }
  return { group, flecks, sharpness, update, dispose() { mesh.remove(group); if (!material) mat.dispose(); } };
}

/**
 * Snow cover on up-facing surfaces of any lit material (sim weather.js patchSnowMaterial; trees whiten the same way):
 * slope-based, one shared amount uniform for the whole scene. Returns { awSnow, awSnowColor }.
 */
export function snowCover(material, { amount = 1, color = 0xe6edf9, uniforms = null } = {}) {
  const U = uniforms || { awSnow: { value: amount }, awSnowColor: { value: new THREE.Color(color) } };
  patchMaterial(material, {
    key: 'snow-cover',
    uniforms: U,
    fragmentPars: 'uniform float awSnow;\nuniform vec3 awSnowColor;',
    fragment: {
      normal_fragment_maps: `if (awSnow > 0.0) {
  vec3 awUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  float awS = smoothstep(0.55, 0.88, dot(normalize(normal), awUp)) * awSnow;
  diffuseColor.rgb = mix(diffuseColor.rgb, awSnowColor, awS * 0.85);
}`,
    },
  });
  return U;
}

/**
 * An outline shell (inverted hull): draw a second mesh with this material and the same geometry; back faces pushed
 * out along the normals by `width` meters (ground-school plane3d.js / saucer3d.js highlight outlines; people's
 * clothing layers push the same way). Smooth normals give the cleanest line. Returns a MeshBasicMaterial;
 * userData.outline = { awOutlineWidth }.
 */
export function outlineMaterial({ color = 0xffd25a, width = 0.02, opacity = 1 } = {}) {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, toneMapped: false, transparent: opacity < 1, opacity });
  const U = { awOutlineWidth: { value: width } };
  patchMaterial(m, {
    key: 'outline',
    uniforms: U,
    vertexPars: 'uniform float awOutlineWidth;',
    vertex: { begin_vertex: 'transformed += normalize(normal) * awOutlineWidth;' },
  });
  m.userData.outline = U;
  return m;
}

/**
 * A rim (fresnel) glow shell: additive, brightest where the surface turns away from the eye (force fields, the
 * saucer's cloak shimmer and heat glow in hangar doily/build.js, selection highlights). power ~1.5..4.
 */
export function rimGlowMaterial({ color = 0x66ccff, power = 2.2, amount = 1, bands = 0 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, power: { value: power }, amount: { value: amount }, bands: { value: bands }, time: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: /* glsl */ `varying vec3 vN; varying vec3 vV; varying vec3 vPos;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vPos = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `uniform vec3 color; uniform float power, amount, bands, time;
varying vec3 vN; varying vec3 vV; varying vec3 vPos;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float facing = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
  float fres = pow(1.0 - facing, max(power, 0.5));
  float band = mix(1.0, 0.55 + 0.45 * sin(vPos.y * 13.0 + time * 3.1), clamp(bands, 0.0, 1.0));
  float a = amount * (0.12 + 0.88 * fres) * band;
  gl_FragColor = vec4(color * a, a);
}`,
  });
}

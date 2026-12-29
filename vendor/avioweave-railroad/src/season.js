// Seasons on railroad materials: snow settles on up-facing surfaces, fall leaves speckle the ballast. One shared
// uniform pair per layer, applied with onBeforeCompile (chains any existing patch; never touches THREE.ShaderChunk).

export function seasonUniforms(season = {}) {
  return { uRrSnow: { value: season.snow || 0 }, uRrLeaves: { value: season.leaves || 0 } };
}

const PATCHED = new WeakSet();

/** Patch a Mesh*Material so it reads `uniforms` (from seasonUniforms). Idempotent per material. */
export function applySeason(material, uniforms) {
  if (PATCHED.has(material)) return material;
  PATCHED.add(material);
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev.call(material, shader, renderer);
    shader.uniforms.uRrSnow = uniforms.uRrSnow;
    shader.uniforms.uRrLeaves = uniforms.uRrLeaves;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRrWorld;\nvarying float vRrUp;')
      .replace('#include <project_vertex>', `#include <project_vertex>
  {
    vec4 rrW = vec4(transformed, 1.0);
    vec3 rrN = objectNormal;
    #ifdef USE_INSTANCING
      rrW = instanceMatrix * rrW;
      rrN = mat3(instanceMatrix) * rrN;
    #endif
    rrW = modelMatrix * rrW;
    vRrWorld = rrW.xyz;
    vRrUp = normalize(mat3(modelMatrix) * rrN).y;
  }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vRrWorld;
varying float vRrUp;
uniform float uRrSnow;
uniform float uRrLeaves;
float rrHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  {
    float up = clamp(vRrUp, 0.0, 1.0);
    if (uRrLeaves > 0.001) {
      // leaves: small rotated cells, each holding one leaf a little off its center
      vec2 q = mat2(0.8, -0.6, 0.6, 0.8) * vRrWorld.xz / 0.07;
      vec2 c = floor(q);
      float h = rrHash(c);
      vec2 o = fract(q) - 0.5 - (vec2(rrHash(c + 3.1), rrHash(c + 7.7)) - 0.5) * 0.4;
      if (h < uRrLeaves * 0.28 * up && dot(o, o) < 0.16) {
        float k = rrHash(c + 17.0);
        vec3 leaf = k < 0.35 ? vec3(0.42, 0.20, 0.07) : k < 0.6 ? vec3(0.50, 0.33, 0.10) : k < 0.85 ? vec3(0.30, 0.18, 0.09) : vec3(0.45, 0.12, 0.06);
        diffuseColor.rgb = mix(diffuseColor.rgb, leaf, 0.8);
      }
    }
    if (uRrSnow > 0.001) {
      float n = rrHash(floor(vRrWorld.xz / 0.07)) * 0.5 + rrHash(floor(vRrWorld.xz / 0.5)) * 0.5;
      float s = clamp(uRrSnow * 1.6 * smoothstep(0.25, 0.75, up) - (1.0 - uRrSnow) * n * 0.9, 0.0, 1.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.94, 0.97), s);
    }
  }`);
  };
  material.customProgramCacheKey = () => (prevKey ? prevKey.call(material) : '') + '|rrSeason';
  material.needsUpdate = true;
  return material;
}

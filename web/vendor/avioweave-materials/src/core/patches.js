// patches.js - generic shader patches built on the core chunks. Each returns its uniforms ({ name: { value } }) so the
// app can drive them; materials patched with the same uniforms object share one set of values.
import * as THREE from 'three';
import { patchMaterial } from './patch.js';
import { glsl, FOG_GLSL, DITHER_GLSL, STOCHASTIC_GLSL } from './glsl/chunks.js';

/**
 * Exponential height fog + distance haze on ONE material (the sim replaced three's global fog chunks to get this;
 * here it is opt-in per material, needs no scene.fog, and works with instancing). Denser in valleys, thinning with
 * altitude, so an aircraft climbs out of the layer.
 *   density (0.0035 light, 0.009 thick: the sim's values), floorY (fog floor, m), scaleHeight (m per e-fold),
 *   haze (distance haze k; 6e-10 in the sim), color.
 * Returns the uniforms: awFogDensity, awFogFloor, awFogScale, awFogHaze, awFogColor.
 */
export function heightFog(material, { density = 0.0035, floorY = 0, scaleHeight = 45, haze = 6e-10, color = 0x8a96aa, uniforms = null } = {}) {
  const U = uniforms || {
    awFogDensity: { value: density }, awFogFloor: { value: floorY }, awFogScale: { value: scaleHeight },
    awFogHaze: { value: haze }, awFogColor: { value: new THREE.Color(color) },
  };
  patchMaterial(material, {
    key: 'height-fog',
    uniforms: U,
    vertexPars: 'varying vec3 vAwFogWorld;',
    vertex: { project_vertex: 'vAwFogWorld = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;' },
    fragmentPars: `varying vec3 vAwFogWorld;\nuniform float awFogDensity, awFogFloor, awFogScale, awFogHaze;\nuniform vec3 awFogColor;\n${FOG_GLSL}`,
    fragment: {
      // after tone mapping / color space conversion, where three's own fog_fragment sits
      premultiplied_alpha_fragment: { before: `{
  float awF = awHeightFog(cameraPosition, vAwFogWorld, awFogDensity, awFogFloor, awFogScale);
  awF = max(awF, awDistanceHaze(length(vAwFogWorld - cameraPosition), awFogHaze * (1.0 + awFogDensity * 300.0)));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, awFogColor, awF);
}` },
    },
  });
  return U;
}

/**
 * Dithered level-of-detail cross-fade (screen-door): the material keeps only pixels whose threshold lies in
 * [fadeIn, 1 - fadeOut). Fade level A out with fadeOut = t while level B fades in with fadeIn = 1 - t: no overlap, no
 * holes, no transparency sorting. From AvioWeave Trees (render.js, impostor.js). Returns { awFadeIn, awFadeOut }.
 */
export function ditherFade(material, { fadeIn = 0, fadeOut = 0, uniforms = null } = {}) {
  const U = uniforms || { awFadeIn: { value: fadeIn }, awFadeOut: { value: fadeOut } };
  patchMaterial(material, {
    key: 'dither-fade',
    uniforms: U,
    fragmentPars: `uniform float awFadeIn, awFadeOut;\n${glsl(DITHER_GLSL)}`,
    fragment: { clipping_planes_fragment: 'if (!awDitherKeep(gl_FragCoord.xy, awFadeIn, awFadeOut)) discard;' },
  });
  return U;
}

/**
 * Stochastic tiling for a material's color map and roughness map: no visible repeats on big tiled surfaces (asphalt,
 * concrete, grass, gravel). sharpness ~2..8. Returns { awTileSharpness }.
 */
export function stochasticTiling(material, { sharpness = 4, uniforms = null } = {}) {
  const U = uniforms || { awTileSharpness: { value: sharpness } };
  const rough = material.isMeshStandardMaterial ? { roughnessmap_fragment: { replace: `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  roughnessFactor *= awStochastic(roughnessMap, vRoughnessMapUv, awTileSharpness).g;
#endif` } } : {};
  patchMaterial(material, {
    key: 'stochastic-tiling',
    uniforms: U,
    fragmentPars: `uniform float awTileSharpness;\n${glsl(STOCHASTIC_GLSL)}`,
    fragment: {
      map_fragment: { replace: `#ifdef USE_MAP
  vec4 sampledDiffuseColor = awStochastic(map, vMapUv, awTileSharpness);
  diffuseColor *= sampledDiffuseColor;
#endif` },
      ...rough,
    },
  });
  return U;
}

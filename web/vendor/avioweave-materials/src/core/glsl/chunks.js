// GLSL building blocks, as plain strings. Paste them into a ShaderMaterial or pass them as `fragmentPars` /
// `vertexPars` to patchMaterial. Every function is prefixed `aw` so it can't clash with three.js chunks.
// Each chunk lists the chunks it needs (glsl() resolves and de-duplicates them in order).
//
// Notes that apply to every chunk here (lessons from the family's GPU bugs):
//   - no pow() on a base that can go below zero (Apple / mobile GPUs return NaN): bases are clamped with max().
//   - dFdx / dFdy exist only in fragment shaders; chunks that use them say "fragment only".
//   - hashes are sine-free (Dave Hoskins, "Hash without Sine", MIT): fract(sin(x) * 43758.5453), used across the sim,
//     trees and hangar, loses precision on some mobile GPUs and repeats at large world coordinates.

/** Hashes: awHash11(float), awHash12(vec2), awHash22(vec2), awHash13(vec3). All 0..1. */
export const HASH_GLSL = /* glsl */ `
float awHash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float awHash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 awHash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float awHash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
`;

/** Value noise and fbm: awValueNoise2(vec2), awValueNoise3(vec3), awFbm2(vec2, int octaves). 0..1. Needs HASH. */
export const NOISE_GLSL = /* glsl */ `
float awValueNoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  float a = awHash12(i), b = awHash12(i + vec2(1.0, 0.0)), c = awHash12(i + vec2(0.0, 1.0)), d = awHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float awValueNoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  float n000 = awHash13(i), n100 = awHash13(i + vec3(1.0, 0.0, 0.0)), n010 = awHash13(i + vec3(0.0, 1.0, 0.0)), n110 = awHash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = awHash13(i + vec3(0.0, 0.0, 1.0)), n101 = awHash13(i + vec3(1.0, 0.0, 1.0)), n011 = awHash13(i + vec3(0.0, 1.0, 1.0)), n111 = awHash13(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float awFbm2(vec2 p, int octaves) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    sum += amp * awValueNoise2(p); norm += amp;
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.0; amp *= 0.5;
  }
  return sum / max(norm, 1e-5);
}
`;

/** Color helpers: awLuma, awSaturation, awSrgbToLinear3, awLinearToSrgb3, awHsvToRgb, awRgbToHsv. */
export const COLOR_GLSL = /* glsl */ `
float awLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 awSaturation(vec3 c, float s) { return mix(vec3(awLuma(c)), c, s); }
vec3 awSrgbToLinear3(vec3 c) { c = max(c, vec3(0.0)); return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 awLinearToSrgb3(vec3 c) { c = max(c, vec3(0.0)); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
vec3 awHsvToRgb(vec3 c) { vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
vec3 awRgbToHsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
`;

/**
 * Stochastic (hex) tiling: sample a repeating texture without visible repeats. Each point blends three copies of the
 * texture, offset at random per cell of a triangle grid (Heitz & Neyret 2018; Deliot & Heitz 2019; Mikkelsen 2022).
 *   vec4 awStochastic(sampler2D tex, vec2 uv, float sharpness)   sharpness ~2..8 (higher = less blur, harder seams)
 *   awTriangleGrid(uv, out w, out v1, v2, v3)                    the grid itself
 * Fragment only (textureGrad with dFdx / dFdy keeps the mip level of the unshifted uv). Needs HASH.
 */
export const STOCHASTIC_GLSL = /* glsl */ `
void awTriangleGrid(vec2 uv, out vec3 w, out vec2 v1, out vec2 v2, out vec2 v3) {
  uv *= 3.4641016;                                   // 2 * sqrt(3): cells about one texture repeat wide
  vec2 skewed = mat2(1.0, 0.0, -0.57735027, 1.15470054) * uv;
  vec2 base = floor(skewed);
  vec3 t = vec3(fract(skewed), 0.0); t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z), s2 = 2.0 * s - 1.0;
  w = clamp(vec3(-t.z * s2, s - t.y * s2, s - t.x * s2), 0.0, 1.0);
  v1 = base + vec2(s, s); v2 = base + vec2(s, 1.0 - s); v3 = base + vec2(1.0 - s, s);
}
vec4 awStochastic(sampler2D tex, vec2 uv, float sharpness) {
  vec3 w; vec2 v1, v2, v3;
  awTriangleGrid(uv, w, v1, v2, v3);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec4 c1 = textureGrad(tex, uv + awHash22(v1), dx, dy);
  vec4 c2 = textureGrad(tex, uv + awHash22(v2), dx, dy);
  vec4 c3 = textureGrad(tex, uv + awHash22(v3), dx, dy);
  vec3 k = pow(max(w, vec3(0.0)), vec3(max(sharpness, 1.0)));
  k /= max(k.x + k.y + k.z, 1e-5);
  return c1 * k.x + c2 * k.y + c3 * k.z;
}
`;

/**
 * Triplanar mapping (no uv needed: terrain cliffs, rocks, concrete blocks).
 *   vec3 awTriplanarWeights(vec3 n, float sharpness)
 *   vec4 awTriplanar(sampler2D tex, vec3 p, vec3 n, float scale, float sharpness)   p, n in the same space (world)
 */
export const TRIPLANAR_GLSL = /* glsl */ `
vec3 awTriplanarWeights(vec3 n, float sharpness) {
  vec3 w = pow(abs(n), vec3(max(sharpness, 1.0)));
  return w / max(w.x + w.y + w.z, 1e-5);
}
vec4 awTriplanar(sampler2D tex, vec3 p, vec3 n, float scale, float sharpness) {
  vec3 w = awTriplanarWeights(n, sharpness);
  return texture(tex, p.zy * scale) * w.x + texture(tex, p.xz * scale) * w.y + texture(tex, p.xy * scale) * w.z;
}
`;

/**
 * Height-aware blending: where two materials meet, the taller one (stones, bricks) shows through first.
 *   float awHeightBlend(float ha, float hb, float t, float depth)   weight of b for a 0..1 mask t (0 = all a)
 *   vec3 awHeightBlend3(vec3 heights, vec3 weights, float depth)    normalized weights for three layers
 * depth ~0.05..0.3: the width of the transition in height units.
 */
export const HEIGHT_BLEND_GLSL = /* glsl */ `
float awHeightBlend(float ha, float hb, float t, float depth) {
  float a = ha + (1.0 - t), b = hb + t, m = max(a, b) - max(depth, 1e-4);
  float wa = max(a - m, 0.0), wb = max(b - m, 0.0);
  return wb / max(wa + wb, 1e-5);
}
vec3 awHeightBlend3(vec3 heights, vec3 weights, float depth) {
  vec3 s = heights + weights;
  float m = max(max(s.x, s.y), s.z) - max(depth, 1e-4);
  vec3 w = max(s - m, vec3(0.0)) * step(vec3(1e-4), weights);
  return w / max(w.x + w.y + w.z, 1e-5);
}
`;

/**
 * Screen-space dithering for level-of-detail cross-fades and see-through thinning (from AvioWeave Trees).
 *   float awIgn(vec2 fragCoord)                interleaved gradient noise 0..1 (Jimenez 2014)
 *   float awBayer4(vec2 fragCoord)             4 x 4 ordered dither 0..1
 *   bool awDitherKeep(vec2 fragCoord, float fadeIn, float fadeOut)   keep pixels with threshold in [fadeIn, 1 - fadeOut)
 *   float awHashedAlpha(vec2 uv, vec2 texSize, float seed)   a hashed alpha-test threshold that sticks to the texture
 *                                                            (not the screen), per mip level; fragment only; needs HASH
 * Fade two LOD levels with complementary thresholds (fadeIn of one = 1 - fadeOut of the other) and they never
 * overlap or leave holes.
 */
export const DITHER_GLSL = /* glsl */ `
float awIgn(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float awBayer4(vec2 p) {
  vec2 q = mod(floor(p), 4.0);
  float i = q.x + q.y * 4.0;
  float b = 0.0;
  if (i < 0.5) b = 0.0; else if (i < 1.5) b = 8.0; else if (i < 2.5) b = 2.0; else if (i < 3.5) b = 10.0;
  else if (i < 4.5) b = 12.0; else if (i < 5.5) b = 4.0; else if (i < 6.5) b = 14.0; else if (i < 7.5) b = 6.0;
  else if (i < 8.5) b = 3.0; else if (i < 9.5) b = 11.0; else if (i < 10.5) b = 1.0; else if (i < 11.5) b = 9.0;
  else if (i < 12.5) b = 15.0; else if (i < 13.5) b = 7.0; else if (i < 14.5) b = 13.0; else b = 5.0;
  return (b + 0.5) / 16.0;
}
bool awDitherKeep(vec2 fragCoord, float fadeIn, float fadeOut) { float t = awIgn(fragCoord); return t >= fadeIn && t < 1.0 - fadeOut; }
float awHashedAlpha(vec2 uv, vec2 texSize, float seed) {
  vec2 t = uv * texSize;
  float fp = max(length(dFdx(t)), length(dFdy(t)));
  float lod = max(0.0, floor(log2(max(fp, 1e-6)) + 0.5));
  return awHash12(floor(t / exp2(lod)) + vec2(seed * 613.0, lod * 97.0));
}
`;

/**
 * Exponential height fog and distance haze, as functions (no global ShaderChunk edits; see heightFog() for the
 * material patch). Closed-form integral of density(y) = density * exp(-(y - floorY) / scaleHeight) along the ray
 * (AvioWeave Sim weather.js).
 *   float awHeightFog(vec3 camPos, vec3 worldPos, float density, float floorY, float scaleHeight)   0..1
 *   float awDistanceHaze(float dist, float k)                                                       0..1
 */
export const FOG_GLSL = /* glsl */ `
float awHeightFog(vec3 camPos, vec3 worldPos, float density, float floorY, float scaleHeight) {
  float dist = length(worldPos - camPos);
  float b = 1.0 / max(scaleHeight, 1e-3);
  float h0 = max(camPos.y - floorY, -40.0), h1 = max(worldPos.y - floorY, -40.0), dy = h1 - h0;
  float k = abs(dy) < 0.05 ? dist * exp(-b * h0) : dist * (exp(-b * h0) - exp(-b * h1)) / (b * dy);
  return clamp(1.0 - exp(-density * k), 0.0, 1.0);
}
float awDistanceHaze(float dist, float k) { return clamp(1.0 - exp(-dist * dist * k), 0.0, 1.0); }
`;

const DEPS = new Map([
  [HASH_GLSL, []], [NOISE_GLSL, [HASH_GLSL]], [COLOR_GLSL, []], [STOCHASTIC_GLSL, [HASH_GLSL]], [TRIPLANAR_GLSL, []],
  [HEIGHT_BLEND_GLSL, []], [DITHER_GLSL, [HASH_GLSL]], [FOG_GLSL, []],
]);

/** Join chunks with their dependencies, each once, dependencies first: glsl(NOISE_GLSL, DITHER_GLSL). */
export function glsl(...chunks) {
  const out = [];
  const add = (c) => { if (out.includes(c)) return; for (const d of DEPS.get(c) || []) add(d); out.push(c); };
  chunks.forEach(add);
  return out.join('\n');
}

/** Every chunk by name (the catalog and the tests list them). */
export const CHUNKS = Object.freeze({ HASH_GLSL, NOISE_GLSL, COLOR_GLSL, STOCHASTIC_GLSL, TRIPLANAR_GLSL, HEIGHT_BLEND_GLSL, DITHER_GLSL, FOG_GLSL });

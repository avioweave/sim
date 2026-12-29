// Retroreflective road sign math (pure: no three.js, no DOM), shared by retro.js and tests/js/retromath.test.mjs.
// The GLSL below mirrors retroGlow() line for line.
//
// Retroreflective sheeting (ASTM D4956 Type III, RA ~250 cd/lx/m^2 for white): the sign sends the headlight back
// toward the source, so the face glows for an eye next to the lamps (driver, chase cam) and falls off as the
// observation angle (lamp-sign-eye) opens. Entrance angle (sign normal vs. the light) matters little up to ~30 deg.
// Brightness ~ beam intensity toward the sign (beam.js pattern) / distance^2 x facing x observation-angle lobe,
// soft-saturated so a sign in the high beam's hot spot reads near full white without blowing out.
import { BEAMS, BEAM_RANGE, smooth, illuminance } from './beam.js';

// retro tuning: glow = 1 - exp(-E * obs * ent / LUX_SAT); added emissive = albedo * glow * GAIN
export const RETRO = { LUX_SAT: 1.0, GAIN: 1.2, OBS_SIGMA: 0.035, OBS_FLOOR: 0.25 };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Glow 0..1 of a retroreflective face at p (unit face normal n) lit by the lamp and seen from eye.
export function retroGlow({ beam, lamp, fwd, right, up, p, n, eye }) {
  const E = illuminance(beam, lamp, fwd, right, up, p);
  if (E <= 0) return 0;
  const toL = norm(sub(lamp, p)), toE = norm(sub(eye, p));
  const ent = smooth(0.05, 0.6, dot(n, toL));                       // entrance angle: face toward the lamps
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(toL, toE)))); // observation angle lamp-sign-eye
  const obs = RETRO.OBS_FLOOR + (1 - RETRO.OBS_FLOOR) * Math.exp(-((theta / RETRO.OBS_SIGMA) ** 2));
  return 1 - Math.exp(-E * obs * ent / RETRO.LUX_SAT);
}

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

// GLSL: uniforms in world space; the fragment works in view space (three gives every fragment shader viewMatrix).
export const RETRO_GLSL_PARS = /* glsl */ `
uniform float uHLOn;      // 0 = off (day): the term below adds exactly 0
uniform float uHLHigh;    // 0 = low beam, 1 = high beam
uniform vec3 uHLPos, uHLFwd, uHLRight, uHLUp;
float hlSmooth(float a, float b, float x) { return smoothstep(a, b, x); }
float hlPattern(float h, float v) {
  if (uHLHigh > 0.5) return (exp(-pow(h / 0.10, 2.0) - pow(v / 0.045, 2.0)) + 0.18 * exp(-pow(h / 0.35, 2.0) - pow(v / 0.12, 2.0))) / 1.18;
  float hg = exp(-pow((h - 0.026) / 0.30, 2.0));
  float cut = h < 0.0 ? -0.006 : min(0.026, -0.006 + h * 0.27);
  float below = exp(-pow((v + 0.026) / 0.06, 2.0));
  float above = 0.12 * exp(-pow((v - cut) / 0.025, 2.0)) + 0.02;
  float k = hlSmooth(cut - 0.004, cut + 0.004, v);
  return hg * mix(below, above, k);
}
float hlRetro(vec3 pView, vec3 nView) {
  if (uHLOn < 0.5) return 0.0;
  vec3 L = (viewMatrix * vec4(uHLPos, 1.0)).xyz;
  mat3 R = mat3(viewMatrix);
  vec3 F = normalize(R * uHLFwd), Rt = normalize(R * uHLRight), U = normalize(R * uHLUp);
  vec3 d = pView - L; float dist = length(d);
  if (dist < 0.5) return 0.0;
  vec3 w = d / dist;
  if (dot(w, F) <= 0.0) return 0.0;
  float h = atan(dot(w, Rt), dot(w, F));
  float v = asin(clamp(dot(w, U), -1.0, 1.0));
  float win = pow(max(0.0, 1.0 - pow(dist / ${f(BEAM_RANGE)}, 4.0)), 2.0);
  float peak = uHLHigh > 0.5 ? ${f(BEAMS.high.peak)} : ${f(BEAMS.low.peak)};
  float E = peak * hlPattern(h, v) / (dist * dist) * win;
  vec3 toL = -w, toE = normalize(-pView);
  float ent = hlSmooth(0.05, 0.6, dot(nView, toL));
  float theta = acos(clamp(dot(toL, toE), -1.0, 1.0));
  float obs = ${f(RETRO.OBS_FLOOR)} + ${f(1 - RETRO.OBS_FLOOR)} * exp(-pow(theta / ${f(RETRO.OBS_SIGMA)}, 2.0));
  return 1.0 - exp(-E * obs * ent / ${f(RETRO.LUX_SAT)});
}
`;
// injected after <emissivemap_fragment> of a Lambert material (normal and vViewPosition are in scope there)
export const RETRO_GLSL_APPLY = /* glsl */ `
totalEmissiveRadiance += diffuseColor.rgb * hlRetro(-vViewPosition, normalize(normal)) * ${f(RETRO.GAIN)};
`;

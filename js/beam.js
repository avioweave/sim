// Headlight beam patterns and retroreflective sign math (pure: no three.js, no DOM), shared by headlights.js and
// retro.js and the node unit test (tests/js/beam.test.mjs).
//
// Angles are radians in the car frame: h = horizontal angle to the right of straight ahead, v = vertical angle above
// the lamp axis. Intensities are candela (both lamps together), illuminance lux, distances metres.
//
// Low beam (US / FMVSS 108 style): hot spot ~1.5 deg down and slightly right, sharp cutoff ~0.3 deg down on the left
// with the 15 deg kick-up on the right (rises to ~1.5 deg up), only a little glare light above the cutoff. High beam:
// a narrow, much brighter hot spot on the axis plus a wide fill (75,000 cd: the FMVSS 108 upper-beam maximum).


export const BEAMS = {
  low: { peak: 20000, label: 'Low beam' },
  high: { peak: 75000, label: 'High beam' },
};

// three.js SpotLight settings that paint the road (one light, no shadows), physical inverse-square falloff. A
// circular spot can't draw the low beam's flat cutoff; the sign glow below uses the real pattern instead.
export const SPOT = {
  low: { intensity: 6500, distance: 110, angle: 0.5, penumbra: 0.85, decay: 2, aimDown: 0.03 },
  high: { intensity: 22000, distance: 260, angle: 0.34, penumbra: 0.9, decay: 2, aimDown: 0.005 },
};

export const BEAM_RANGE = 600;   // m: beyond this the lamps add nothing (fog hides it anyway)

export const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// low-beam cutoff line: flat ~0.35 deg down on the left, 15 deg kick-up on the right, capped ~1.5 deg up
export function lowCut(h) { return h < 0 ? -0.006 : Math.min(0.026, -0.006 + h * 0.27); }

// fraction of the beam's peak intensity toward (h, v)
export function beamPattern(beam, h, v) {
  if (beam === 'high') {
    return (Math.exp(-((h / 0.10) ** 2) - (v / 0.045) ** 2) + 0.18 * Math.exp(-((h / 0.35) ** 2) - (v / 0.12) ** 2)) / 1.18;
  }
  const hg = Math.exp(-(((h - 0.026) / 0.30) ** 2));
  const cut = lowCut(h);
  const below = Math.exp(-(((v + 0.026) / 0.06) ** 2));
  const above = 0.12 * Math.exp(-(((v - cut) / 0.025) ** 2)) + 0.02;
  const k = smooth(cut - 0.004, cut + 0.004, v);
  return hg * (below * (1 - k) + above * k);
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Illuminance (lux) at point p from the lamp at `lamp` with unit axes fwd/right/up (any right-handed 3D frame).
export function illuminance(beam, lamp, fwd, right, up, p) {
  const d = sub(p, lamp), dist = len(d);
  if (dist < 0.5) return 0;
  const w = [d[0] / dist, d[1] / dist, d[2] / dist];
  const h = Math.atan2(dot(w, right), dot(w, fwd));
  const v = Math.asin(Math.max(-1, Math.min(1, dot(w, up))));
  if (dot(w, fwd) <= 0) return 0;
  const win = Math.max(0, 1 - (dist / BEAM_RANGE) ** 4) ** 2;
  return BEAMS[beam].peak * beamPattern(beam, h, v) / (dist * dist) * win;
}


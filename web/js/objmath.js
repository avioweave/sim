// Pure helpers for the 3D object layers (no three.js): sag, orientation, guessed signal timing, rail gates.
// Unit tested with `node --test tests/js/`.

// Compass bearing (degrees clockwise from north) -> three.js rotation.y for a mesh whose face points north (-z)
// at rotation 0. three.js rotates counter-clockwise seen from above, compass bearings run clockwise.
export function faceRotationY(bearingDeg) {
  return (-bearingDeg * Math.PI) / 180;
}

// Unit vector (e, n) of a compass bearing.
export function dirOf(bearingDeg) {
  const r = (bearingDeg * Math.PI) / 180;
  return [Math.sin(r), Math.cos(r)];
}

// Points along one conductor of a span: parabolic approximation of the catenary, sag at mid-span =
// length x sagRatio below the chord between the two attachment points. Returns [[e, n, y], ...] (segments + 1).
export function sagPoints(a, b, sagRatio, segments = 12) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const sag = L * sagRatio;
  const out = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t - 4 * sag * t * (1 - t)]);
  }
  return out;
}

// Lateral offsets (metres along the crossarm) and height offsets of n conductors with half-spread w.
// Up to 3 conductors sit side by side; 4-6 hang in two vertical stacks (double circuit), more in three levels.
export function conductorOffsets(n, w) {
  if (n <= 1) return [[0, 0]];
  if (n <= 3) return Array.from({ length: n }, (_, k) => [w * ((2 * k) / (n - 1) - 1), 0]);
  const per = Math.ceil(n / 2);
  const out = [];
  for (let k = 0; k < n; k++) {
    const side = k < per ? -1 : 1, lvl = k % per;
    out.push([side * w, -lvl * Math.max(2, w * 0.55)]);
  }
  return out;
}

// GUESSED fixed-time plan (no public timing data): 90 s cycle. Group 0 (main street): green 0-50 s, yellow 50-54,
// all-red 54-56, red until 90. Group 1 (side street): green 56-84, yellow 84-88, all-red 88-90.
export const SIGNAL_CYCLE_S = 90;
export function signalState(t, group, offset = 0) {
  const c = (((t + offset) % 90) + 90) % 90;
  if (group === 0) return c < 50 ? 'g' : c < 54 ? 'y' : 'r';
  const c2 = c - 56;
  return c2 >= 0 && c2 < 28 ? 'g' : c2 >= 28 && c2 < 32 ? 'y' : 'r';
}

// Should the gates at a crossing (at route distance sCross) be down for a train at sTrain moving in direction dir
// (+1 / -1 along the route) at speed v (m/s)? Down from ~30 s before the front arrives (at least 150 m) until the
// last car (trainLen behind the front) has cleared by 15 m.
export function gateDown(sCross, sTrain, dir, v, trainLen = 90) {
  if (sCross == null || sTrain == null) return false;
  const ahead = (sCross - sTrain) * dir;          // > 0: crossing is ahead of the locomotive
  const warn = Math.max(150, v * 30);
  return ahead <= warn && ahead >= -(trainLen + 15);
}

// Approach a target angle at a fixed rate (radians per second).
export function approach(cur, target, rate, dt) {
  const d = target - cur;
  const s = rate * dt;
  return Math.abs(d) <= s ? target : cur + Math.sign(d) * s;
}

// Road ribbon width (metres) from lanes when known (3.4 m (11 ft) per lane + shoulders, 5 m median if divided),
// else from the posted speed (the earlier rule).
export function roadWidthFrom(attrs, speed) {
  const a = attrs || {};
  const mph = a.mph || speed || 25;
  if (a.ln) {
    const sh = mph >= 45 ? 1.2 : 0.4;
    return Math.min(24, Math.max(5, a.ln * 3.4 + 2 * sh + (a.dv ? 5 : 0)));
  }
  if (a.ow) return mph >= 45 ? 8 : 5.5;
  if (mph >= 55) return 11;
  if (mph >= 45) return 9;
  if (mph >= 35) return 8;
  return 6.5;
}

export const SPEED_SOURCE = { V: 'VDOT', T: 'Town of Front Royal', C: 'county E911', O: 'OpenStreetMap' };

// Aviation marker balls on the top wire of a span (FAA AC 70/7460-1M ch. 3): n markers equally spaced between the
// ends of the sagging wire a -> b ([e, n, h]), colors aviation orange / white / yellow alternating with orange at
// both ends, all orange when fewer than 4. Returns [{p: [e, n, h], c: 'orange'|'white'|'yellow'}].
export function markerLayout(a, b, sagRatio, n) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const sag = L * sagRatio;
  const cyc = ['orange', 'white', 'yellow'];
  const out = [];
  for (let i = 1; i <= n; i++) {
    const t = i / (n + 1);
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t - 4 * sag * t * (1 - t)];
    let c = n < 4 ? 'orange' : cyc[(i - 1) % 3];
    if (i === 1 || i === n) c = 'orange';
    out.push({ p, c });
  }
  return out;
}

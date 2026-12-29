// Track centerlines: arc-length sampled polylines in three.js world axes (x east, y up, z south). y is the formation
// level (TRACK.railTop below the top of rail). Pure math: no three.js objects.

/** Centripetal Catmull-Rom through points (alpha 0.5), `step` meters apart. Returns [[x, y, z], ...]. */
export function catmullRom(pts, step = 2) {
  if (pts.length < 3) return linearResample(pts, step);
  const out = [];
  const P = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  const tj = (ti, a, b) => ti + Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])) + 1e-9;
  for (let i = 0; i < pts.length - 1; i++) {
    let p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    // mirror the end points so the curve ends straight
    if (i === 0) p0 = [2 * p1[0] - p2[0], 2 * p1[1] - p2[1], 2 * p1[2] - p2[2]];
    if (i === pts.length - 2) p3 = [2 * p2[0] - p1[0], 2 * p2[1] - p1[1], 2 * p2[2] - p1[2]];
    const t0 = 0, t1 = tj(t0, p0, p1), t2 = tj(t1, p1, p2), t3 = tj(t2, p2, p3);
    const seg = Math.hypot(p2[0] - p1[0], p2[2] - p1[2]);
    const n = Math.max(1, Math.ceil(seg / step));
    for (let k = 0; k < n; k++) {
      const t = t1 + ((t2 - t1) * k) / n;
      const r = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const A1 = ((t1 - t) / (t1 - t0)) * p0[c] + ((t - t0) / (t1 - t0)) * p1[c];
        const A2 = ((t2 - t) / (t2 - t1)) * p1[c] + ((t - t1) / (t2 - t1)) * p2[c];
        const A3 = ((t3 - t) / (t3 - t2)) * p2[c] + ((t - t2) / (t3 - t2)) * p3[c];
        const B1 = ((t2 - t) / (t2 - t0)) * A1 + ((t - t0) / (t2 - t0)) * A2;
        const B2 = ((t3 - t) / (t3 - t1)) * A2 + ((t - t1) / (t3 - t1)) * A3;
        r[c] = ((t2 - t) / (t2 - t1)) * B1 + ((t - t1) / (t2 - t1)) * B2;
      }
      out.push(r);
    }
  }
  out.push(pts[pts.length - 1].slice(0, 3));
  return out;
}

export function linearResample(pts, step = 2) {
  const out = [pts[0].slice(0, 3)];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = step ? Math.max(1, Math.ceil(L / step)) : 1;
    for (let k = 1; k <= n; k++) { const f = k / n; out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]); }
  }
  return out;
}

const toArr = (p) => (Array.isArray(p) ? [+p[0], +(p.length > 2 ? p[1] : 0), +(p.length > 2 ? p[2] : p[1])] : [+p.x, +(p.y || 0), +p.z]);

export class TrackPath {
  /**
   * @param points [[x, y, z]] / [{x, y, z}] / [[x, z]] (y = 0)
   * @param opts.spline 'catmull' (default) | 'linear' | 'none' (keep the points as they are)
   * @param opts.step resampling step, meters (default 2)
   */
  constructor(points, opts = {}) {
    let pts = points.map(toArr).filter((p) => p.every(Number.isFinite));
    // drop repeated points
    pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]) > 1e-6);
    if (pts.length < 2) throw new Error('TrackPath needs at least two distinct points');
    const spline = opts.spline || 'catmull';
    const step = opts.step ?? 2;
    if (spline === 'catmull') pts = catmullRom(pts, step);
    else if (spline === 'linear') pts = linearResample(pts, step);
    this.n = pts.length;
    this.x = new Float64Array(this.n); this.y = new Float64Array(this.n); this.z = new Float64Array(this.n);
    this.s = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      this.x[i] = pts[i][0]; this.y[i] = pts[i][1]; this.z[i] = pts[i][2];
      if (i) this.s[i] = this.s[i - 1] + Math.hypot(this.x[i] - this.x[i - 1], this.z[i] - this.z[i - 1]);
    }
    this.length = this.s[this.n - 1];
    this.name = opts.name || '';
  }

  indexAt(s) {
    let lo = 0, hi = this.n - 1;
    s = Math.max(0, Math.min(this.length, s));
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.s[mid] <= s) lo = mid; else hi = mid; }
    return lo;
  }

  /** unit horizontal tangent at sample i (central difference) */
  tangentAt(i) {
    const a = Math.max(0, i - 1), b = Math.min(this.n - 1, i + 1);
    let tx = this.x[b] - this.x[a], tz = this.z[b] - this.z[a];
    const L = Math.hypot(tx, tz) || 1;
    return [tx / L, tz / L];
  }

  /**
   * Point at arc length s: position, unit horizontal tangent (tx, tz), left normal (nx, nz), grade (rise / run).
   * The tangent blends the two segment directions around s, so ties turn smoothly through a curve.
   */
  at(s) {
    s = Math.max(0, Math.min(this.length, s));
    const i = this.indexAt(s), j = Math.min(this.n - 1, i + 1);
    const ds = this.s[j] - this.s[i] || 1;
    const f = Math.max(0, Math.min(1, (s - this.s[i]) / ds));
    const x = this.x[i] + (this.x[j] - this.x[i]) * f;
    const y = this.y[i] + (this.y[j] - this.y[i]) * f;
    const z = this.z[i] + (this.z[j] - this.z[i]) * f;
    const ta = this.tangentAt(i), tb = this.tangentAt(j);
    let tx = ta[0] + (tb[0] - ta[0]) * f, tz = ta[1] + (tb[1] - ta[1]) * f;
    const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    // left of travel in x-east / z-south axes: rotate the tangent +90 degrees about y
    const nx = tz, nz = -tx;
    const grade = (this.y[j] - this.y[i]) / ds;
    return { x, y, z, tx, tz, nx, nz, grade, s, i };
  }

  /** signed curvature (1/m, + = curving left) at arc length s, from the tangent change over +-span */
  curvature(s, span = 4) {
    const a = this.at(s - span), b = this.at(s + span);
    const da = Math.atan2(-b.tz, b.tx) - Math.atan2(-a.tz, a.tx);
    const d = Math.atan2(Math.sin(da), Math.cos(da));
    return d / Math.max(1e-6, Math.min(this.length, s + span) - Math.max(0, s - span));
  }

  /** nearest point to (x, z): { s, d, side (+ = left), i } */
  nearest(x, z) {
    let best = { d: Infinity, s: 0, side: 0, i: 0 };
    for (let i = 0; i < this.n - 1; i++) {
      const ax = this.x[i], az = this.z[i], vx = this.x[i + 1] - ax, vz = this.z[i + 1] - az;
      const L2 = vx * vx + vz * vz || 1;
      const u = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2));
      const px = ax + vx * u, pz = az + vz * u;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) {
        const L = Math.sqrt(L2);
        // left normal (vz, -vx)/L
        const side = ((x - ax) * vz - (z - az) * vx) / L;
        best = { d, s: this.s[i] + u * L, side, i };
      }
    }
    return best;
  }

  /** points every `step` meters (or the stored samples when step is falsy), as [[x, y, z]] */
  points(step) {
    if (!step) return Array.from({ length: this.n }, (_, i) => [this.x[i], this.y[i], this.z[i]]);
    const n = Math.max(1, Math.round(this.length / step));
    return Array.from({ length: n + 1 }, (_, k) => { const a = this.at((this.length * k) / n); return [a.x, a.y, a.z]; });
  }

  slice(s0, s1) {
    s0 = Math.max(0, s0); s1 = Math.min(this.length, s1);
    const pts = [this.at(s0)];
    for (let i = 0; i < this.n; i++) if (this.s[i] > s0 && this.s[i] < s1) pts.push({ x: this.x[i], y: this.y[i], z: this.z[i] });
    pts.push(this.at(s1));
    return new TrackPath(pts, { spline: 'none' });
  }

  /** a parallel path d meters to the left (negative = right) */
  offset(d) {
    const pts = [];
    for (let i = 0; i < this.n; i++) { const [tx, tz] = this.tangentAt(i); pts.push([this.x[i] + tz * d, this.y[i], this.z[i] - tx * d]); }
    return new TrackPath(pts, { spline: 'none' });
  }

  reversed() {
    const pts = [];
    for (let i = this.n - 1; i >= 0; i--) pts.push([this.x[i], this.y[i], this.z[i]]);
    return new TrackPath(pts, { spline: 'none' });
  }

  /** axis-aligned bounds in x/z of samples i0..i1 */
  bounds(i0 = 0, i1 = this.n - 1) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = i0; i <= i1; i++) { x0 = Math.min(x0, this.x[i]); x1 = Math.max(x1, this.x[i]); z0 = Math.min(z0, this.z[i]); z1 = Math.max(z1, this.z[i]); }
    return { x0, x1, z0, z1 };
  }
}

/** A TrackPath from plain points (see TrackPath). */
export function trackPath(points, opts) { return points instanceof TrackPath ? points : new TrackPath(points, opts); }

/** A TrackPath from [east, north, up] triples. */
export function pathFromEN(points, opts) { return new TrackPath(points.map((p) => [p[0], p[2] ?? 0, -p[1]]), opts); }

// ---------------------------------------------------------------------------------------------- shape helpers
/** Points of a track shape for demos and tests: 'straight', 'curve', 's', in [x, y, z] (y = 0), along -z. */
export function shapePoints(shape = 'straight', length = 300, radius = 250) {
  const pts = [];
  const N = Math.max(2, Math.ceil(length / 4));
  if (shape === 'straight') { for (let k = 0; k <= N; k++) pts.push([0, 0, length / 2 - (length * k) / N]); return pts; }
  // curves: start along -z at (0, 0, L/2), turn left (curve) or left then right (s)
  let x = 0, z = length / 2, h = 0;
  const lead = shape === 's' ? 0.15 : 0.2;
  for (let k = 0; k <= N; k++) {
    pts.push([x, 0, z]);
    const f = k / N;
    let k1 = 0;
    if (shape === 'curve') k1 = f > lead && f < 1 - lead ? 1 / radius : 0;
    else if (shape === 's') k1 = f > lead && f < 0.5 ? 1 / radius : f >= 0.5 && f < 1 - lead ? -1 / radius : 0;
    const ds = length / N;
    h += k1 * ds;
    x -= Math.sin(h) * ds; z -= Math.cos(h) * ds;
  }
  return pts;
}

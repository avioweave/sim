// Vehicle routes (rail line, river centrelines, tour paths): arc-length sampling, nearest point, and ribbons that are
// built in chunks only near the camera (the route polyline itself is small; its 3D geometry is streamed).
import * as THREE from 'three';

export class Route {
  constructor(doc) {
    this.doc = doc;
    this.name = doc.name;
    const p = doc.points;
    this.n = p.length;
    this.e = new Float64Array(this.n);
    this.no = new Float64Array(this.n);
    this.h = new Float64Array(this.n);
    this.s = new Float64Array(this.n);
    this.hw = doc.half_width ? Float64Array.from(doc.half_width) : null;
    for (let i = 0; i < this.n; i++) {
      this.e[i] = p[i][0];
      this.no[i] = p[i][1];
      this.h[i] = p[i][2];
      if (i) this.s[i] = this.s[i - 1] + Math.hypot(this.e[i] - this.e[i - 1], this.no[i] - this.no[i - 1]);
    }
    this.length = this.s[this.n - 1];
  }

  indexAt(s) {
    let lo = 0, hi = this.n - 1;
    s = Math.max(0, Math.min(this.length, s));
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.s[mid] <= s) lo = mid; else hi = mid;
    }
    return lo;
  }

  // position, tangent (unit, local E/N), elevation, half width at arc length s
  at(s) {
    const i = this.indexAt(s);
    const j = Math.min(this.n - 1, i + 1);
    const ds = this.s[j] - this.s[i] || 1;
    const f = Math.max(0, Math.min(1, (s - this.s[i]) / ds));
    const e = this.e[i] + (this.e[j] - this.e[i]) * f;
    const n = this.no[i] + (this.no[j] - this.no[i]) * f;
    const h = this.h[i] + (this.h[j] - this.h[i]) * f;
    // smoothed tangent over +-20 m
    const a = this.point(s - 20), b = this.point(s + 20);
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const L = Math.hypot(tx, ty) || 1;
    tx /= L; ty /= L;
    const hw = this.hw ? this.hw[i] + (this.hw[j] - this.hw[i]) * f : 0;
    return { e, n, h, tx, ty, hw, i };
  }

  point(s) {
    const i = this.indexAt(s);
    const j = Math.min(this.n - 1, i + 1);
    const ds = this.s[j] - this.s[i] || 1;
    const f = Math.max(0, Math.min(1, (s - this.s[i]) / ds));
    return [this.e[i] + (this.e[j] - this.e[i]) * f, this.no[i] + (this.no[j] - this.no[i]) * f];
  }

  // nearest point to (e, n), searching around index hint (or everywhere)
  nearest(e, n, hint = -1, window = 80) {
    const a = hint < 0 ? 0 : Math.max(0, hint - window);
    const b = hint < 0 ? this.n - 2 : Math.min(this.n - 2, hint + window);
    let best = { d: Infinity };
    for (let i = a; i <= b; i++) {
      const ax = this.e[i], ay = this.no[i], bx = this.e[i + 1], by = this.no[i + 1];
      const vx = bx - ax, vy = by - ay;
      const L2 = vx * vx + vy * vy || 1;
      let u = ((e - ax) * vx + (n - ay) * vy) / L2;
      u = Math.max(0, Math.min(1, u));
      const px = ax + vx * u, py = ay + vy * u;
      const d = Math.hypot(e - px, n - py);
      if (d < best.d) {
        const L = Math.sqrt(L2);
        const side = (vx * (n - ay) - vy * (e - ax)) / L; // + = left of travel
        best = { d, i, u, s: this.s[i] + u * L, px, py, tx: vx / L, ty: vy / L, side,
                 h: this.h[i] + (this.h[i + 1] - this.h[i]) * u,
                 hw: this.hw ? this.hw[i] + (this.hw[i + 1] - this.hw[i]) * u : 0 };
      }
    }
    return best;
  }
}

// Streams ribbon geometry along a route in chunks of `chunk` points, only within `radius` of the camera.
export class RouteRibbon {
  constructor(route, builder, opts = {}) {
    this.route = route;
    this.builder = builder;   // (route, i0, i1) => THREE.Object3D
    this.chunk = opts.chunk || 120;
    this.radius = opts.radius || 2500;
    this.group = new THREE.Group();
    this.group.name = 'ribbon:' + route.name;
    this.chunks = new Map();
  }

  update(e, n) {
    const r = this.route;
    const want = new Set();
    for (let c = 0; c * this.chunk < r.n - 1; c++) {
      const i0 = c * this.chunk, i1 = Math.min(r.n - 1, i0 + this.chunk);
      const im = (i0 + i1) >> 1;
      const d = Math.hypot(r.e[im] - e, r.no[im] - n) - (r.s[i1] - r.s[i0]) / 2;
      if (d < this.radius) want.add(c);
    }
    for (const c of want) {
      if (!this.chunks.has(c)) {
        const i0 = c * this.chunk, i1 = Math.min(r.n - 1, i0 + this.chunk);
        const obj = this.builder(r, i0, i1);
        this.chunks.set(c, obj);
        this.group.add(obj);
      }
    }
    for (const [c, obj] of this.chunks) {
      if (!want.has(c)) {
        this.group.remove(obj);
        obj.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
        this.chunks.delete(c);
      }
    }
  }

  dispose() {
    for (const obj of this.chunks.values()) obj.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this.chunks.clear();
    this.group.clear();
  }
}

// strip between left/right offsets along route points i0..i1 at height y(i) + dy
export function stripGeometry(route, i0, i1, offL, offR, yOf, color) {
  const pos = [], nor = [], col = [], idx = [];
  const c = new THREE.Color(color);
  let v = 0;
  for (let i = i0; i <= i1; i++) {
    const a = Math.max(0, i - 1), b = Math.min(route.n - 1, i + 1);
    let tx = route.e[b] - route.e[a], ty = route.no[b] - route.no[a];
    const L = Math.hypot(tx, ty) || 1;
    tx /= L; ty /= L;
    const nx = -ty, ny = tx; // left normal
    const ol = typeof offL === 'function' ? offL(i) : offL;
    const or = typeof offR === 'function' ? offR(i) : offR;
    const y = yOf(i);
    const yl = Array.isArray(y) ? y[0] : y, yr = Array.isArray(y) ? y[1] : y;
    pos.push(route.e[i] + nx * ol, yl, -(route.no[i] + ny * ol));
    pos.push(route.e[i] + nx * or, yr, -(route.no[i] + ny * or));
    nor.push(0, 1, 0, 0, 1, 0);
    col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    if (i > i0) {
      idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
    }
    v += 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

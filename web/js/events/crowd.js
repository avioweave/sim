// Simple crowd for the recurring events (spectators, guests, garden visitors): one lathed body (shoes, trousers or
// skirt line, coat, shoulders) and one head, drawn as two InstancedMeshes, so a few hundred people cost 2 draw calls.
// Generic people: coat colours from a plain winter/autumn palette, varied heights, some children. No faces or logos.
import * as THREE from 'three';
import { groundY } from './recurring.js';

// lathe profile (radius, height) for a 1.75 m adult; scaled per instance
const BODY = [[0, 0], [0.12, 0], [0.13, 0.05], [0.11, 0.1], [0.12, 0.45], [0.14, 0.8], [0.17, 0.95], [0.19, 1.15],
  [0.2, 1.3], [0.19, 1.4], [0.13, 1.47], [0.06, 1.5], [0, 1.5]];
export const COATS = [0x26364f, 0x7a1f1f, 0x2f4a33, 0x4b4b52, 0x6b4a2e, 0x1d1d22, 0x8a6f3a, 0x3a5a8c, 0xb4462f, 0x5a3a5e, 0xd8d2c4, 0x2a6e6e];
const SKIN = [0xf1c6a5, 0xd9a47e, 0xb07a55, 0x7d5236, 0xe8b996, 0x5c3a24];

// deterministic 0..1 from an integer
export const rnd = (i, k = 0) => { const s = Math.sin(i * 12.9898 + k * 78.233 + 0.5) * 43758.5453; return s - Math.floor(s); };

let geos = null;
function geometries() {
  if (geos) return geos;
  const body = new THREE.LatheGeometry(BODY.map(([r, y]) => new THREE.Vector2(r, y)), 10);
  body.scale(1, 1, 0.72);   // flatter front to back
  const head = new THREE.SphereGeometry(0.105, 10, 8); head.scale(0.9, 1.1, 1); head.translate(0, 1.62, 0);
  geos = { body, head };
  return geos;
}

// points: [e, n, yaw, kind] with kind 'a' adult (default) or 'c' child; opts.coats = palette override
export class Crowd {
  constructor(points, { seed = 1, coats = COATS, name = 'event-crowd' } = {}) {
    this.points = points;
    const g = geometries(), n = points.length;
    this.body = new THREE.InstancedMesh(g.body, new THREE.MeshLambertMaterial(), n);
    this.head = new THREE.InstancedMesh(g.head, new THREE.MeshLambertMaterial(), n);
    const c = new THREE.Color();
    this.scale = points.map((p, i) => (p[3] === 'c' ? 0.62 + 0.12 * rnd(i, seed) : 0.92 + 0.13 * rnd(i, seed + 1)));
    for (let i = 0; i < n; i++) {
      this.body.setColorAt(i, c.setHex(coats[Math.floor(rnd(i, seed + 2) * coats.length)]));
      this.head.setColorAt(i, c.setHex(SKIN[Math.floor(rnd(i, seed + 3) * SKIN.length)]));
    }
    this.group = new THREE.Group();
    this.group.name = name;
    this.body.name = name + '-bodies'; this.head.name = name + '-heads';
    this.group.add(this.body, this.head);
  }
  // stand everyone on the ground; returns the coarsest terrain zoom used (callers re-place until the 1 m DEM is in)
  place(app) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    let zmin = 99;
    this.points.forEach(([e, n, yaw], i) => {
      zmin = Math.min(zmin, app.terrain.dataZAt?.(e, n) ?? 0);
      const k = this.scale[i];
      m.compose(p.set(e, groundY(app, e, n), -n), q.setFromAxisAngle(up, yaw || 0), s.set(k, k, k));
      this.body.setMatrixAt(i, m); this.head.setMatrixAt(i, m);
    });
    for (const mm of [this.body, this.head]) { mm.instanceMatrix.needsUpdate = true; mm.computeBoundingSphere(); }
    return zmin;
  }
}

// people standing along a polyline, offset to one side (curb lines for parade spectators): every `step` metres,
// `rows` deep, facing the line. side = +1 left of travel, -1 right. Skips spots for which skip(e, n) is true.
export function curbLine(pts, { offset = 5, step = 1.6, rows = 1, side = 1, seed = 3, kids = 0.25, skip = null } = {}) {
  const out = [];
  let k = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const L = Math.hypot(bx - ax, by - ay); if (L < 0.01) continue;
    const ux = (bx - ax) / L, uy = (by - ay) / L, nx = -uy * side, ny = ux * side;
    for (let s = 0; s < L; s += step) {
      for (let r = 0; r < rows; r++) {
        k++;
        if (rnd(k, seed) < 0.18) continue;   // gaps
        const jit = (rnd(k, seed + 1) - 0.5) * 0.6, o = offset + r * 0.9 + (rnd(k, seed + 2) - 0.5) * 0.3;
        const e = ax + ux * (s + jit) + nx * o, n = ay + uy * (s + jit) + ny * o;
        if (skip && skip(e, n)) continue;
        out.push([e, n, Math.atan2(nx, -ny) + (rnd(k, seed + 3) - 0.5) * 0.8, rnd(k, seed + 4) < kids ? 'c' : 'a']);
      }
    }
  }
  return out;
}

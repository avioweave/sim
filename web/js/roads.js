// Road ribbons near the camera: asphalt strips with edge and centre lines, built from the county road centrelines
// in the loaded vector tiles. The aerial imagery is too coarse (about 0.5 m per pixel) to read well at street level,
// so roads within ~700 m of the camera get crisp geometry. Pieces are draped on the DRAWN terrain surface
// (terrain.drawnHeight: the same grid, triangle split and exaggeration as the visible mesh at its current level of
// detail), every vertex sampled at its own position (both edges and the centre line, every 5 m), so edges neither
// float nor sink on side slopes. When a terrain tile under a piece changes level of detail the piece is re-draped.
// Pieces are disposed when the camera moves away.
import * as THREE from 'three';
import { roadWidthFrom } from './objmath.js';
import { Closures } from './closures.js';
// Realism audit (2027-01-01): real asphalt PBR (procedural aggregate texture + normal map, stochastic tiling so
// there's no repeat seam along a long road) from the shared library instead of a flat Lambert tint.
import { createMaterial } from '../vendor/avioweave-materials/src/index.js';

const PIECE = 160;     // metres of road per piece
const STEP = 5;        // sample spacing along the road
const NEAR = 700, FAR = 950, CAP = 260;
const LIFT = 0.12;     // metres above the drawn ground (plus polygonOffset)
// paper streets (vec attribute st): uc = under construction (fresh graded clay), pl = planned (an old rough-cut lane)
export const PAPER = {
  uc: { w: 8, c: 0x9a7650, edge: 0x6f5a3e },
  pl: { w: 6, c: 0x86806f, edge: 0x6a6656 },
};


export class Roads {
  constructor(vec, terrain) {
    this.vec = vec;
    this.terrain = terrain;
    this.group = new THREE.Group();
    this.group.name = 'roads';
    this.pieces = new Map();
    this.mat = createMaterial('asphalt', { vertexColors: true, transparent: true, opacity: 0.94,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -10, depthWrite: true });
    this.lineMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -3,
      polygonOffsetUnits: -14, fog: true, side: THREE.DoubleSide });
    this.enabled = true;
    this.tick = 0;
    this.pending = 0;
    this.closures = new Closures(vec, terrain);     // barricades / drums at the ends of paper streets
    this.group.add(this.closures.group);
  }

  update(e, n, agl) {
    if (!this.enabled || agl > 350) { this.clear(); this.closures.clear(); this.pending = 0; return; }
    if ((this.tick = (this.tick + 1) % 6) !== 0) return;   // a few times a second is plenty
    this.closures.update(e, n);
    const want = new Set();
    let built = 0;
    this.pending = 0;
    const dv = this.terrain.drawVersion || 0;
    if (dv !== this.lastDv) { this.lastDv = dv; this.redrape = true; }
    let stale = 0;
    for (const t of this.vec.tiles.values()) {
      if (t.state !== 'loaded') continue;
      const roads = t.data.roads;
      for (let ri = 0; ri < roads.length; ri++) {
        const [, , speed, c, attrs] = roads[ri];
        // split the polyline into ~PIECE m pieces by cumulative length
        let acc = 0, start = 0, pi = 0;
        for (let i = 2; i < c.length; i += 2) {
          acc += Math.hypot(c[i] - c[i - 2], c[i + 1] - c[i - 1]);
          const last = i === c.length - 2;
          if (acc >= PIECE || last) {
            const k = `${t.k}:${ri}:${pi}`;
            const mx = (c[start] + c[i]) / 2, my = (c[start + 1] + c[i + 1]) / 2;
            const d = Math.hypot(mx - e, my - n) - acc / 2;
            if (d < NEAR || (this.pieces.has(k) && d < FAR)) {
              want.add(k);
              const old = this.pieces.get(k);
              if (old && this.redrape && !this.valid(old)) {        // the ground under it changed level of detail
                stale++;
                if (built < 12) {
                  const obj = this.build(c.slice(start, i + 2), speed, attrs);
                  if (obj) {
                    this.group.remove(old); old.children.forEach((m) => m.geometry.dispose());
                    this.pieces.set(k, obj); this.group.add(obj); built++; this.redraped = (this.redraped || 0) + 1;
                  }
                }
              }
              if (!this.pieces.has(k) && this.pieces.size < CAP) {
                if (built >= 12) this.pending++;
                else {
                  const obj = this.build(c.slice(start, i + 2), speed, attrs);
                  if (obj) { this.pieces.set(k, obj); this.group.add(obj); built++; } else if (obj === null) this.pending++;
                }
              }
            }
            start = i; acc = 0; pi++;
          }
        }
      }
    }
    if (this.redrape && stale <= built) this.redrape = false;   // all re-draped (else continue next tick)
    for (const [k, obj] of this.pieces) {
      if (!want.has(k)) { this.group.remove(obj); obj.children.forEach((m) => m.geometry.dispose()); this.pieces.delete(k); }
    }
  }

  // the surface a ribbon vertex is draped on: the drawn terrain (main.js wraps this for bridge decks)
  groundAt(x, y, t) {
    return this.terrain.drawnHeight(x, y, t);
  }

  // a piece is valid while every terrain mesh it was draped on is still the one drawn
  valid(obj) {
    const T = this.terrain;
    for (const [k, mesh] of obj.userData.used) {
      const t = T.tiles.get(k);
      if (!t || t.mesh !== mesh || mesh.parent !== T.group) return false;
    }
    return true;
  }

  clear() {
    for (const obj of this.pieces.values()) { this.group.remove(obj); obj.children.forEach((m) => m.geometry.dispose()); }
    this.pieces.clear();
  }

  build(c, speed, attrs) {
    // resample the piece every STEP metres
    const pts = [[c[0], c[1]]];
    for (let i = 2; i < c.length; i += 2) {
      const ax = c[i - 2], ay = c[i - 1], bx = c[i], by = c[i + 1];
      const L = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.ceil(L / STEP));
      for (let s = 1; s <= n; s++) pts.push([ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n]);
    }
    if (pts.length < 2) return false;
    const T = this.terrain;
    const used = new Map();
    let miss = false;
    // travel direction of the piece: lets a groundAt hook (bridge decks) tell this road from one crossing under it
    const dl = Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) || 1;
    const dir = [(pts[pts.length - 1][0] - pts[0][0]) / dl, (pts[pts.length - 1][1] - pts[0][1]) / dl];
    const H = (x, y) => {
      const t = T.drawnTileAt(x, y);
      if (!t) { miss = true; return T.height(x, y, 0) + LIFT; }
      if (!used.has(t.k)) used.set(t.k, t.mesh);
      return this.groundAt(x, y, t, dir) + LIFT;
    };
    for (const [x, y] of [pts[0], pts[pts.length >> 1], pts[pts.length - 1]]) H(x, y);
    if (miss) return null;     // no terrain drawn there yet
    // width from VDOT/OSM lanes where known (else the posted speed); paint and surface from the road attributes
    const a = attrs || {};
    const mph = a.mph || speed;
    const graded = PAPER[a.st];        // planned / under-construction street: graded dirt, no paint (planned_roads.py)
    const w = graded ? graded.w : roadWidthFrom(a, speed);
    const surf = graded ? graded.c : { u: 0x857760, s: 0x4b4a47, c: 0x8c8c87 }[a.sf] ?? 0x3b3d40;
    const asphalt = new THREE.Color(surf);
    if (a.cd === 'P' || a.cd === 'V') asphalt.lerp(new THREE.Color(0x6b6862), a.cd === 'V' ? 0.4 : 0.25);   // worn
    const white = new THREE.Color(0xe8e8e2), yellow = new THREE.Color(0xd9b13a);
    const strips = [[w / 2, 0, asphalt], [0, -w / 2, asphalt]];      // centre vertex too: follows the crown / slope
    if (graded) {     // loose, darker spoil along both edges of the graded strip
      const berm = new THREE.Color(graded.edge);
      strips.push([w / 2 + 1.4, w / 2, berm], [-w / 2, -w / 2 - 1.4, berm]);
    }
    const lines = [], dashes = [];
    const paved = a.sf !== 'u' && !graded;
    if (paved && w >= 6.5) lines.push([w / 2 - 0.25, w / 2 - 0.4, white], [-w / 2 + 0.4, -w / 2 + 0.25, white]);
    let lanes = 0;
    if (paved && a.ow) {
      lanes = a.ln || (w >= 8 ? 2 : 1);
      for (let i = 1; i < lanes; i++) { const off = -w / 2 + (i * w) / lanes; dashes.push([off + 0.07, off - 0.07, white]); }
    } else if (paved) {
      lanes = a.ln || 2;
      if (lanes >= 4 || a.dv) {
        lines.push([0.3, 0.15, yellow], [-0.15, -0.3, yellow]);
        const per = Math.max(1, Math.floor(lanes / 2));
        for (let i = 1; i < per; i++) { const off = ((w / 2 - (a.dv ? 2.5 : 0)) * i) / per + (a.dv ? 2.5 : 0); dashes.push([off + 0.07, off - 0.07, white], [-off + 0.07, -off - 0.07, white]); }
      } else if (mph >= 35 && w < 11) lines.push([0.25, 0.1, yellow], [-0.1, -0.25, yellow]);
      else if (w < 11) dashes.push([0.08, -0.08, yellow]);
    }
    const g = new THREE.Group();
    const roadMesh = new THREE.Mesh(ribbon(pts, H, strips, 0), this.mat);
    roadMesh.receiveShadow = true;     // asphalt catches shadows from vehicles, trees and buildings above it
    g.add(roadMesh);
    if (lines.length) g.add(new THREE.Mesh(ribbon(pts, H, lines.map((l) => [...l, 0]), 0.03), this.lineMat));
    if (dashes.length) g.add(new THREE.Mesh(dashed(pts, H, dashes, 0.03), this.lineMat));
    if (paved && a.ow) g.add(new THREE.Mesh(arrows(pts, H, a.ow, lanes, w, 0.04), this.lineMat));
    g.userData.used = used;
    return g;
  }
}

// cumulative distance along the sampled points
function cumul(pts) {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return s;
}

// position, height and unit tangent at distance d along the sampled points
function sampleAt(pts, S, d) {
  let i = 1;
  while (i < pts.length - 1 && S[i] < d) i++;
  const u = Math.max(0, Math.min(1, (d - S[i - 1]) / ((S[i] - S[i - 1]) || 1)));
  const tx = pts[i][0] - pts[i - 1][0], ty = pts[i][1] - pts[i - 1][1], L = Math.hypot(tx, ty) || 1;
  return [pts[i - 1][0] + tx * u, pts[i - 1][1] + ty * u, 0, tx / L, ty / L];
}

function geoOf(pos, col) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

// dashed lane lines: 3 m (10 ft) dash, 9 m (30 ft) gap (MUTCD broken line)
function dashed(pts, H, strips, lift) {
  const S = cumul(pts), total = S[S.length - 1];
  const pos = [], col = [];
  for (const [ol, or, c] of strips) {
    for (let s0 = 2; s0 + 3 <= total; s0 += 12) {
      const a = sampleAt(pts, S, s0), b = sampleAt(pts, S, s0 + 3);
      const q = (p, o) => { const x = p[0] - p[4] * o, y = p[1] + p[3] * o; return [x, H(x, y) + lift, -y]; };
      const A = q(a, ol), B = q(a, or), C2 = q(b, ol), D = q(b, or);
      pos.push(...A, ...B, ...C2, ...B, ...D, ...C2);
      for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
    }
  }
  return geoOf(pos, col);
}

// painted one-way arrows every 50 m in each lane, pointing along the direction of travel (dir +1 = point order)
function arrows(pts, H, dir, lanes, w, lift) {
  const S = cumul(pts), total = S[S.length - 1];
  const pos = [], col = [];
  // arrow outline in (along, across) metres, tip at +along
  const shape = [[-1.8, -0.15], [0.4, -0.15], [0.4, 0.15], [-1.8, -0.15], [0.4, 0.15], [-1.8, 0.15], [0.4, -0.5], [1.6, 0], [0.4, 0.5]];
  for (let s0 = 25; s0 < total - 5; s0 += 50) {
    const p = sampleAt(pts, S, s0);
    const tx = p[3] * dir, ty = p[4] * dir, nx = -ty, ny = tx;
    for (let l = 0; l < lanes; l++) {
      const off = -w / 2 + ((l + 0.5) * w) / lanes;
      for (const [al, ac] of shape) {
        const e = p[0] + tx * al + nx * ac - p[4] * off * 1, n = p[1] + ty * al + ny * ac + p[3] * off;
        pos.push(e, H(e, n) + lift, -n);
        col.push(0.91, 0.91, 0.89);
      }
    }
  }
  return geoOf(pos, col);
}

function ribbon(pts, H, strips, lift) {
  const pos = [], col = [], nor = [], idx = [], uv = [];
  let v = 0;
  for (const [ol, or, color] of strips) {
    let dist = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1];
      const L = Math.hypot(tx, ty) || 1;
      tx /= L; ty /= L;
      const nx = -ty, ny = tx;
      const xl = pts[i][0] + nx * ol, yl = pts[i][1] + ny * ol, xr = pts[i][0] + nx * or, yr = pts[i][1] + ny * or;
      pos.push(xl, H(xl, yl) + lift, -yl, xr, H(xr, yr) + lift, -yr);
      col.push(color.r, color.g, color.b, color.r, color.g, color.b);
      nor.push(0, 1, 0, 0, 1, 0);
      if (i > 0) dist += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      uv.push(dist / 4, 0, dist / 4, 1);     // meters/4 so asphalt's stochastic tiling gets real variation along the road
      if (i > 0) idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
      v += 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

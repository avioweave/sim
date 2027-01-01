// Feature PTiles loaded in a ring around the camera: vectors (z14), buildings (z15), trees (z15).
// Each layer keeps only the tiles within its radius (nearest first, capped); others are disposed.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/three/addons/utils/BufferGeometryUtils.js';
import { tileBox, key, makeCoverage, fromEnu, enu, latlngToTile, tileLat, tileLng } from './geo.js';
import { inClearing, clearingBox } from './trees/clearing.js';

export class RingLayer {
  constructor(name, manifest, opts) {
    this.name = name;
    this.layer = manifest.layers[name];
    this.cov = makeCoverage(this.layer.coverage);
    this.z = opts.z ?? this.layer.zooms[0];
    this.base = opts.base || '';
    this.radius = opts.radius;
    this.cap = opts.cap;
    this.tiles = new Map();
    this.active = 0;
    this.maxActive = opts.maxActive || 4;
    this.stats = { requested: 0, loaded: 0, failed: 0, evicted: 0, resident: 0 };
    this.group = new THREE.Group();
    this.group.name = name;
    this.enabled = true;
  }

  wanted(e, n, radius) {
    const [lat, lng] = fromEnu(e, n);
    const [cx, cy] = latlngToTile(lat, lng, this.z);
    const box = tileBox(this.z, cx, cy);
    const size = box[2] - box[0];
    const r = Math.ceil(radius / size) + 1;
    const out = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx, y = cy + dy;
        if (!this.cov.has(this.z, x, y)) continue;
        const [e0, n0, e1, n1] = tileBox(this.z, x, y);
        const d = Math.hypot(Math.max(e0 - e, 0, e - e1), Math.max(n0 - n, 0, n - n1));
        if (d <= radius) out.push({ x, y, d });
      }
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, this.cap);
  }

  update(e, n, radius, ctx) {
    this.ctx = ctx;
    if (!this.enabled) radius = -1;
    const want = radius >= 0 ? this.wanted(e, n, radius) : [];
    const keep = new Set();
    for (const w of want) {
      const k = key(this.z, w.x, w.y);
      keep.add(k);
      let t = this.tiles.get(k);
      if (!t) {
        t = { k, x: w.x, y: w.y, z: this.z, state: 'new', obj: null, data: null, d: w.d };
        this.tiles.set(k, t);
      }
      t.d = w.d;
      if (t.state === 'new' && this.active < this.maxActive) this.load(t);
      if (t.state === 'loaded' && !t.obj && !t.built) this.tryBuild(t, ctx);
    }
    for (const [k, t] of this.tiles) {
      if (!keep.has(k) && t.state !== 'loading') {
        this.dispose(t);
        this.tiles.delete(k);
        this.stats.evicted++;
      }
    }
    this.stats.resident = this.tiles.size;
  }

  async load(t) {
    t.state = 'loading';
    this.active++;
    this.stats.requested++;
    try {
      const url = this.base + this.layer.url.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
      const r = await fetch(url);
      if (!r.ok) throw new Error(r.status);
      t.data = url.endsWith('.json') ? await r.json() : await r.arrayBuffer();
      t.state = 'loaded';
      this.stats.loaded++;
    } catch (e) {
      t.state = 'failed';
      this.stats.failed++;
    } finally {
      this.active--;
    }
  }

  // rebuild now every built tile a clearing touches (a clearing added or removed at runtime: trees/clearing.js)
  rebuildClearing(k) {
    if (!this.ctx) return 0;
    const [a0, b0, a1, b1] = clearingBox(k);
    let n = 0;
    for (const t of this.tiles.values()) {
      if (!t.built || !t.data) continue;
      const [e0, n0, e1, n1] = tileBox(t.z, t.x, t.y);
      if (e1 < a0 || e0 > a1 || Math.max(n0, n1) < b0 || Math.min(n0, n1) > b1) continue;
      this.dispose(t);
      t.built = false;
      this.tryBuild(t, this.ctx);
      n++;
    }
    return n;
  }

  tryBuild(t, ctx) {
    const t0 = performance.now();
    const obj = this.build(t, ctx);
    const ms = performance.now() - t0;
    if (ms > 200) (window.__slow ||= []).push(`${this.name} build ${t.k} ${ms.toFixed(0)} ms`);
    if (obj === null) return;      // not yet (terrain heights missing)
    t.built = true;
    t.obj = obj;
    if (obj) this.group.add(obj);
  }

  dispose(t) {
    if (t.obj) {
      this.group.remove(t.obj);
      t.obj.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map?.dispose(); m.dispose(); });
      });
      t.obj = null;
    }
  }

  pending() {
    let n = this.active;
    for (const t of this.tiles.values()) if (t.state === 'new' || (t.state === 'loaded' && !t.built)) n++;
    return n;
  }
}

// ---------------------------------------------------------------- vectors (labels, water, road data)
export class VectorLayer extends RingLayer {
  constructor(manifest, opts) {
    super('vec', manifest, { radius: 3000, cap: 40, ...opts });
    this.waterMat = new THREE.MeshPhongMaterial({ color: 0x2f5f74, specular: 0x8fb4c8, shininess: 90, transparent: true,
      opacity: 0.88, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, depthWrite: true });
    this.labelCache = new Map();
    this.showLabels = true;
  }

  build(t, ctx) {
    const d = t.data;
    const g = new THREE.Group();
    t.waterTodo = d.water.map((_, i) => i);
    t.waterTick = 0;
    // labels (sprites) for places, peaks, viewpoints, landings
    if (this.showLabels) {
      for (const [kind, name, e, n] of d.pts) {
        if (!(kind.startsWith('place:') || kind === 'peak' || kind === 'viewpoint' || kind === 'landing' || kind === 'poi')) continue;
        if (kind === 'place:neighbourhood' || kind === 'place:isolated_dwelling' || kind === 'place:plot') continue;
        const h = ctx.terrain.heightRaw(e, n);
        if (h === null) return null;
        const sp = makeLabel(name, kind);
        const y = ctx.terrain.href + (h - ctx.terrain.href) * ctx.terrain.exag;
        sp.position.set(e, y + (kind.startsWith('place:') ? 60 : 30), -n);
        sp.userData.kind = kind;
        g.add(sp);
      }
    }
    return g;
  }

  update(e, n, radius, ctx) {
    super.update(e, n, radius, ctx);
    // drape water polygons once full-resolution terrain is loaded under them (checked a few times a second)
    for (const t of this.tiles.values()) {
      if (!t.obj || !t.waterTodo || !t.waterTodo.length) continue;
      if ((t.waterTick = (t.waterTick + 1) % 12) !== 0) continue;
      const left = [];
      for (const i of t.waterTodo) {
        const t0 = performance.now();
        const m = this.buildWater(t.data.water[i], ctx);
        const ms = performance.now() - t0;
        if (ms > 200) (window.__slow ||= []).push(`water ${t.k}:${i} ${ms.toFixed(0)} ms verts ${t.data.water[i][0].length / 2}`);
        if (m === null) left.push(i);
        else if (m) { m.name = 'water:' + t.k + ':' + i; t.obj.add(m); }
      }
      t.waterTodo = left;
    }
  }

  buildWater(rings, ctx) {
    const outer = ringPts(rings[0]);
    if (outer.length < 3) return false;
    const holes = rings.slice(1).map(ringPts).filter((h) => h.length >= 3);
    // quick coverage test on the bounding box corners and centre
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of outer) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    for (const [px, py] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, (y0 + y1) / 2]]) {
      if (ctx.terrain.dataZAt(px, py) < 15) return null;
    }
    const all = outer.concat(...holes);
    const pos = new Float32Array(all.length * 3);
    for (let i = 0; i < all.length; i++) {
      const h = ctx.terrain.heightRaw(all[i].x, all[i].y);
      if (h === null) return null;
      pos[i * 3] = all[i].x;
      pos[i * 3 + 1] = ctx.terrain.href + (h - ctx.terrain.href) * ctx.terrain.exag + 0.6;
      pos[i * 3 + 2] = -all[i].y;
    }
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(outer, holes); } catch (e) { return false; }
    const idx = [];
    for (const tri of tris) pushUp(idx, all, tri, 0);
    const nor = new Float32Array(all.length * 3);
    for (let i = 0; i < all.length; i++) nor[i * 3 + 1] = 1;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, this.waterMat);
  }

  dispose(t) {
    if (t.obj) {
      this.group.remove(t.obj);
      t.obj.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
        if (o.isSprite) o.material.dispose();   // label textures are shared (cached)
      });
      t.obj = null;
    }
  }

  // is the vector tile that contains z15 tile (z, x, y) loaded (or known empty)?
  coversLoaded(z, x, y) {
    const d = z - this.z;
    const vx = x >> d, vy = y >> d;
    if (!this.cov.has(this.z, vx, vy)) return true;
    const t = this.tiles.get(key(this.z, vx, vy));
    return !!t && (t.state === 'loaded' || t.state === 'failed');
  }

  // fast "is there a road centreline within r metres" using a per-tile 25 m grid of road segments
  nearRoad(e, n, r) {
    for (const t of this.tiles.values()) {
      if (t.state !== 'loaded') continue;
      if (!t.box) t.box = tileBox(t.z, t.x, t.y);
      if (e < t.box[0] - r - 3 || e > t.box[2] + r + 3 || n < t.box[1] - r - 3 || n > t.box[3] + r + 3) continue;
      if (!t.grid) t.grid = buildSegGrid(t.data.roads.map((r) => r[3]).concat(t.data.rail.map((c) => ({ rail: c }))));
      const g = t.grid;
      const ci = Math.floor(e / 25), cj = Math.floor(n / 25);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const segs = g.get((ci + di) * 100003 + (cj + dj));
        if (!segs) continue;
        for (let k = 0; k < segs.length; k += 5) {
          const ax = segs[k], ay = segs[k + 1], bx = segs[k + 2], by = segs[k + 3];
          const rr = segs[k + 4] ? r + 7 : r;   // railway: wider clearance
          const vx = bx - ax, vy = by - ay;
          const L2 = vx * vx + vy * vy || 1;
          let u = ((e - ax) * vx + (n - ay) * vy) / L2;
          u = u < 0 ? 0 : u > 1 ? 1 : u;
          const dx = e - ax - vx * u, dy = n - ay - vy * u;
          if (dx * dx + dy * dy < rr * rr) return true;
        }
      }
    }
    return false;
  }

  // nearest road (name, distance, tangent) to a point, from loaded tiles
  nearestRoad(e, n, maxD = 60) {
    let best = null;
    for (const t of this.tiles.values()) {
      if (t.state !== 'loaded') continue;
      for (const [name, cls, speed, c, attrs] of t.data.roads) {
        for (let i = 0; i + 3 < c.length; i += 2) {
          const ax = c[i], ay = c[i + 1], bx = c[i + 2], by = c[i + 3];
          const vx = bx - ax, vy = by - ay;
          const L2 = vx * vx + vy * vy || 1;
          let u = ((e - ax) * vx + (n - ay) * vy) / L2;
          u = Math.max(0, Math.min(1, u));
          const px = ax + vx * u, py = ay + vy * u;
          const dd = Math.hypot(e - px, n - py);
          if (dd < maxD && (!best || dd < best.d)) {
            const L = Math.sqrt(L2);
            best = { name, cls, speed, d: dd, px, py, tx: vx / L, ty: vy / L, attrs: attrs || null };
          }
        }
      }
    }
    return best;
  }

  nearestPlace(e, n) {
    let best = null;
    for (const t of this.tiles.values()) {
      if (t.state !== 'loaded') continue;
      for (const [kind, name, pe, pn] of t.data.pts) {
        if (!kind.startsWith('place:') || kind === 'place:plot') continue;
        const dd = Math.hypot(pe - e, pn - n);
        if (!best || dd < best.d) best = { name, kind, d: dd };
      }
    }
    return best;
  }
}

function buildSegGrid(lines) {
  const g = new Map();
  for (const item of lines) {
    const rail = !Array.isArray(item);
    const c = rail ? item.rail : item;
    for (let i = 0; i + 3 < c.length; i += 2) {
      const ax = c[i], ay = c[i + 1], bx = c[i + 2], by = c[i + 3];
      const L = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(1, Math.ceil(L / 12));
      const seen = new Set();
      for (let s = 0; s <= steps; s++) {
        const x = ax + ((bx - ax) * s) / steps, y = ay + ((by - ay) * s) / steps;
        const k = Math.floor(x / 25) * 100003 + Math.floor(y / 25);
        if (seen.has(k)) continue;
        seen.add(k);
        let a = g.get(k);
        if (!a) g.set(k, (a = []));
        a.push(ax, ay, bx, by, rail ? 1 : 0);
      }
    }
  }
  return g;
}

// push a triangle so it faces up in world space (x = e, z = -n): counter-clockwise in (e, n)
function pushUp(idx, pts, tri, off) {
  const a = pts[tri[0]], b = pts[tri[1]], c = pts[tri[2]];
  const cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (cr >= 0) idx.push(off + tri[0], off + tri[1], off + tri[2]);
  else idx.push(off + tri[0], off + tri[2], off + tri[1]);
}

function ringPts(flat) {
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push(new THREE.Vector2(flat[i], flat[i + 1]));
  return out;
}

const labelTexCache = new Map();
export function makeLabel(text, kind) {
  const k = kind + '|' + text;
  let tex = labelTexCache.get(k);
  const big = kind.startsWith('place:') && !kind.endsWith('locality') && !kind.endsWith('hamlet');
  if (!tex) {
    const c = document.createElement('canvas');
    const fs = big ? 44 : 34;
    const ctx2 = c.getContext('2d');
    ctx2.font = `600 ${fs}px system-ui, sans-serif`;
    const w = Math.ceil(ctx2.measureText(text).width) + 28;
    c.width = w; c.height = fs + 22;
    const g = c.getContext('2d');
    g.font = `600 ${fs}px system-ui, sans-serif`;
    g.fillStyle = 'rgba(12,16,22,0.62)';
    roundRect(g, 0, 0, c.width, c.height, 12);
    g.fill();
    g.fillStyle = kind === 'peak' ? '#ffe7b0' : kind === 'landing' ? '#9fe0ff' : '#ffffff';
    g.textBaseline = 'middle';
    g.fillText(text, 14, c.height / 2 + 1);
    tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData = { w: c.width, h: c.height };
    labelTexCache.set(k, tex);
    if (labelTexCache.size > 400) { const first = labelTexCache.keys().next().value; labelTexCache.get(first).dispose(); labelTexCache.delete(first); }
  }
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true, sizeAttenuation: false, fog: false });
  mat.map = tex;
  const sp = new THREE.Sprite(mat);
  const s = big ? 0.00042 : 0.00034;
  sp.scale.set(tex.userData.w * s, tex.userData.h * s, 1);
  sp.center.set(0.5, 0);
  sp.renderOrder = 10;
  // sprite materials share the cached texture: do not dispose it with the tile
  sp.material.map.userData.shared = true;
  return sp;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// ---------------------------------------------------------------- buildings
const BLD_COLORS = [0xd8d2c6, 0xc9c2b4, 0xb9b2a6, 0xd6c7b0, 0xc4b8a8, 0xa9a29a, 0xe0dbd2, 0xb8aa98];
const ROOF_COLORS = [0x6e6a66, 0x5a5652, 0x7c746c, 0x4e4a48, 0x8a8076, 0x6a5e56];

export class BuildingLayer extends RingLayer {
  constructor(manifest, opts) {
    super('bld', manifest, { radius: 2500, cap: 60, ...opts });
    // realism audit (2027-01-01): was MeshLambertMaterial -- PBR roughness plus real cast/receive shadow (mesh.*
    // below) instead of the flat gray-box look the audit's screenshot caught. Stays a single batched vertex-colour
    // mesh per tile (thousands of real building footprints per county) rather than per-building avioweave/buildings
    // meshes: that package builds one richly-detailed mesh per building, which is the right tradeoff for a handful
    // of showcase buildings but not for an entire live county's footprint count at interactive frame rate -- see
    // AUDIT.md for the honest scope note on this.
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
    // night: lit windows on walls (a procedural pattern in world space: floors every 3.2 m, windows every 3 m along
    // the wall; about 40 % lit, chosen by a hash of the window cell)
    this.nightU = { value: 0 };
    this.mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = this.nightU;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying vec3 vWPos; varying vec3 vWNrm;\nfloat wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }')
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>
          if (uNight > 0.5 && abs(vWNrm.y) < 0.5) {
            float u = abs(vWNrm.x) > abs(vWNrm.z) ? vWPos.z : vWPos.x;
            vec2 cell = floor(vec2(u / 3.0, vWPos.y / 3.2));
            vec2 f = fract(vec2(u / 3.0, vWPos.y / 3.2));
            float inWin = step(0.28, f.x) * step(f.x, 0.72) * step(0.38, f.y) * step(f.y, 0.78);
            float lit = step(0.6, wHash(cell + floor(vWPos.xz / 40.0) * 7.0));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.78, 0.42) * (0.75 + 0.25 * wHash(cell * 1.7)), inWin * lit);
          }`);
    };
  }

  setNight(on) { this.nightU.value = on ? 1 : 0; }

  build(t, ctx) {
    const items = t.data.b;
    if (!items.length) return false;
    const pos = [], col = [], idx = [];
    const c = new THREE.Color();
    const ex = ctx.terrain.exag, href = ctx.terrain.href;
    let vi = 0;
    for (let bi = 0; bi < items.length; bi++) {
      const [base, height, est, flat] = items[bi];
      const n = flat.length / 2;
      if (n < 3) continue;
      const y0 = href + (base - href) * ex - 1.0;
      const y1 = href + (base - href) * ex + height;
      const hsh = (Math.abs(Math.round(flat[0] * 7 + flat[1] * 13)) + bi) >>> 0;
      c.setHex(BLD_COLORS[hsh % BLD_COLORS.length]);
      const wr = c.r, wg = c.g, wb = c.b;
      // walls
      const area = ringArea(flat);
      const ccw = area > 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        let ax = flat[2 * i], ay = flat[2 * i + 1], bx = flat[2 * j], by = flat[2 * j + 1];
        if (!ccw) { [ax, bx] = [bx, ax]; [ay, by] = [by, ay]; }
        const shade = 0.78 + 0.22 * Math.abs(Math.sin(Math.atan2(by - ay, bx - ax) + 0.6));
        pos.push(ax, y0, -ay, bx, y0, -by, bx, y1, -by, ax, y1, -ay);
        for (let k = 0; k < 4; k++) col.push(wr * shade, wg * shade, wb * shade);
        idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
        vi += 4;
      }
      // roof
      const pts = [];
      for (let i = 0; i < n; i++) pts.push(new THREE.Vector2(flat[2 * i], flat[2 * i + 1]));
      let tris;
      try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch (e) { tris = []; }
      c.setHex(ROOF_COLORS[hsh % ROOF_COLORS.length]);
      for (const p of pts) { pos.push(p.x, y1, -p.y); col.push(c.r, c.g, c.b); }
      for (const tri of tris) pushUp(idx, pts, tri, vi);
      vi += pts.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    const g2 = geo.toNonIndexed();
    geo.dispose();
    g2.computeVertexNormals();
    const mesh = new THREE.Mesh(g2, this.mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'bld:' + t.k;
    mesh.userData.count = items.length;
    mesh.userData.lidar = items.filter((b) => b[2] === 0).length;
    return mesh;
  }

  dispose(t) {
    if (t.obj) { this.group.remove(t.obj); t.obj.geometry.dispose(); t.obj = null; }
  }
}

function ringArea(flat) {
  let a = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += flat[2 * i] * flat[2 * j + 1] - flat[2 * j] * flat[2 * i + 1];
  }
  return a / 2;
}

// ---------------------------------------------------------------- trees
export class TreeLayer extends RingLayer {
  constructor(manifest, opts) {
    super('tree', manifest, { radius: 1800, cap: 30, ...opts });
    this.href = manifest.tree_href_m;
    this.perTile = 3000;
    const foliage = new THREE.ConeGeometry(1, 1, 7, 1);
    foliage.translate(0, 0.62, 0);
    foliage.scale(1, 1.0, 1);
    const blob = new THREE.IcosahedronGeometry(1, 1);
    blob.scale(1, 0.36, 1);
    blob.translate(0, 0.62, 0);
    const trunk = new THREE.CylinderGeometry(0.05, 0.08, 0.34, 5);
    trunk.translate(0, 0.17, 0);
    const paint = (g, r, gg, b) => {
      const n = g.getAttribute('position').count;
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[3 * i] = r; a[3 * i + 1] = gg; a[3 * i + 2] = b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      return g.index ? g.toNonIndexed() : g;
    };
    this.geoConifer = mergeGeometries([paint(foliage.clone(), 1, 1, 1), paint(trunk.clone(), 0.45, 0.32, 0.22)]);
    this.geoBroad = mergeGeometries([paint(blob, 1, 1, 1), paint(trunk, 0.45, 0.32, 0.22)]);
    // realism audit (2027-01-01): simple cone/blob trees (the manifest's fallback when no 'flora' tile layer is
    // published) were the "simple green cones, no shading" trees flagged by the live screenshot -- Standard +
    // cast/receive shadow instead of flat Lambert.
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  }

  build(t, ctx) {
    const buf = t.data;
    const n = buf.byteLength / 8;
    if (!n) return false;
    // wait for the road vectors under this tile so trees are not planted on roads
    if (ctx.vec && !ctx.vec.coversLoaded(t.z, t.x, t.y)) return null;
    const dv = new DataView(buf);
    const z = t.z;
    const lat0 = tileLat(t.y, z), lat1 = tileLat(t.y + 1, z);
    const lng0 = tileLng(t.x, z), lng1 = tileLng(t.x + 1, z);
    const [e0, n0] = enu(lat0, lng0);
    const [e1, n1] = enu(lat1, lng1);
    const step = Math.max(1, Math.ceil(n / this.perTile));
    const count = Math.ceil(n / step);
    const g = new THREE.Group();
    const conifer = new THREE.InstancedMesh(this.geoConifer, this.mat, count);
    const broad = new THREE.InstancedMesh(this.geoBroad, this.mat, count);
    conifer.castShadow = true; conifer.receiveShadow = true;
    broad.castShadow = true; broad.receiveShadow = true;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const c = new THREE.Color();
    let ic = 0, ib = 0;
    const ex = ctx.terrain.exag, href = ctx.terrain.href;
    for (let i = 0; i < n; i += step) {
      const o = i * 8;
      const fx = dv.getUint16(o, true) / 65535, fy = dv.getUint16(o + 2, true) / 65535;
      const gdm = dv.getInt16(o + 4, true);
      const h = dv.getUint8(o + 6), crown = dv.getUint8(o + 7) / 10;
      // fractional tile position -> local metres (latitude spacing is linear enough within a z15 tile)
      const e = e0 + (e1 - e0) * fx;
      const nn = n0 + (n1 - n0) * fy;
      const gh = this.href + gdm / 10;   // ground from the 10 m DEM, stored per tree
      const y = href + (gh - href) * ex - 0.3;
      const r = (i * 2654435761) >>> 0;
      const isConifer = (r % 100) < 38;
      p.set(e, y, -nn);
      q.setFromAxisAngle(UP, (r % 628) / 100);
      if (ctx.vec && ctx.vec.nearRoad(e, nn, 4.5 + crown * 0.5)) continue;   // keep roads and the railway clear
      if (inClearing(this.clear, e, nn)) continue;   // landmark and event clearings (trees/clearing.js)
      // crowns: broadleaf about a third as wide as tall, conifers narrower
      const w = isConifer ? Math.max(crown * 0.7, 0.15 * h) : Math.max(crown * 0.9, 0.26 * h);
      s.set(w, h, w);
      m.compose(p, q, s);
      const v = 0.75 + ((r >> 8) % 40) / 100;
      // colours chosen to sit with the leaf-off VBMP imagery: dark evergreens, muted olive / brown broadleaf crowns
      if (isConifer) {
        c.setRGB(0.12 * v, 0.21 * v, 0.13 * v);
        conifer.setMatrixAt(ic, m); conifer.setColorAt(ic, c); ic++;
      } else {
        const b = ((r >> 4) % 100) / 100;
        c.setRGB((0.30 + 0.06 * b) * v, (0.29 - 0.03 * b) * v, (0.19 - 0.02 * b) * v);
        broad.setMatrixAt(ib, m); broad.setColorAt(ib, c); ib++;
      }
    }
    conifer.count = ic; broad.count = ib;
    for (const im of [conifer, broad]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.visible = im.count > 0;
      g.add(im);
    }
    g.name = 'trees:' + t.k;
    g.userData.count = ic + ib;
    return g;
  }

  dispose(t) {
    if (t.obj) {
      this.group.remove(t.obj);
      t.obj.children.forEach((im) => im.dispose());
      t.obj = null;
    }
  }
}

const UP = new THREE.Vector3(0, 1, 0);

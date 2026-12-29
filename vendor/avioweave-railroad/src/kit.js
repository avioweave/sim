// Small geometry kit: collect transformed primitives per material key and merge them into one mesh per material
// (few draw calls), box beams between two points, shared materials. Merging is done here (no three/addons import),
// so the library loads the same from npm, a vendored copy or a CDN.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

/** Merge non-indexed or indexed geometries (position + normal + uv [+ color]) into one non-indexed geometry. */
export function mergeGeometries(list, withColor = false) {
  const geos = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of geos) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = withColor ? new Float32Array(n * 3) : null;
  let o = 0;
  for (const g of geos) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, c * 3), o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array.subarray(0, c * 3), o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, c * 2), o * 2);
    if (col) { if (g.attributes.color) col.set(g.attributes.color.array.subarray(0, c * 3), o * 3); else col.fill(1, o * 3, (o + c) * 3); }
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

/** Collects primitives per material key; merged() -> { key: BufferGeometry }; meshes(mats) -> THREE.Group. */
export class Parts {
  constructor() { this.by = new Map(); }
  add(key, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, color = null) {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(sx, sy, sz));
    return this.addMatrix(key, geo, _m, color);
  }
  addMatrix(key, geo, matrix, color = null) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(matrix);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (color) {
      const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    if (!this.by.has(key)) this.by.set(key, []);
    this.by.get(key).push(g);
    return g;
  }
  box(key, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, color = null) { return this.add(key, BOX, x, y, z, rx, ry, rz, w, h, d, color); }
  cyl(key, r1, r2, h, x, y, z, rx = 0, ry = 0, rz = 0, seg = 10, color = null) { return this.add(key, new THREE.CylinderGeometry(r1, r2, h, seg), x, y, z, rx, ry, rz, 1, 1, 1, color); }
  /** a box of section w x h from point a to point b (Vector3-likes) */
  beam(key, a, b, w, h, color = null) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L = Math.hypot(dx, dy, dz);
    if (L < 1e-3) return null;
    _p.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    const dir = new THREE.Vector3(dx / L, dy / L, dz / L);
    _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    // keep the beam's local x horizontal (no roll), so wide flat members lie flat
    const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(_q);
    const want = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir);
    if (want.lengthSq() > 1e-8) {
      want.normalize();
      const ang = Math.atan2(new THREE.Vector3().crossVectors(xAxis, want).dot(dir), xAxis.dot(want));
      _q.premultiply(new THREE.Quaternion().setFromAxisAngle(dir, ang));
    }
    _m.compose(_p, _q, _s.set(w, h, L));
    return this.addMatrix(key, BOX, _m, color);
  }
  get size() { let n = 0; for (const l of this.by.values()) n += l.length; return n; }
  merged() {
    const out = {};
    for (const [k, list] of this.by) out[k] = mergeGeometries(list, list.some((g) => g.attributes.color));
    return out;
  }
  /** one Mesh per material key; mats[key] is a Material (or a function key -> Material) */
  meshes(mats, name = '') {
    const grp = new THREE.Group();
    grp.name = name;
    for (const [k, g] of Object.entries(this.merged())) {
      const m = typeof mats === 'function' ? mats(k) : mats[k];
      if (!m) throw new Error('no material for part key ' + k);
      const mesh = new THREE.Mesh(g, m);
      mesh.name = k;
      grp.add(mesh);
    }
    return grp;
  }
}

export const BOX = new THREE.BoxGeometry(1, 1, 1);

// shared Lambert materials by color (+ options); never disposed by builders
const MATS = new Map();
export function lambert(color, opts = {}) {
  const key = color + JSON.stringify(opts, (k, v) => (v && v.isTexture ? v.uuid : v));
  if (!MATS.has(key)) MATS.set(key, new THREE.MeshLambertMaterial({ color, ...opts }));
  return MATS.get(key);
}
export function basic(color, opts = {}) {
  const key = 'b' + color + JSON.stringify(opts, (k, v) => (v && v.isTexture ? v.uuid : v));
  if (!MATS.has(key)) MATS.set(key, new THREE.MeshBasicMaterial({ color, ...opts }));
  return MATS.get(key);
}

/** Dispose the geometries of a built object, keeping shared ones (BOX, userData.sharedGeo). */
export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry && o.geometry !== BOX && !o.userData.sharedGeo) o.geometry.dispose();
    if (o.isInstancedMesh) o.dispose?.();
  });
}

/** Yaw (rotation.y) that turns local -z to point along the horizontal direction (tx, tz). */
export function yawOf(tx, tz) { return Math.atan2(-tx, -tz); }

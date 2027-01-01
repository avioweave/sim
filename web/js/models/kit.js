// Shared helpers for the v2 models: a geometry "kit" that merges every part drawn with the same material into one
// mesh (few draw calls: a v2 reindeer is ~10 meshes where v1 was 44), lofted and tapered shapes, and LOD wrappers.
// Pure three.js (no addons, so Blueprint Hold's symlinked copy imports nothing outside web/js).
import * as THREE from 'three';

export const V = (x, y, z) => new THREE.Vector3(x, y, z);

// PBR pass (realism audit, 2027-01-01): every v2 model (car, train, plane, bus, santa team, ...) is built through
// these two helpers, so swapping them from Lambert/Phong to MeshStandardMaterial here is the single highest-leverage
// fix for the "flat, unlit" look flagged across the whole model set. Call sites keep passing Phong-era
// `shininess`/`specular` (and Lambert callers pass neither) unchanged -- translated here to roughness/metalness so
// no caller needs editing. `lam`/`phong` names are kept (many call sites) even though both now build Standard
// materials; only the glossiness mapping differs to preserve each part's relative look (matte vs. shiny trim).
const _shininessToRoughness = (s) => Math.min(0.92, Math.max(0.05, 1 - Math.sqrt(Math.min(128, Math.max(0, s)) / 128)));
export const lam = (color, o = {}) => {
  const { shininess, specular, ...rest } = o;
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...rest });
};
export const phong = (color, o = {}) => {
  const { shininess = 40, specular, ...rest } = o;
  const roughness = _shininessToRoughness(shininess);
  // a light/near-white specular tint at high shininess (chrome, glass) reads as a metal/clearcoat response; a dark
  // grey specular (most trim) stays a dielectric with just a tighter highlight via lower roughness.
  const specLum = specular == null ? 0 : (((specular >> 16) & 255) + ((specular >> 8) & 255) + (specular & 255)) / 765;
  const metalness = specular != null && shininess >= 90 ? Math.min(0.85, specLum) : 0;
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...rest });
};

// PBR pass continuation (realism audit follow-up, 2027-01-02): small always-lit indicator parts (nav/strobe/
// beacon/tail/landing lights, lamp lenses) across several v2 models used raw MeshBasicMaterial outside the
// lam/phong helpers above, so the first pass's kit.js fix never reached them. Same low-risk approach: one shared
// helper, call sites unchanged in shape. `emissive` (not just `color`) keeps the "lit bulb" look under the real
// directional sun instead of going flat/dark like a plain Standard material would.
export const glow = (color, o = {}) => {
  const { emissiveIntensity = 1.1, roughness = 0.35, metalness = 0, ...rest } = o;
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity, roughness, metalness, ...rest });
};

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();

// transform a geometry in place: position, Euler rotation (XYZ), scale
export function xf(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)));
  return geo;
}

// a cylinder/cone from a to b (radius ra at a, rb at b)
export function rodGeo(a, b, ra, rb = ra, seg = 8, open = false) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(rb, ra, d.length(), seg, 1, open);
  _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  g.applyMatrix4(_m.compose(a.clone().addScaledVector(d, 0.5), _q, _s.set(1, 1, 1)));
  return g;
}

// tube along a curve whose radius goes r0 -> r1 (TubeGeometry is constant radius)
export function taperTube(points, r0, r1, tubular = 16, radial = 6, closed = false) {
  const curve = points.isCurve ? points : new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubular, false);
  const pos = [], nrm = [], uv = [], idx = [];
  const P = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular;
    curve.getPointAt(t, P);
    const r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      N.copy(frames.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      pos.push(P.x + N.x * r, P.y + N.y * r, P.z + N.z * r); nrm.push(N.x, N.y, N.z); uv.push(j / radial, t);
    }
  }
  for (let i = 0; i < tubular; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);   // outward: (angle step) x (tangent) = N
  }
  if (closed) {   // cap the thin end with a point
    const c = pos.length / 3; curve.getPointAt(1, P); pos.push(P.x, P.y, P.z); nrm.push(...frames.tangents[tubular].toArray()); uv.push(0.5, 1);
    for (let j = 0; j < radial; j++) idx.push(tubular * (radial + 1) + j, tubular * (radial + 1) + j + 1, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// loft through elliptical sections along a path: sections = [{p: [x,y,z], rx, ry, (sq)}]; sq > 2 squares the
// section off (superellipse: car and plane bodies, boxy hoods). The section plane faces the path direction.
export function loft(sections, radial = 12, { capStart = true, capEnd = true, up = V(0, 1, 0) } = {}) {
  const pts = sections.map((s) => V(...s.p));
  const pos = [], idx = [];
  const T = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3();
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    T.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
    X.crossVectors(up, T); if (X.lengthSq() < 1e-6) X.set(1, 0, 0); X.normalize();
    Y.crossVectors(T, X).normalize();
    const e = 2 / (s.sq || 2);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a), sn = Math.sin(a);
      const m = s.rf ? s.rf(a, i) : 1;   // optional per-angle radius factor (lumps, flats)
      const cx = Math.sign(c) * Math.pow(Math.abs(c), e) * s.rx * m, cy = Math.sign(sn) * Math.pow(Math.abs(sn), e) * s.ry * m;
      const yo = s.yo ? s.yo(a) : 0;   // optional per-angle offset (flat floors)
      pos.push(pts[i].x + X.x * cx + Y.x * (cy + yo), pts[i].y + X.y * cx + Y.y * (cy + yo), pts[i].z + X.z * cx + Y.z * (cy + yo));
    }
  }
  for (let i = 0; i < sections.length - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + ((j + 1) % radial), c = a + radial, d = b + radial;
    idx.push(a, b, c, b, d, c);
  }
  const cap = (i, flip) => {   // own vertices, so the rim keeps a hard edge
    const c = pos.length / 3; pos.push(pts[i].x, pts[i].y, pts[i].z);
    for (let j = 0; j < radial; j++) { const k = (i * radial + j) * 3; pos.push(pos[k], pos[k + 1], pos[k + 2]); }
    for (let j = 0; j < radial; j++) { const a = c + 1 + j, b = c + 1 + ((j + 1) % radial); flip ? idx.push(c, b, a) : idx.push(c, a, b); }
  };
  if (capStart) cap(0, true);
  if (capEnd) cap(sections.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// extrude a 2D outline [[u, v], ...] (u -> z, v -> y) across x, centered, depth w, with an optional bevel
export function profileGeo(pts, w, bevel = 0, curveSegments = 6) {
  const sh = new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: w - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments });
  g.rotateY(-Math.PI / 2);                // shape x (u) -> +z, depth -> -x (a proper rotation: winding kept)
  g.translate((w - 2 * bevel) / 2, 0, 0);
  g.computeVertexNormals();
  return g;
}
// per-vertex color from a function of the vertex position (fur gradients, white socks, rump patch); pair with a
// material that has vertexColors: true. fn(x, y, z) -> [r, g, b] in linear 0..1
export function tint(geo, fn) {
  const p = geo.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const v = fn(p.getX(i), p.getY(i), p.getZ(i)); c[i * 3] = v[0]; c[i * 3 + 1] = v[1]; c[i * 3 + 2] = v[2]; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}
// deterministic small noise for lumpy shapes (beards, sacks, ruffs)
export function hashNoise(a, b = 0) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// ---------------------------------------------------------------- merge by material
export class Kit {
  constructor() { this.parts = new Map(); }
  add(mat, geo) {
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(geo);
    return geo;
  }
  // one Mesh per material, added to `into` (a Group by default). castShadow/receiveShadow=true here (road-work's
  // pattern) is what actually makes shadows render, not just a `castShadow` token that's never set true -- every v2
  // model (car, train, plane, bus, santa team) built through Kit picks this up for free.
  build(into = new THREE.Group()) {
    for (const [mat, geos] of this.parts) {
      const m = new THREE.Mesh(mergeGeos(geos), mat);
      m.castShadow = true;
      m.receiveShadow = true;
      into.add(m);
    }
    this.parts.clear();
    return into;
  }
}

export function mergeGeos(geos) {
  let nv = 0, ni = 0;
  const prepared = geos.map((g) => {
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    const index = g.index ? g.index.array : Array.from({ length: n }, (_, i) => i);
    nv += n; ni += index.length;
    return { g, n, index };
  });
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const anyCol = geos.some((g) => g.attributes.color);
  const col = anyCol ? new Float32Array(nv * 3).fill(1) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let ov = 0, oi = 0;
  for (const { g, n, index } of prepared) {
    pos.set(g.attributes.position.array.subarray(0, n * 3), ov * 3);
    nrm.set(g.attributes.normal.array.subarray(0, n * 3), ov * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), ov * 2);
    if (col && g.attributes.color) { const c = g.attributes.color; for (let i = 0; i < n; i++) { col[(ov + i) * 3] = c.getX(i); col[(ov + i) * 3 + 1] = c.getY(i); col[(ov + i) * 3 + 2] = c.getZ(i); } }
    for (let i = 0; i < index.length; i++) idx[oi + i] = index[i] + ov;
    ov += n; oi += index.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// ---------------------------------------------------------------- LOD
// LOD levels: 0 near (full detail), 1 mid, 2 far. `lodParam` 'near'|'mid'|'far' pins one level; 'auto' (default)
// returns a THREE.LOD with all three at the given switch distances (meters from the camera).
export function lodLevel(v) {
  return v === 'near' || v === 0 ? 0 : v === 'mid' || v === 1 ? 1 : v === 'far' || v === 2 ? 2 : null;
}
export function withLOD(build, lodParam, dists = [0, 40, 150]) {
  const pinned = lodLevel(lodParam);
  if (pinned !== null) return build(pinned);
  const lod = new THREE.LOD();
  for (let i = 0; i < 3; i++) lod.addLevel(build(i), dists[i]);
  return lod;
}

// a canvas texture with text (road names, registration); in node tests the canvas is a stub
export function textTexture(text, { w = 512, h = 64, fg = '#f2ead2', bg = null, font = 'bold 44px sans-serif', align = 'center' } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); } else g.clearRect?.(0, 0, w, h);
  g.fillStyle = fg; g.font = font; g.textAlign = align; g.textBaseline = 'middle';
  g.fillText(text, align === 'center' ? w / 2 : 8, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
export function decal(tex, w, h) {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, transparent: true, alphaTest: 0.3, polygonOffset: true, polygonOffsetFactor: -2 }));
}

export function countTris(obj) {
  let n = 0;
  obj.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    for (let p = o.parent; p; p = p.parent) if (p.isLOD && !isUnder(o, p.levels[0].object)) return;
    const g = o.geometry;
    n += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
  });
  return Math.round(n);
}
function isUnder(o, root) { for (let p = o; p; p = p.parent) if (p === root) return true; return false; }

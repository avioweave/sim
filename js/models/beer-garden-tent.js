// Beer-garden tent set (events/oktoberfest.js; Blueprint Hold row county-beer-garden-tent): a white frame tent with
// a gable roof, beer-garden tables with two benches each, and pennant bunting in a generic blue-and-white lozenge
// (Bavarian diamond) pattern. No logos, brewery or brand names, no lettering.
// Units: metres, +y up; the tent's long axis is z (front -z), origin on the ground at its centre.
import * as THREE from 'three';
import { Kit, lam, xf } from './kit.js';

let lozTex = null;
// blue and white diamonds (lozenges), tileable
export function lozengeTexture() {
  if (lozTex) return lozTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#2a7ac8';
  for (const [x, y] of [[32, 0], [0, 32], [64, 32], [32, 64]]) { g.beginPath(); g.moveTo(x, y - 16); g.lineTo(x + 16, y); g.lineTo(x, y + 16); g.lineTo(x - 16, y); g.closePath(); g.fill(); }
  g.beginPath(); g.moveTo(32, 16); g.lineTo(48, 32); g.lineTo(32, 48); g.lineTo(16, 32); g.closePath(); g.fill();
  lozTex = new THREE.CanvasTexture(c);
  lozTex.wrapS = lozTex.wrapT = THREE.RepeatWrapping;
  lozTex.colorSpace = THREE.SRGBColorSpace;
  return lozTex;
}
let lozMat = null;
export const lozengeMaterial = () => (lozMat ||= new THREE.MeshLambertMaterial({ map: lozengeTexture(), side: THREE.DoubleSide }));

// pennant string between consecutive points (Vector3s), sagging `sag` metres mid-span; one merged geometry with UVs
export function buntingGeometry(points, { spacing = 0.42, w = 0.3, h = 0.38, sag = 0.35 } = {}) {
  const pos = [], uv = [], cord = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1], L = a.distanceTo(b);
    const n = Math.max(1, Math.floor(L / spacing));
    const at = (u) => a.clone().lerp(b, u).add(new THREE.Vector3(0, -sag * 4 * u * (1 - u) * Math.min(1, L / 6), 0));
    for (let k = 0; k <= n; k++) cord.push(at(k / n));
    const dir = b.clone().sub(a).setY(0).normalize();
    for (let k = 0; k < n; k++) {
      const p = at((k + 0.5) / n), l = p.clone().addScaledVector(dir, -w / 2), r = p.clone().addScaledVector(dir, w / 2), tip = p.clone().add(new THREE.Vector3(0, -h, 0));
      pos.push(l.x, l.y, l.z, tip.x, tip.y, tip.z, r.x, r.y, r.z);
      const o = (k % 4) * 0.25;
      uv.push(o, 1, o + 0.125, 0, o + 0.25, 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const cg = new THREE.BufferGeometry().setFromPoints(cord);
  return { pennants: g, cord: cg };
}

export function bunting(points, opts) {
  const { pennants, cord } = buntingGeometry(points, opts);
  const g = new THREE.Group(); g.name = 'bunting';
  g.add(new THREE.Mesh(pennants, lozengeMaterial()), new THREE.Line(cord, new THREE.LineBasicMaterial({ color: 0xdddddd })));
  return g;
}

// one beer-garden table with two benches (2.2 m), front -z
export function beerTable(kit, x = 0, z = 0, yaw = 0, wood = null) {
  const wd = wood || lam(0x9a6b3c), leg = lam(0x5a5f66);
  const top = xf(new THREE.BoxGeometry(0.5, 0.04, 2.2), 0, 0.76, 0);
  const legs = [-0.85, 0.85].map((lz) => xf(new THREE.BoxGeometry(0.46, 0.74, 0.04), 0, 0.37, lz));
  const benches = [-1, 1].flatMap((s) => [xf(new THREE.BoxGeometry(0.25, 0.04, 2.2), s * 0.55, 0.46, 0), ...[-0.85, 0.85].map((lz) => xf(new THREE.BoxGeometry(0.22, 0.44, 0.04), s * 0.55, 0.22, lz))]);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
  kit.add(wd, top.applyMatrix4(m));
  for (const b of [benches[0], benches[3]]) kit.add(wd, b.applyMatrix4(m));
  for (const l of [...legs, benches[1], benches[2], benches[4], benches[5]]) kit.add(leg, l.applyMatrix4(m));
}

// the tent: L x W metres, eaves 2.4 m, ridge 3.6 m, open sides with a scalloped valance; optional tables inside and
// bunting along both eaves
export function beerGardenTent({ length = 10, width = 6, tables = 4, buntingOn = true } = {}) {
  const k = new Kit(), white = lam(0xf5f5f2, { side: THREE.DoubleSide }), pole = lam(0xb8bcc2);
  const eave = 2.4, ridge = 3.6, hw = width / 2, hl = length / 2;
  // roof: two sloped panels + gable triangles
  const roof = new THREE.BufferGeometry();
  const P = [[-hw, eave, -hl], [0, ridge, -hl], [0, ridge, hl], [-hw, eave, hl], [hw, eave, -hl], [hw, eave, hl]];
  const T = [[0, 1, 2], [0, 2, 3], [4, 5, 2], [4, 2, 1], [0, 4, 1], [3, 2, 5]];
  const pos = []; for (const t of T) for (const i of t) pos.push(...P[i]);
  roof.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); roof.computeVertexNormals();
  k.add(white, roof);
  for (const sx of [-1, 1]) {
    k.add(white, xf(new THREE.BoxGeometry(0.02, 0.3, length), sx * hw, eave - 0.15, 0));   // valance
    for (let z = -hl; z <= hl + 1e-6; z += length / Math.round(length / 3)) k.add(pole, xf(new THREE.CylinderGeometry(0.04, 0.04, eave, 8), sx * hw, eave / 2, z));
  }
  k.add(pole, xf(new THREE.CylinderGeometry(0.04, 0.04, ridge, 8), 0, ridge / 2, -hl));
  k.add(pole, xf(new THREE.CylinderGeometry(0.04, 0.04, ridge, 8), 0, ridge / 2, hl));
  const nT = Math.max(0, Math.min(8, tables | 0));
  const rows = Math.ceil(nT / 2);
  for (let i = 0; i < nT; i++) beerTable(k, (i % 2 ? 1 : -1) * hw * 0.45, -hl + (Math.floor(i / 2) + 0.5) * (length / rows), 0);
  const g = new THREE.Group(); g.name = 'beer-garden-tent';
  k.build(g);
  if (buntingOn) for (const sx of [-1, 1]) g.add(bunting([new THREE.Vector3(sx * (hw + 0.03), eave, -hl), new THREE.Vector3(sx * (hw + 0.03), eave, 0), new THREE.Vector3(sx * (hw + 0.03), eave, hl)], { sag: 0.25 }));
  g.userData = { kind: 'beer-garden-tent', length, width };
  return g;
}

// a tall vertical banner on a pole in the lozenge pattern (no text)
export function lozengeBanner(kit, x, z, h = 3.2) {
  kit.add(lam(0x8a8f96), xf(new THREE.CylinderGeometry(0.03, 0.03, h, 6), x, h / 2, z));
  const b = new THREE.PlaneGeometry(0.6, 1.6); b.translate(x + 0.32, h - 0.95, z);
  kit.add(lozengeMaterial(), b);
}

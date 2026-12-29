// Marching band block (events/merry-market.js; Blueprint Hold row county-marching-band): a drum major out front and
// rows of bandsmen in a generic uniform (jacket, white cross belt, shako with plume), brass in the front rows, snare
// and bass drums behind, sousaphones last. Every member is an instance: upper body + head + hat + instrument in one
// vertex-coloured geometry per instrument type, legs as their own instances so animateBand(group, t) can swing them
// in step (about 2 steps a second) with a small bob. No school or band names, letters or crests.
// Units: metres, +y up, front -z, origin at the block centre on the ground.
import * as THREE from 'three';
import { V, xf, rodGeo, tint, mergeGeos } from './kit.js';

const col = (hex) => new THREE.Color(hex).toArray();
function painted(geo, hex) { return tint(geo, () => col(hex)); }

// one bandsman above the hips (hip height 0.92), holding instrument `kind`
function memberGeometry(kind, { jacket, trim, hat, plume, skin = 0xe2b08c, brass = 0xd8aa3a }) {
  const parts = [];
  const torso = new THREE.LatheGeometry([[0, 0.9], [0.17, 0.9], [0.19, 1.05], [0.2, 1.3], [0.21, 1.4], [0.13, 1.48], [0.06, 1.5], [0, 1.5]].map(([r, y]) => new THREE.Vector2(r, y)), 10);
  torso.scale(1, 1, 0.7);
  parts.push(painted(torso, jacket));
  parts.push(painted(xf(new THREE.BoxGeometry(0.06, 0.62, 0.3), 0, 1.2, 0, 0, 0, 0.55), trim));      // cross belt
  parts.push(painted(xf(new THREE.SphereGeometry(0.1, 10, 8), 0, 1.6, 0), skin));
  parts.push(painted(xf(new THREE.CylinderGeometry(0.1, 0.095, 0.24, 10), 0, 1.78, 0), hat));        // shako
  parts.push(painted(xf(new THREE.CylinderGeometry(0.105, 0.105, 0.03, 10), 0, 1.67, -0.02), trim)); // visor band
  parts.push(painted(xf(new THREE.ConeGeometry(0.035, 0.22, 8), 0, 2.0, 0), plume));                 // plume
  for (const sx of [-1, 1]) parts.push(painted(rodGeo(V(sx * 0.2, 1.42, 0), V(sx * 0.16, 1.18, -0.22), 0.045), jacket));   // upper arms forward
  if (kind === 'brass') {
    parts.push(painted(rodGeo(V(0, 1.5, -0.2), V(0, 1.53, -0.62), 0.02), brass));
    parts.push(painted(xf(new THREE.CylinderGeometry(0.02, 0.07, 0.16, 10, 1, true), 0, 1.53, -0.68, -Math.PI / 2), brass));
  } else if (kind === 'snare') {
    parts.push(painted(xf(new THREE.CylinderGeometry(0.18, 0.18, 0.16, 14), 0, 1.0, -0.28), 0xf2f2ee));
    parts.push(painted(xf(new THREE.CylinderGeometry(0.185, 0.185, 0.04, 14), 0, 1.0, -0.28), trim));
  } else if (kind === 'bass') {
    parts.push(painted(xf(new THREE.CylinderGeometry(0.35, 0.35, 0.3, 18), 0, 1.15, -0.32, 0, 0, Math.PI / 2), 0xf2f2ee));
    parts.push(painted(xf(new THREE.CylinderGeometry(0.36, 0.36, 0.06, 18), 0, 1.15, -0.32, 0, 0, Math.PI / 2), jacket));
  } else if (kind === 'sousa') {
    parts.push(painted(xf(new THREE.TorusGeometry(0.32, 0.05, 8, 18), 0, 1.35, 0, 0, Math.PI / 2, 0.3), brass));
    parts.push(painted(xf(new THREE.CylinderGeometry(0.06, 0.34, 0.5, 16, 1, true), 0.05, 2.0, -0.1, -0.3), brass));
  } else if (kind === 'major') {
    parts.push(painted(rodGeo(V(0.22, 1.1, -0.2), V(0.25, 2.1, -0.3), 0.015), 0xf2f2ee));   // mace
    parts.push(painted(xf(new THREE.SphereGeometry(0.05, 8, 6), 0.25, 2.12, -0.3), brass));
    parts.push(painted(xf(new THREE.ConeGeometry(0.06, 0.4, 8), 0, 2.1, 0), plume));       // taller plume
  }
  return mergeGeos(parts);
}

export const BAND_DEFAULTS = { rows: 6, cols: 4, spacing: 1.6, jacket: 0x7d1420, trim: 0xf2efe6, hat: 0x141418, plume: 0xf2efe6, trousers: 0x141418 };

export function marchingBand(o = {}) {
  const p = { ...BAND_DEFAULTS, ...o };
  const rows = Math.max(1, Math.min(12, p.rows | 0)), cols = Math.max(1, Math.min(8, p.cols | 0)), sp = p.spacing;
  const kindOf = (r) => (r === 0 ? 'major' : r === rows - 1 && rows > 3 ? 'sousa' : r >= rows - 3 && rows > 3 ? (r === rows - 2 ? 'bass' : 'snare') : 'brass');
  const members = [];   // [x, z, kind]
  const depth = (rows - 1) * sp;
  members.push([0, -depth / 2 - sp * 0.6, 'major']);
  for (let r = 1; r < rows; r++) for (let c = 0; c < cols; c++) members.push([(c - (cols - 1) / 2) * sp, -depth / 2 + r * sp, kindOf(r)]);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const g = new THREE.Group(); g.name = 'marching-band';
  const m4 = new THREE.Matrix4();
  for (const kind of ['major', 'brass', 'snare', 'bass', 'sousa']) {
    const list = members.filter((mm) => mm[2] === kind);
    if (!list.length) continue;
    const im = new THREE.InstancedMesh(memberGeometry(kind, p), mat, list.length);
    im.name = 'band-' + kind;
    list.forEach(([x, z], i) => im.setMatrixAt(i, m4.makeTranslation(x, 0, z)));
    g.add(im);
  }
  // legs: two per member, pivot at the hip (geometry hangs down from y = 0), white spats at the feet
  const leg = mergeGeos([painted(xf(new THREE.CylinderGeometry(0.075, 0.065, 0.82, 8), 0, -0.41, 0), p.trousers), painted(xf(new THREE.BoxGeometry(0.12, 0.1, 0.24), 0, -0.87, -0.04), 0xf2f2ee)]);
  const legs = new THREE.InstancedMesh(leg, mat, members.length * 2);
  legs.name = 'band-legs';
  g.add(legs);
  g.userData = { length: depth + sp * 1.6, width: (cols - 1) * sp + 0.8, kind: 'band', members, legs };
  animateBand(g, 0);
  return g;
}

// march in step: legs swing (left/right opposite), the body bobs twice per stride; t in seconds
export function animateBand(g, t) {
  const { members, legs } = g.userData;
  const ph = t * Math.PI * 2;   // one stride (2 steps) per second
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), X = new THREE.Vector3(1, 0, 0);
  const bob = Math.abs(Math.sin(ph)) * 0.03;
  members.forEach(([x, z], i) => {
    for (const side of [0, 1]) {
      const a = Math.sin(ph + side * Math.PI) * (members[i][2] === 'major' ? 0.6 : 0.4);
      legs.setMatrixAt(i * 2 + side, m.compose(p.set(x + (side ? 0.1 : -0.1), 0.92 + bob, z), q.setFromAxisAngle(X, a), s));
    }
  });
  legs.instanceMatrix.needsUpdate = true;
  for (const c of g.children) if (c.isInstancedMesh && c !== legs) c.position.y = bob;
}

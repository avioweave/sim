// Highland piper (events/burns-night.js; Blueprint Hold row county-piper): a standing piper in a kilt of a generic red
// tartan (our own sett: red ground, green and navy bands, thin white and yellow lines; not any clan's tartan and no
// claim to one), dark doublet, sporran, cream hose with red flashes, black brogues and a glengarry, playing a set of
// Highland pipes: tartan-covered bag under the left arm, two tenor drones and a bass drone over the left shoulder,
// blowpipe to the mouth, chanter held in front. animatePiper(group, t) sways the body and taps the right foot.
// Units: metres, +y up, the piper faces -z, origin on the ground between the feet.
import * as THREE from 'three';
import { Kit, V, lam, phong, xf, rodGeo } from './kit.js';

// generic sett (thread counts across one half-sett): [colour, width]
export const GENERIC_SETT = [['#a51d24', 24], ['#123a24', 10], ['#a51d24', 4], ['#1b2340', 8], ['#f2ead8', 1], ['#1b2340', 8], ['#a51d24', 16], ['#d9b23a', 1]];

let tartanTex = null;
export function tartanTexture() {
  if (tartanTex) return tartanTex;
  const c = document.createElement('canvas'), N = 128;
  c.width = c.height = N;
  const g = c.getContext('2d');
  const stripes = [...GENERIC_SETT, ...GENERIC_SETT.slice().reverse()];
  const total = stripes.reduce((a, s) => a + s[1], 0), k = N / total;
  let x = 0;
  for (const [col, w] of stripes) { g.fillStyle = col; g.fillRect(x, 0, w * k + 0.5, N); x += w * k; }   // warp
  g.globalAlpha = 0.5; x = 0;
  for (const [col, w] of stripes) { g.fillStyle = col; g.fillRect(0, x, N, w * k + 0.5); x += w * k; }   // weft over it
  tartanTex = new THREE.CanvasTexture(c);
  tartanTex.wrapS = tartanTex.wrapT = THREE.RepeatWrapping;
  tartanTex.repeat.set(3, 1.5);
  tartanTex.colorSpace = THREE.SRGBColorSpace;
  return tartanTex;
}

const lathe = (pts, seg = 14) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);

export function piper({ doublet = 0x16181c, hose = 0xe9e1cc, playing = true } = {}) {
  const tartan = new THREE.MeshStandardMaterial({ map: tartanTexture(), side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
  const M = { skin: lam(0xe7b994), doublet: lam(doublet), hose: lam(hose), red: lam(0xa51d24), black: phong(0x111113, { shininess: 60 }),
    white: lam(0xf1ede4), silver: phong(0xc7ccd2, { shininess: 100 }), wood: phong(0x1a1412, { shininess: 50 }), cap: lam(0x1b2340) };
  const g = new THREE.Group(); g.name = 'piper';
  // legs (static) and the swaying body (pivot at the feet)
  const legs = new Kit(), body = new Kit();
  for (const sx of [-1, 1]) {
    const x = sx * 0.1;
    legs.add(M.black, xf(new THREE.BoxGeometry(0.11, 0.08, 0.27), x, 0.04, -0.04));
    legs.add(M.hose, xf(lathe([[0, 0.08], [0.05, 0.08], [0.06, 0.25], [0.068, 0.36], [0.06, 0.46], [0.062, 0.5], [0, 0.5]], 10), x, 0, 0));
    legs.add(M.red, xf(new THREE.BoxGeometry(0.03, 0.08, 0.02), x + sx * 0.06, 0.43, -0.02));   // garter flashes
    legs.add(M.skin, xf(lathe([[0, 0.5], [0.058, 0.5], [0.062, 0.6], [0, 0.6]], 10), x, 0, 0));    // knees
  }
  // kilt: pleated skirt from the waist to the knee (pleats at the back via a per-angle wobble)
  const kilt = lathe([[0.16, 1.0], [0.18, 0.9], [0.205, 0.72], [0.22, 0.56]], 32);
  const kp = kilt.attributes.position;
  for (let i = 0; i < kp.count; i++) {
    const x = kp.getX(i), z = kp.getZ(i), a = Math.atan2(x, z);
    if (Math.cos(a) > -0.2) { const w = 1 + 0.035 * Math.sin(a * 24) * Math.min(1, (1.0 - kp.getY(i)) * 3); kp.setX(i, x * w); kp.setZ(i, z * w); }
  }
  kilt.scale(1, 1, 0.8); kilt.computeVertexNormals();
  body.add(tartan, kilt);
  body.add(M.black, xf(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 16), 0, 1.0, 0, 0, 0, 0, 1, 1, 0.82));   // belt
  body.add(M.silver, xf(new THREE.BoxGeometry(0.08, 0.06, 0.02), 0, 1.0, -0.14));
  body.add(M.white, xf(new THREE.SphereGeometry(0.09, 12, 8), 0, 0.82, -0.17, 0, 0, 0, 1, 1.25, 0.45));     // sporran
  for (const sx of [-1, 0, 1]) body.add(M.black, xf(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 5), sx * 0.04, 0.72, -0.2));
  // doublet, shoulders, head, glengarry with ribbons
  const torso = lathe([[0.16, 1.0], [0.18, 1.1], [0.2, 1.3], [0.21, 1.42], [0.14, 1.5], [0.06, 1.53], [0, 1.53]], 14);
  torso.scale(1, 1, 0.72);
  body.add(M.doublet, torso);
  for (let i = 0; i < 3; i++) body.add(M.silver, xf(new THREE.SphereGeometry(0.012, 6, 4), 0.06, 1.15 + i * 0.09, -0.145));
  body.add(M.skin, xf(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 8), 0, 1.56, 0));
  body.add(M.skin, xf(new THREE.SphereGeometry(0.105, 14, 10), 0, 1.68, 0, 0, 0, 0, 0.92, 1.1, 1));
  const cap = new THREE.CylinderGeometry(0.11, 0.115, 0.1, 14); cap.scale(0.62, 1, 1.05);
  body.add(M.cap, xf(cap, 0.02, 1.8, 0.01, 0, 0, -0.18));
  body.add(M.red, xf(new THREE.BoxGeometry(0.06, 0.012, 0.012), 0.02, 1.75, -0.12));   // dicing band hint
  for (const sx of [-1, 1]) body.add(M.black, xf(new THREE.BoxGeometry(0.02, 0.16, 0.004), 0.02 + sx * 0.02, 1.72, 0.13, 0.25));
  // arms: left arm squeezes the bag, both hands on the chanter in front
  body.add(M.doublet, rodGeo(V(-0.21, 1.42, 0), V(-0.24, 1.18, -0.06), 0.05));
  body.add(M.doublet, rodGeo(V(-0.24, 1.18, -0.06), V(-0.06, 1.2, -0.28), 0.045));
  body.add(M.doublet, rodGeo(V(0.21, 1.42, 0), V(0.2, 1.17, -0.12), 0.05));
  body.add(M.doublet, rodGeo(V(0.2, 1.17, -0.12), V(0.03, 1.08, -0.3), 0.045));
  body.add(M.skin, xf(new THREE.SphereGeometry(0.04, 8, 6), -0.04, 1.2, -0.3));
  body.add(M.skin, xf(new THREE.SphereGeometry(0.04, 8, 6), 0.02, 1.05, -0.31));
  if (playing) {
    // bag under the left arm, tartan cover with a fringe-less cord
    body.add(tartan, xf(new THREE.SphereGeometry(0.16, 14, 10), -0.2, 1.26, -0.12, 0, 0.3, 0.25, 0.85, 0.75, 1.25));
    // drones over the left shoulder, splaying up and back (bass longest)
    const base = V(-0.2, 1.32, -0.05);
    for (const [dx, dz, L, r] of [[-0.06, 0.22, 0.95, 0.022], [-0.15, 0.17, 0.58, 0.018], [-0.23, 0.1, 0.55, 0.018]]) {
      const top = V(base.x + dx, base.y + L, base.z + dz);
      body.add(M.wood, rodGeo(base, top, r, r * 0.85, 8));
      for (const f of [0.33, 0.66]) { const p = base.clone().lerp(top, f); body.add(M.white, xf(new THREE.CylinderGeometry(r * 1.4, r * 1.4, 0.03, 8), p.x, p.y, p.z, Math.atan2(dz, L), 0, -Math.atan2(dx, L))); }
      body.add(M.silver, xf(new THREE.CylinderGeometry(r * 1.6, r * 1.2, 0.05, 10), top.x, top.y, top.z, Math.atan2(dz, L), 0, -Math.atan2(dx, L)));
      body.add(M.red, rodGeo(base.clone().lerp(top, 0.66), top.clone().lerp(base, 0.05).add(V(0.04, -0.05, 0)), 0.006));   // drone cord
    }
    body.add(M.wood, rodGeo(V(-0.13, 1.33, -0.17), V(-0.02, 1.6, -0.1), 0.012));           // blowpipe to the mouth
    body.add(M.wood, rodGeo(V(-0.12, 1.2, -0.2), V(-0.02, 0.88, -0.34), 0.016, 0.022));    // chanter
    body.add(M.white, xf(new THREE.CylinderGeometry(0.03, 0.032, 0.04, 10), -0.02, 0.87, -0.345, -0.4));
  }
  const legsG = legs.build(new THREE.Group()); legsG.name = 'piper-legs';
  const bodyG = body.build(new THREE.Group()); bodyG.name = 'piper-body';
  g.add(legsG, bodyG);
  g.userData = { kind: 'piper', body: bodyG, legs: legsG };
  return g;
}

// gentle sway with the tune and a toe tap (t in seconds)
export function animatePiper(g, t) {
  const b = g.userData.body;
  if (!b) return;
  b.rotation.z = Math.sin(t * 1.4) * 0.025;
  b.rotation.x = Math.sin(t * 2.8) * 0.012;
  b.position.y = Math.max(0, Math.sin(t * Math.PI * 2 * 1.1)) * 0.008;
}

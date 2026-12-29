// End of track: a bumping post (steel frame on the rails, a red striker beam, a red end-of-track target) and a
// hinged-block derail with its sign. Both stand at the origin with y = 0 at the top of rail; local -z faces the
// oncoming train (the open end of the track).
import * as THREE from 'three';
import { TRACK } from './constants.js';
import { Parts, lambert, basic } from './kit.js';

export function createBumper(opts = {}) {
  const off = TRACK.railOffset(opts.rail);
  const P = new Parts();
  for (const x of [-off, off]) {
    P.box('steel', 0.14, 1.1, 0.14, x, 0.62, 0);                         // uprights
    P.box('steel', 0.12, 0.12, 2.4, x, 0.42, 1.0, -0.42);                // braces back along the rails
  }
  P.box('red', 2.0, 0.42, 0.3, 0, 0.92, -0.05);                         // striker / buffer beam
  P.box('steel', 0.06, 1.0, 0.06, 0, 1.77, 0.05);
  const g = P.meshes({ steel: lambert(0x4d5257), red: lambert(0xc8201a) }, 'bumper');
  const disc = new THREE.CircleGeometry(0.32, 20);
  for (const [ry, z] of [[Math.PI, -0.02], [0, -0.03]]) {
    const s = new THREE.Mesh(disc, basic(0xff2a1a)); s.position.set(0, 2.42, z); s.rotation.y = ry; g.add(s);
  }
  return g;
}

/** Hinged-block derail on the rail at local x = +offset (field side), with a yellow-on-black DERAIL sign post. */
export function createDerail(opts = {}) {
  const off = TRACK.railOffset(opts.rail);
  const side = opts.side === 'left' ? -1 : 1;
  const P = new Parts();
  P.box('yellow', 0.2, 0.09, 0.42, side * (off - 0.04), 0.03, 0);       // the block on the railhead
  P.box('steel', 0.5, 0.08, 0.3, side * (off + 0.25), -0.1, 0);         // base and hinge on the tie
  P.box('steel', 0.06, 0.06, 0.8, side * (off + 0.55), -0.12, 0.2, 0, 0.6, 0);   // throw lever
  P.box('post', 0.08, 1.6, 0.08, side * (off + 1.4), 0.6, 0);
  P.box('sign', 0.6, 0.25, 0.02, side * (off + 1.4), 1.35, -0.05);
  const g = P.meshes({ yellow: lambert(0xf2c12e), steel: lambert(0x3c3d40), post: lambert(0x8d9196), sign: lambert(0xf2c12e) }, 'derail');
  return g;
}

// Graph bridges (open deck, ties straight on the structure): deck plate girders, a through truss over the main
// span(s), a concrete box / slab for short spans, or a trestle. Ported from AvioWeave Sim's rail network, merged per
// material so a 240 m river bridge is a handful of draw calls instead of hundreds.
import * as THREE from 'three';
import { TRACK, TIE_TYPES } from './constants.js';
import { trackPath } from './path.js';
import { Parts, lambert } from './kit.js';
import { createTrestle } from './trestle.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Height of the underside of the bridge ties above the formation level (the deck the structure carries). */
export function deckLevel() { return TRACK.railTop - 0.1857 - TIE_TYPES.bridge.plate - TIE_TYPES.bridge.height; }

/**
 * @param path TrackPath along the bridge (formation level = top of the structure's track bed)
 * @param info { structure: 'deck-girder' | 'through-truss' | 'concrete-box' | 'trestle' | 'steel-trestle', spans, id }
 * @param heightFn (x, z, yHint) -> ground / bed height under the bridge
 */
export function buildBridge(path, info = {}, heightFn = (x, z, y) => y - 8, opts = {}) {
  path = trackPath(path);
  const structure = info.structure || 'deck-girder';
  if (structure === 'trestle' || structure === 'steel-trestle') {
    const t = createTrestle(path, heightFn, { kind: structure === 'trestle' ? 'timber' : 'steel', seed: opts.seed });
    t.group.name = 'rail-bridge:' + (info.id ?? '');
    return t.group;
  }
  const L = path.length;
  const D = deckLevel();
  // sim offsets were relative to a deck at +0.19 m: y(c) keeps every member where it was relative to the deck
  const y = (A, c) => A.y + D + (c - 0.19);
  const R = (A, o, h) => new THREE.Vector3(A.x - A.nx * o, h, A.z - A.nz * o);     // o + = right of travel
  const P = new Parts();
  const nSpan = Math.max(1, info.spans || 1);
  const truss = structure === 'through-truss', box = structure === 'concrete-box';
  const gd = box ? 0.9 : truss ? 1.2 : clamp(L / nSpan / 14, 1.0, 2.6);      // girder depth ~ span / 14
  for (let k = 0; k < Math.ceil(L / 6); k++) {
    const A = path.at(k * 6), B = path.at(Math.min(L, k * 6 + 6));
    if (box) {
      P.beam('conc', R(A, 0, y(A, 0.1 - 0.45)), R(B, 0, y(B, 0.1 - 0.45)), 4.2, 0.9);
      for (const o of [-2.0, 2.0]) P.beam('conc', R(A, o, y(A, 0.55)), R(B, o, y(B, 0.55)), 0.25, 0.8);
      continue;
    }
    for (const o of [-0.95, 0.95]) {
      P.beam('steel', R(A, o, y(A, 0.19 - gd / 2)), R(B, o, y(B, 0.19 - gd / 2)), 0.08, gd);      // web
      P.beam('steel', R(A, o, y(A, 0.17)), R(B, o, y(B, 0.17)), 0.45, 0.05);                       // top flange
      P.beam('steel', R(A, o, y(A, 0.19 - gd)), R(B, o, y(B, 0.19 - gd)), 0.45, 0.05);             // bottom flange
    }
    // walkway on the right, on brackets, with a handrail
    P.beam('plank', R(A, 2.05, y(A, 0.2)), R(B, 2.05, y(B, 0.2)), 0.8, 0.06);
    P.beam('steel', R(A, 2.45, y(A, 1.25)), R(B, 2.45, y(B, 1.25)), 0.06, 0.06);
    P.beam('steel', R(A, 2.45, y(A, 0.75)), R(B, 2.45, y(B, 0.75)), 0.04, 0.04);
    P.beam('steel', R(A, 2.45, y(A, 0.2)), R(A, 2.45, y(A, 1.25)), 0.06, 0.06);
  }
  if (truss) {
    // Pratt panels over the main span(s): verticals, chords, end posts, diagonals toward the center, top struts and
    // lateral X bracing
    const H = 7.5, W = 2.75, Pn = 7.5;
    const tLen = L > 120 ? L * 0.7 : L, t0 = (L - tLen) / 2;
    const nP = Math.max(2, Math.round(tLen / Pn)), pl = tLen / nP;
    for (const o of [-W, W]) {
      for (let k = 0; k <= nP; k++) {
        const A = path.at(t0 + k * pl);
        const bot = R(A, o, y(A, 0.1)), top = R(A, o, y(A, 0.1 + (k === 0 || k === nP ? 0 : H)));
        if (k > 0 && k < nP) P.beam('truss', bot, top, 0.3, 0.3);
        if (k < nP) {
          const B = path.at(t0 + (k + 1) * pl);
          const bb = R(B, o, y(B, 0.1)), bt = R(B, o, y(B, 0.1 + (k + 1 === nP ? 0 : H)));
          P.beam('truss', bot, bb, 0.45, 0.6);
          if (k > 0 && k + 1 < nP) P.beam('truss', top, bt, 0.5, 0.5);
          if (k === 0) P.beam('truss', bot, bt, 0.5, 0.5);
          else if (k + 1 === nP) P.beam('truss', top, bb, 0.5, 0.5);
          else P.beam('truss', k < nP / 2 ? top : bt, k < nP / 2 ? bb : bot, 0.22, 0.22);
        }
      }
    }
    for (let k = 1; k < nP; k++) {
      const A = path.at(t0 + k * pl);
      P.beam('truss', R(A, -W, y(A, 0.1 + H)), R(A, W, y(A, 0.1 + H)), 0.25, 0.3);
      if (k + 1 < nP) {
        const B = path.at(t0 + (k + 1) * pl);
        P.beam('truss', R(A, -W, y(A, 0.1 + H)), R(B, W, y(B, 0.1 + H)), 0.12, 0.12);
        P.beam('truss', R(A, W, y(A, 0.1 + H)), R(B, -W, y(B, 0.1 + H)), 0.12, 0.12);
      }
    }
  }
  // piers between spans (down to the bed, at least 2 m below the girders) and abutments
  for (let k = 0; k <= nSpan; k++) {
    const A = path.at((L * k) / nSpan);
    const g = heightFn(A.x, A.z, A.y - 8);
    const top = y(A, 0.19 - gd);
    const yaw = Math.atan2(A.tx, A.tz);
    if (k === 0 || k === nSpan) {
      P.add('conc', BOXG, A.x, (top + g - 1) / 2, A.z, 0, yaw, 0, 5.5, Math.max(1, top - g + 1), 2.5);
      continue;
    }
    const bed = Math.min(g, top - 2) - 2;
    P.add(truss ? 'stone' : 'conc', BOXG, A.x, (top + bed) / 2, A.z, 0, yaw, 0, 4.8, top - bed, 2.2);
    P.add('conc', BOXG, A.x, top - 0.3, A.z, 0, yaw, 0, 5.6, 0.6, 2.8);
  }
  const M = { steel: lambert(0x4d5257), truss: lambert(0x5c6166), conc: lambert(0xa8a49a), stone: lambert(0x8b8378), plank: lambert(0x6b5a44) };
  const grp = P.meshes(M, 'rail-bridge:' + (info.id ?? ''));
  grp.userData = { structure, spans: nSpan, length: L, girderDepth: gd };
  return grp;
}

const BOXG = new THREE.BoxGeometry(1, 1, 1);

// Trestles that follow any track path, straight or curved: timber pile bents (battered outer posts, caps, chorded
// stringers, sway and longitudinal bracing, guard timbers) or a steel viaduct (towers of battered columns with
// struts and X bracing, deck plate girders over alternating tower and girder spans). Bent heights come from a
// terrain height function, so the same call builds a 2 m creek trestle or a 30 m valley crossing.
import * as THREE from 'three';
import { TRACK, TIE_TYPES, FT, IN } from './constants.js';
import { trackPath } from './path.js';
import { Parts, lambert } from './kit.js';
import { cachedTexture, woodImage } from './texture.js';
import { mulberry32, toSeed } from './random.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Box-projected texture coordinates from world positions (for merged timber, whatever the member's direction). */
export function boxProjectUV(geo, scale = 1) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i) * scale, y = p.getY(i) * scale, z = p.getZ(i) * scale;
    if (ax >= ay && ax >= az) uv.setXY(i, z, y); else if (ay >= az) uv.setXY(i, x, z); else uv.setXY(i, x, y);
  }
  uv.needsUpdate = true;
  return geo;
}

export const TRESTLE = {
  timber: { bentSpacing: 14 * FT, piles: 5, pileDia: 13 * IN, pileSpacing: 2.75 * FT, batter: 1 / 6, cap: [14 * IN, 14 * IN, 14 * FT],
    stringer: [8 * IN, 16 * IN], stringersPerRail: 3, story: 18 * FT, guard: [6 * IN, 8 * IN] },
  steel: { towerSpan: 30 * FT, girderSpan: 60 * FT, columnSpread: 10 * FT, batter: 1 / 6, story: 25 * FT },
};

function timberMats() {
  const tex = cachedTexture('wood:timber', () => woodImage(256, 64, 17, [74, 60, 48]));
  return { timber: lambert(0xffffff, { map: tex }), iron: lambert(0x2e2f31), conc: lambert(0x9f9b92) };
}

/**
 * @param path TrackPath (or points) at formation level
 * @param heightFn (x, z) -> ground height (y)
 * @param opts.kind 'timber' (default) | 'steel'; opts.from / opts.to arc-length range; opts.bentSpacing (timber);
 *        opts.towerSpan / opts.girderSpan (steel); opts.seed; opts.rail
 */
export function createTrestle(path, heightFn = () => 0, opts = {}) {
  path = trackPath(path);
  const kind = opts.kind === 'steel' ? 'steel' : 'timber';
  const from = clamp(opts.from ?? 0, 0, path.length), to = clamp(opts.to ?? path.length, from, path.length);
  const L = to - from;
  const BT = TIE_TYPES.bridge;
  const railH = TRACK.railTop - (BT.plate + 0.1857);           // tie top for a 136RE rail
  const deck = railH - BT.height;                                 // underside of the bridge ties
  const off = TRACK.railOffset(opts.rail);
  const P = new Parts();
  const V = (a, o, y) => new THREE.Vector3(a.x + a.nx * o, y, a.z + a.nz * o);
  const ground = (a, o = 0) => { const g = heightFn(a.x + a.nx * o, a.z + a.nz * o, a.y - 6); return Number.isFinite(g) ? g : a.y - 6; };
  const bents = [];
  const r = mulberry32(toSeed(opts.seed, 1));
  // guard timbers along the tie ends (both kinds), chorded every 3 m
  const G = TRESTLE.timber.guard;
  for (let s = from; s < to - 0.01; s += 3) {
    const A = path.at(s), B = path.at(Math.min(to, s + 3));
    for (const o of [BT.length / 2 - 0.15, -(BT.length / 2 - 0.15)]) P.beam('timber', V(A, o, A.y + railH + G[1] / 2), V(B, o, B.y + railH + G[1] / 2), G[0], G[1]);
  }

  if (kind === 'timber') {
    const T = TRESTLE.timber;
    const spacing = opts.bentSpacing || T.bentSpacing;
    const spans = Math.max(1, Math.ceil(L / spacing - 1e-6));
    const capTop = deck - T.stringer[1];
    const capMid = capTop - T.cap[0] / 2;
    const prev = [];
    for (let k = 0; k <= spans; k++) {
      const s = from + (L * k) / spans, a = path.at(s);
      const top = a.y + capTop - T.cap[0];
      const g = Math.min(ground(a, -T.cap[2] / 2), ground(a, 0), ground(a, T.cap[2] / 2));
      const h = top - g;
      bents.push({ s, x: a.x, y: top, z: a.z, ground: g, height: h, yaw: Math.atan2(a.tx, a.tz), tx: a.tx, tz: a.tz });
      // stringers to the previous bent (chords on a curve), under each rail
      if (k > 0) {
        const b = path.at(from + (L * (k - 1)) / spans);
        for (const side of [1, -1]) for (let i = 0; i < T.stringersPerRail; i++) {
          const o = side * (off + (i - (T.stringersPerRail - 1) / 2) * (T.stringer[0] + 0.03));
          P.beam('timber', V(b, o, b.y + deck - T.stringer[1] / 2), V(a, o, a.y + deck - T.stringer[1] / 2), T.stringer[0], T.stringer[1]);
        }
      }
      // cap
      P.beam('timber', V(a, -T.cap[2] / 2, a.y + capMid), V(a, T.cap[2] / 2, a.y + capMid), T.cap[1], T.cap[0]);
      if (h < 0.4) { P.beam('conc', V(a, -T.cap[2] / 2, top - 0.3), V(a, T.cap[2] / 2, top - 0.3), 0.9, 0.6); prev.length = 0; continue; }
      // piles: the middle ones plumb, the outer ones battered
      const pts = [];
      for (let i = 0; i < T.piles; i++) {
        const o = (i - (T.piles - 1) / 2) * T.pileSpacing;
        const outer = i === 0 || i === T.piles - 1;
        const ob = o + (outer ? Math.sign(o) * T.batter * h : 0);
        const p0 = V(a, o, top), p1 = V(a, ob, Math.min(top - 0.2, ground(a, ob) - 0.3));
        P.beam('timber', p0, p1, T.pileDia, T.pileDia);
        pts.push([p0, p1, o, ob]);
      }
      // stories (sash / girt horizontals) and sway bracing per story
      const stories = Math.max(1, Math.ceil(h / T.story));
      const lv = (f, i) => pts[i][0].clone().lerp(pts[i][1], f);
      for (let st = 0; st < stories; st++) {
        const f0 = st / stories, f1 = (st + 1) / stories;
        if (h > 2.2) {
          P.beam('timber', lv(f0, 0), lv(f1, T.piles - 1), 3 * IN, 10 * IN);
          P.beam('timber', lv(f0, T.piles - 1), lv(f1, 0), 3 * IN, 10 * IN);
        }
        if (st > 0) P.beam('timber', lv(f0, 0), lv(f0, T.piles - 1), 4 * IN, 10 * IN);        // sash
      }
      // longitudinal girts to the previous bent on tall trestles
      if (h > 6 && prev.length) {
        for (let st = 1; st < stories; st++) for (const i of [0, T.piles - 1]) {
          const f = st / stories;
          P.beam('timber', prev[i][0].clone().lerp(prev[i][1], f), lv(f, i), 6 * IN, 8 * IN);
        }
      }
      prev.length = 0; prev.push(...pts);
      // footing / mud sill
      P.beam('conc', V(a, -T.cap[2] / 2 - T.batter * h, g - 0.25), V(a, T.cap[2] / 2 + T.batter * h, g - 0.25), 0.7, 0.4);
      void r;
    }
  } else {
    const T = TRESTLE.steel;
    const ts = opts.towerSpan || T.towerSpan, gs = opts.girderSpan || T.girderSpan;
    // span layout: girder, tower, girder, tower ... scaled to fit the length exactly
    const unit = ts + gs;
    const nT = Math.max(1, Math.round((L - gs) / unit));
    const raw = [gs];
    for (let i = 0; i < nT; i++) raw.push(ts, gs);
    const k = L / raw.reduce((x, y) => x + y, 0);
    const cuts = [from];
    for (const x of raw) cuts.push(cuts[cuts.length - 1] + x * k);
    const gird = (span) => clamp(span / 12, 1.2, 3.0);
    // deck plate girders under each rail line over every span
    for (let i = 0; i < raw.length; i++) {
      const s0 = cuts[i], s1 = cuts[i + 1], gd = gird(s1 - s0);
      const n = Math.max(1, Math.ceil((s1 - s0) / 6));
      for (let j = 0; j < n; j++) {
        const A = path.at(s0 + ((s1 - s0) * j) / n), B = path.at(s0 + ((s1 - s0) * (j + 1)) / n);
        for (const o of [-0.95, 0.95]) {
          P.beam('steel', V(A, o, A.y + deck - gd / 2), V(B, o, B.y + deck - gd / 2), 0.03, gd);
          P.beam('steel', V(A, o, A.y + deck - 0.02), V(B, o, B.y + deck - 0.02), 0.45, 0.04);
          P.beam('steel', V(A, o, A.y + deck - gd), V(B, o, B.y + deck - gd), 0.45, 0.04);
        }
        // lateral bracing between the girders
        P.beam('steel', V(A, -0.95, A.y + deck - gd + 0.05), V(B, 0.95, B.y + deck - gd + 0.05), 0.08, 0.08);
      }
    }
    // towers: two bents at each tower span's ends
    for (let i = 0; i <= raw.length; i++) {
      const s = cuts[i], a = path.at(s);
      const spanL = Math.max(i > 0 ? cuts[i] - cuts[i - 1] : 0, i < raw.length ? cuts[i + 1] - cuts[i] : 0);
      const top = a.y + deck - gird(spanL) - 0.1;
      const g = Math.min(ground(a, -T.columnSpread / 2), ground(a, T.columnSpread / 2));
      const h = top - g;
      bents.push({ s, x: a.x, y: top, z: a.z, ground: g, height: h, yaw: Math.atan2(a.tx, a.tz), tx: a.tx, tz: a.tz });
      P.beam('steel', V(a, -1.6, top + 0.2), V(a, 1.6, top + 0.2), 0.5, 0.4);          // cap girder
      const isEnd = i === 0 || i === raw.length;
      if (isEnd || h < 1) { P.beam('conc', V(a, -2.6, Math.max(g, top - 2.5)), V(a, 2.6, Math.max(g, top - 2.5)), 2.5, Math.max(1, Math.min(h, 2.5) + 0.6)); continue; }
      const cols = [-1, 1].map((sg) => {
        const p0 = V(a, sg * 1.6, top), ob = sg * (1.6 + T.batter * h);
        return [p0, V(a, ob, ground(a, ob))];
      });
      for (const [p0, p1] of cols) { P.beam('steel', p0, p1, 0.45, 0.45); P.beam('conc', p1.clone().setY(p1.y - 0.4), p1.clone().setY(p1.y + 0.3), 1.2, 1.2); }
      const stories = Math.max(1, Math.ceil(h / T.story));
      const lv = (f, c) => cols[c][0].clone().lerp(cols[c][1], f);
      for (let st = 0; st < stories; st++) {
        const f0 = st / stories, f1 = (st + 1) / stories;
        P.beam('steel', lv(f0, 0), lv(f1, 1), 0.12, 0.12); P.beam('steel', lv(f0, 1), lv(f1, 0), 0.12, 0.12);
        P.beam('steel', lv(f1, 0), lv(f1, 1), 0.3, 0.3);
      }
      bents[bents.length - 1].columns = cols.map(([p0, p1]) => [p0.toArray(), p1.toArray()]);
    }
    // tower bracing between the two bents of a tower (odd spans are tower spans)
    for (let i = 1; i < raw.length; i += 2) {
      const A = bents[i], B = bents[i + 1];
      if (!A.columns || !B.columns) continue;
      for (const c of [0, 1]) {
        const a0 = new THREE.Vector3(...A.columns[c][0]), a1 = new THREE.Vector3(...A.columns[c][1]);
        const b0 = new THREE.Vector3(...B.columns[c][0]), b1 = new THREE.Vector3(...B.columns[c][1]);
        const stories = Math.max(1, Math.ceil(Math.min(A.height, B.height) / T.story));
        for (let st = 0; st < stories; st++) {
          const f0 = st / stories, f1 = (st + 1) / stories;
          P.beam('steel', a0.clone().lerp(a1, f0), b0.clone().lerp(b1, f1), 0.1, 0.1);
          P.beam('steel', b0.clone().lerp(b1, f0), a0.clone().lerp(a1, f1), 0.1, 0.1);
          P.beam('steel', a0.clone().lerp(a1, f1), b0.clone().lerp(b1, f1), 0.25, 0.25);
        }
      }
    }
  }
  const M = { ...timberMats(), steel: lambert(0x45494d) };
  const grp = P.meshes(M, `trestle:${kind}`);
  for (const m of grp.children) if (m.name === 'timber') boxProjectUV(m.geometry, 0.8);
  grp.userData = { kind, bents };
  return { group: grp, bents, kind, length: L, dispose() { grp.traverse((o) => o.geometry?.dispose()); } };
}

// Rail network: every track of the avioweave-terrain track graph (main, branch, sidings, yard tracks, spurs,
// crossovers; mapped by OSM / FRA and checked against NAIP imagery) drawn with ballast, ties and rails near the camera, open-deck rail bridges (deck girder / through truss / concrete box by span and tags),
// switches with moving points and a switch-stand target, and a TrackPath that the train follows through the graph,
// taking the branch the player picks at each facing switch (trailing switches are run through and re-lined).
import * as THREE from 'three';
import { Route, RouteRibbon, stripGeometry } from '../routes.js';
import { ballastTextures, tieTexture } from './textures.js';
import { trackLook, trafficAllowed, activityLabel } from './usage.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const GAUGE = 1.435, RAIL_OFF = 0.7175 + 0.035;

const M = {
  ballast: new THREE.MeshLambertMaterial({ vertexColors: true }),
  rail: new THREE.MeshLambertMaterial({ color: 0x8e8f92 }),
  railTop: new THREE.MeshLambertMaterial({ color: 0xb9babd }),
  tie: new THREE.MeshLambertMaterial({ color: 0x4a3b2e }),
  steel: new THREE.MeshLambertMaterial({ color: 0x4d5257 }),
  truss: new THREE.MeshLambertMaterial({ color: 0x5c6166 }),
  conc: new THREE.MeshLambertMaterial({ color: 0xa8a49a }),
  stone: new THREE.MeshLambertMaterial({ color: 0x8b8378 }),
  plank: new THREE.MeshLambertMaterial({ color: 0x6b5a44 }),
  green: new THREE.MeshBasicMaterial({ color: 0x18c040 }),
  red: new THREE.MeshBasicMaterial({ color: 0xd8261c }),
  stand: new THREE.MeshLambertMaterial({ color: 0x2b2b2b }),
};
const BOX = new THREE.BoxGeometry(1, 1, 1);
const TIE = new THREE.BoxGeometry(2.6, 0.18, 0.25);
const DISC = new THREE.CircleGeometry(0.22, 14);

// --------------------------------------------------------------------------------------------- the network
// Newly detected tracks (review: true) are not confirmed by a person yet: leave them out of the drivable network
// unless asked (?rail=all). Switches whose legs lose a track become plain joints; ends move with them.
export function withoutReview(doc) {
  const drop = new Set(doc.edges.filter((e) => e.review).map((e) => e.id));
  if (!drop.size) return doc;
  const edges = doc.edges.filter((e) => !drop.has(e.id));
  const deg = new Map();
  for (const e of edges) for (const n of [e.a, e.b]) deg.set(n, (deg.get(n) || 0) + 1);
  const switches = doc.switches.filter((s) => ![s.trunk, ...s.legs].some((id) => drop.has(id)));
  const ends = (doc.ends || []).filter((x) => !drop.has(x.edge));
  const nodes = Object.fromEntries(Object.entries(doc.nodes).filter(([k]) => deg.has(k)));
  // a node the dropped track left with one edge is now a track end (a bumping post would be wrong there: it was a switch)
  return { ...doc, edges, switches, ends, nodes, bridges: doc.bridges.filter((b) => b.edges.every((id) => !drop.has(id))),
    dropped: [...drop] };
}

export class RailNet {
  constructor(doc, opts = {}) {
    if (!opts.includeReview) doc = withoutReview(doc);
    this.doc = doc;
    this.stats = doc.stats;
    this.nodes = new Map(Object.entries(doc.nodes));      // string ids (track graph ids)
    this.edges = new Map();
    for (const e of doc.edges) {
      e.route = new Route({ name: 'rail-' + e.id, points: e.pts });
      this.edges.set(e.id, e);
    }
    this.inc = new Map();
    for (const e of doc.edges) for (const n of [e.a, e.b]) { if (!this.inc.has(n)) this.inc.set(n, []); this.inc.get(n).push(e.id); }
    this.switches = new Map(doc.switches.map((s) => [s.node, s]));
    this.diamonds = new Map(doc.diamonds.map((d) => [d.node, d]));
    // normal position: lined for the main / branch track when one leg is a siding, yard or spur; else straight
    this.state = new Map();
    for (const s of doc.switches) {
      const [a, b] = s.legs.map((id) => this.edges.get(id));
      s.normal = !a.service && b.service ? 0 : a.service && !b.service ? 1 : 0;
      this.state.set(s.node, s.normal);
      s.anim = s.normal;      // 0 = points lined for legs[0], 1 = legs[1]; animates between
    }
    // track ends: where the modelled area stops (county line + 1.5 km) or the OSM track just ends; the bumping post
    // stands `inset` metres in from the end of the piece
    this.ends = (doc.ends || []).map((x) => ({ ...x, inset: Math.min(x.inset, this.edges.get(x.edge).len * 0.5) }));
    this.endAt = new Map(this.ends.map((x) => [x.node, x]));
    this.bridgeOf = new Map();
    for (const b of doc.bridges) for (const id of b.edges) this.bridgeOf.set(id, b);
    this.version = 0;
  }

  isMain(id) { const e = this.edges.get(id); return !e.service; }
  label(id) { const e = this.edges.get(id); return (e.service ? e.service : e.usage === 'branch' ? 'branch' : 'main') + (e.review ? ' (detected, unverified)' : '') + activityLabel(e); }
  // may generated (non-player) traffic use this track? Not disused or unverified track unless asked (usage.js)
  trafficOk(id, opts) { return trafficAllowed(this.edges.get(id), opts); }

  // the edge to continue on after arriving at node via edge `from`; facing switches use the current lining
  next(node, from) {
    const lst = this.inc.get(node) || [];
    const others = lst.filter((id) => id !== from);
    if (!others.length) return null;
    const sw = this.switches.get(node);
    if (sw) {
      if (from === sw.trunk) return sw.legs[this.state.get(node)];
      // trailing move: the points are pushed over to the leg we came from
      const i = sw.legs.indexOf(from);
      if (i >= 0 && this.state.get(node) !== i) { this.state.set(node, i); this.version++; }
      return sw.trunk;
    }
    const dm = this.diamonds.get(node);
    if (dm) for (const p of dm.pairs) if (p.includes(from)) return p[0] === from ? p[1] : p[0];
    if (others.length === 1) return others[0];
    // fallback: the straightest continuation
    const din = this.dirAt(from, node, true);
    let best = null;
    for (const id of others) { const d = this.dirAt(id, node, false); const dot = din[0] * d[0] + din[1] * d[1]; if (!best || dot > best[0]) best = [dot, id]; }
    return best[1];
  }
  // unit direction of edge id at node: arriving (into the node) or leaving
  dirAt(id, node, arriving) {
    const p = this.edges.get(id).pts, n = p.length;
    const atA = this.edges.get(id).a === node;
    const [p0, p1] = atA ? [p[0], p[Math.min(n - 1, 4)]] : [p[n - 1], p[Math.max(0, n - 5)]];
    let dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    if (arriving) { dx = -dx; dy = -dy; }
    const L = Math.hypot(dx, dy) || 1;
    return [dx / L, dy / L];
  }
  facing(node, from) { const sw = this.switches.get(node); return !!sw && from === sw.trunk; }

  nearestEdge(e, n, filter) {
    let best = null;
    for (const ed of this.edges.values()) {
      if (filter && !filter(ed)) continue;
      const p = ed.pts[(ed.pts.length / 2) | 0];
      if (Math.hypot(p[0] - e, p[1] - n) > ed.len / 2 + 600 && best) continue;
      const r = ed.route.nearest(e, n);
      if (!best || r.d < best.r.d) best = { id: ed.id, r };
    }
    return best;
  }

  // per frame: points move toward their lining (about 4 s for a full throw)
  animate(dt) {
    for (const s of this.switches.values()) {
      const tgt = this.state.get(s.node);
      if (s.anim !== tgt) s.anim = tgt > s.anim ? Math.min(tgt, s.anim + dt / 4) : Math.max(tgt, s.anim - dt / 4);
    }
  }
}

// --------------------------------------------------------------------------------------------- train path
// A chain of directed edges concatenated into one Route the train runs along (arc length s). Extends ahead as the
// train advances and stops at the next facing switch until the train is close enough to commit to its lining.
export class TrackPath {
  constructor(net, startEdge, s0 = 0, dir = 1) {
    this.net = net;
    const e = net.edges.get(startEdge);
    this.segs = [{ id: startEdge, rev: dir < 0 }];
    this.front = { node: dir > 0 ? e.b : e.a, from: startEdge };
    this.back = { node: dir > 0 ? e.a : e.b, from: startEdge };
    this.rebuild();
    this.startS = dir > 0 ? s0 : e.len - s0;
    this.version = 0;
  }
  rebuild() {
    const pts = [];
    for (const g of this.segs) {
      const p = this.net.edges.get(g.id).pts;
      const q = g.rev ? p.slice().reverse() : p;
      for (let i = pts.length ? 1 : 0; i < q.length; i++) pts.push(q[i]);
    }
    this.route = new Route({ name: 'railpath', points: pts });
    this.version = (this.version || 0) + 1;
  }
  // extend the front (or back) by one edge; returns false at a track end or an uncommitted facing switch
  extend(atFront, commit) {
    const end = atFront ? this.front : this.back;
    if (!commit && this.net.facing(end.node, end.from)) return false;
    const nx = this.net.next(end.node, end.from);
    if (nx == null) return false;
    const e = this.net.edges.get(nx);
    const fromA = e.a === end.node;
    const added = e.len;
    if (atFront) { this.segs.push({ id: nx, rev: !fromA }); this.front = { node: fromA ? e.b : e.a, from: nx }; }
    else { this.segs.unshift({ id: nx, rev: fromA }); this.back = { node: fromA ? e.b : e.a, from: nx }; }
    this.rebuild();
    return atFront ? 0 : added;    // s shift when growing at the back
  }
  // dead end ahead in direction dir (+1 front, -1 back): the stop point (arc length of the bumper face) and type
  deadEnd(dir) {
    const end = dir > 0 ? this.front : this.back;
    const x = this.net.endAt.get(end.node);
    if (!x || (this.net.inc.get(end.node) || []).length !== 1) return null;
    return { ...x, stopS: dir > 0 ? this.route.length - x.inset - 1.5 : x.inset + 1.5 };
  }

  // next facing switch ahead in the given direction (+1 front, -1 back) and its distance from s
  upcoming(s, dir) {
    const end = dir > 0 ? this.front : this.back;
    if (!this.net.facing(end.node, end.from)) return null;
    const d = dir > 0 ? this.route.length - s : s;
    return { node: end.node, sw: this.net.switches.get(end.node), d };
  }
  // keep at least `ahead` metres of committed track in front of s (and `behind` at the back); returns the s shift
  maintain(s, dir, ahead = 1500, behind = 600, lock = 45) {
    let shift = 0;
    for (let k = 0; k < 40; k++) {
      const fwd = this.route.length - (s + shift);
      if (fwd >= (dir > 0 ? ahead : behind)) break;
      const commit = dir > 0 ? fwd < lock : true;     // the trailing end follows the current lining
      if (this.extend(true, commit) === false) break;
    }
    for (let k = 0; k < 40; k++) {
      const bk = s + shift;
      if (bk >= (dir < 0 ? ahead : behind)) break;
      const commit = dir < 0 ? bk < lock : true;
      const r = this.extend(false, commit);
      if (r === false) break;
      shift += r;
    }
    return shift;
  }
}

// --------------------------------------------------------------------------------------------- drawing
// cross-section ribbon with UVs: prof(i) -> [[offset (+ = left), y, shade], ...] across the track at point i
function profileGeometry(r, i0, i1, prof, uvScale = 1.6, tint = null) {
  const [tr, tg, tb] = tint || [1, 1, 1];
  const pos = [], uv = [], col = [], idx = [];
  let cols = 0;
  for (let i = i0; i <= i1; i++) {
    const a = Math.max(0, i - 1), b = Math.min(r.n - 1, i + 1);
    let tx = r.e[b] - r.e[a], ty = r.no[b] - r.no[a];
    const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
    const nx = -ty, ny = tx;
    const P = prof(i);
    cols = P.length;
    let u = 0;
    for (let k = 0; k < P.length; k++) {
      const [o, y, sh] = P[k];
      if (k) u += Math.hypot(o - P[k - 1][0], y - P[k - 1][1]);
      pos.push(r.e[i] + nx * o, y, -(r.no[i] + ny * o));
      uv.push(u / uvScale, r.s[i] / uvScale);
      col.push(sh * tr, sh * 0.98 * tg, sh * 0.95 * tb);
    }
  }
  for (let row = 0; row < i1 - i0; row++) for (let k = 0; k < cols - 1; k++) {
    const a = row * cols + k, b = a + 1, c = a + cols, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

let TRACK_MATS = null;
function trackMats() {
  if (TRACK_MATS) return TRACK_MATS;
  const B = ballastTextures();
  TRACK_MATS = {
    ballast: new THREE.MeshLambertMaterial({ map: B.map, normalMap: B.normal, normalScale: new THREE.Vector2(0.9, 0.9), vertexColors: true }),
    tie: new THREE.MeshLambertMaterial({ map: tieTexture(), color: 0xffffff }),
    plate: new THREE.MeshLambertMaterial({ color: 0x3a3430 }),
  };
  return TRACK_MATS;
}
const PLATE = new THREE.BoxGeometry(0.2, 0.035, 0.38);
// rail materials for a track look (usage.js), one pair per look
const LOOK_MATS = new Map();
function lookMats(look) {
  if (!LOOK_MATS.has(look)) LOOK_MATS.set(look, { rail: new THREE.MeshLambertMaterial({ color: look.rail }), railTop: new THREE.MeshLambertMaterial({ color: look.railTop }) });
  return LOOK_MATS.get(look);
}

// one streamed piece of track: ballast with sloped shoulders and a darker oil/rust band between the rails (or no
// ballast on an open-deck bridge), rails, wood ties with grain and age variation, tie plates; ties and plates are
// only shown within ~450 m (RailLayer toggles them)
function trackChunk(ctx, r, i0, i1, onBridge, look = null) {
  const grp = new THREE.Group();
  const TM = trackMats();
  const RM = look ? lookMats(look) : { rail: M.rail, railTop: M.railTop };
  const y = (i) => r.h[i];
  if (!onBridge) {
    const gl = (i, o) => Math.min(y(i) - 0.6, ctx.terrain.height(r.e[i] + o * 0, r.no[i], y(i) - 3.5) - 0.3);
    grp.add(new THREE.Mesh(profileGeometry(r, i0, i1, (i) => {
      const h = y(i), g = gl(i, 0);
      return [[6.5, g, 0.78], [3.3, h - 0.45, 0.9], [1.75, h + 0.15, 1.0], [0.72, h + 0.18, 0.72], [-0.72, h + 0.18, 0.72], [-1.75, h + 0.15, 1.0], [-3.3, h - 0.45, 0.9], [-6.5, g, 0.78]];
    }, 1.6, look && look.ballast), TM.ballast));
  }
  for (const off of [RAIL_OFF, -RAIL_OFF]) {
    grp.add(new THREE.Mesh(stripGeometry(r, i0, i1, off + 0.036, off - 0.036, (i) => y(i) + 0.43, 0x8e8f92), RM.railTop));
    grp.add(new THREE.Mesh(stripGeometry(r, i0, i1, off + 0.07, off - 0.07, (i) => y(i) + 0.3, 0x8e8f92), RM.rail));
  }
  const step = onBridge ? 0.6 : 0.65;
  const ns = Math.max(1, Math.floor((r.s[i1] - r.s[i0]) / step));
  const ties = new THREE.InstancedMesh(TIE, TM.tie, ns);
  const plates = new THREE.InstancedMesh(PLATE, TM.plate, ns * 2);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  let seed = (r.s[i0] * 13.37) | 0;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let k = 0; k < ns; k++) {
    const a = r.at(r.s[i0] + k * step);
    const yaw = -Math.atan2(a.tx, a.ty) + (rnd() - 0.5) * 0.03;
    q.setFromAxisAngle(up, yaw);
    p.set(a.e, a.h + 0.28, -a.n); m.compose(p, q, sc); ties.setMatrixAt(k, m);
    const v = 0.55 + rnd() * 0.5; col.setRGB(v, v * (0.92 + rnd() * 0.08), v * (0.85 + rnd() * 0.1)); ties.setColorAt(k, col);
    for (const [j, o] of [[0, RAIL_OFF], [1, -RAIL_OFF]]) {
      const nx = -a.ty, ny = a.tx;
      p.set(a.e + nx * o, a.h + 0.385, -(a.n + ny * o)); m.compose(p, q, sc); plates.setMatrixAt(k * 2 + j, m);
    }
  }
  ties.computeBoundingSphere(); plates.computeBoundingSphere();
  ties.name = 'ties'; plates.name = 'plates';
  grp.add(ties, plates);
  const im = (i0 + i1) >> 1;
  grp.userData.c = [r.e[im], r.no[im]];
  return grp;
}

// end of track: a bumping post (steel frame on the rails, a timber/steel striker) with a red end-of-track target
function buildBumper(net, end) {
  const g = new THREE.Group();
  g.name = 'bumper:' + end.node;
  const red = new THREE.MeshLambertMaterial({ color: 0xc8201a }), steel = M.steel;
  const add = (geo, mat, x, y, z, rx = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.x = rx; g.add(o); return o; };
  for (const x of [-RAIL_OFF, RAIL_OFF]) {
    add(new THREE.BoxGeometry(0.14, 1.1, 0.14), steel, x, 0.95, 0);                 // uprights
    add(new THREE.BoxGeometry(0.12, 0.12, 2.4), steel, x, 0.75, 1.0, -0.42);        // braces back to the rails
  }
  add(new THREE.BoxGeometry(2.0, 0.42, 0.3), red, 0, 1.25, -0.05);                   // striker / buffer beam (red)
  add(new THREE.BoxGeometry(0.06, 1.0, 0.06), steel, 0, 2.1, 0.05);
  const sign = add(new THREE.CircleGeometry(0.32, 20), new THREE.MeshBasicMaterial({ color: 0xff2a1a }), 0, 2.75, -0.02);
  sign.rotation.y = Math.PI;
  const sign2 = add(new THREE.CircleGeometry(0.32, 20), new THREE.MeshBasicMaterial({ color: 0xff2a1a }), 0, 2.75, -0.03);
  sign2.rotation.y = 0;
  const e = net.edges.get(end.edge), rt = e.route;
  const s = end.atA ? end.inset : rt.length - end.inset;
  const a = rt.at(s);
  g.position.set(a.e, a.h + 0.1, -a.n);
  // face the oncoming train: local -z points back along the track toward the open end
  const hd = Math.atan2(a.tx, a.ty) + (end.atA ? Math.PI : 0);
  g.rotation.y = -hd + Math.PI;
  return g;
}

// a box between two world points (for girders, chords, diagonals)
function beam(grp, mat, a, b, w, h) {
  const d = new THREE.Vector3().subVectors(b, a);
  const L = d.length();
  if (L < 0.01) return;
  const m = new THREE.Mesh(BOX, mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.scale.set(w, h, L);
  m.lookAt(b);
  grp.add(m);
}

// open-deck rail bridge along the bridge edge(s): deck girders or a through truss, piers to the bed, abutments,
// walkway with handrail on one side. No ballast: the ties sit directly on the girders (drawn by trackChunk).
export function buildBridge(ctx, net, b) {
  const grp = new THREE.Group();
  grp.name = 'rail-bridge:' + b.way;
  const pts = [];
  for (const id of b.edges) for (const p of net.edges.get(id).pts) pts.push(p);
  const r = new Route({ name: 'br', points: pts });
  const L = r.length;
  const V = (e, n, y) => new THREE.Vector3(e, y, -n);
  const off = (a, o) => [a.e + a.ty * o, a.n - a.tx * o];   // + = right of travel
  const nSpan = Math.max(1, b.spans);
  const truss = b.structure === 'through-truss';
  const box = b.structure === 'concrete-box';
  const trestle = b.structure === 'trestle';       // only where a source records it (OSM bridge:structure / bridge=trestle)
  const gd = box ? 0.9 : truss ? 1.2 : clamp(L / nSpan / 14, 1.0, 2.6);    // girder depth ~ span/14
  // girders / slab
  for (let k = 0; k < Math.ceil(L / 6); k++) {
    const s0 = k * 6, s1 = Math.min(L, s0 + 6);
    const A = r.at(s0), B = r.at(s1);
    if (trestle) {        // timber stringers under the ties, a guard timber each side
      for (const o of [-0.9, -0.3, 0.3, 0.9]) { const [ae, an] = off(A, o), [be, bn] = off(B, o); beam(grp, M.plank, V(ae, an, A.h - 0.2), V(be, bn, B.h - 0.2), 0.22, 0.45); }
      for (const o of [-1.4, 1.4]) { const [ae, an] = off(A, o), [be, bn] = off(B, o); beam(grp, M.plank, V(ae, an, A.h + 0.32), V(be, bn, B.h + 0.32), 0.2, 0.15); }
      continue;
    }
    if (box) {
      beam(grp, M.conc, V(A.e, A.n, A.h + 0.1 - 0.45), V(B.e, B.n, B.h + 0.1 - 0.45), 4.2, 0.9);
      for (const o of [-2.0, 2.0]) { const [ae, an] = off(A, o), [be, bn] = off(B, o); beam(grp, M.conc, V(ae, an, A.h + 0.55), V(be, bn, B.h + 0.55), 0.25, 0.8); }
      continue;
    }
    for (const o of [-0.95, 0.95]) {
      const [ae, an] = off(A, o), [be, bn] = off(B, o);
      beam(grp, M.steel, V(ae, an, A.h + 0.19 - gd / 2), V(be, bn, B.h + 0.19 - gd / 2), 0.08, gd);        // web
      beam(grp, M.steel, V(ae, an, A.h + 0.17), V(be, bn, B.h + 0.17), 0.45, 0.05);                         // top flange
      beam(grp, M.steel, V(ae, an, A.h + 0.19 - gd), V(be, bn, B.h + 0.19 - gd), 0.45, 0.05);               // bottom flange
    }
    // walkway (right side) on brackets with a handrail
    const [we, wn] = off(A, 2.05), [xe, xn] = off(B, 2.05);
    beam(grp, M.plank, V(we, wn, A.h + 0.2), V(xe, xn, B.h + 0.2), 0.8, 0.06);
    const [he, hn] = off(A, 2.45), [ie, inn] = off(B, 2.45);
    beam(grp, M.steel, V(he, hn, A.h + 1.25), V(ie, inn, B.h + 1.25), 0.06, 0.06);
    beam(grp, M.steel, V(he, hn, A.h + 0.75), V(ie, inn, B.h + 0.75), 0.04, 0.04);
    beam(grp, M.steel, V(he, hn, A.h + 0.2), V(he, hn, A.h + 1.25), 0.06, 0.06);
  }
  // through truss over the main span(s): Pratt panels, top chords, portals, top lateral bracing
  if (truss) {
    const H = 7.5, W = 2.75, P = 7.5;
    const tLen = L > 120 ? L * 0.7 : L;
    const t0 = (L - tLen) / 2;
    const nP = Math.max(2, Math.round(tLen / P));
    const pl = tLen / nP;
    for (const o of [-W, W]) {
      for (let k = 0; k <= nP; k++) {
        const A = r.at(t0 + k * pl);
        const [ae, an] = off(A, o);
        const bot = V(ae, an, A.h + 0.1), top = V(ae, an, A.h + 0.1 + (k === 0 || k === nP ? 0 : H));
        if (k > 0 && k < nP) beam(grp, M.truss, bot, top, 0.3, 0.3);          // verticals
        if (k < nP) {
          const B = r.at(t0 + (k + 1) * pl);
          const [be, bn] = off(B, o);
          const bb = V(be, bn, B.h + 0.1), bt = V(be, bn, B.h + 0.1 + (k + 1 === nP ? 0 : H));
          beam(grp, M.truss, bot, bb, 0.45, 0.6);                                // bottom chord
          if (k > 0 && k + 1 < nP) beam(grp, M.truss, top, bt, 0.5, 0.5);        // top chord
          if (k === 0) beam(grp, M.truss, bot, bt, 0.5, 0.5);                    // end post
          else if (k + 1 === nP) beam(grp, M.truss, top, bb, 0.5, 0.5);
          else beam(grp, M.truss, k < nP / 2 ? top : bt, k < nP / 2 ? bb : bot, 0.22, 0.22);   // diagonals toward the centre
        }
      }
    }
    for (let k = 1; k < nP; k++) {            // top struts + lateral X
      const A = r.at(t0 + k * pl);
      const [le, ln] = off(A, -W), [re, rn] = off(A, W);
      beam(grp, M.truss, V(le, ln, A.h + 0.1 + H), V(re, rn, A.h + 0.1 + H), 0.25, 0.3);
      if (k + 1 < nP) {
        const B = r.at(t0 + (k + 1) * pl);
        const [lb, lbn] = off(B, -W), [rb, rbn] = off(B, W);
        beam(grp, M.truss, V(le, ln, A.h + 0.1 + H), V(rb, rbn, B.h + 0.1 + H), 0.12, 0.12);
        beam(grp, M.truss, V(re, rn, A.h + 0.1 + H), V(lb, lbn, B.h + 0.1 + H), 0.12, 0.12);
      }
    }
  }
  // timber trestle: a bent (4 battered posts, cap, X bracing) every ~4.5 m down to the ground
  if (trestle) {
    const nb = Math.max(2, Math.round(L / 4.5));
    for (let k = 0; k <= nb; k++) {
      const A = r.at((L * k) / nb);
      const top = A.h - 0.42, g = ctx.terrain.height(A.e, A.n, A.h - 6) - 0.3;
      if (top - g < 0.4) continue;
      const pts = [-1.6, -0.55, 0.55, 1.6].map((o) => { const [te, tn] = off(A, o * 0.75), [be, bn] = off(A, o * (1 + (top - g) * 0.04)); return [V(te, tn, top), V(be, bn, g)]; });
      for (const [p0, p1] of pts) beam(grp, M.plank, p0, p1, 0.3, 0.3);
      const [le, ln] = off(A, -1.7), [re, rn] = off(A, 1.7);
      beam(grp, M.plank, V(le, ln, top + 0.1), V(re, rn, top + 0.1), 0.35, 0.35);
      if (top - g > 2) { beam(grp, M.plank, pts[0][0], pts[3][1], 0.12, 0.2); beam(grp, M.plank, pts[3][0], pts[0][1], 0.12, 0.2); }
    }
    return grp;
  }
  // piers between spans (to the bed: terrain or 2.5 m below the deck-girder bottom, whichever is lower) + abutments
  for (let k = 0; k <= nSpan; k++) {
    const A = r.at((L * k) / nSpan);
    const g = ctx.terrain.height(A.e, A.n, A.h - 8);
    const top = A.h + 0.19 - gd;
    const hd = Math.atan2(A.tx, A.ty);
    if (k === 0 || k === nSpan) {
      const ab = new THREE.Mesh(BOX, M.conc);
      ab.position.set(A.e, (top + g - 1) / 2, -A.n); ab.scale.set(5.5, Math.max(1, top - g + 1), 2.5); ab.rotation.y = -hd;
      grp.add(ab);
      continue;
    }
    const bed = Math.min(g, top - 2) - 2;
    const pier = new THREE.Mesh(BOX, b.structure === 'through-truss' ? M.stone : M.conc);
    pier.position.set(A.e, (top + bed) / 2, -A.n); pier.scale.set(4.8, top - bed, 2.2); pier.rotation.y = -hd;
    grp.add(pier);
    const cap = new THREE.Mesh(BOX, M.conc);
    cap.position.set(A.e, top - 0.3, -A.n); cap.scale.set(5.6, 0.6, 2.8); cap.rotation.y = -hd;
    grp.add(cap);
  }
  return grp;
}

function buildSwitch(net, s) {
  const grp = new THREE.Group();
  grp.name = 'switch:' + s.node;
  const node = net.nodes.get(s.node);
  // switch stand on the trunk side, 3 m right of the track, ~4 m before the points
  const [dx, dy] = s.dir;
  const e = node[0] - dx * 4 + dy * 3.0, n = node[1] - dy * 4 - dx * 3.0, h = node[2];
  const post = new THREE.Mesh(BOX, M.stand); post.position.set(e, h + 0.6, -n); post.scale.set(0.12, 1.4, 0.12); grp.add(post);
  const base = new THREE.Mesh(BOX, M.stand); base.position.set(e, h + 0.15, -n); base.scale.set(0.5, 0.3, 0.5); grp.add(base);
  const tgt = new THREE.Group(); tgt.position.set(e, h + 1.45, -n); grp.add(tgt);
  const g1 = new THREE.Mesh(DISC, M.green); g1.position.z = 0.01; tgt.add(g1);
  const g2 = new THREE.Mesh(DISC, M.green); g2.rotation.y = Math.PI; g2.position.z = -0.01; tgt.add(g2);
  const r1 = new THREE.Mesh(BOX, M.red); r1.scale.set(0.02, 0.44, 0.44); tgt.add(r1);
  tgt.rotation.y = -Math.atan2(dx, dy);
  // point blades: two 5 m rails from the heel toward the points, swung between the two legs
  const blades = [];
  for (let i = 0; i < 2; i++) { const b = new THREE.Mesh(BOX, M.railTop); grp.add(b); blades.push(b); }
  return { grp, tgt, blades, s, node };
}

function placeBlades(net, sw) {
  const s = sw.s, node = sw.node;
  const at = (leg, d, o) => {
    const e = net.edges.get(leg), r = e.route;
    const ss = e.a === s.node ? d : r.length - d;
    const a = r.at(clamp(ss, 0, r.length));
    const sg = e.a === s.node ? 1 : -1;
    return new THREE.Vector3(a.e + a.ty * o * sg, a.h + 0.43, -(a.n - a.tx * o * sg));
  };
  const f = s.anim;
  for (let i = 0; i < 2; i++) {
    const o = i ? RAIL_OFF : -RAIL_OFF;
    const p0 = at(s.legs[0], 0.5, o).lerp(at(s.legs[1], 0.5, o), 0);
    const tip0 = at(s.legs[0], 0.4, o), tip1 = at(s.legs[1], 0.4, o);
    const heel0 = at(s.legs[0], 6, o), heel1 = at(s.legs[1], 6, o);
    const tip = tip0.clone().lerp(tip1, f), heel = heel0.clone().lerp(heel1, f);
    const b = sw.blades[i];
    const d = new THREE.Vector3().subVectors(heel, tip);
    b.position.copy(tip).addScaledVector(d, 0.5);
    b.scale.set(0.07, 0.08, d.length());
    b.lookAt(heel);
    void p0; void node;
  }
  // target: green face toward the trunk when lined normal, turned 90 degrees (red/yellow edge-on board) when reversed
  // (one target with a green disc and a red board at 90 degrees: the stand turns it with the points)
  const turn = Math.abs(f - s.normal);
  sw.tgt.rotation.y = -Math.atan2(s.dir[0], s.dir[1]) + turn * Math.PI / 2;
}

export class RailLayer {
  constructor(ctx, net, opts = {}) {
    this.ctx = ctx; this.net = net;
    this.group = new THREE.Group();
    this.group.name = 'railnet';
    this.radius = opts.radius || 1800;
    this.ribbons = [];
    for (const e of net.edges.values()) {
      const br = !!net.bridgeOf.get(e.id);
      const look = trackLook(e);
      const rb = new RouteRibbon(e.route, (r, i0, i1) => trackChunk(ctx, r, i0, i1, br, look), { chunk: 24, radius: this.radius });
      this.ribbons.push(rb);
      this.group.add(rb.group);
    }
    this.bridges = new Map();
    this.sw = new Map();
    this.bump = new Map();
  }
  update(e, n) {
    for (const rb of this.ribbons) rb.update(e, n);
    for (const b of this.net.doc.bridges) {
      const near = Math.hypot(b.at[0] - e, b.at[1] - n) < this.radius + b.length / 2;
      if (near && !this.bridges.has(b.way)) { const g = buildBridge(this.ctx, this.net, b); this.bridges.set(b.way, g); this.group.add(g); }
      else if (!near && this.bridges.has(b.way)) { const g = this.bridges.get(b.way); this.group.remove(g); g.traverse((o) => { if (o.geometry && o.geometry !== BOX) o.geometry.dispose(); }); this.bridges.delete(b.way); }
    }
    for (const s of this.net.switches.values()) {
      const near = Math.hypot(s.at[0] - e, s.at[1] - n) < 900;
      if (near && !this.sw.has(s.node)) { const w = buildSwitch(this.net, s); this.sw.set(s.node, w); this.group.add(w.grp); }
      else if (!near && this.sw.has(s.node)) { this.group.remove(this.sw.get(s.node).grp); this.sw.delete(s.node); }
    }
    for (const w of this.sw.values()) placeBlades(this.net, w);
    for (const end of this.net.ends) {
      const near = Math.hypot(end.at[0] - e, end.at[1] - n) < 1500;
      if (near && !this.bump.has(end.node)) { const g = buildBumper(this.net, end); this.bump.set(end.node, g); this.group.add(g); }
      else if (!near && this.bump.has(end.node)) { this.group.remove(this.bump.get(end.node)); this.bump.delete(end.node); }
    }
    // ties and plates only near the camera (far track is ballast + rails)
    for (const rb of this.ribbons) for (const ch of rb.chunks.values()) {
      const c = ch.userData.c; if (!c) continue;
      const vis = Math.hypot(c[0] - e, c[1] - n) < 450;
      for (const o of ch.children) if (o.name === 'ties' || o.name === 'plates') o.visible = vis;
    }
  }
  // what the debug panel says about structures near (e, n)
  debug(e, n) {
    const near = this.net.doc.bridges.filter((b) => Math.hypot(b.at[0] - e, b.at[1] - n) < 2500)
      .map((b) => `${b.structure}${b.guessed ? ' (guessed)' : ''} ${Math.round(b.length)} m over ${b.over}`);
    return `rail: ${this.net.stats.edges} tracks ${this.net.stats.km} km, ${this.net.stats.switches} switches; bridges near: ${near.join('; ') || 'none'}`;
  }
  // drop the built pieces (they are rebuilt near the camera on the next update); the ribbon groups stay attached, so a
  // caller that "refreshes the train's track" (bridges.js patchRail does) never detaches the world's rail layer
  dispose() {
    for (const rb of this.ribbons) rb.dispose();
    for (const m of [this.bridges, this.bump]) { for (const g of m.values()) this.group.remove(g); m.clear(); }
    for (const w of this.sw.values()) this.group.remove(w.grp);
    this.sw.clear();
  }
}

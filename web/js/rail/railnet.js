// Rail network: every track of the avioweave-terrain track graph (main, branch, sidings, yard tracks, spurs,
// crossovers; mapped by OSM / FRA and checked against NAIP imagery) and a TrackPath that the train follows through
// the graph, taking the branch the player picks at each facing switch (trailing switches are run through and
// re-lined). The 3D track (ballast, ties, rails, wear by activity), open-deck rail bridges, switches with moving
// points and switch stands, and bumping posts come from the AvioWeave Railroad library (web/vendor/avioweave-railroad).
import { Route } from '../routes.js';
import { trafficAllowed, activityLabel } from './usage.js';
import { railGraph, TrackLayer } from '../../vendor/avioweave-railroad/src/index.js';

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
// The world's rail layer: the AvioWeave Railroad TrackLayer over the same graph (the RailNet's doc, review track
// already filtered), streamed around the camera in every mode. Ties, plates and rail profile near the camera, a merged
// strip with the ties as a texture band farther out, a flat ribbon beyond; switch points follow the RailNet's own
// lining (s.anim), so the train and the drawn points never disagree.
export class RailLayer {
  constructor(ctx, net, opts = {}) {
    this.ctx = ctx; this.net = net;
    this.radius = opts.radius || 1800;
    const g = railGraph(net.doc, { includeReview: true, spline: 'none' });
    // every track end gets its bumping post (the train stops there), as before; normal linings from the RailNet
    for (const end of g.ends) end.bumper = true;
    for (const s of g.switches) { const own = net.switches.get(s.node); if (own) s.normal = own.normal; }
    this.graph = g;
    this.track = new TrackLayer(g, {
      quality: opts.quality || 'medium', radius: this.radius, seed: 1,
      ground: (x, z, yHint) => ctx.terrain.height(x, -z, yHint),
      switchPosition: (node) => net.switches.get(node)?.anim ?? 0,
    });
    this.group = this.track.group;
    this.group.name = 'railnet';
  }
  update(e, n) { this.track.update({ x: e, z: -n }); }
  // what the debug panel says about structures near (e, n)
  debug(e, n) {
    const near = this.net.doc.bridges.filter((b) => Math.hypot(b.at[0] - e, b.at[1] - n) < 2500)
      .map((b) => `${b.structure}${b.guessed ? ' (guessed)' : ''} ${Math.round(b.length)} m over ${b.over}`);
    const st = this.track.stats();
    return `rail: ${this.net.stats.edges} tracks ${this.net.stats.km} km, ${this.net.stats.switches} switches; track near/mid/far ${st.near}/${st.mid}/${st.far}; bridges near: ${near.join('; ') || 'none'}`;
  }
  // drop the built pieces (they are rebuilt near the camera on the next update); the layer group stays attached, so a
  // caller that "refreshes the train's track" (bridges.js patchRail does) never detaches the world's rail layer
  dispose() { this.track.refresh(); }
}

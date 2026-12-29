// Stand-alone turnouts and crossovers on straight track (for scenes without a track graph, and for tests). The
// diverging route is simplified to one circular curve from the points to the frog at the frog angle, then straight.
import { TRACK, TURNOUTS, frogAngle } from './constants.js';
import { TrackPath } from './path.js';
import { RailGraph } from './graph.js';
import { TrackLayer } from './track.js';

export function graphFrom(nodes, edges, switches) {
  const g = new RailGraph();
  for (const [id, p] of Object.entries(nodes)) g.nodes.set(id, { id, x: p[0], y: p[1], z: p[2], kind: '' });
  for (const e of edges) g.edges.set(e.id, { type: 'main', usage: 'active', bridge: false, ...e });
  g.switches = switches.map((s) => ({ number: 10, side: '', ...s }));
  return g.link();
}

/** diverging centerline from (x0, z0) heading -z: curve to the frog angle, then straight; side +1 left, -1 right */
export function divergingPoints(number = 10, side = 1, length = 80, x0 = 0, z0 = 0, y = 0) {
  const th = frogAngle(number);
  const R = TRACK.gauge / (1 - Math.cos(th));
  const pts = [];
  const arc = R * th;
  for (let d = 0; d <= length + 1e-6; d += 2) {
    if (d <= arc) { const h = d / R; pts.push([x0 - side * R * (1 - Math.cos(h)), y, z0 - R * Math.sin(h)]); }
    else {
      const ex = x0 - side * R * (1 - Math.cos(th)), ez = z0 - R * Math.sin(th), k = d - arc;
      pts.push([ex - side * Math.sin(th) * k, y, ez - Math.cos(th) * k]);
    }
  }
  return { pts, radius: R, arc };
}

/**
 * A turnout: approach track, straight route and diverging route. opts: number (frog number, default 10), side
 * ('L' | 'R'), approach (m, default 40), length (m past the points, default 80), ties, usage, quality, seed.
 * Returns { group, layer, graph, path (approach + straight), diverging, setPoints(f), node }.
 */
export function createTurnout(opts = {}) {
  const t = turnoutGraph(opts);
  const layer = new TrackLayer(t.graph, { ...opts, bumpers: false });
  layer.update({ x: 0, z: 0 }, { budget: Infinity });
  return {
    ...t, group: layer.group, layer,
    setPoints(f) { layer.setSwitch('n', f >= 0.5 ? 1 : 0); layer.state.get('n').anim = Math.max(0, Math.min(1, f)); layer.update({ x: 0, z: 0 }, { budget: Infinity }); },
  };
}

/** The graph of createTurnout (no geometry): { graph, node, path, diverging, radius }. */
export function turnoutGraph(opts = {}) {
  const number = TURNOUTS[opts.number] ? opts.number : 10;
  const side = opts.side === 'R' ? -1 : 1;
  const A = opts.approach ?? 40, Lg = opts.length ?? 80;
  const straight = [], approach = [];
  for (let z = A; z >= 0; z -= 2) approach.push([0, 0, z]);
  for (let z = 0; z >= -Lg; z -= 2) straight.push([0, 0, z]);
  const dv = divergingPoints(number, side, Lg);
  const P = (pts) => new TrackPath(pts, { spline: 'none' });
  const g = graphFrom({ a: [0, 0, A], n: [0, 0, 0], s: straight[straight.length - 1], d: dv.pts[dv.pts.length - 1] },
    [{ id: 'approach', a: 'a', b: 'n', path: P(approach), usage: opts.usage || 'active' }, { id: 'straight', a: 'n', b: 's', path: P(straight), usage: opts.usage || 'active' },
      { id: 'diverging', a: 'n', b: 'd', path: P(dv.pts), type: 'siding', usage: opts.usage || 'active' }],
    [{ node: 'n', trunk: 'approach', legs: ['straight', 'diverging'], side: side > 0 ? 'L' : 'R', number }]);
  return { graph: g, node: 'n', path: P([...approach, ...straight.slice(1)]), diverging: P([...approach, ...dv.pts.slice(1)]), radius: dv.radius };
}

// 2D turtle for track layouts: heading 0 = toward -z, positive = turning left (toward -x)
class Turtle {
  constructor(x, z, h = 0) { this.x = x; this.z = z; this.h = h; this.pts = [[x, 0, z]]; }
  line(len, step = 2) {
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 1; i <= n; i++) { const d = len / n; this.x -= Math.sin(this.h) * d; this.z -= Math.cos(this.h) * d; this.pts.push([this.x, 0, this.z]); }
    return this;
  }
  arc(R, ang, step = 2) {      // ang > 0 turns left
    const len = Math.abs(ang) * R, n = Math.max(1, Math.ceil(len / step));
    for (let i = 1; i <= n; i++) { const d = len / n; this.h += (Math.sign(ang) * d) / R; this.x -= Math.sin(this.h) * d; this.z -= Math.cos(this.h) * d; this.pts.push([this.x, 0, this.z]); }
    return this;
  }
  take() { const p = this.pts; this.pts = [[this.x, 0, this.z]]; return p; }
}

/**
 * A yard ladder: a lead track with a ladder track leaving it at the frog angle, and `tracks` parallel yard tracks
 * (spacing default 15 ft) each leaving the ladder through a turnout and ending at a bumping post. opts: tracks
 * (default 5), number (default 8), spacing, length (yard track length, default 160 m), lead (default 60 m), usage,
 * ties, quality, seed. Returns { group, layer, graph }.
 */
export function createYardLadder(opts = {}) {
  const graph = yardLadderGraph(opts);
  const layer = new TrackLayer(graph, { ...opts });
  layer.update({ x: 0, z: 0 }, { budget: Infinity });
  return { group: layer.group, layer, graph };
}

/** The graph of createYardLadder (no geometry). */
export function yardLadderGraph(opts = {}) {
  const K = Math.max(2, opts.tracks || 5);
  const number = TURNOUTS[opts.number] ? opts.number : 8;
  const sp = opts.spacing ?? 15 * 0.3048;
  const th = frogAngle(number), R = TRACK.gauge / (1 - Math.cos(th));
  const y1 = R * (1 - Math.cos(th));
  const lead = opts.lead ?? 60, Ly = opts.length ?? 160;
  const u = opts.usage || 'active';
  const nodes = { a: [0, 0, lead], S0: [0, 0, 0] };
  const edges = [], switches = [], ends = [];
  const P = (pts) => new TrackPath(pts, { spline: 'none' });
  edges.push({ id: 'lead', a: 'a', b: 'S0', path: P(new Turtle(0, lead).line(lead).take()), usage: u });
  const mainT = new Turtle(0, 0).line(Ly + 80);
  nodes.m = [mainT.x, 0, mainT.z];
  edges.push({ id: 'main', a: 'S0', b: 'm', path: P(mainT.take()), usage: u });
  // ladder: curve off the lead, then straight; switch Yk where the ladder is (k * sp - y1) to the left
  const lad = new Turtle(0, 0).arc(R, th);
  let prev = 'S0', prevEdge = null;
  switches.push({ node: 'S0', trunk: 'lead', legs: ['main', 'lad0'], side: 'L', number });
  for (let k = 1; k <= K; k++) {
    const targetX = -(k * sp - y1);
    const run = (lad.x - targetX) / Math.sin(th);
    lad.line(Math.max(0.5, run), 1);
    const nid = 'Y' + k;
    nodes[nid] = [lad.x, 0, lad.z];
    const eid = 'lad' + (k - 1);
    edges.push({ id: eid, a: prev, b: nid, path: P(lad.take()), type: 'yard', usage: u });
    // yard track k: curve back to parallel, then straight to the bumper
    const yt = new Turtle(lad.x, lad.z, lad.h).arc(R, -th).line(Math.max(10, Ly - (lead * 0) - k * 6));
    const end = 'E' + k;
    nodes[end] = [yt.x, 0, yt.z];
    edges.push({ id: 'yard' + k, a: nid, b: end, path: P(yt.take()), type: 'yard', usage: u });
    ends.push({ node: end, edge: 'yard' + k, atA: false, inset: 3, bumper: true });
    if (k < K) switches.push({ node: nid, trunk: eid, legs: ['lad' + k, 'yard' + k], side: 'R', number });
    prev = nid; prevEdge = eid;
  }
  void prevEdge;
  const g = graphFrom(nodes, edges, switches);
  // the last ladder edge would be "lad{K}": the ladder ends in yard track K (no switch there)
  g.ends = ends;
  return g.link();
}

/**
 * A crossover between two parallel tracks (track 1 at x = 0, track 2 at x = -spacing toward the left). opts: number,
 * spacing (default 14 ft), length (each track, default 200 m), ties, usage, quality, seed.
 */
export function createCrossover(opts = {}) {
  const t = crossoverGraph(opts);
  const layer = new TrackLayer(t.graph, { ...opts, bumpers: false });
  layer.update({ x: 0, z: 0 }, { budget: Infinity });
  return { ...t, group: layer.group, layer };
}

/** The graph of createCrossover (no geometry): { graph, crossover }. */
export function crossoverGraph(opts = {}) {
  const number = TURNOUTS[opts.number] ? opts.number : 10;
  const sp = opts.spacing ?? TRACK.trackCenters;
  const L = opts.length ?? 200;
  const th = frogAngle(number), R = TRACK.gauge / (1 - Math.cos(th));
  const y1 = R * (1 - Math.cos(th)), x1 = R * Math.sin(th);
  const straightRun = Math.max(0, (sp - 2 * y1) / Math.tan(th));
  const total = 2 * x1 + straightRun;
  const zA = total / 2, zB = -total / 2;
  // crossover centerline: curve left, straight, reverse curve
  const xo = [];
  const step = 1;
  for (let d = 0; d <= R * th; d += step) { const h = d / R; xo.push([-R * (1 - Math.cos(h)), 0, zA - R * Math.sin(h)]); }
  const ex = -y1, ez = zA - x1;
  for (let k = step; k < straightRun / Math.cos(th); k += step) xo.push([ex - Math.sin(th) * k, 0, ez - Math.cos(th) * k]);
  for (let d = R * th; d >= 0; d -= step) { const h = d / R; xo.push([-sp + R * (1 - Math.cos(h)), 0, zB + R * Math.sin(h)]); }
  const line = (x, z0, z1) => { const p = []; for (let z = z0; z >= z1 - 1e-6; z -= 2) p.push([x, 0, z]); if (p[p.length - 1][2] !== z1) p.push([x, 0, z1]); return p; };
  const P = (pts) => new TrackPath(pts, { spline: 'none' });
  const u = opts.usage || 'active';
  const g = graphFrom({ a1: [0, 0, L / 2], A: [0, 0, zA], b1: [0, 0, -L / 2], a2: [-sp, 0, L / 2], B: [-sp, 0, zB], b2: [-sp, 0, -L / 2] },
    [{ id: 't1a', a: 'a1', b: 'A', path: P(line(0, L / 2, zA)), usage: u }, { id: 't1b', a: 'A', b: 'b1', path: P(line(0, zA, -L / 2)), usage: u },
      { id: 't2a', a: 'a2', b: 'B', path: P(line(-sp, L / 2, zB)), usage: u }, { id: 't2b', a: 'B', b: 'b2', path: P(line(-sp, zB, -L / 2)), usage: u },
      { id: 'xo', a: 'A', b: 'B', path: P(xo), type: 'crossover', usage: u }],
    [{ node: 'A', trunk: 't1a', legs: ['t1b', 'xo'], side: 'L', number }, { node: 'B', trunk: 't2b', legs: ['t2a', 'xo'], side: 'R', number }]);
  return { graph: g, crossover: g.edges.get('xo').path };
}

// Track graphs: reads avioweave/terrain's map-package rail layer (rail/graph.json, format 1, WGS84) or the sim's
// projected railnet.json into one normalized RailGraph with a TrackPath per edge.
import { TrackPath } from './path.js';
import { usageOf } from './constants.js';

const ACTIVITY = new Set(['active', 'light', 'disused', 'unknown']);

/** Local equirectangular projection around (lon0, lat0): lon/lat -> [x east, z south] meters. */
export function localProjection(lon0, lat0) {
  const R = 6378137, k = Math.PI / 180;
  const c = Math.cos(lat0 * k);
  return (lon, lat) => [(lon - lon0) * k * R * c, -(lat - lat0) * k * R];
}

/** Drop unconfirmed detected edges (review: true) and everything that hangs on them. Works on both formats. */
export function withoutReview(doc) {
  const drop = new Set((doc.edges || []).filter((e) => e.review).map((e) => e.id));
  if (!drop.size) return doc;
  const edges = doc.edges.filter((e) => !drop.has(e.id));
  const used = new Set();
  for (const e of edges) { used.add(e.a); used.add(e.b); }
  const nodes = Array.isArray(doc.nodes) ? doc.nodes.filter((n) => used.has(n.id))
    : Object.fromEntries(Object.entries(doc.nodes || {}).filter(([k]) => used.has(k)));
  return { ...doc, edges, nodes,
    switches: (doc.switches || []).filter((s) => ![s.trunk, ...s.legs].some((id) => drop.has(id))),
    ends: (doc.ends || []).filter((x) => !drop.has(x.edge)),
    bridges: (doc.bridges || []).filter((b) => (b.edges || []).every((id) => !drop.has(id))),
    dropped: [...drop] };
}

const STRUCTURES = { truss: 'through-truss', girder: 'deck-girder', trestle: 'trestle', viaduct: 'steel-trestle' };

/** Pick a bridge structure from its recorded class and length when the source has none (inferred). */
export function inferStructure(length, over, cls) {
  if (cls && STRUCTURES[cls]) return { structure: STRUCTURES[cls], guessed: false };
  if (cls && Object.values(STRUCTURES).includes(cls)) return { structure: cls, guessed: false };
  if (length < 12) return { structure: 'concrete-box', guessed: true };
  if (length > 90 && /river|water/.test(over || '')) return { structure: 'through-truss', guessed: true };
  return { structure: 'deck-girder', guessed: true };
}

export class RailGraph {
  constructor() {
    this.nodes = new Map(); this.edges = new Map();
    this.switches = []; this.diamonds = []; this.ends = []; this.bridges = []; this.crossings = []; this.yards = [];
    this.inc = new Map(); this.format = '';
  }
  link() {
    this.inc.clear();
    for (const e of this.edges.values()) for (const n of [e.a, e.b]) { if (!this.inc.has(n)) this.inc.set(n, []); this.inc.get(n).push(e.id); }
    this.switchAt = new Map(this.switches.map((s) => [s.node, s]));
    this.bridgeOf = new Map();
    for (const b of this.bridges) for (const id of b.edges) this.bridgeOf.set(id, b);
    return this;
  }
  /** total track length, meters */
  get length() { let L = 0; for (const e of this.edges.values()) L += e.path.length; return L; }
}

function edgeType(e) { return e.type || e.service || (e.usage === 'branch' ? 'branch' : 'main'); }
function edgeActivity(e) {
  if (ACTIVITY.has(e.activity)) return usageOf(e.activity);
  if (ACTIVITY.has(e.usage)) return usageOf(e.usage);
  return 'active';
}

/**
 * The route a train takes from `startEdge`, leaving node `fromNode`, following the switch lining (lining(node) ->
 * 0 straight leg, 1 diverging) at facing switches; trailing switches lead to the trunk. Stops at a track end, after
 * maxEdges, or when it would run an edge twice. Returns { path: TrackPath, edges: [ids] }.
 */
export function routeThrough(graph, startEdge, fromNode, lining = () => 0, maxEdges = 64) {
  const pts = [], edges = [], seen = new Set();
  let id = startEdge, node = fromNode;
  for (let k = 0; k < maxEdges && id != null && !seen.has(id); k++) {
    seen.add(id); edges.push(id);
    const e = graph.edges.get(id);
    let p = e.path.points();
    if (e.b === node) p = p.reverse();
    for (let i = pts.length ? 1 : 0; i < p.length; i++) pts.push(p[i]);
    const next = e.a === node ? e.b : e.a;
    const sw = graph.switchAt?.get(next);
    const others = (graph.inc.get(next) || []).filter((x) => x !== id);
    if (sw) id = id === sw.trunk ? sw.legs[lining(next) ? 1 : 0] : sw.trunk;
    else if (others.length === 1) id = others[0];
    else id = null;
    node = next;
  }
  return { path: new TrackPath(pts, { spline: 'none' }), edges };
}

/**
 * @param doc terrain rail/graph.json or the sim's railnet.json (or an already-built RailGraph)
 * @param opts.project (lon, lat) -> [x, z] for lon/lat graphs (default: local projection around the graph center)
 * @param opts.height (x, z) -> y formation level for lon/lat graphs (default 0)
 * @param opts.includeReview keep unconfirmed detected track
 * @param opts.spline 'none' keeps the edge points as they are (default for projected graphs, which are already
 *        smoothed), 'catmull' resamples (default for lon/lat graphs, as FORMAT-rail.md asks)
 */
export function railGraph(doc, opts = {}) {
  if (doc instanceof RailGraph) return doc;
  if (!opts.includeReview) doc = withoutReview(doc);
  const g = new RailGraph();
  const lonlat = Array.isArray(doc.nodes);
  g.format = lonlat ? 'terrain-1' : 'projected';
  let project = opts.project, height = opts.height || (() => 0);
  if (lonlat) {
    if (!project) {
      let lo = 0, la = 0, n = 0;
      for (const nd of doc.nodes) { lo += nd.lon; la += nd.lat; n++; }
      project = localProjection(lo / Math.max(1, n), la / Math.max(1, n));
    }
    for (const nd of doc.nodes) {
      const [x, z] = project(nd.lon, nd.lat);
      g.nodes.set(nd.id, { id: nd.id, x, y: height(x, z), z, kind: nd.kind, bumper: !!nd.bumper, fra: nd.fra || null });
    }
  } else {
    for (const [id, p] of Object.entries(doc.nodes || {})) g.nodes.set(id, { id, x: p[0], y: p[2] ?? 0, z: -p[1], kind: '' });
  }
  const spline = opts.spline || (lonlat ? 'catmull' : 'none');
  for (const e of doc.edges || []) {
    let pts;
    if (lonlat) pts = e.pts.map(([lon, lat]) => { const [x, z] = project(lon, lat); return [x, height(x, z), z]; });
    else pts = e.pts.map((p) => [p[0], p[2] ?? 0, -p[1]]);
    let path;
    try { path = new TrackPath(pts, { spline, step: opts.step ?? 2, name: String(e.id) }); } catch { continue; }
    g.edges.set(e.id, { id: e.id, a: e.a, b: e.b, path, type: edgeType(e), usage: edgeActivity(e), review: !!e.review,
      bridge: !!e.bridge, tunnel: !!e.tunnel, name: e.name || '', src: e });
  }
  for (const s of doc.switches || []) {
    if (!g.edges.has(s.trunk) || !s.legs.every((id) => g.edges.has(id))) continue;
    g.switches.push({ node: s.node, trunk: s.trunk, legs: s.legs.slice(0, 2), side: s.side || '',
      number: s.turnout_number_est || s.number || 10, src: s });
  }
  for (const d of doc.diamonds || []) g.diamonds.push({ node: d.node, pairs: d.pairs });
  // track ends: the sim lists them; terrain marks end nodes (bumper = a stop was observed or set)
  if (doc.ends) {
    for (const x of doc.ends) {
      const e = g.edges.get(x.edge); if (!e) continue;
      g.ends.push({ node: x.node, edge: x.edge, atA: x.atA ?? e.a === x.node, inset: Math.min(x.inset ?? 3, e.path.length * 0.5), bumper: x.bumper !== false });
    }
  } else {
    const deg = new Map();
    for (const e of g.edges.values()) for (const n of [e.a, e.b]) deg.set(n, (deg.get(n) || 0) + 1);
    for (const nd of g.nodes.values()) {
      if (deg.get(nd.id) !== 1 || nd.kind !== 'end') continue;
      const e = [...g.edges.values()].find((ed) => ed.a === nd.id || ed.b === nd.id);
      const service = e.type !== 'main' && e.type !== 'branch';
      g.ends.push({ node: nd.id, edge: e.id, atA: e.a === nd.id, inset: Math.min(3, e.path.length * 0.5), bumper: nd.bumper || service });
    }
  }
  for (const b of doc.bridges || []) {
    const edges = (b.edges || []).filter((id) => g.edges.has(id));
    if (!edges.length) continue;
    const length = b.length ?? b.length_m ?? edges.reduce((a, id) => a + g.edges.get(id).path.length, 0);
    const inf = b.structure ? { structure: b.structure, guessed: !!b.guessed } : inferStructure(length, b.over, b.class);
    const mid = g.edges.get(edges[0]).path.at(g.edges.get(edges[0]).path.length / 2);
    g.bridges.push({ id: String(b.way ?? b.id), edges, length, over: b.over || 'unknown', spans: b.spans || Math.max(1, Math.round(length / 25)),
      ...inf, at: [mid.x, mid.z], src: b });
  }
  for (const c of doc.crossings || []) {
    let x, z;
    if (lonlat && c.lon != null) [x, z] = project(c.lon, c.lat);
    else if (c.e != null) { x = c.e; z = -c.n; } else continue;
    g.crossings.push({ kind: c.kind, x, z, edge: c.edge, fra: c.fra || null, road: c.road || null });
  }
  for (const y of doc.yards || []) g.yards.push({ id: y.id, name: y.name || '', edges: y.edges || [] });
  return g.link();
}

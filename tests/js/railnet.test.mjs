// Rail network graph logic in node (no browser): connectivity, switches route the path to the chosen leg, trailing
// moves re-line the points, a train can run into a siding and back, dead ends at the modelled-area edge.
// Needs a built railnet.json (build/railnet.py):
//   RAILNET=<data>/routes/railnet.json node --test tests/js/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';

// the browser modules import the bare 'three' (an import map in the page): point it at the vendored copy
registerHooks({ resolve(spec, ctx, next) { return spec === 'three' ? { url: new URL('../../web/vendor/three/three.module.js', import.meta.url).href, shortCircuit: true } : next(spec, ctx); } });
const { RailNet, TrackPath, withoutReview } = await import('../../web/js/rail/railnet.js');

const file = process.env.RAILNET || `${process.env.HOME}/data-static/data/routes/railnet.json`;
const have = fs.existsSync(file);
const load = (o) => new RailNet(JSON.parse(fs.readFileSync(file, 'utf8')), o);

test('rail network: counts, switches, ends', { skip: !have && 'no railnet.json' }, () => {
  const net = load();
  assert.ok(net.edges.size > 100, 'tracks');
  assert.ok(net.switches.size > 40, 'switches');
  assert.ok(net.ends.some((e) => e.type === 'border'), 'border ends');
  for (const s of net.switches.values()) assert.equal(net.inc.get(s.node).length, 3, `switch ${s.node} has 3 legs`);
  for (const id of [...net.switches.values()].flatMap((s) => [s.trunk, ...s.legs])) assert.ok(net.edges.has(id));
});

test('mainline has no gaps: pieces meet exactly at shared nodes and every loose end is a real end', { skip: !have && 'no railnet.json' }, () => {
  const net = load();
  for (const e of net.edges.values()) {
    for (const [nid, p] of [[e.a, e.pts[0]], [e.b, e.pts[e.pts.length - 1]]]) {
      const nd = net.nodes.get(nid);
      assert.ok(nd, `node ${nid} exists`);
      assert.ok(Math.hypot(nd[0] - p[0], nd[1] - p[1]) < 0.2, `edge ${e.id} ends on node ${nid}`);
    }
    for (let i = 1; i < e.pts.length; i++) assert.ok(Math.hypot(e.pts[i][0] - e.pts[i - 1][0], e.pts[i][1] - e.pts[i - 1][1]) < 6, `no jump inside ${e.id}`);
  }
  const ends = new Set(net.ends.map((x) => x.node));
  for (const [nid, lst] of net.inc) if (lst.length === 1) assert.ok(ends.has(nid), `loose end ${nid} is listed as a track end`);
  // main and branch track: one connected network (union-find over nodes), and no main dead end except at the county line
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const main = [...net.edges.values()].filter((e) => !e.service);
  for (const e of main) for (const n of [e.a, e.b]) if (!parent.has(n)) parent.set(n, n);
  for (const e of main) parent.set(find(e.a), find(e.b));
  const km = new Map();
  for (const e of main) km.set(find(e.a), (km.get(find(e.a)) || 0) + e.len);
  const total = [...km.values()].reduce((a, b) => a + b, 0), big = Math.max(...km.values());
  assert.ok(big / total > 0.9, `main network connected: largest piece ${(big / 1000).toFixed(1)} of ${(total / 1000).toFixed(1)} km`);
  const mainEnds = net.ends.filter((x) => !net.edges.get(x.edge).service && x.type !== 'border');
  assert.ok(mainEnds.length <= 3, `main-line stub ends: ${mainEnds.map((x) => x.node).join(', ')}`);
});

test('a facing switch sends the path down the chosen leg, both ways', { skip: !have && 'no railnet.json' }, () => {
  const net = load();
  const sw = [...net.switches.values()].find((s) => net.edges.get(s.trunk).len > 300 && s.legs.every((l) => net.edges.get(l).len > 100));
  for (const want of [0, 1]) {
    const tr = net.edges.get(sw.trunk);
    const dir = tr.b === sw.node ? 1 : -1;
    const p = new TrackPath(net, sw.trunk, dir > 0 ? tr.len - 200 : 200, dir);
    let s = p.startS;
    s += p.maintain(s, 1);
    const up = p.upcoming(s, 1);
    assert.ok(up && up.node === sw.node, 'path stops at the facing switch until committed');
    net.state.set(sw.node, want);
    s += up.d - 20;                 // inside the lock distance: commit
    s += p.maintain(s, 1);
    assert.ok(p.segs.some((g) => g.id === sw.legs[want]), `leg ${want} taken`);
    assert.ok(!p.segs.some((g) => g.id === sw.legs[1 - want]), 'other leg not taken');
  }
});

test('trailing through a switch re-lines it to the leg the train came from', { skip: !have && 'no railnet.json' }, () => {
  const net = load();
  const sw = [...net.switches.values()].find((s) => s.legs.every((l) => net.edges.get(l).len > 100));
  const leg = sw.legs[1 - net.state.get(sw.node)];
  const e = net.edges.get(leg);
  const dir = e.b === sw.node ? 1 : -1;
  const p = new TrackPath(net, leg, dir > 0 ? e.len - 60 : 60, dir);
  p.maintain(p.startS, 1);
  assert.ok(p.segs.some((g) => g.id === sw.trunk), 'continues onto the trunk');
  assert.equal(net.state.get(sw.node), sw.legs.indexOf(leg), 'points pushed over');
});

test('a train can run into a siding and come back out', { skip: !have && 'no railnet.json' }, () => {
  const net = load();
  // a siding piece whose far end is a dead end (stub): diverge into it, run to the bumping post, reverse, come back out
  const sw = [...net.switches.values()].find((s) => {
    const d = net.edges.get(s.legs[1]);
    const far = d.a === s.node ? d.b : d.a;
    return d.service && net.endAt.has(far) && d.len > 80 && net.edges.get(s.trunk).len > 150;
  });
  assert.ok(sw, 'a switch leading into a stub siding');
  const tr = net.edges.get(sw.trunk);
  const dir = tr.b === sw.node ? 1 : -1;
  const p = new TrackPath(net, sw.trunk, dir > 0 ? tr.len - 120 : 120, dir);
  let s = p.startS;
  s += p.maintain(s, 1);
  net.state.set(sw.node, 1);                     // line for the siding before reaching the points
  for (let k = 0; k < 400; k++) {                // run forward 2 m at a time until the end-of-track stop
    const de = p.deadEnd(1);
    if (de && s >= de.stopS - 2) break;
    s += 2; s += p.maintain(s, 1);
  }
  assert.ok(p.segs.some((g) => g.id === sw.legs[1]), 'into the siding');
  assert.ok(p.deadEnd(1), 'stopped at the end of the siding');
  for (let k = 0; k < 300; k++) { s -= 2; s += p.maintain(s, -1); }   // reverse 600 m
  // backing out is a trailing move through the switch: the path continues on the trunk
  assert.ok(p.segs.some((g) => g.id === sw.trunk), 'back out on the trunk');
});

test('newly detected tracks stay out of the drivable network unless asked for', { skip: !have && 'no railnet.json' }, () => {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const n = doc.edges.filter((e) => e.review).length;
  const net = new RailNet(JSON.parse(fs.readFileSync(file, 'utf8')));
  const all = new RailNet(JSON.parse(fs.readFileSync(file, 'utf8')), { includeReview: true });
  assert.equal(all.edges.size - net.edges.size, n);
  for (const e of net.edges.values()) assert.ok(!e.review);
  for (const s of net.switches.values()) assert.equal(net.inc.get(s.node).length, 3);
  assert.deepEqual(withoutReview({ edges: [], switches: [], nodes: {}, bridges: [] }).edges, []);
});

test('dead end at the edge of the modelled area', { skip: !have && 'no railnet.json' }, () => {
  const net = load();
  const end = net.ends.find((x) => x.type === 'border');
  const e = net.edges.get(end.edge);
  const dir = end.atA ? -1 : 1;
  const p = new TrackPath(net, end.edge, end.atA ? Math.min(e.len, 300) : Math.max(0, e.len - 300), dir);
  p.maintain(p.startS, 1);
  const de = p.deadEnd(1);
  assert.ok(de && de.type === 'border', 'border end ahead');
  assert.ok(de.stopS < p.route.length && de.stopS > p.route.length - 30, 'stop point just inside the end');
});

test('track activity: disused looks rusty and is kept out of generated traffic, the player can still drive it', async () => {
  const { trackLook, trafficAllowed, activityLabel } = await import('../../web/js/rail/usage.js');
  assert.equal(trackLook({ activity: 'active' }), null);
  assert.equal(trackLook({}), null);
  const d = trackLook({ activity: 'disused' });
  assert.ok(d && d.ballast.every((v) => v < 1) && d.rail !== undefined);
  assert.equal(trafficAllowed({ activity: 'disused' }), false);
  assert.equal(trafficAllowed({ activity: 'disused' }, { disused: true }), true);
  assert.equal(trafficAllowed({ activity: 'light' }), true);
  assert.equal(trafficAllowed({ activity: 'unknown' }), true);
  assert.equal(trafficAllowed({ review: true }), false);
  assert.equal(activityLabel({ activity: 'disused' }), ' (disused)');
});

test('corrections: Baugh Drive spur ends at bumpers and the main-line crossover east of the spur has a switch on each track', { skip: !have && 'no railnet.json' }, () => {
  const net = load();
  const doc = net.doc;
  if (!doc.stats.corrections) return;          // railnet.json built from a graph without corrections
  for (const node of ['o11405934583', 'o1055878562']) {
    const end = net.endAt.get(node);
    assert.ok(end && end.bumper && end.type === 'stub', `bumper at ${node}`);
  }
  const xo = 'o385304104-0';
  const sws = [...net.switches.values()].filter((s) => s.legs.includes(xo) || s.trunk === xo);
  assert.equal(sws.length, 2, 'two switches on the crossover');
  // a train on the crossover can leave onto either parallel track (it is a crossover, not a dead end)
  assert.notEqual(net.edges.get(xo).a, net.edges.get(xo).b);
});

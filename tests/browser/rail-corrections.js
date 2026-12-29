// Rail corrections in the browser (static demo or live): the train drives from the main line up the Baugh Drive
// industrial spur to the bumping post behind the warehouse, through both tracks of the split/rejoin pair to the other
// bumping post, and across the main-line crossover east of the spur; screenshots of each.
//   NODE_PATH=<dir with playwright-core> node tests/browser/rail-corrections.js <site-url> <out-dir>
const { launch, openPage } = require('./lib.js');
const fs = require('fs');
const path = require('path');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

// in the page: line every facing switch along the shortest path (optionally avoiding one edge) from (edge, toward
// node) to the target node, drive
// until the train stops (end of track) or reaches `untilEdge`; returns the edges visited
const DRIVE = ({ start, toward, target, avoid, untilEdge, maxSteps }) => {
  const app = window.sim.app, net = app.railnet;
  const adj = new Map();
  for (const e of net.edges.values()) for (const [u, w] of [[e.a, e.b], [e.b, e.a]]) { if (!adj.has(u)) adj.set(u, []); adj.get(u).push([w, e.id, e.len]); }
  // Dijkstra over (node, arriving edge) so a path never reverses through a switch
  const key = (n, e) => n + '|' + e;
  const dist = new Map([[key(toward, start), 0]]), prev = new Map(), q = [[0, toward, start]];
  let goal = null;
  while (q.length) {
    q.sort((a, b) => a[0] - b[0]);
    const [c, n, from] = q.shift();
    if (n === target) { goal = [n, from]; break; }
    for (const [w, eid, L] of adj.get(n) || []) {
      if (eid === from || eid === avoid) continue;
      const sw = net.switches.get(n);
      if (sw && from !== sw.trunk && eid !== sw.trunk) continue;     // leg to leg: not possible
      if (sw && from === sw.trunk && !sw.legs.includes(eid)) continue;
      const k = key(w, eid), nc = c + L;
      if (nc < (dist.get(k) ?? 1e18)) { dist.set(k, nc); prev.set(k, [n, from]); q.push([nc, w, eid]); }
    }
  }
  function* pathOf(n, e) { let k = key(n, e); while (k) { const [nn, ee] = k.split('|'); yield ee; const p = prev.get(k); k = p ? key(p[0], p[1]) : null; } }
  if (!goal) return { error: 'no path' };
  const edges = [...pathOf(goal[0], goal[1])].reverse();
  // line the switches: walk the edge list, at each node between consecutive edges
  let node = toward;
  for (let i = 0; i + 1 < edges.length; i++) {
    const sw = net.switches.get(node);
    if (sw && edges[i] === sw.trunk) net.state.set(node, sw.legs.indexOf(edges[i + 1]));
    const nx = net.edges.get(edges[i + 1]);
    node = nx.a === node ? nx.b : nx.a;
  }
  window.sim.vehicle('train');
  const v = app.vehicle, st = net.edges.get(start), toB = st.b === toward;
  v.spawnOnEdge(start, toB ? Math.max(5, st.len - 40) : Math.min(40, st.len - 5), toB ? 1 : -1);
  v.speed = 12;
  window.sim.setInput({ throttle: 0.5 });
  const seen = [];
  let n = 0;
  while (n++ < (maxSteps || 900)) {
    window.sim.advance(1.0, 0.05);
    const h = v.edgeHere();
    if (seen[seen.length - 1] !== h) seen.push(h);
    if (untilEdge && h === untilEdge) break;
    if (v.endAhead && v.speed < 0.05 && v.endAhead.d < 40) break;
  }
  window.sim.setInput(null);
  const end = v.endAhead && { node: v.endAhead.node, d: Math.round(v.endAhead.d * 10) / 10, type: v.endAhead.type };
  return { planned: edges, seen, speed: v.speed, end, msg: v.message, at: [v.route.at(v.s).e, v.route.at(v.s).n] };
};

(async () => {
  const [base, out] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: !!process.env.GPU });
  const { page, errors, failed } = await openPage(browser, base.replace(/\/?$/, '/') + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  const canvasShot = async (name) => {
    await page.evaluate(() => window.sim.waitIdle(90000));
    await page.evaluate(() => { window.sim.app.updateWorld(); window.sim.advance(1 / 30); });
    await page.evaluate(() => window.sim.waitIdle(60000));
    await page.evaluate(() => window.sim.advance(1 / 30));
    const url = await page.evaluate(() => document.getElementById('view').toDataURL('image/png'));
    const f = path.join(out, name + '.png');
    fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
    console.log('shot', f);
  };
  const chase = async (name) => {
    await page.evaluate(() => { const app = window.sim.app; app.camMode = 'chase'; app.zoom = 0.8; app.orbitYaw = 2.6; app.orbitPitch = 0.3; app.updateHUD(); });
    await canvasShot(name);
  };
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'medium' }));
    const info = await page.evaluate(() => {
      const net = window.sim.app.railnet;
      return { corrections: net.doc.stats.corrections, bumpers: net.ends.filter((x) => x.bumper).map((x) => x.node),
        xo: [...net.switches.values()].filter((s) => s.legs.includes('o385304104-0') || s.trunk === 'o385304104-0').map((s) => ({ node: s.node, trunk: s.trunk, legs: s.legs })) };
    });
    check('railnet carries the corrections (2 bumpers)', info.corrections > 0 && info.bumpers.length === 2, info);

    // 1) main line -> spur -> warehouse line -> bumping post
    const a = await page.evaluate(DRIVE, { start: 'o90957987-3', toward: 'o1055878624', target: 'o11405934583' });
    check('train drives from the main line up the spur to the bumping post behind the warehouse',
      a.end && a.end.node === 'o11405934583' && a.speed < 0.05 && a.seen.includes('o385301804-0aa'), a);
    await chase('spur-bumper-warehouse');

    // 2) through the split/rejoin pair, both tracks, to the other bumping post
    const b1 = await page.evaluate(DRIVE, { start: 'o90957987-3', toward: 'o1055878624', target: 'o1055878562', avoid: 'o90957987-1' });
    check('train runs through the first track of the split pair to the stub bumping post',
      b1.end && b1.end.node === 'o1055878562' && b1.seen.includes('o385301807-0'), b1);
    await chase('split-pair-bumper');
    const b2 = await page.evaluate(DRIVE, { start: 'o90957987-3', toward: 'o1055878624', target: 'o1055878562', avoid: 'o385301807-0' });
    check('train runs through the second track of the split pair', b2.end && b2.end.node === 'o1055878562' && b2.seen.includes('o90957987-1'), b2);

    // 3) the main-line crossover: two switches; a train crosses from one track to the other
    const xo = info.xo;
    check('crossover has a switch on each track', xo.length === 2, xo);
    const c = await page.evaluate(DRIVE, { start: 'o92993684-1a', toward: 'o3886528360', target: 'o3886528361', untilEdge: 'o385304090-1', maxSteps: 400 });
    check('train crosses over from one track to the other', c.seen && c.seen.includes('o385304104-0') && c.seen.includes('o385304090-1'), c);
    await chase('crossover');
    const spots = await page.evaluate(() => {
      const net = window.sim.app.railnet;
      const p = net.edges.get('o385301807-0').pts, m = p[(p.length / 2) | 0];
      const x = net.edges.get('o385304104-0').pts, xm = x[(x.length / 2) | 0];
      return { pair: [m[0], m[1]], xo: [xm[0], xm[1]] };
    });
    await page.evaluate((o) => { window.sim.freeView(o); window.sim.app.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); }, { e: spots.pair[0], n: spots.pair[1], dist: 90, yaw: 0.4, pitch: 0.6 });
    await canvasShot('split-pair-free');
    await page.evaluate((o) => { window.sim.freeView(o); window.sim.app.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); }, { e: spots.xo[0], n: spots.xo[1], dist: 80, yaw: 0.9, pitch: 0.55 });
    await canvasShot('crossover-free');
  } catch (e) {
    console.error(e);
    check('no exception', false, String(e));
  }
  check('no page errors', errors.length === 0, errors.slice(0, 5));
  check('no failed requests', failed.length === 0, failed.slice(0, 5));
  await browser.close();
  const pass = results.filter((r) => r.ok).length;
  console.log(`${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
})();

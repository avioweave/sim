// Camping for Hunger tests (no browser):  node --test tests/js/camping-for-hunger.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
globalThis.location = { href: 'http://localhost/', search: '', hash: '' };

const THREE = await import(THREE_URL);
const M = await import(new URL('web/js/events/camping-for-hunger.js', ROOT).href);
const { CFH_SITE, CFH_WALKUP } = await import(new URL('web/js/events/camping-for-hunger-site.js', ROOT).href);
const iso = (t) => new Date(t).toISOString().slice(0, 10);

test('US Thanksgiving is the 4th Thursday of November', () => {
  const want = { 2016: '2016-11-24', 2020: '2020-11-26', 2022: '2022-11-24', 2023: '2023-11-23', 2024: '2024-11-28', 2025: '2025-11-27', 2026: '2026-11-26', 2027: '2027-11-25', 2029: '2029-11-22', 2030: '2030-11-28' };
  for (const [y, d] of Object.entries(want)) {
    assert.equal(iso(M.thanksgiving(+y)), d, y);
    assert.equal(new Date(M.thanksgiving(+y)).getUTCDay(), 4);
  }
});

test('the window matches every published run (Monday-Saturday, week before Thanksgiving week)', () => {
  const runs = { 2016: ['2016-11-14', '2016-11-19'], 2020: ['2020-11-16', '2020-11-21'], 2022: ['2022-11-14', '2022-11-19'],
    2023: ['2023-11-13', '2023-11-18'], 2025: ['2025-11-17', '2025-11-22'], 2026: ['2026-11-16', '2026-11-21'] };
  for (const [y, [a, b]] of Object.entries(runs)) {
    const w = M.cfhWindow(+y);
    assert.deepEqual([w.start, w.end], [a, b], y);
    assert.equal(w.days, 6);
  }
});

test('cfhDay: active only inside the window, day index counts from Monday', () => {
  assert.deepEqual(M.cfhDay(2026, 11, 16), { active: true, day: 0, days: 6 });
  assert.equal(M.cfhDay(2026, 11, 21).active, true);
  assert.equal(M.cfhDay(2026, 11, 21).day, 5);
  assert.equal(M.cfhDay(2026, 11, 15).active, false);   // Sunday before
  assert.equal(M.cfhDay(2026, 11, 22).active, false);   // Sunday after
  assert.equal(M.cfhDay(2026, 11, 26).active, false);   // Thanksgiving
  assert.equal(M.cfhDay(2026, 12, 26).active, false);
  assert.equal(M.cfhDay(2027, 11, 15).active, true);    // 2027: Nov 15-20
  assert.equal(M.cfhDay(2027, 11, 21).active, false);
});

test('donor cars: drive in, park in their stall, back out, leave; never through the bus or the setup', () => {
  const bus = CFH_SITE.bus, F = CFH_SITE.frame.f, R = CFH_SITE.frame.r;
  const props = [CFH_SITE.canopy, CFH_SITE.pallet, CFH_SITE.tower, ...CFH_SITE.tables.map(([e, n]) => ({ e, n })), ...CFH_SITE.boxes.map(([e, n]) => ({ e, n }))];
  for (const st of CFH_SITE.stalls) {
    const plan = M.donorCarPlan(st);
    const phases = new Set();
    let parked = null;
    for (let t = 0; t < plan.period; t += 0.25) {
      const p = M.donorCarPose(plan, t);
      phases.add(p.phase);
      assert.ok(Number.isFinite(p.e) && Number.isFinite(p.n) && Number.isFinite(p.yaw));
      if (!p.visible) continue;
      // inside the plaza's east lot and east drive, between South Street and the south drive
      assert.ok(p.e > 300 && p.e < 362 && p.n > -842 && p.n < -725, `${p.e},${p.n}`);
      // bus footprint 11.6 x 2.44 m in the bus frame, plus a car half-width
      const de = p.e - bus.e, dn = p.n - bus.n, f = de * F[0] + dn * F[1], r = de * R[0] + dn * R[1];
      if (Math.abs(f) < 6.8 && Math.abs(r) < 2.2) assert.fail(`car in the bus at ${p.e},${p.n}`);
      for (const q of props) assert.ok(Math.hypot(p.e - q.e, p.n - q.n) > 2.5, `car on a prop at ${p.e},${p.n}`);
      if (p.phase === 'parked') parked = p;
    }
    assert.deepEqual([...phases].sort(), ['back', 'gone', 'in', 'out', 'parked']);
    assert.ok(Math.hypot(parked.e - st[0], parked.n - st[1]) < 0.01);
    assert.ok(Math.abs(Math.atan2(Math.sin(parked.yaw - st[2]), Math.cos(parked.yaw - st[2]))) < 0.05, 'parked nose-in along the stall');
    assert.ok(plan.tPark > 30 && plan.period < 160, `period ${plan.period}`);
  }
});

test('site: north edge of the east lot, between the two double rows, nose east, door south, walk-up clear', () => {
  // Lewis: "camping for hunger bus needs to be moved north at the edge of the parking lot between the two double-rows
  // of cars and facing east so that people can walk up to the door." Then: "the front of the bus faces east. the
  // door faces south."
  const B = CFH_SITE.bus, F = CFH_SITE.frame.f, R = CFH_SITE.frame.r;
  const bld = { e0: 248.3, e1: 280.9, n0: -792.6, n1: -729.2 };   // center building, drawn footprint (bld v6)
  // nose east, within the lot's 4.9 deg skew (square to the stall rows); door side (bus right) south
  const deg = Math.atan2(F[1], F[0]) * 180 / Math.PI;
  assert.ok(Math.abs(deg) <= 4.9 + 0.5, `heading ${deg.toFixed(2)} deg from east`);
  assert.ok(Math.abs(Math.hypot(F[0], F[1]) - 1) < 1e-3, 'unit heading');
  assert.ok(R[1] < -0.99, `door side faces south (${R})`);
  assert.ok(Math.abs(B.yaw - Math.atan2(-F[0], F[1])) < 1e-3, 'model yaw = heading');
  // square to the aisle between the double rows (OSM 441980066)
  const [[a0e, a0n], [a1e, a1n]] = CFH_SITE.aisle, L = Math.hypot(a1e - a0e, a1n - a0n), a = [(a1e - a0e) / L, (a1n - a0n) / L];
  assert.ok(Math.abs(F[0] * a[0] + F[1] * a[1]) < 0.01, 'bus square to the aisle');
  // corners of the 11.6 x 2.44 m footprint
  const P = (f, r) => [B.e + f * F[0] + r * R[0], B.n + f * F[1] + r * R[1]];
  const corners = [P(5.8, -1.22), P(5.8, 1.22), P(-5.8, -1.22), P(-5.8, 1.22)];
  // north edge: north side south of the grass curb (n ~-761 at e 304-316 on the 2022 ortho), within 2 m of it;
  // south side north of both rows' north ends (row A n ~-767, row B n ~-769): not on grass or a row island
  for (const [e, n] of corners) assert.ok(n < -761.2 && n > -767, `corner ${e.toFixed(1)},${n.toFixed(1)}`);
  assert.ok(Math.max(...corners.map((c) => c[1])) > -763.2, 'within 2 m of the north curb');
  // between the double rows: row A paint e ~295.5-307.5, aisle e ~307.5-315.7, row B ~315.7-328; the bus spans the
  // aisle mouth and the door opens onto it
  const door = P(3.46, 1.22);
  assert.ok(door[0] > 308 && door[0] < 315.2, `door at e ${door[0].toFixed(1)} faces the aisle`);
  assert.ok(Math.abs(CFH_SITE.door.e - door[0]) < 0.01 && Math.abs(CFH_SITE.door.n - door[1]) < 0.01);
  assert.ok(B.e > 307.5 && B.e < 315.7 && Math.min(...corners.map((c) => c[0])) > 300, `bus e ${B.e}`);
  assert.ok(B.e > bld.e1 + 20, 'still east of the center building');
  // the setup on the door side; nothing in the walk-up area in front of the door
  const fr = (q) => { const de = q.e - B.e, dn = q.n - B.n; return [de * F[0] + dn * F[1], de * R[0] + dn * R[1]]; };
  const inWalk = ([f, r], pad) => f > CFH_WALKUP.f[0] - pad && f < CFH_WALKUP.f[1] + pad && r > CFH_WALKUP.r[0] - pad && r < CFH_WALKUP.r[1] + pad;
  const props = [CFH_SITE.canopy, CFH_SITE.pallet, CFH_SITE.tower, ...CFH_SITE.tables.map(([e, n]) => ({ e, n })), ...CFH_SITE.boxes.map(([e, n]) => ({ e, n }))];
  for (const q of [...props, CFH_SITE.pool]) assert.ok(fr(q)[1] > 1.8, `prop at ${q.e},${q.n} on the door side`);
  for (const q of props) assert.ok(!inWalk(fr(q), 0.4), `prop at ${q.e},${q.n} in the walk-up area`);
  for (const st of CFH_SITE.stalls) {
    assert.ok(!inWalk(fr({ e: st[0], n: st[1] }), 3), 'stall clear of the walk-up area');
    const plan = M.donorCarPlan(st);
    for (let t = 0; t < plan.period; t += 0.25) {
      const p = M.donorCarPose(plan, t);
      if (p.visible) assert.ok(!inWalk(fr(p), 1.5), `car in the walk-up area at ${p.e},${p.n} (${p.phase})`);
    }
  }
  // lat/lon matches the local metres
  const K = Math.PI / 180 * 6371008.8, lat = 38.9176 + B.n / K, lon = -78.1905 + B.e / (K * Math.cos(38.9176 * Math.PI / 180));
  assert.ok(Math.abs(lat - CFH_SITE.lat) < 2e-6 && Math.abs(lon - CFH_SITE.lon) < 2e-6, `${lat} ${lon}`);
});

test('pallet grows, props build without a browser', () => {
  const p = M.cannedPallet();
  p.userData.setFill(0); const a = p.userData.cases;
  p.userData.setFill(0.5); const b = p.userData.cases;
  p.userData.setFill(1); const c = p.userData.cases;
  assert.ok(a < b && b < c && c === 63, `${a} ${b} ${c}`);
  for (const f of [M.popupCanopy, M.foldingTable, M.lightTower, M.roofMast]) {
    const o = f(); o.updateMatrixWorld?.(true);
    const bb = new THREE.Box3().setFromObject(o);
    assert.ok(!bb.isEmpty() && bb.min.y > -0.01, f.name);
  }
});

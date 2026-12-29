// Unit tests for web/js/santa-gps.js (Santa mode delivery GPS):  node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeliveryGPS, margin, rel, presentStep, presentHome, presentTarget, PICK, HIT_M, CARRY, housesFromItems } from '../../web/js/santa-gps.js';
import { COUNTY_OUTLINE } from '../../web/js/santa-county.js';

let seed = 7; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// a synthetic neighbourhood: 12 m square "houses" every 60 m around Front Royal (and some out at the county edge)
function houses() {
  const items = [];
  for (let e = -4000; e <= 4000; e += 60) for (let n = -3000; n <= 3000; n += 60) {
    const s = 6; items.push([170, 7, 0, [e - s, n - s, e + s, n - s, e + s, n + s, e - s, n + s]]);
  }
  return housesFromItems(items);
}
const H = houses();
const ground = () => 170;

function checkTarget(gps, lead) {
  const T = gps.target;
  assert.ok(T, 'a target is chosen');
  assert.ok(margin(T.e, T.n, COUNTY_OUTLINE) >= 1500, 'target at least 1.5 km inside the county line');
  const r = rel(T, lead);
  assert.ok(Math.abs(r.off) <= (PICK.coneDeg * Math.PI) / 180 + 1e-9, `target in the forward cone (${(r.off * 57.3).toFixed(0)} deg)`);
  assert.ok(r.dist >= PICK.minM - 1 && r.dist <= PICK.maxM + 1, `target 400-1500 m away (${r.dist.toFixed(0)})`);
  assert.match(T.label, /^Nice house #\d+$/);
}

test('county outline: downtown is well inside, a point far east is outside', () => {
  assert.ok(margin(-61, 33, COUNTY_OUTLINE) > 1500);
  assert.ok(margin(40000, 0, COUNTY_OUTLINE) < 0);
});

test('targets: ahead, in range, inside the county margin; flying past picks a new one within 2 s', () => {
  const gps = new DeliveryGPS(COUNTY_OUTLINE, rng);
  const lead = { e: -3000, n: 0, heading: Math.PI / 2, speed: 40 };
  const sl = () => ({ e: lead.e - 16, n: lead.n, y: 290, heading: lead.heading, speed: lead.speed, vs: 0 });
  gps.update(0.05, lead, sl(), H, ground);
  checkTarget(gps, lead);
  const first = gps.target;
  // fly straight east past it (never dropping) until the miss rule triggers
  let trig = null, switched = null;
  for (let t = 0; t < 120; t += 0.05) {
    lead.e += lead.speed * 0.05;
    const r = rel(first, lead);
    if (trig === null && Math.abs(r.off) > (100 * Math.PI) / 180 && r.dist > 300) trig = t;
    gps.update(0.05, lead, sl(), H, ground);
    if (gps.target !== first) { switched = t; break; }
  }
  assert.ok(trig !== null && switched !== null, 'a new target was chosen');
  assert.ok(switched - trig <= 2.0, `new target within 2 s of the rule triggering (${(switched - trig).toFixed(2)} s)`);
  assert.equal(gps.misses, 1);
  checkTarget(gps, lead);
});

test('drop on the DROP cue lands the present on the house', () => {
  for (let k = 0; k < 4; k++) {
    const gps = new DeliveryGPS(COUNTY_OUTLINE, rng);
    const lead = { e: -2500 + k * 300, n: -200, heading: Math.PI / 2 + (k - 1.5) * 0.3, speed: 38 };
    const S = { e: 0, n: 0, y: 170 + 90, heading: lead.heading, speed: 38, vs: 0 };
    const place = () => { S.e = lead.e - Math.sin(lead.heading) * 16; S.n = lead.n - Math.cos(lead.heading) * 16; S.heading = lead.heading; };
    place();
    gps.update(0.05, lead, S, H, ground);
    const T = gps.target;
    let dropped = null;
    for (let t = 0; t < 80 && !dropped; t += 0.05) {
      // steer the lead at the target (simple pursuit), then the sleigh follows the same line
      const want = Math.atan2(T.e - lead.e, T.n - lead.n);
      let err = want - lead.heading; while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
      lead.heading += Math.max(-0.25, Math.min(0.25, err * 0.8)) * 0.05;
      lead.e += Math.sin(lead.heading) * 38 * 0.05; lead.n += Math.cos(lead.heading) * 38 * 0.05;
      place();
      gps.update(0.05, lead, S, H, ground);
      if (gps.cue && gps.cue.state === 'drop' && gps.cue.along <= 2) dropped = { ...S };
    }
    assert.ok(dropped, 'the DROP cue appeared');
    const p = { e: dropped.e, n: dropped.n, y: dropped.y, ve: Math.sin(dropped.heading) * 38 * CARRY, vn: Math.cos(dropped.heading) * 38 * CARRY, vy: 0, t: 0 };
    while (p.y > 170) { presentHome(p, T, 1 / 60, 170); presentStep(p, 1 / 60); }
    const miss = Math.hypot(p.e - T.e, p.n - T.n);
    assert.ok(miss <= HIT_M, `present landed ${miss.toFixed(1)} m from the house`);
    assert.equal(gps.landed(p.e, p.n), 'hit');
    assert.equal(gps.delivered, 1);
  }
});

test('a sloppy manual drop up to 300 m off still drifts down onto the house', () => {
  const T = { e: 0, n: 0 };
  for (const [oe, on] of [[100, 0], [0, -100], [-70, 70], [60, 40], [300, 0], [-200, -200]]) {
    const p = { e: T.e + oe, n: T.n + on, y: 170 + 120, ve: 0, vn: 85 * CARRY, vy: 0, t: 0 };
    while (p.y > 170) { presentHome(p, T, 1 / 60, 170); presentStep(p, 1 / 60); }
    const miss = Math.hypot(p.e - T.e, p.n - T.n);
    assert.ok(miss <= HIT_M, `landed ${miss.toFixed(1)} m away from offset ${oe},${on}`);
  }
});

test('a present still counts when the GPS moved on to a new house while it fell', () => {
  const gps = new DeliveryGPS(COUNTY_OUTLINE, rng);
  const old = { e: 10, n: 10 };
  gps.target = { e: 5000, n: 5000 };
  assert.equal(gps.landed(12, 9, old), 'hit');
  assert.equal(gps.delivered, 1);
  assert.ok(gps.target, 'the current target is kept');
});

test('every present gets a house: the GPS house in reach, else the nearest one not yet delivered', () => {
  const hs = [{ e: 100, n: 0 }, { e: 30, n: 20 }, { e: 900, n: 0 }];
  const gpsT = { e: 2000, n: 0 };
  assert.equal(presentTarget({ e: 0, n: 0 }, gpsT, hs), hs[1]);
  assert.equal(presentTarget({ e: 1900, n: 0 }, gpsT, hs), gpsT);
  assert.equal(presentTarget({ e: 0, n: 0 }, gpsT, hs, (h) => h === hs[1]), hs[0]);
});

test('no "Missed" while a present aimed at the house is still falling', () => {
  const gps = new DeliveryGPS(COUNTY_OUTLINE, rng);
  const T = { e: 0, n: 0, base: 170, height: 6 };
  gps.target = T; gps.grace = 0;
  const lead = { e: 0, n: 900, heading: 0, speed: 40 };        // flying away north, house far behind
  const S = { e: 0, n: 880, y: 300, heading: 0, speed: 40, vs: 0 };
  gps.hold = true;
  for (let i = 0; i < 60; i++) gps.update(0.05, lead, S, [], () => 170);
  assert.equal(gps.misses, 0);
  assert.equal(gps.target, T);
  gps.hold = false;
  for (let i = 0; i < 60; i++) gps.update(0.05, lead, S, [], () => 170);
  assert.equal(gps.misses, 1, 'the miss rule works again once nothing is falling');
});

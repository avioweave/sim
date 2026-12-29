// The Star's model (web/js/models/holiday-star.js): bulb counts and shape from Lewis's description of the reference
// photos.  node --test tests/js/
// Lewis: "no... 60 for the outline. the same bulp is used for each point that two sides share. about 12 bulbs make
// up the center circle."
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });
const noop = () => {};
const ctx2d = new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' ? () => ({ addColorStop: noop }) : noop), set: () => true });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }) };

const { holidayStar, bulbPositions, starOutline, ringRadius, hangerSpot, STAR_DEFAULTS, lit } = await import(new URL('web/js/models/holiday-star.js', ROOT).href);
const { THE_STAR } = await import(new URL('web/js/landmarks/the-star.js', ROOT).href);

test('60 outline bulbs: one on each of the 10 corners, 5 evenly spaced between each pair', () => {
  const { outline } = bulbPositions(STAR_DEFAULTS);
  assert.equal(outline.length, 60);
  const corners = starOutline(STAR_DEFAULTS.starR, STAR_DEFAULTS.inner);
  for (const c of corners) assert.equal(outline.filter((b) => b.distanceTo(c) < 1e-6).length, 1, 'one shared bulb per corner');
  // even spacing along each side
  for (let i = 0; i < 10; i++) {
    const side = outline.slice(i * 6, i * 6 + 6).concat([outline[((i + 1) % 10) * 6]]);
    const gaps = side.slice(1).map((b, k) => b.distanceTo(side[k]));
    for (const g of gaps) assert.ok(Math.abs(g - gaps[0]) < 1e-6);
  }
});

test('12 centre-circle bulbs, evenly spaced, none on top of an outline bulb', () => {
  const { ring, outline } = bulbPositions(STAR_DEFAULTS);
  assert.equal(ring.length, 12);
  const d = 2 * ring[0].length();
  assert.ok(d >= 0.65 && d <= 0.9, `bulb circle diameter ${d} (r0 was 0.5: Lewis, "the inner ring looks like it should be bigger")`);
  const gaps = ring.map((b, k) => b.distanceTo(ring[(k + 1) % 12]));
  for (const g of gaps) assert.ok(Math.abs(g - gaps[0]) < 1e-6);
  for (const b of ring) for (const q of outline) assert.ok(b.distanceTo(q) >= 0.1, `ring bulb ${b.toArray()} too close to ${q.toArray()}`);
});

// Lewis, Dec 27: "the points have a thinner base and the circle connects them all ... The inner ring looks like it
// should be bigger." (our reading: slimmer points, the circle runs through all five inner corners)
test('slimmer points than r0 and a centre circle that meets all five inner corners', () => {
  assert.ok(STAR_DEFAULTS.inner < 0.38, 'base of each point narrower than a regular five-point star');
  const o = { ...STAR_DEFAULTS }, R = ringRadius(o), pts = starOutline(o.starR, o.inner);
  for (let i = 1; i < 10; i += 2) assert.ok(Math.abs(pts[i].length() - R) < 1e-9, `inner corner ${i} on the circle`);
  assert.ok(2 * R > 0.9, `circle ${2 * R} m across`);
  assert.equal(ringRadius({ ...o, ringR: 0.3 }), 0.3, 'ringR > 0 sets the circle radius');
  // the frame's ring rod really passes through the corners (some frame vertex within a rod radius of each corner)
  let frame = null; holidayStar({ lod: 'near' }).traverse((x) => { if (x.name === 'star-frame') frame = x; });
  const P = frame.geometry.attributes.position;
  for (let i = 1; i < 10; i += 2) {
    let best = Infinity;
    for (let k = 0; k < P.count; k++) best = Math.min(best, Math.hypot(P.getX(k) - pts[i].x, P.getY(k) - pts[i].y));
    assert.ok(best < 0.02, `ring rod at corner ${i}: ${best}`);
  }
});

test('near level draws all 72 bulbs; the pole ends just above the hanger, below the top tip; star about 2.5-3 m tall', () => {
  const o = holidayStar({ lod: 'near' });
  let bulbs = null, pole = null, guys = null;
  o.traverse((x) => { if (x.name === 'star-bulbs') bulbs = x; if (x.name === 'star-pole') pole = x; if (x.name === 'star-guys') guys = x; });
  assert.equal(bulbs.count, 72);
  pole.geometry.computeBoundingBox();
  const top = pole.geometry.boundingBox.max.y, c = STAR_DEFAULTS.centreH;
  const hy = hangerSpot(STAR_DEFAULTS).y;
  assert.ok(top - c - hy >= 0.05 && top - c - hy <= 0.2, `pole top ${top - c} m above centre, hanger ${hy}`);
  assert.ok(top < c + STAR_DEFAULTS.starR, 'pole does not reach the top point');
  const h = STAR_DEFAULTS.starR * (1 + Math.cos(Math.PI / 5));
  assert.ok(h >= 2.5 && h <= 3, `star height ${h}`);
  assert.ok(guys, 'guy wires in the near level');
});

test('1 pole, 2 ground guy wires from the star\'s foot tips (not the pole), splayed left and right', () => {
  // Lewis: "the guy wires are on the star feet itself, not the pole."
  const o = holidayStar({ lod: 'near' });
  let poles = 0, guys = null, star = null;
  o.traverse((x) => { if (x.name === 'star-pole') poles++; if (x.name === 'star-ground-guys') guys = x; if (x.name === 'star-frame') star = x.parent; });
  assert.equal(poles, 1);
  const g = guys.userData.guys;
  assert.equal(g.length, 2);
  const pts = starOutline(STAR_DEFAULTS.starR, STAR_DEFAULTS.inner);
  [4, 6].forEach((i, k) => {
    const foot = pts[i].clone().add(star.position).toArray();
    g[k].top.forEach((v, j) => assert.ok(Math.abs(v - foot[j]) < 1e-9, `guy ${k} top = foot tip`));
    assert.ok(g[k].anchor[1] < 0.5, 'anchored at the ground');
    assert.ok(Math.abs(g[k].anchor[0]) > Math.abs(foot[0]), 'runs outward');
  });
  assert.ok(g[0].anchor[0] * g[1].anchor[0] < 0, 'one to each side');
});

test('frame parts from Lewis\'s closer look are named and each one toggles; no bulbs on them', () => {
  const names = (o) => { const s = new Set(); o.traverse((x) => s.add(x.name)); return s; };
  const on = names(holidayStar({ lod: 'near' }));
  for (const n of ['star-hanger', 'star-halyard', 'star-halyard-line', 'star-halyard-pulley', 'star-halyard-cleat']) assert.ok(on.has(n), n);
  const off = names(holidayStar({ lod: 'near', hanger: false, halyard: false }));
  assert.ok(!off.has('star-hanger') && !off.has('star-halyard'));
  // frame rods change the frame mesh; bulbs never change
  const frameVerts = (q) => { let v = 0, b = 0; holidayStar({ lod: 'near', ...q }).traverse((x) => { if (x.name === 'star-frame') v = x.geometry.attributes.position.count; if (x.name === 'star-bulbs') b = x.count; }); return [v, b]; };
  const [v0, b0] = frameVerts({});
  for (const k of ['armWires', 'ringTriangle']) { const [v, b] = frameVerts({ [k]: false }); assert.ok(v < v0, k); assert.equal(b, b0); }
  // inner-corner rods: off by default (the circle meets the corners); with a smaller circle they come back
  assert.deepEqual(frameVerts({ innerRods: true }), [v0, b0], 'no zero-length rods when the circle meets the corners');
  const [vi] = frameVerts({ ringR: 0.3, innerRods: true }), [vn] = frameVerts({ ringR: 0.3 });
  assert.ok(vi > vn, 'innerRods with a smaller circle');
  const [vs, bs] = frameVerts({ tipSpokes: true }); assert.ok(vs > v0); assert.equal(bs, b0);
});

test('1 vertical halyard on the back of the pole down to a cleat 1.2 m up', () => {
  let line = null;
  holidayStar({ lod: 'near' }).traverse((x) => { if (x.name === 'star-halyard-line') line = x; });
  line.geometry.computeBoundingBox();
  const b = line.geometry.boundingBox;
  assert.ok(b.max.z < 0, 'behind the pole (the star faces +z)');
  assert.ok(Math.abs(b.min.y - 1.2) < 0.05);
  assert.ok(b.max.y > 8.5, 'from the pole top');
  assert.ok(b.max.x - b.min.x < 0.02 && b.max.z - b.min.z < 0.1, 'vertical');
});

test('far level keeps the outline and spokes, fewer bulbs, no guy wires; lit toggles the glow', () => {
  const o = holidayStar({ lod: 'far', lit: false });
  let bulbs = null, guys = null;
  o.traverse((x) => { if (x.name === 'star-bulbs') bulbs = x; if (x.name === 'star-guys') guys = x; });
  assert.ok(bulbs.count > 0 && bulbs.count < 72);
  assert.equal(guys, null);
  assert.equal(o.userData.glow.visible, false);
  lit(o, true);
  assert.equal(o.userData.glow.visible, true);
});

// Lewis: "yea - that all makes sense now. the pole can be used for anything, and they just hoist up the star."
test('in season the star is hung (lit at night, labelled); off-season only the bare pole, halyard and hanger stand', () => {
  const shown = (o, name) => { let v = false; o.traverse((x) => { if (x.name === name) { let y = x, s = true; while (y) { s = s && y.visible; y = y.parent; } v = v || s; } }); return v; };   // any copy drawn
  const run = ({ season, night, santa = false }) => {
    const obj = THE_STAR.build();
    const body = obj.children.find((x) => x.isLOD); body.levels.forEach((l, i) => { l.object.visible = i === 0; });   // look at the near level
    const it = { obj, dist: 400, k: 3, root: { scale: { setScalar(v) { it.scaled = v; } } }, labelLift: 0 };
    const app = { night, mode: 'drive', vehicle: santa ? { kind: 'santa' } : { kind: 'car' }, simDate: { christmasSeason: () => season },
      camera: { fov: 60 }, renderer: { domElement: { clientHeight: 540 } } };
    THE_STAR.update(it, app);
    return { it, obj };
  };
  // in season, at night: star up, guy wires up, lit, glow, label
  let { it, obj } = run({ season: true, night: true });
  assert.equal(obj.userData.hoisted, true); assert.equal(obj.userData.lit, true); assert.equal(obj.userData.glow.visible, true);
  assert.equal(shown(obj, 'star-frame'), true); assert.equal(shown(obj, 'star-guys'), true);
  assert.ok(!it.hideLabel);
  let guys = null; obj.traverse((x) => { if (x.name === 'star-ground-guys') guys = x; });
  assert.equal(guys.userData.guys.length, 2);
  // Santa mode in July: hung and lit
  ({ obj } = run({ season: false, night: true, santa: true }));
  assert.equal(obj.userData.hoisted, true); assert.equal(obj.userData.lit, true);
  // off-season night: no star, no guy wires, no glow, no label, no larger-than-life drawing; pole rigging stays
  ({ it, obj } = run({ season: false, night: true }));
  assert.equal(obj.userData.hoisted, false); assert.equal(obj.userData.glow.visible, false);
  for (const n of ['star-frame', 'star-bulbs', 'star-guys', 'star-braces']) assert.equal(shown(obj, n), false, n + ' down');
  for (const n of ['star-pole', 'star-halyard', 'star-hanger', 'star-guy-stakes']) assert.equal(shown(obj, n), true, n + ' stays');
  assert.equal(it.hideLabel, true); assert.equal(it.k, 1); assert.equal(it.scaled, 1);
  // in season by day: hung, dark
  ({ obj } = run({ season: true, night: false }));
  assert.equal(obj.userData.hoisted, true); assert.equal(obj.userData.lit, false); assert.equal(obj.userData.glow.visible, false);
});

// Lewis, Dec 27: "The horizontal support should be a third up into the top point."
test('hanger crossbar a third of the way up the top point, spanning it; halyard pulley at the pole top', () => {
  const o = { ...STAR_DEFAULTS }, pts = starOutline(o.starR, o.inner);
  const base = pts[1].y, tip = pts[0].y, hs = hangerSpot(o);
  assert.ok(Math.abs(base - pts[9].y) < 1e-9);
  assert.ok(Math.abs(hs.y - (base + (tip - base) / 3)) < 1e-9, `hanger at ${hs.y}`);
  // the top point's width at that height (between the two rods from the inner corners to the tip)
  const t = (hs.y - base) / (tip - base), wPoint = 2 * pts[9].x * (1 - t);
  assert.ok(Math.abs(hs.w - wPoint) < 1e-9, `hanger ${hs.w} m vs point ${wPoint} m`);
  const obj = holidayStar({ lod: 'near' });
  let bar = null, pulley = null, pole = null, star = null;
  obj.traverse((x) => { if (x.name === 'star-hanger') bar = x; if (x.name === 'star-halyard-pulley') pulley = x; if (x.name === 'star-pole') pole = x; if (x.name === 'star-frame') star = x.parent; });
  bar.geometry.computeBoundingBox(); pole.geometry.computeBoundingBox();
  const b = bar.geometry.boundingBox, c = o.centreH;
  assert.ok(Math.abs((b.min.y + b.max.y) / 2 - (c + hs.y)) < 1e-6, 'bar height');
  assert.ok(Math.abs(b.max.x - b.min.x - hs.w) < 0.05, 'bar spans the point');
  assert.ok(Math.abs(b.max.z - star.position.z) < 0.05, 'bar in the star plane');
  assert.ok(pole.geometry.boundingBox.max.y > c + hs.y, 'bar fixed below the pole top');
  assert.ok(Math.abs(pulley.position.y - (pole.geometry.boundingBox.max.y - 0.05)) < 1e-6, 'pulley at the pole top');
  assert.ok(Math.abs(hangerSpot({ ...o, hangerW: 0.65 }).w - 0.65) < 1e-9, 'hangerW overrides');
});

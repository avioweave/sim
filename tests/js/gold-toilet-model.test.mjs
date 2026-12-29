// Gold toilet model tests (no browser):  node --test tests/js/gold-toilet-model.test.mjs
// v2 = "the golden throne" (models/gold-toilet.js); v1 stays frozen in models/gold-toilet-r0.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });

const THREE = await import(THREE_URL);
const M = await import(new URL('web/js/models/gold-toilet.js', ROOT).href);
const { goldToilet, GOLD_TOILET_LEVELS, EMBLEM, NOTICE_TEXT, NOTICE_SIZE, makeNotice, plantingForYear, HOLDER, flutterNotice } = M;
const R0 = await import(new URL('web/js/models/gold-toilet-r0.js', ROOT).href);
globalThis.location ??= { href: 'http://localhost/', search: '', hash: '' };   // models/index.js reads it at import
const { BUILDERS } = await import(new URL('web/js/models/index.js', ROOT).href);

const box = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o); };
const named = (o, name) => { let t = null; o.traverse((m) => { if (m.name === name) t = m; }); return t; };
const tris = (o) => { let n = 0; o.traverse((m) => { if (m.isMesh) n += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; }); return n; };
const linToS = (v) => Math.pow(v, 1 / 2.2);
const bare = (o = {}) => goldToilet({ lod: 'near', sign: 'none', tankLid: 'none', ...o });

test('real size, round bowl (shorter than v1\'s elongated one), every level', () => {
  for (const lod of GOLD_TOILET_LEVELS) {
    const b = box(named(bare({ lod }), 'toilet'));
    const w = b.max.x - b.min.x, d = b.max.z - b.min.z, h = b.max.y - b.min.y;
    assert.ok(w > 0.47 && w < 0.52, `${lod} width ${w} (tank ~0.50)`);
    assert.ok(d > 0.6 && d < 0.69, `${lod} depth ${d} (round bowl ~0.66)`);
    assert.ok(h > 0.72 && h < 0.8, `${lod} height ${h} (open tank top ~0.76)`);
    assert.ok(Math.abs(b.min.y) < 0.005, `${lod} sits on the floor ${b.min.y}`);
    assert.ok(b.min.z < -0.32 && b.max.z > 0.28, `${lod} bowl to the front (-z), tank behind`);
  }
  const v1 = box(named(R0.goldToilet({ lod: 'near', sign: 'none' }), 'toilet'));
  const v2 = box(named(bare(), 'toilet'));
  assert.ok(v2.min.z > v1.min.z + 0.04, `round bowl front ${v2.min.z} vs elongated ${v1.min.z}`);
});

test('rim outline is round-front: length / width well under the elongated v1 ratio', () => {
  const rim = (m) => {
    const p = m.geometry.attributes.position.array; let x0 = 9, x1 = -9, z0 = 9;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.36 && p[i + 1] < 0.39 && p[i + 2] < 0.1) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 2]); }
    return (0.1 - z0) / (x1 - x0);
  };
  const r2 = rim(named(bare(), 'toilet')), r1 = rim(named(R0.goldToilet({ lod: 'near', sign: 'none' }), 'toilet'));
  assert.ok(r2 < r1 - 0.1, `v2 ${r2} vs v1 ${r1}`);
});

test('the bowl-to-tank connector has a top face (an upward fan at its top)', () => {
  for (const lod of ['near', 'mid']) {
    const g = named(bare({ lod }), 'toilet').geometry, p = g.attributes.position.array, ix = g.index.array;
    let up = 0;
    for (let i = 0; i < ix.length; i += 3) {
      const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]].map((k) => [p[k * 3], p[k * 3 + 1], p[k * 3 + 2]]);
      if (![a, b, c].every((v) => Math.abs(v[1] - 0.397) < 0.002 && v[2] > 0.0)) continue;
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      if (ny > 0) up++;
    }
    assert.ok(up >= 12, `${lod}: ${up} upward triangles on the connector top`);
  }
});

test('two-piece: the tank stands on the rear deck (no gap), deck as wide as the tank base; rim 0.37 m wide, 0.385 m high', () => {
  for (const lod of ['near', 'mid']) {
    const p = named(bare({ lod }), 'toilet').geometry.attributes.position.array;
    let tankBase = 0, deckW = 0, body = 0, rimW = 0, rimH = 0;
    for (let i = 0; i < p.length; i += 3) {
      const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
      if (Math.abs(y - 0.397) < 0.001 && z > 0.1) deckW = Math.max(deckW, Math.abs(x));      // deck top = tank base ring
      if (y > 0.29 && y < 0.31 && z > 0.12) body = Math.max(body, Math.abs(x));             // rear body under the tank
      if (y > 0.43 && y < 0.75 && z > 0.12) tankBase = Math.max(tankBase, Math.abs(x));
      if (z < 0 && y < 0.39) { rimW = Math.max(rimW, Math.abs(x)); rimH = Math.max(rimH, y); }
    }
    assert.ok(deckW > 0.22 && tankBase > 0.24, `${lod}: deck top ${deckW} carries the tank base, tank ${tankBase}`);
    assert.ok(body > 0.16, `${lod}: the rear body widens toward the deck (no thin neck) ${body}`);
    assert.ok(Math.abs(2 * rimW - 0.37) < 0.02 && Math.abs(rimH - 0.385) < 0.003, `${lod}: rim ${2 * rimW} wide, ${rimH} high`);
  }
});

test('flush lever: mount inboard on the tank front (+x side), arm pointing out toward the corner', () => {
  const p = named(bare(), 'toilet').geometry.attributes.position.array;
  let armX = 0, mountX = 9;
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
    if (y < 0.69 || y > 0.716 || x < 0.1) continue;
    if (z < 0.106) armX = Math.max(armX, x);
    if (z > 0.106 && z < 0.114) mountX = Math.min(mountX, x);
  }
  assert.ok(armX > 0.21 && mountX < 0.16 && armX < 0.25, `arm reaches ${armX}, mount from ${mountX}`);
});

test('bowl foliage stays inside the bowl: nothing pierces the porcelain below the rim top (both plantings, near + mid)', () => {
  for (const planting of ['2021', '2022']) for (const lod of ['near', 'mid']) {
    const m = named(goldToilet({ lod, notice: 'none', planting }), 'planter');
    const p = m.geometry.attributes.position.array;
    let bad = 0;
    for (let i = 0; i < p.length; i += 3) {
      const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
      if (z > 0.06 || y > 0.41) continue;          // the bowl part (the tank is behind z 0.11)
      if (!M.insideBowl(x, y, z, 1.0)) bad++;
    }
    assert.equal(bad, 0, `${planting} ${lod}: ${bad} planter vertices outside the bowl below the rim`);
  }
});

test('cheap: tris shrink per level, one gold + one planter draw per level, nothing beyond 600 m but the glint', () => {
  for (const planting of ['2021', '2022']) {
    const t = GOLD_TOILET_LEVELS.map((l) => tris(goldToilet({ lod: l, sign: 'none', notice: 'none', planting })));
    console.log(`tris per level, ${planting} planting (toilet + planter, no sign)`, Object.fromEntries(GOLD_TOILET_LEVELS.map((l, i) => [l, t[i]])));
    assert.ok(t[0] < 6000 && t[1] < t[0] / 2 && t[2] < t[1] / 4 && t[2] < 200, JSON.stringify(t));
    for (const l of GOLD_TOILET_LEVELS) {
      const mats = {};
      goldToilet({ lod: l, sign: 'none', notice: 'none', planting }).traverse((m) => { if (m.isMesh) mats[m.material.name] = (mats[m.material.name] || 0) + 1; });
      assert.deepEqual(mats, { 'gold-paint': 1, planter: 1 }, l);
    }
  }
  const lod = goldToilet({ glint: true });
  assert.ok(lod.isLOD);
  assert.equal(lod.levels.length, 4);
  assert.equal(tris(lod.levels[3].object), 0);
  assert.ok(lod.children.some((c) => c.name === 'glint' && c.isSprite));
});

test('darker antique gold: well below v1\'s colour, still gold (red > green > blue), uneven, outward normals', () => {
  const avg = (m) => { const c = m.geometry.attributes.color.array; let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < c.length; i += 3) { r += c[i]; g += c[i + 1]; b += c[i + 2]; n++; } return [r / n, g / n, b / n].map(linToS); };
  const v2 = avg(named(bare(), 'toilet')), v1 = avg(named(R0.goldToilet({ lod: 'near', sign: 'none' }), 'toilet'));
  assert.ok(v2[0] < v1[0] - 0.1 && v2[1] < v1[1] - 0.1, `v2 ${v2} v1 ${v1}`);
  assert.ok(v2[0] > v2[1] && v2[1] > v2[2] * 1.6 && v2[0] > 0.5, `gold hue ${v2}`);
  const m = named(goldToilet({ lod: 'near', sign: 'none' }), 'toilet');
  const p = m.geometry.attributes.position.array, n = m.geometry.attributes.normal.array, c = m.geometry.attributes.color.array;
  for (const v of p) assert.ok(Number.isFinite(v));
  for (const v of n) assert.ok(Number.isFinite(v));
  let best = -1, bx = -1;
  for (let i = 0; i < p.length / 3; i++) if (p[i * 3 + 1] > 0.3 && p[i * 3 + 1] < 0.37 && p[i * 3 + 2] < 0 && p[i * 3] > bx) { bx = p[i * 3]; best = i; }
  assert.ok(n[best * 3] > 0.7, `bowl side normal ${n[best * 3]}`);
  let lo = 9, hi = 0;
  for (let i = 0; i < c.length; i += 3) { lo = Math.min(lo, c[i]); hi = Math.max(hi, c[i]); assert.ok(c[i] >= c[i + 2], 'gold: red over blue'); }
  assert.ok(hi - lo > 0.05, `paint spread ${lo}..${hi}`);
});

function planterVerts(o = {}) {
  const m = named(goldToilet({ lod: 'near', sign: 'none', notice: 'none', ...o }), 'planter');
  const p = m.geometry.attributes.position.array, c = m.geometry.attributes.color.array, out = [];
  for (let i = 0; i < p.length; i += 3) out.push({ x: p[i], y: p[i + 1], z: p[i + 2], c: [c[i], c[i + 1], c[i + 2]].map(linToS) });
  return out;
}
const isWhite = (c) => c[0] > 0.8 && c[1] > 0.75 && c[2] > 0.8;
const isPurple = (c) => c[2] > c[1] * 2 && c[0] > c[1] * 1.8 && c[1] < 0.2 && c[2] > c[0] * 0.9;
const isRed = (c) => c[0] > 0.45 && c[1] < 0.3 && c[2] < 0.3 && c[0] > c[1] * 2.5;
const isGreen = (c) => c[1] > c[0] * 1.3 && c[1] > c[2] * 1.5;
const isBlack = (c) => c.every((x) => x < 0.1);
const inBowl = (v) => v.z < 0.1 && v.y < 0.5;
const inTank = (v) => Math.abs(v.x) < 0.26 && v.z > 0.1 && v.z < 0.33;
const top = (a) => a.reduce((s, q) => s + q.y, 0) / a.length;

test('2021 bowl: dirt near the rim, a dense green leaf mound, almost-white flowers with purple centres on top', () => {
  const bowl = planterVerts({ planting: '2021' }).filter(inBowl);
  const leaves = bowl.filter((q) => isGreen(q.c)), white = bowl.filter((q) => isWhite(q.c)), eyes = bowl.filter((q) => isPurple(q.c));
  const soil = bowl.filter((q) => q.c[0] > q.c[1] && q.c[1] > q.c[2] && q.c[0] < 0.4 && q.c[2] < 0.2 && !isRed(q.c));
  assert.ok(soil.length > 20 && Math.min(...soil.map((q) => q.y)) > 0.355, `soil ${soil.length}`);
  assert.ok(leaves.length > 400, `leaf vertices ${leaves.length}`);
  assert.ok(white.length > 50 && eyes.length > 15, `white ${white.length} purple ${eyes.length}`);
  assert.ok(top(white) > top(leaves), 'flowers sit on the leaves');
  assert.ok(Math.max(...white.map((q) => q.y)) < 0.385 + 0.15, 'low flowers');
});

test('2021 tank: no lid anywhere, taller weeds and red frilly flowers above the tank top', () => {
  const v = planterVerts({ planting: '2021' }).filter(inTank);
  const red = v.filter((q) => isRed(q.c)), weeds = v.filter((q) => isGreen(q.c) && q.y > 0.76);
  assert.ok(red.length > 60 && Math.min(...red.map((q) => q.y)) > 0.9, `red ${red.length} lowest ${Math.min(...red.map((q) => q.y))}`);
  assert.ok(weeds.length > 100 && Math.max(...weeds.map((q) => q.y)) > 0.95, `weeds ${weeds.length}`);
  const g = named(bare(), 'toilet').geometry.attributes.position.array;
  for (let i = 1; i < g.length; i += 3) assert.ok(g[i] < 0.759, `gold above the open tank ${g[i]}`);
  for (const lod of GOLD_TOILET_LEVELS) {   // Lewis: "Tank lid should not appear at all." (the old option is ignored)
    const b = box(named(goldToilet({ lod, sign: 'none', tankLid: 'leaned' }), 'toilet'));
    assert.ok(b.min.x > -0.27 && b.max.x < 0.27, `${lod}: nothing beside the toilet ${b.min.x} ${b.max.x}`);
  }
});

test('2022 planting: a big red-leafed plant taller than the tank top, black seedling trays of white flowers over the tank', () => {
  const v = planterVerts({ planting: '2022' });
  const red = v.filter((q) => inBowl({ ...q, y: 0 }) && isRed(q.c));
  assert.ok(red.length > 150, `red leaf vertices ${red.length}`);
  assert.ok(Math.max(...red.map((q) => q.y)) > 0.758 + 0.1, `red plant top ${Math.max(...red.map((q) => q.y))}`);
  const tray = v.filter((q) => isBlack(q.c)), white = v.filter((q) => inTank(q) || Math.abs(q.x) > 0.2).filter((q) => isWhite(q.c) && q.y > 0.76);
  assert.ok(tray.length >= 40 && Math.min(...tray.map((q) => q.y)) >= 0.758, `tray vertices ${tray.length}`);
  const tx = tray.map((q) => q.x);
  assert.ok(Math.min(...tx) < -0.23 && Math.max(...tx) > 0.23, `trays overhang the tank sides ${Math.min(...tx)} ${Math.max(...tx)}`);
  assert.ok(white.length > 200, `white starter flowers ${white.length}`);
  assert.equal(v.filter((q) => isPurple(q.c)).length, 0, 'no purple-eyed flowers in the 2022 planting');
});

test('planting by year: odd years 2021 style, even years 2022 style', () => {
  assert.equal(plantingForYear(2021), '2021'); assert.equal(plantingForYear(2022), '2022');
  assert.equal(plantingForYear(2027), '2021'); assert.equal(plantingForYear(2030), '2022');
  assert.equal(goldToilet({ lod: 'near', planting: 'x' }).userData.planting, '2021');
});

test('emblem: a blue and green house on the tank front, no lettering, no organization name', () => {
  for (const planting of ['2021', '2022']) {
    const v = planterVerts({ planting }).filter((q) => Math.abs(q.z - (0.208 - 0.095)) < 0.004 && q.y > 0.45 && q.y < 0.7);
    const near = (c, ref) => c.every((x, i) => Math.abs(x - ref[i]) < 0.03);
    const blue = v.filter((q) => near(q.c, EMBLEM.blue)), green = v.filter((q) => near(q.c, EMBLEM.green));
    assert.ok(blue.length >= 12 && green.length >= 12, `blue ${blue.length} green ${green.length}`);
    assert.ok(Math.max(...green.map((q) => q.y)) > Math.max(...blue.map((q) => q.y)), 'green roof above blue walls');
  }
  for (const f of ['web/js/models/gold-toilet.js', 'web/js/goldtoilet/gold-toilet.js', 'web/js/goldtoilet/placement.js']) {
    assert.ok(!/habitat|humanity|wchfh/i.test(readFileSync(new URL(f, ROOT), 'utf8')), `no organization name in ${f}`);
  }
});

test('plants are deterministic per seed and differ between seeds', () => {
  const a = planterVerts({ seed: 11 }), b = planterVerts({ seed: 11 }), c = planterVerts({ seed: 12 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map((q) => q.x), c.map((q) => q.x));
});

test('no sign stake; laminated notice: generic text only, letter size, wire card holder by default', () => {
  for (const sign of [undefined, 'text', 'plain']) for (const lod of ['near', 'mid'])   // Lewis: the wooden-post sign is removed
    assert.equal(goldToilet({ lod, sign }).getObjectByName('sign'), undefined);
  assert.equal(goldToilet({ lod: 'near', notice: 'none' }).getObjectByName('notice'), undefined);
  assert.equal(goldToilet({ lod: 'near', notice: 'stake' }).getObjectByName('notice').userData.kind, 'stake');
  assert.equal(goldToilet({ lod: 'far' }).getObjectByName('notice'), undefined);
  const h = goldToilet({ lod: 'near', sign: 'none' }).getObjectByName('notice');
  assert.equal(h.userData.kind, 'holder');
  const sb = box(h.getObjectByName('notice-sheet')), rb = box(h.getObjectByName('notice-rod')), ring = box(h.getObjectByName('notice-ring'));
  assert.ok(sb.min.y > 0.758 + 0.1, `sheet stands above the tank ${sb.min.y}`);
  assert.ok(rb.min.y < 0.738 && sb.min.z > 0.2 && sb.max.z < 0.31, 'rod in the tank soil, at the back of the tank');
  assert.ok(ring.min.y < sb.min.y && ring.max.y > sb.min.y, 'the top ring grips the bottom edge; the sheet stands above it');
  assert.ok(sb.max.y - sb.min.y > 0.2 && sb.max.y - sb.min.y < 0.23 && sb.max.x - sb.min.x > 0.27, 'landscape on the holder');
  const empty = box(h.getObjectByName('notice-ring-empty'));
  const cy = (b) => (b.min.y + b.max.y) / 2;
  assert.deepEqual(HOLDER, { lowerRing: 0.406, ringGap: 0.203 });
  assert.ok(Math.abs(cy(empty) - (0.758 + 0.406)) < 0.002, `empty ring 16 in above the tank top ${cy(empty)}`);
  assert.ok(Math.abs(cy(ring) - cy(empty) - 0.203) < 0.002, `rings 8 in apart ${cy(ring) - cy(empty)}`);
  assert.ok(rb.max.x - rb.min.x < 0.005, 'thin rod (3-4 mm)');
  const sheet = makeNotice('sheet');
  assert.equal(sheet.userData.text, NOTICE_TEXT);
  assert.equal(NOTICE_TEXT, "GOLDEN THRONE. You've been honored!");
  assert.deepEqual(NOTICE_SIZE, { w: 0.279, h: 0.216 });   // landscape: 11 x 8.5 in
  const b = box(sheet.getObjectByName('notice-sheet'));
  assert.ok(Math.abs(b.max.x - b.min.x - 0.279) < 1e-6 && Math.abs(b.max.y - b.min.y - 0.216) < 1e-6);
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(sheet.getObjectByName('notice-sheet').quaternion);
  assert.ok(n.z < -0.99, 'sheet faces -z (the street)');
  assert.ok(!/\$|\d{3}|@|habitat/i.test(NOTICE_TEXT));
});

test('notice back is plain: printed front side only, blank laminate on the back side, one shared geometry', () => {
  for (const kind of ['holder', 'sheet', 'stake']) {
    const n = makeNotice(kind), f = n.getObjectByName('notice-front'), r = n.getObjectByName('notice-back');
    assert.ok(f && r, kind);
    assert.equal(f.geometry, r.geometry);
    assert.equal(f.material.side, THREE.FrontSide); assert.equal(r.material.side, THREE.BackSide);
    assert.equal(r.material.map, null, 'no text on the back');
    assert.ok(f.material.color.r > 0.95 && r.material.color.r > 0.9);
  }
});

test('held notice waves in the wind: bottom edge stays in the ring, the free top edge moves; a taped sheet does not', () => {
  const n = makeNotice('holder'), geo = n.getObjectByName('notice-front').geometry, base = Float32Array.from(geo.attributes.position.array);
  const moved = (t) => { flutterNotice(n, t); const p = geo.attributes.position.array; let top = 0, bot = 0;
    for (let i = 0; i < p.length; i += 3) { const d = Math.abs(p[i + 2] - base[i + 2]); if (base[i + 1] < 1e-6) bot = Math.max(bot, d); if (base[i + 1] > NOTICE_SIZE.h - 1e-6) top = Math.max(top, d); }
    return [top, bot, p[(p.length / 2) | 0]]; };
  const [t1, b1, m1] = moved(0.4), [t2, b2, m2] = moved(1.3);
  assert.ok(t1 > 0.005 && t2 > 0.005 && b1 === 0 && b2 === 0, `top ${t1} ${t2}, bottom ${b1} ${b2}`);
  assert.notEqual(m1, m2, 'frames differ');
  assert.equal(flutterNotice(makeNotice('sheet'), 1), 0, 'taped sheet stays flat');
});

test('no plant touches the notice: plants stay below the held sheet, both plantings, near and mid', () => {
  for (const planting of ['2021', '2022']) for (const lod of ['near', 'mid']) {
    const o = goldToilet({ lod, planting });
    const sb = box(o.getObjectByName('notice-sheet')), pb = box(named(o, 'planter'));
    assert.ok(pb.max.y < sb.min.y - 0.05, `${planting} ${lod}: plants top ${pb.max.y}, sheet from ${sb.min.y}`);
  }
});

test('Blueprint Hold: model v1 = frozen r0 build, v2 / {} = the golden throne, both plantings', () => {
  const v1 = BUILDERS['county-gold-toilet']({ model: 'v1', lod: 'near', sign: 'none' });
  const v2 = BUILDERS['county-gold-toilet']({ model: 'v2', lod: 'near', sign: 'none' });
  const v22 = BUILDERS['county-gold-toilet']({ model: 'v2', lod: 'near', planting: '2022' });
  const thumb = BUILDERS['county-gold-toilet']({});
  assert.equal(named(v1, 'planter'), null);
  assert.ok(named(v2, 'planter') && named(thumb, 'planter'));
  assert.equal(v22.userData.planting, '2022');
  assert.ok(!thumb.isLOD, 'thumbnail builds one level');
  assert.ok(BUILDERS['county-gold-toilet']({ model: 'v2' }).isLOD);
});

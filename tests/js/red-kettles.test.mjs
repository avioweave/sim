// Holiday red kettle tests (no browser):  node --test tests/js/red-kettles.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const ROOT = new URL('../../', import.meta.url);
const THREE_URL = new URL('web/vendor/three/three.module.js', ROOT).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: THREE_URL, shortCircuit: true } : next(spec, ctx)) });

const THREE = await import(THREE_URL);
const K = await import(new URL('web/js/events/red-kettles.js', ROOT).href);
const iso = (t) => new Date(t).toISOString().slice(0, 10);

test('season: the day after Thanksgiving through December 24', () => {
  // 2026: Thanksgiving Nov 26 -> Nov 27 .. Dec 24
  assert.equal(K.kettleSeason(2026, 11, 26), false);
  assert.equal(K.kettleSeason(2026, 11, 27), true);
  assert.equal(K.kettleSeason(2026, 12, 24), true);
  assert.equal(K.kettleSeason(2026, 12, 25), false);
  assert.equal(K.kettleSeason(2026, 12, 26), false);
  assert.equal(K.kettleSeason(2026, 11, 18), false);   // Camping for Hunger week, not kettles
  assert.equal(K.kettleSeason(2027, 1, 2), false);
  // 2030: Thanksgiving Nov 28 -> Nov 29 starts
  assert.equal(K.kettleSeason(2030, 11, 28), false);
  assert.equal(K.kettleSeason(2030, 11, 29), true);
});

test('store hours only: 10 am to 6 pm sim time, nothing at night', () => {
  const at = (tod, night = false) => K.kettlesOut(2026, 12, 10, tod, night).stores;
  assert.equal(at(9.99), false);
  assert.equal(at(10), true);
  assert.equal(at(14), true);
  assert.equal(at(17.99), true);
  assert.equal(at(18), false);
  assert.equal(at(22), false);
  assert.equal(at(14, true), false);                   // the night setting is off-hours
  assert.equal(K.kettlesOut(2026, 7, 4, 14).stores, false);   // off season
});

test('town square: first Saturday of December only, daytime', () => {
  assert.equal(iso(K.firstSaturdayOfDecember(2026)), '2026-12-05');
  assert.equal(iso(K.firstSaturdayOfDecember(2027)), '2027-12-04');
  assert.equal(iso(K.firstSaturdayOfDecember(2025)), '2025-12-06');
  assert.equal(iso(K.firstSaturdayOfDecember(2029)), '2029-12-01');
  assert.equal(new Date(K.firstSaturdayOfDecember(2031)).getUTCDay(), 6);
  assert.deepEqual(K.kettlesOut(2026, 12, 5, 13), { stores: true, square: true });
  assert.deepEqual(K.kettlesOut(2026, 12, 5, 11), { stores: true, square: false });   // market opens at noon
  assert.deepEqual(K.kettlesOut(2026, 12, 5, 17.5), { stores: true, square: false }); // after dark: stores still open
  assert.deepEqual(K.kettlesOut(2026, 12, 5, 13, true), { stores: false, square: false });
  assert.equal(K.kettlesOut(2026, 12, 12, 13).square, false);   // second Saturday
  assert.equal(K.kettlesOut(2026, 12, 4, 13).square, false);
});

test('sites: one per center, two at the largest; two on the town square', () => {
  const per = {};
  for (const s of K.KETTLE_SITES) per[s.center] = (per[s.center] || 0) + 1;
  assert.equal(per['Riverton Commons'], 2);
  assert.equal(per['Royal Plaza'], 1);
  assert.ok(Object.values(per).every((n) => n <= 2));
  assert.equal(K.TOWN_SQUARE_KETTLES.length, 2);
  for (const s of [...K.KETTLE_SITES, ...K.TOWN_SQUARE_KETTLES]) assert.ok(Number.isFinite(s.e + s.n + s.yaw));
});

test('model: tripod, kettle and bell (with and without the ringer); placeKettles seats them', () => {
  const k = K.redKettle();
  k.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(k);
  assert.ok(b.min.y > -0.01 && b.max.y > 1.7 && b.max.y < 1.9, `height ${b.max.y}`);
  assert.ok(k.userData.arm, 'ringer arm to swing');
  const bare = new THREE.Box3().setFromObject(K.redKettle({ ringer: false }));
  assert.ok(bare.max.y < 1.7 && bare.max.x - bare.min.x < 1.0);
  const names = []; k.traverse((o) => names.push(o.name));
  assert.ok(names.includes('hand-bell') && names.includes('bell-ringer'));
  const { group, items } = K.placeKettles(K.TOWN_SQUARE_KETTLES, { ground: () => 160 });
  assert.equal(items.length, 2);
  assert.equal(group.children.length, 2);
  assert.equal(items[0].obj.position.y, 160);
  assert.equal(items[0].obj.position.z, -K.TOWN_SQUARE_KETTLES[0].n);
  K.animateKettles(items, 1.0);
  assert.notEqual(items[0].obj.userData.arm.rotation.x, 0);
});

test('hook for other events: app.kettles.placeKettles([[e, n]]) -> Object3D, daylight only, replaces the own square set', async () => {
  const scene = new THREE.Scene();
  const app = { scene, terrain: { height: () => 150, drawnHeight: () => 150 }, settings: { tod: 13 }, night: false, clock: 1,
    camera: { position: new THREE.Vector3() }, simDate: { iso: () => '2026-12-05', y: 2026, m: 12, d: 5 } };
  const rk = new K.RedKettles(app);
  assert.equal(app.kettles, rk);
  const g = app.kettles.placeKettles([[37.0, -1.4], [70.0, -7.6]], { id: 'merry-market' });
  assert.ok(g.isObject3D && g.children.filter((c) => c.userData.kind === 'red-kettle').length === 2);
  const ev = new THREE.Group(); ev.add(g); scene.add(ev);          // the caller shows it on its date
  rk.update();
  let st = rk.state();
  assert.equal(st.out.square, true);
  assert.equal(st.shown.square ?? 0, 0, 'own square kettles step aside');
  assert.ok(st.external[0].inScene && st.external[0].visible);
  app.settings.tod = 20; app.night = true; rk.update();
  assert.equal(g.visible, false, 'hidden at night');
  app.settings.tod = 13; app.night = false; scene.remove(ev); rk.update();
  st = rk.state();
  assert.equal(st.shown.square, 2, 'own square kettles when no other event placed any');
});

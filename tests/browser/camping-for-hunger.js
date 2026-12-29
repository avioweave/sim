// Camping for Hunger + holiday red kettles (events/camping-for-hunger.js, events/red-kettles.js): one browser session.
//   - off season nothing is drawn; event mode shows the bus on screen (projected inside the frame, pixels change when
//     it is drawn); night lights the windows; ending restores date / time / night; the calendar alone turns it on
//     during the November week and off outside it; the camera tour runs
//   - kettles: out at the stores in season during store hours, gone at night; two more on the town square on the
//     first Saturday of December
//   flock <lock> nice -n 19 timeout 2400 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/camping-for-hunger.js <base-url> [out-dir]
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok, info }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); };

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'cfh-shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const t0 = Date.now();
  try {
    const { page, errors, failed } = await openPage(browser, base + '?paused=1&date=2026-07-04', { width: 960, height: 540, owner: process.env.OWNER });
    const shot = (name) => page.evaluate(() => { const a = window.sim.app; a.render(); return a.renderer.domElement.toDataURL('image/png'); })
      .then((u) => { const p = path.join(out, name + '.png'); fs.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64')); console.log('shot', p); return p; });
    const idle = (ms = 90000) => page.evaluate((ms) => window.sim.waitIdle(ms), ms);
    // step the sim (no render) n frames, yielding so tiles land
    const step = async (n = 10, dt = 1 / 30) => { for (let i = 0; i < n; i += 5) await page.evaluate(([k, dt]) => { for (let j = 0; j < k; j++) window.sim.app.step(dt); }, [Math.min(5, n - i), dt]); };
    const settle = async () => { for (let i = 0; i < 4; i++) { await step(10); await idle(); } await step(10); };
    const inScene = () => page.evaluate(() => !!window.sim.app.scene.getObjectByName('event:camping-for-hunger'));
    // bus pixels: render with the setup hidden vs shown, count changed pixels in a box around the projected bus
    const busPixels = () => page.evaluate(() => {
      const a = window.sim.app, ev = a.campingForHunger, W = a.renderer.domElement.width, H = a.renderer.domElement.height;
      const grab = () => { a.render(); const gl = a.renderer.getContext(), px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      a.camera.updateMatrixWorld();
      const p = ev.bus.getWorldPosition(new (ev.bus.position.constructor)()); p.y += 1.5;
      const ndc = p.clone().project(a.camera);
      ev.group.visible = false; const off = grab(); ev.group.visible = true; const on = grab();
      const cx = Math.round((ndc.x * 0.5 + 0.5) * W), cy = Math.round((ndc.y * 0.5 + 0.5) * H);
      let changed = 0, n = 0;
      for (let y = Math.max(0, cy - 60); y < Math.min(H, cy + 60); y++) for (let x = Math.max(0, cx - 120); x < Math.min(W, cx + 120); x++) {
        const i = (y * W + x) * 4; n++;
        if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 30) changed++;
      }
      return { ndc: [ndc.x, ndc.y, ndc.z], changed, n };
    });

    // nothing drawn between the camera and a kettle (the drawn buildings can reach past the OSM outlines)
    const kettleSeen = (center) => page.evaluate(async (center) => {
      const THREE = await import('three');
      const a = window.sim.app, k = a.redKettles, it = k.sets.stores.items.find((i) => i.center === center);
      const V = a.camera.position.constructor, cam = a.camera.position.clone(), tgt = it.obj.getWorldPosition(new V()); tgt.y += 1.0;
      const R = new THREE.Raycaster(cam, tgt.clone().sub(cam).normalize(), 0.6, cam.distanceTo(tgt) + 1); R.camera = a.camera;
      const first = R.intersectObjects([a.bld.group, k.sets.stores.group], true).filter((h) => h.object.visible)[0];
      let p = first?.object, kettle = false; while (p) { if (p.userData?.kind === 'red-kettle') kettle = true; p = p.parent; }
      return { kettle, dist: first ? +first.distance.toFixed(1) : null, toKettle: +cam.distanceTo(tgt).toFixed(1), shift: it.shift || 0 };
    }, center);

    // the site (events/camping-for-hunger-site.js): bus, frame, free view
    const S = await page.evaluate(async () => (await import('/js/events/camping-for-hunger-site.js')).CFH_SITE);
    const near = (fwd, side) => ({ e: S.bus.e + fwd * S.frame.f[0] + side * S.frame.r[0], n: S.bus.n + fwd * S.frame.f[1] + side * S.frame.r[1] });
    // 1. off season: nothing
    await page.evaluate((S) => window.sim.freeView({ e: S.bus.e, n: S.bus.n, ...S.view, dist: 90 }), S);
    await settle();
    let st = await page.evaluate(() => window.sim.campingForHunger());
    check('off season (July 4): setup not drawn', !st.shown && !(await inScene()), { date: st.date, shown: st.shown });
    let k = await page.evaluate(() => window.sim.app.redKettles.state());
    check('off season: no kettles', !k.out.stores && !k.out.square, k);
    await shot('01-royal-plaza-july-no-event');

    // 2. event mode, day
    const before = await page.evaluate(() => ({ date: window.sim.date().iso, tod: window.sim.app.settings.tod, night: window.sim.app.settings.night }));
    st = await page.evaluate(() => window.sim.campingForHunger({}));
    await settle();
    st = await page.evaluate(() => window.sim.campingForHunger());
    check('event mode: date set to the Thursday of the drive (2026-11-19)', st.date === '2026-11-19' && st.today.active && st.today.day === 3, { date: st.date, today: st.today });
    check('event mode: setup in the scene on the ground', st.shown && (await inScene()) && Number.isFinite(st.bus.y) && st.bus.y > 100, st.bus);
    let bp = await busPixels();
    check('event mode: bus on screen (projected inside, pixels change)', Math.abs(bp.ndc[0]) < 1 && Math.abs(bp.ndc[1]) < 1 && bp.ndc[2] < 1 && bp.changed > 400, bp);
    check('pallet: Thursday stack is part grown', st.pallet.cases > 20 && st.pallet.cases < 63, st.pallet);
    await shot('02-camping-for-hunger-day');
    // the drawn buildings must not overlap the bus or the props (Lewis: on the opposite side of the center building)
    const wall = await page.evaluate(() => { const ev = window.sim.app.campingForHunger; ev.wall = null; ev.wallCheck(); return ev.wall; });
    // the nearest drawn building is the center building, ~23 m west of the bus's rear (its east wall at e 280.9 in the
    // bld v6 footprint; the bus's west end at e ~303.8), so the check must see it: 16 rays a side read a bit more
    check('site: drawn buildings clear of the bus (> 5 m) and the props (> 3 m); center building seen 15-34 m away', wall && wall.tiles > 0 && wall.gap > 15 && wall.gap < 34 && wall.propGap > 3, wall);
    // Lewis: "the front of the bus faces east. the door faces south." The drawn bus: nose = model -z, door side = +x
    const pose = await page.evaluate(() => {
      const ev = window.sim.app.campingForHunger, m = ev.bus.matrixWorld.elements;
      return { nose: [-m[8], m[10]], door: [m[0], -m[2]] };   // world -z and +x as (east, north)
    });
    const noseDeg = Math.atan2(pose.nose[1], pose.nose[0]) * 180 / Math.PI;
    check('site: drawn bus nose east (within the lot\'s 4.9 deg skew), door side south', Math.abs(noseDeg) <= 5.4 && pose.door[1] < -0.99, { noseDeg: +noseDeg.toFixed(2), door: pose.door.map((v) => +v.toFixed(3)) });
    const busSeen = await page.evaluate(async () => {
      const THREE = await import('three');
      const a = window.sim.app, ev = a.campingForHunger, V = a.camera.position.constructor, cam = a.camera.position.clone();
      const tgt = ev.bus.getWorldPosition(new V()); tgt.y += 1.5;
      const R = new THREE.Raycaster(cam, tgt.clone().sub(cam).normalize(), 0.6, cam.distanceTo(tgt) + 2); R.camera = a.camera;
      const first = R.intersectObjects([a.bld.group, ev.group], true).filter((h) => h.object.visible && !h.object.isSprite)[0];
      let p = first?.object, bus = false; while (p) { if (p === ev.bus) bus = true; p = p.parent; }
      return { bus, dist: first ? +first.distance.toFixed(1) : null, name: first?.object?.name };
    });
    check('site: bus in plain view from the event camera (first hit = the bus)', busSeen.bus, busSeen);
    await page.evaluate(([e, n]) => window.sim.freeView({ e, n, dist: 120, yaw: 0, pitch: 1.5 }), [(264.6 + S.bus.e) / 2, (-761 + S.bus.n) / 2]);
    await settle();
    await shot('02b-camping-for-hunger-overhead-bus-vs-center-building');
    await page.evaluate((S) => window.sim.freeView({ e: S.bus.e, n: S.bus.n - 8, dist: 55, yaw: 0, pitch: 1.52 }), S);
    await settle();
    await shot('02c-camping-for-hunger-overhead-north-edge');
    // eye level from the walk-up side: a person coming up the aisle toward the door
    // (free view keeps the camera 5 m up, so after the tiles settle the camera is placed by hand for the one frame)
    await page.evaluate((S) => window.sim.freeView({ e: S.door.e, n: S.door.n, dist: 25, yaw: Math.atan2(-S.frame.r[0], -S.frame.r[1]), pitch: 0.12 }), S);
    await settle();
    await page.evaluate((S) => {
      const a = window.sim.app, ev = a.campingForHunger, R = S.frame.r, F = S.frame.f;
      const e = S.door.e + 13 * R[0] - 3 * F[0], n = S.door.n + 13 * R[1] - 3 * F[1];
      a.camera.position.set(e, ev.ground(e, n) + 1.65, -n);
      a.camera.up.set(0, 1, 0);
      a.camera.lookAt(S.door.e, ev.ground(S.door.e, S.door.n) + 1.5, -S.door.n);
    }, S);
    await shot('02d-camping-for-hunger-eye-level-walk-up');
    const c = near(1, 3.5);
    await page.evaluate(([c, yaw]) => window.sim.freeView({ e: c.e, n: c.n, dist: 32, yaw, pitch: 0.3 }), [c, S.view.yaw + 0.15]);
    await settle();
    await shot('03-camping-for-hunger-day-close');

    // 3. night
    await page.evaluate(() => window.sim.campingForHunger({ night: true }));
    await page.evaluate((S) => window.sim.freeView({ e: S.bus.e, n: S.bus.n, ...S.view, pitch: 0.38 }), S);
    await settle();
    st = await page.evaluate(() => window.sim.campingForHunger());
    const lit = await page.evaluate(() => { const ev = window.sim.app.campingForHunger; return { interior: ev.bus.userData.interior, tower: ev.tower.userData.lamp.emissive.getHex(), pool: ev.pool.visible, night: window.sim.app.night }; });
    check('night: windows glow, light tower on, lit pool', lit.night && lit.interior > 0.5 && lit.tower > 0 && lit.pool, lit);
    bp = await busPixels();
    check('night: bus visible on screen', bp.changed > 300, bp);
    await shot('04-camping-for-hunger-night');

    // 4. tour
    await page.evaluate(() => { window.sim.campingForHunger({ tour: true }); });
    for (let i = 0; i < 6; i++) { await step(30, 1 / 10); await idle(30000); }   // ~18 s in
    const ts = await page.evaluate(() => ({ tour: window.sim.app.tourState?.name, t: window.sim.app.tourState?.tSeg }));
    check('tour running', ts.tour === 'camping-for-hunger' && ts.t > 10, ts);
    await settle();
    await shot('05-camping-for-hunger-tour-night');

    // 5. end restores
    st = await page.evaluate(() => window.sim.campingForHunger(false));
    const after = await page.evaluate(() => ({ date: window.sim.date().iso, tod: window.sim.app.settings.tod, night: window.sim.app.settings.night }));
    await step(5);
    check('end: setup gone, date/time/night restored', !st.forced && !(await inScene()) && JSON.stringify(after) === JSON.stringify(before), { before, after });

    // 6. calendar alone: the November week on, outside off
    await page.evaluate(() => { window.sim.date('2026-11-18'); });
    await step(5);
    st = await page.evaluate(() => window.sim.campingForHunger());
    check('calendar: on Wednesday 2026-11-18 without event mode', st.shown && !st.forced && (await inScene()), { shown: st.shown, today: st.today });
    await page.evaluate(() => { window.sim.date('2026-11-23'); });
    await step(5);
    st = await page.evaluate(() => window.sim.campingForHunger());
    check('calendar: off on Monday of Thanksgiving week (2026-11-23)', !st.shown && !(await inScene()), { shown: st.shown });

    // 7. kettles: Saturday Dec 5 2026 (first Saturday: Merry Market), 1 pm; then 8 pm
    await page.evaluate(() => { window.sim.date('2026-12-05'); window.sim.settings({ tod: 13, night: false }); });
    await page.evaluate(() => window.sim.freeView({ e: 293.1, n: -918, dist: 26, yaw: 3.0, pitch: 0.28 }));
    await settle();
    k = await page.evaluate(() => window.sim.app.redKettles.state());
    const square = (k.shown.square || 0) + k.external.filter((x) => x.inScene && x.visible).reduce((a, x) => a + x.n, 0);
    check('kettles: first Saturday of December 1 pm: stores (4) and town square (2, own or the Merry Market\'s) out', k.out.stores && k.out.square && k.shown.stores === 4 && square === 2, { ...k, square });
    const seat = await page.evaluate(() => { const k = window.sim.app.redKettles, it = k.sets.stores.items.find((i) => i.center === 'Royal Plaza'); return { y: it.obj.position.y, ground: k.ground(it.e, it.n) }; });
    check('kettles: Royal Plaza kettle stands on the drawn ground', Math.abs(seat.y - seat.ground) < 0.1, seat);
    let seen = await kettleSeen('Royal Plaza');
    check('kettles: Royal Plaza kettle in plain view, in front of the store wall', seen.kettle, seen);
    await shot('06-red-kettle-royal-plaza');
    await page.evaluate(() => window.sim.freeView({ e: 167.6, n: 4740.7, dist: 26, yaw: 2.01, pitch: 0.28 }));
    await settle();
    seen = await kettleSeen('Riverton Commons');
    check('kettles: Riverton Commons kettle in plain view', seen.kettle, seen);
    await shot('06b-red-kettle-riverton-commons');
    await page.evaluate(() => window.sim.freeView({ e: 47, n: -1, dist: 30, yaw: 0.2, pitch: 0.3 }));
    await settle();
    await shot('07-red-kettles-town-square');
    await page.evaluate(() => window.sim.settings({ tod: 20, night: true }));
    await step(5);
    k = await page.evaluate(() => window.sim.app.redKettles.state());
    check('kettles: none at night', !k.out.stores && !k.out.square && k.shown.stores === 0 && !k.shown.square && !k.external.some((x) => x.inScene && x.visible), k);
    await page.evaluate(() => { window.sim.date('2026-12-12'); window.sim.settings({ tod: 13, night: false }); });
    await step(5);
    k = await page.evaluate(() => window.sim.app.redKettles.state());
    check('kettles: second Saturday: stores only', k.out.stores && !k.out.square && !k.shown.square && !k.external.some((x) => x.inScene && x.visible), k);

    check('no page errors', errors.length === 0, errors.slice(0, 5));
    check('no failed requests', failed.length === 0, failed.slice(0, 5));
  } catch (e) {
    check('run', false, String(e && e.stack || e));
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results, seconds: (Date.now() - t0) / 1000 }, null, 1));
  const bad = results.filter((r) => !r.ok);
  console.log(`${results.length - bad.length}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.exit(bad.length ? 1 : 0);
})();

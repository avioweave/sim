// Free view controls (trackpad-first, docs/CONTROLS.md "Free view"): proportional eased zoom, pinch, swipe pans in the
// natural direction, drag grabs the ground, right-drag turns so the far ground follows the pointer, Shift alone does
// nothing, R zooms smoothly, and the chase camera's wheel zoom keeps its old step size.
// Logic only (app.step, no rendering) unless SHOT=<png> is set, which renders one frame at the end (use the render lock).
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/free-view.js <base-url>
const { launch, openPage } = require('./lib');
const fs = require('fs');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

(async () => {
  const base = process.argv[2];
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, base + '?paused=1', { owner: process.env.OWNER });
  const W = 1280, H = 720, cx = W / 2, cy = H / 2;
  const reset = (o = {}) => page.evaluate((o) => {
    localStorage.removeItem('county-sim-settings');
    const a = window.sim.app; a.settings.scroll = o.scroll || 'auto'; a.settings.invertOrbit = false; a.input.scrollMode = a.settings.scroll;
    window.sim.freeView({ e: a.manifest.places.find((p) => p.id === 'downtown').e, n: a.manifest.places.find((p) => p.id === 'downtown').n, dist: 2500, yaw: 0, pitch: 0.7 });
    a.free.zoomPend = 0;
    for (const k of Object.keys(a.input.orbit)) a.input.orbit[k] = 0;
  }, o);
  const F = () => page.evaluate(() => ({ ...window.sim.app.free }));
  const step = (n = 1, dt = 1 / 30) => page.evaluate(([n, dt]) => { for (let i = 0; i < n; i++) window.sim.app.step(dt); }, [n, dt]);
  try {
    await page.mouse.move(cx, cy);

    // 1. Mouse wheel notch: one event ~1.16x, eased (not all on the first frame)
    await reset();
    await page.mouse.wheel(0, 100); await page.waitForTimeout(50);
    const k0 = await page.evaluate(() => window.sim.app.input.lastWheel);
    await step(1); const d1 = (await F()).dist;
    await step(15); const d2 = (await F()).dist;
    check('mouse notch classified as mouse', k0 === 'mouse', k0);
    check('mouse notch zooms out ~1.16x in total', d2 / 2500 > 1.12 && d2 / 2500 < 1.2, +(d2 / 2500).toFixed(3));
    check('zoom is eased (first frame < 60% of it)', (d1 - 2500) / (d2 - 2500) < 0.6 && d1 > 2500, +((d1 - 2500) / (d2 - 2500)).toFixed(2));

    // 2. Pinch (Ctrl + small wheel deltas) x30: bounded, smooth zoom in
    await reset();
    await page.keyboard.down('Control');
    for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -2);
    await page.keyboard.up('Control');
    await page.waitForTimeout(50);
    const kp = await page.evaluate(() => window.sim.app.input.lastWheel);
    const trace = [];
    for (let i = 0; i < 20; i++) { await step(1, 1 / 60); trace.push(Math.round((await F()).dist)); }
    const dp = trace[trace.length - 1];
    const jumps = trace.map((d, i) => (i ? trace[i - 1] / d : 2500 / d));
    check('ctrl+wheel = pinch', kp === 'pinch', kp);
    check('30 small pinch events zoom in 1.5x-3x (old code: 66x)', 2500 / dp > 1.5 && 2500 / dp < 3, +(2500 / dp).toFixed(2));
    check('no single 60 fps frame zooms more than 1.35x', Math.max(...jumps) < 1.35, { trace });

    // 3. Small wheel deltas x30 with "always zoom": also bounded
    await reset({ scroll: 'zoom' });
    for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 4);
    await page.waitForTimeout(50); await step(20);
    const dz = (await F()).dist;
    check('30 small scroll events (zoom mode) zoom out 1.1x-2x', dz / 2500 > 1.1 && dz / 2500 < 2, +(dz / 2500).toFixed(2));

    // 4. Two-finger swipe (auto): pans, no zoom. Yaw 0 looks north, so screen right = east.
    await reset();
    const s0 = await F();
    for (let i = 0; i < 20; i++) await page.mouse.wheel(10, 0);
    await page.waitForTimeout(50); await step(3);
    const s1 = await F();
    check('swipe pans, distance unchanged', Math.abs(s1.dist - 2500) < 1, s1.dist);
    check('swipe deltaX>0 scrolls the view east (content follows fingers moving left)', s1.e - s0.e > 20 && Math.abs(s1.n - s0.n) < (s1.e - s0.e) / 4, { de: s1.e - s0.e, dn: s1.n - s0.n });
    for (let i = 0; i < 20; i++) await page.mouse.wheel(1, 10);
    await page.waitForTimeout(50); await step(3);
    const s2 = await F();
    check('swipe deltaY>0 scrolls the view south (toward the camera), no zoom', s2.n < s1.n - 20 && Math.abs(s2.dist - 2500) < 1, { dn: s2.n - s1.n, dist: s2.dist });

    // 5. Drag left: the world moves left with the pointer (camera goes east) and the grabbed ground stays under it
    await reset(); await step(1);
    const g0 = await page.evaluate(([x, y]) => { const a = window.sim.app; return a.groundAt(x, y, a.terrain.height(a.free.e, a.free.n, 200)); }, [cx, cy + 100]);
    const p0 = await F();
    await page.mouse.move(cx, cy + 100); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx - 20 * i, cy + 100);
    await page.mouse.up(); await step(1);
    const p1 = await F();
    const g1 = await page.evaluate(([x, y]) => { const a = window.sim.app; return a.groundAt(x, y, a.terrain.height(a.free.e, a.free.n, 200)); }, [cx - 200, cy + 100]);
    check('drag left moves the camera east (world follows the pointer left)', p1.e - p0.e > 50 && p1.yaw === p0.yaw && p1.dist === p0.dist, { de: p1.e - p0.e, dyaw: p1.yaw - p0.yaw });
    const miss = Math.hypot(g1[0] - g0[0], g1[1] - g0[1]);
    check('grabbed ground point stays under the pointer (< 3% of the move)', miss < 0.03 * Math.hypot(p1.e - p0.e, p1.n - p0.n) + 2, +miss.toFixed(1));

    // 6. Right-drag right: turns, and a far ground point (upper screen) moves right with the pointer; no pan
    await reset(); await step(1);
    const far = await page.evaluate(([x, y]) => { const a = window.sim.app; return a.groundAt(x, y, a.terrain.height(a.free.e, a.free.n, 200)); }, [cx, cy - 150]);
    const r0 = await F();
    await page.mouse.move(cx, cy); await page.mouse.down({ button: 'right' });
    for (let i = 1; i <= 5; i++) await page.mouse.move(cx + 20 * i, cy);
    await page.mouse.up({ button: 'right' }); await step(1);
    const r1 = await F();
    const sx = await page.evaluate((p) => {
      const a = window.sim.app, c = a.camera, T = a.terrain.height(a.free.e, a.free.n, 200);
      const v = c.position.clone().set(p[0], T, -p[1]).project(c);
      return (v.x + 1) / 2 * innerWidth;
    }, far);
    check('right-drag turns without panning', r1.yaw !== r0.yaw && Math.abs(r1.e - r0.e) < 1e-6, { dyaw: r1.yaw - r0.yaw });
    check('right-drag right moves the far ground right', sx > cx + 20, { screenX: Math.round(sx) });
    // Shift-drag also turns
    await reset(); await step(1);
    await page.keyboard.down('Shift');
    await page.mouse.move(cx, cy); await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(cx + 20 * i, cy);
    await page.mouse.up(); await page.keyboard.up('Shift'); await step(1);
    const sh = await F();
    check('Shift-drag turns, does not pan', sh.yaw !== 0 && Math.abs(sh.e - r0.e) < 1e-6, { yaw: sh.yaw });

    // 7. Shift alone does not zoom; R zooms in smoothly; Q/E turn
    await reset();
    await page.keyboard.down('Shift'); await step(30); await page.keyboard.up('Shift');
    check('holding Shift for 1 s does not zoom', Math.abs((await F()).dist - 2500) < 1e-6, (await F()).dist);
    await page.keyboard.down('KeyR'); await step(15); await page.keyboard.up('KeyR');
    const dr = (await F()).dist;
    check('R zooms in ~2x per half second', 2500 / dr > 1.7 && 2500 / dr < 2.3, +(2500 / dr).toFixed(2));
    await page.keyboard.down('KeyE'); await step(15); await page.keyboard.up('KeyE');
    check('E turns', (await F()).yaw > 0.4, (await F()).yaw);

    // 8. Chase camera keeps its old step: one mouse notch = 1.1x; drag still orbits
    await page.evaluate(() => { window.sim.vehicle('car'); window.sim.app.zoom = 1; window.sim.app.orbitYaw = 0; });
    await page.mouse.wheel(0, 100); await page.waitForTimeout(50); await step(1);
    const cz = await page.evaluate(() => window.sim.app.zoom);
    check('chase cam: one notch = ~1.1x (as before)', Math.abs(cz - 1.1) < 0.01, +cz.toFixed(3));
    await page.mouse.move(cx, cy); await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(cx + 20 * i, cy);
    await page.mouse.up(); await step(1);
    const oy = await page.evaluate(() => window.sim.app.orbitYaw);
    check('chase cam: left-drag still orbits as before (yaw -= dx*0.005)', Math.abs(oy + 0.5) < 0.05, +oy.toFixed(3));

    if (process.env.SHOT) {
      await reset(); await step(1);
      await page.evaluate(() => window.sim.advance(0.1));
      for (let i = 0; i < 6; i++) { await page.evaluate(() => window.sim.waitIdle?.()); await page.waitForTimeout(1000); }
      await page.evaluate(() => window.sim.advance(0.05));
      const url = await page.evaluate(() => document.querySelector('canvas').toDataURL('image/png'));
      fs.writeFileSync(process.env.SHOT, Buffer.from(url.split(',')[1], 'base64'));
      const line = await page.textContent('#vehLine');
      check('hint line names the gestures', /pan/.test(line) && /pinch/.test(line), line);
    }
    check('no page errors', errors.length === 0, errors);
  } finally {
    await browser.close();
  }
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})();

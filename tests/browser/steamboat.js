// Steamboat browser check (Playwright + headless Chromium, SwiftShader):
//   NODE_PATH=<dir with playwright-core> OWNER=<login> node tests/browser/steamboat.js <base-url> [out-dir]
// Picks the steamboat, rings Full ahead, drives 30 simulated seconds on the river (steps without rendering, waits
// for tiles each second), then renders: near exterior (landing stage down, calliope on), the chase camera at its
// widest, a far view (LOD: passengers hidden), and a view from the bank. Checks frames are not blank, the boat
// rides the water surface, stays inside the banks, makes 5-8 kn, the stern wheel turns, and no page errors.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:18505/';
  const out = process.argv[3] || 'steamboat-shots';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: !!process.env.GPU });
  const { page, errors, failed } = await openPage(browser, base + '?paused=1', { owner: process.env.OWNER });
  page.setDefaultTimeout(600000);
  await page.evaluate(() => window.sim.settings({ detail: 'low', minimap: false, night: false, tod: 15 }));
  await page.evaluate(() => window.sim.vehicle('steamboat'));
  await page.evaluate(() => window.sim.waitIdle(60000));

  const shot = async (name, prep) => {
    try {
      const r = await page.evaluate(prep);
      const url = await page.evaluate(() => { const a = window.sim.app; a.render(); return a.renderer.domElement.toDataURL('image/png'); });
      const file = path.join(out, `${name}.png`);
      fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      const st = await page.evaluate(() => {
        const c = window.sim.app.renderer.domElement, w = 96, h = 54;
        const t = document.createElement('canvas'); t.width = w; t.height = h;
        const g = t.getContext('2d'); window.sim.app.render(); g.drawImage(c, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data;
        let black = 0, s = 0, s2 = 0;
        for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; if (l < 8) black++; s += l; s2 += l * l; }
        const n = d.length / 4, m = s / n;
        return { black: +(black / n).toFixed(3), mean: +m.toFixed(1), std: +Math.sqrt(s2 / n - m * m).toFixed(1) };
      });
      check(`${name}: frame not blank`, st.black < 0.05 && st.std > 6, { ...st, ...(r || {}), file });
    } catch (e) { check(`${name}: shot`, false, e.message); }
  };

  // telegraph to Full ahead (three pushes), then 30 s under way
  const log = await page.evaluate(async () => {
    const a = window.sim.app, v = a.vehicle;
    const step = (inp, n) => { window.sim.setInput(inp); for (let i = 0; i < n; i++) a.step(1 / 30); };
    for (let k = 0; k < 3; k++) { step({ throttle: 1 }, 2); step({ throttle: 0 }, 2); }
    window.sim.setInput({ throttle: 0, steer: 0 });
    const rows = [];
    // the water drawn at the boat, measured independently: highest hit of a vertical ray on the route ribbon and the
    // vec layer's river polygons
    const THREE = await import('three');
    const ray = new THREE.Raycaster();
    const drawn = () => {
      const ms = [...v.ribbon.group.children];
      for (const t of a.vec.tiles.values()) if (t.obj) for (const c of t.obj.children) if (c.isMesh && c.name.startsWith('water:')) ms.push(c);
      a.scene.updateMatrixWorld();
      ray.set(new THREE.Vector3(v.e, 5000, -v.n), new THREE.Vector3(0, -1, 0));
      const h = ray.intersectObjects(ms, false)[0];
      return h ? h.point.y : NaN;
    };
    const e0 = v.e, n0 = v.n, w0 = v.wheelAngle;
    for (let s = 0; s < 30; s++) {
      for (let i = 0; i < 30; i++) a.step(1 / 30);
      await new Promise((r) => setTimeout(r, 60));
      const q = v.route.nearest(v.e, v.n, v.hint, 40);
      rows.push({ t: s + 1, y: +v.y.toFixed(2), surface: +v.surface.toFixed(2), drawn: +drawn().toFixed(2), lift: +v.lift.toFixed(2), d: +q.d.toFixed(1), hw: +q.hw.toFixed(1), kn: +(v.waterSpeed / 0.514444).toFixed(2), order: v.order, answered: v.answered });
    }
    let wheelMeshes = 0; v.rig.wheel.traverse((o) => { if (o.isMesh) wheelMeshes++; });
    return { rows, moved: Math.hypot(v.e - e0, v.n - n0), wheel: v.wheelAngle - w0, wheelMeshes, kind: v.kind, title: v.title, telegraph: v.hud() };
  });
  const rows = log.rows;
  check('steamboat is the vehicle', log.kind === 'steamboat', log.title);
  check('telegraph rang Full ahead and the engine room answered', rows.at(-1).order === 6 && rows.at(-1).answered === 6, log.telegraph);
  const maxGap = Math.max(...rows.map((r) => Math.abs(r.y - r.surface)));
  check('rides its own surface (|y - surface| < 0.1 m every second)', maxGap < 0.1, { maxGap });
  // skip the second right after a water polygon pops in under her (drawn height jumps > 0.6 m; she eases up in 0.3 s)
  const late = rows.filter((r, i) => i >= 5 && Math.abs(r.drawn - rows[i - 1].drawn) < 0.6);
  const drawnGap = Math.max(...late.map((r) => Math.abs(r.y - r.drawn)));
  check('rides the water drawn on screen (|y - top water mesh| < 0.3 m, seconds 6-30; the vec river polygon pops in and slopes)', drawnGap < 0.3 && late.every((r) => Number.isFinite(r.drawn)), { drawnGap: +drawnGap.toFixed(2), maxLift: Math.max(...rows.map((r) => r.lift)) });
  const worst = Math.max(...rows.map((r) => r.d - r.hw));
  check('stays inside the banks (centre within half width)', worst < 0, { worstMarginM: worst });
  check('gathers way: 4-8 kn through the water after 30 s (full is 7 kn, ~14 s time constant)', rows.at(-1).kn > 4 && rows.at(-1).kn < 8, { kn: rows.at(-1).kn, movedM: Math.round(log.moved) });
  check("stern wheel turned (the wheel mesh, not just the number)", log.wheel > 20 && log.wheelMeshes >= 2, { radians: +log.wheel.toFixed(1), wheelMeshes: log.wheelMeshes });
  fs.writeFileSync(path.join(out, 'drive-log.json'), JSON.stringify(log, null, 1));

  // draw calls / triangles the boat adds (same frame with and without it)
  const cost = await page.evaluate(async () => {
    const a = window.sim.app, v = a.vehicle;
    a.camMode = 'chase'; a.zoom = 0.7; a.orbitYaw = 2.4; a.orbitPitch = 0.18; a.camOff = null;
    a.updateCamera(1 / 30); v.frame(a.camera, 1 / 30);
    await window.sim.waitIdle(60000);
    const m = (vis) => { v.obj.visible = vis; a.render(); const i = a.renderer.info.render; return { calls: i.calls, tris: i.triangles }; };
    const off = m(false), on = m(true);
    return { calls: on.calls - off.calls, tris: on.tris - off.tris, withBoat: on };
  });
  check('boat cost measured', cost.calls > 0 && cost.calls < 80, cost);

  await shot('01-near-stage-calliope', async () => {
    const a = window.sim.app, v = a.vehicle;
    v.stageWant = 1; v.stage = 1; v.rig.setStage(1);
    if (!v.calliopeOn) v.toggleCalliope();
    v.voice = 1;
    for (let i = 0; i < 45; i++) { v.sounding = v.calliopeAudio.sounding(1 + i / 30); if (!v.sounding.length) v.sounding = [7, 11]; v.rig.setCalliope(1, v.sounding); v.frame(a.camera, 1 / 30); }
    let people = 0; v.obj.traverse((o) => { if (o.isInstancedMesh && o.visible) people++; });
    return { camDistance: Math.round(v.camDistance), visibleInstanced: people, smoke: v.rig.smoke.visible, steam: v.rig.calliopeSteam.visible };
  });
  await shot('02-chase-wide', async () => {
    const a = window.sim.app, v = a.vehicle;
    v.stageWant = 0; v.stage = 0; v.rig.setStage(0); v.toggleCalliope();
    a.zoom = 4; a.orbitYaw = 0.5; a.orbitPitch = 0.3; a.camOff = null;
    a.updateCamera(1 / 30); v.frame(a.camera, 1 / 30);
    await window.sim.waitIdle(60000);
    return { camDistance: Math.round(v.camDistance) };
  });
  await shot('03-far-700m', async () => {
    const a = window.sim.app, v = a.vehicle, cam = a.camera;
    const yaw = v.heading + 2.2;
    cam.position.set(v.e - Math.sin(yaw) * 650, v.y + 260, -(v.n - Math.cos(yaw) * 650));
    cam.up.set(0, 1, 0); cam.lookAt(v.e, v.y, -v.n);
    v.frame(cam, 1 / 30);
    await window.sim.waitIdle(60000);
    let people = 0; v.obj.traverse((o) => { if (o.isInstancedMesh && o.visible) people++; });
    return { camDistance: Math.round(v.camDistance), visibleInstanced: people, smoke: v.rig.smoke.visible };
  });
  await shot('04-from-the-bank', async () => {
    const a = window.sim.app, v = a.vehicle, cam = a.camera, T = a.terrain;
    const q = v.route.nearest(v.e, v.n, v.hint, 40);
    // left bank (looking downstream), 18 m past the water's edge, eye 1.7 m over the ground
    const nx = -q.ty, ny = q.tx, side = q.side >= 0 ? 1 : -1;
    const be = q.px + nx * side * (q.hw + 18) + q.tx * 90, bn = q.py + ny * side * (q.hw + 18) + q.ty * 90;
    const g = T.height(be, bn, v.y + 5);
    cam.position.set(be, Math.max(g, v.y) + 1.7, -bn);
    cam.up.set(0, 1, 0); cam.lookAt(v.e, v.y + 6, -v.n);
    v.frame(cam, 1 / 30);
    await window.sim.waitIdle(60000);
    a.render();
    return { camDistance: Math.round(v.camDistance), bankGround: +g.toFixed(1), water: +v.surface.toFixed(1) };
  });

  check('no page errors', errors.length === 0, errors.slice(0, 5));
  check('no failed requests', failed.length === 0, failed.slice(0, 5));
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results, cost }, null, 1));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

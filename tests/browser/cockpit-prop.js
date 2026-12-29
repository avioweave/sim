// Cockpit propeller view: the airplane on the runway by day, engine off / idle / full throttle, from the pilot's seat
// and the chase camera. Saves one PNG per shot and prints camera + prop numbers (FOV, near, eye, prop disc opacity
// by RPM, dark-pixel share of the view where solid blades would show). One browser session; run under the lock:
//   flock <lock> nice -n 19 timeout 1800 env NODE_PATH=<playwright-core dir> OWNER=<login> \
//     node tests/browser/cockpit-prop.js <base-url> [out-dir] [prefix]
// Works against code with or without the prop disc (before/after shots): engine off falls back to idle when the
// Plane has no engine switch.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || path.join(process.cwd(), 'cockpit-prop-shots');
  const prefix = process.argv[4] || 'shot';
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch({ gpu: process.env.GPU === '1' });
  const { page, errors } = await openPage(browser, base + '?paused=1', { width: 1280, height: 720, owner: process.env.OWNER });
  const report = { base, shots: [] };
  const save = async (name) => {
    const r = await page.evaluate(() => {
      const app = window.sim.app;
      app.render();
      const c = app.renderer.domElement;
      // dark pixels (blades are near-black) in the middle band of the view, above the cowl
      const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
      const g = t.getContext('2d'); g.drawImage(c, 0, 0);
      const x0 = Math.round(c.width * 0.2), y0 = Math.round(c.height * 0.05), w = Math.round(c.width * 0.6), h = Math.round(c.height * 0.55);
      const d = g.getImageData(x0, y0, w, h).data;
      let dark = 0; for (let i = 0; i < d.length; i += 4) if (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] < 45) dark++;
      return { png: c.toDataURL('image/png'), dark: +(dark / (d.length / 4)).toFixed(4) };
    });
    fs.writeFileSync(path.join(out, `${prefix}-${name}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
    return r.dark;
  };
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'low', minimap: false, night: false, fog: true }));
    await page.evaluate(() => { localStorage.removeItem('county-sim-weather'); window.sim.app.weather.set(0, false); window.sim.app.weather.setFog(0, false); });
    await page.evaluate(() => { const sim = window.sim; sim.vehicle('plane'); sim.setInput({}); });
    for (let i = 0; i < 4; i++) { await page.evaluate(() => { for (let k = 0; k < 30; k++) window.sim.app.step(1 / 30); }); await page.waitForTimeout(300); }
    await page.evaluate(() => window.sim.waitIdle(90000));
    const home = await page.evaluate(() => { const v = window.sim.app.vehicle; return { e: v.e, n: v.n, heading: v.heading }; });
    // run the engine at a setting for a few seconds with the plane held in place, then pose and place the camera
    const setEngine = async (mode, view, extra = 0) => page.evaluate(({ mode, view, home, extra }) => {
      const cam = view === 'cockpit' ? 'cockpit' : 'chase', yaw = view === 'front' ? 2.6 : 0;
      const app = window.sim.app, v = app.vehicle;
      const has = 'engineOn' in v;
      if (has) v.engineOn = mode !== 'off';
      const thr = mode === 'full' ? 1 : 0;
      const inp = { throttle: 0, steer: 0, pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brake: true, throttleSet: thr };
      for (let k = 0; k < 150 + extra; k++) { v.step(1 / 30, inp); v.e = home.e; v.n = home.n; v.heading = home.heading; v.speed = 0; }
      v.step(1e-4, inp);
      app.camMode = cam; app.orbitYaw = yaw; app.orbitPitch = 0.12; app.zoom = yaw ? 0.4 : 0.6; app.camSmooth = null; app.camOff = null;
      app.updateCamera(1 / 30);
      app.vehicle.model?.update?.(app.camera);
      const rig = v.model ? v.model.rigs[v.model.getCurrentLevel()] : null;
      const cam3 = app.camera;
      return {
        engineSwitch: has, rpm: v.rpm ?? null, throttle: v.throttle, propAngle: +v.prop.rotation.z.toFixed(2),
        disc: rig?.propDisc ? +rig.propDisc.userData.mat.opacity.toFixed(4) : null,
        discVisible: rig?.propDisc ? rig.propDisc.visible : null,
        blades: rig?.propBlades ? +rig.propBlades.userData.mat.opacity.toFixed(3) : null,
        level: v.model?.getCurrentLevel(), fov: cam3.fov, aspect: +cam3.aspect.toFixed(3), near: cam3.near,
        eye: v.cockpit.toArray().map((x) => +x.toFixed(3)),
      };
    }, { mode, view, home, extra });
    for (const cam of ['cockpit', 'chase', 'front']) {   // front = chase camera swung round to the left front quarter
      for (const mode of ['off', 'idle', 'full']) {
        const info = await setEngine(mode, cam);
        await page.evaluate(() => window.sim.waitIdle(30000));
        const dark = await save(`${cam}-${mode}`);
        report.shots.push({ name: `${cam}-${mode}`, ...info, dark });
        console.log(JSON.stringify(report.shots.at(-1)));
      }
      // a second full-throttle frame a little later (another prop angle)
      const info = await setEngine('full', cam, 7);
      const dark = await save(`${cam}-full-b`);
      report.shots.push({ name: `${cam}-full-b`, ...info, dark });
      console.log(JSON.stringify(report.shots.at(-1)));
    }
    // optional: the idle cockpit view from other eye points (ALT_EYES='[[x,y,z],...]', plane frame)
    for (const eye of JSON.parse(process.env.ALT_EYES || '[]')) {
      await page.evaluate((eye) => window.sim.app.vehicle.cockpit.set(...eye), eye);
      const info = await setEngine('idle', 'cockpit');
      const dark = await save(`cockpit-idle-eye${eye.join('_')}`);
      report.shots.push({ name: `cockpit-idle-eye${eye.join('_')}`, ...info, dark });
      console.log(JSON.stringify(report.shots.at(-1)));
    }
  } catch (e) {
    report.error = String(e.stack || e);
    console.log('ERROR', report.error);
  }
  report.errors = errors;
  fs.writeFileSync(path.join(out, `${prefix}-report.json`), JSON.stringify(report, null, 2));
  console.log('errors', errors.length, errors.slice(0, 5));
  await browser.close();
})();

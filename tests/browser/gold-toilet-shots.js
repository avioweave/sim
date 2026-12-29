// Golden throne close-up shots (polish pass): walk-ups of both plantings, front / back close-ups, the notice waving
// (two frames), top-downs with a probe of what the darkest large shape is, the former 2028-W10 spot (it stood inside
// a drawn wall) and the window-taped notice forced once. One browser session; prints JSON facts per shot.
//   flock <lock> nice -n 19 timeout 1800 env NODE_PATH=<playwright-core dir> OWNER=<login> node tests/browser/gold-toilet-shots.js <base-url> <out-dir>
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib.js');

(async () => {
  const base = process.argv[2], out = process.argv[3] || 'gold-toilet-shots';
  fs.mkdirSync(out, { recursive: true });
  const facts = {};
  const browser = await launch({ gpu: process.env.GPU === '1' });
  let errors = [];
  try {
    const o = await openPage(browser, base + '?paused=1', { width: 960, height: 540, owner: process.env.OWNER });
    const page = o.page; errors = o.errors;
    await page.waitForFunction(() => window.sim && window.sim.goldToilet, null, { timeout: 60000 });
    const shot = async (name) => {
      const u = await page.evaluate(() => { const a = window.sim.app; a.render(); return a.renderer.domElement.toDataURL('image/png'); });
      const p = path.join(out, name + '.png'); fs.writeFileSync(p, Buffer.from(u.split(',')[1], 'base64')); console.log('shot', p);
    };
    // camera d m in front of the toilet (negative = behind), h m above its ground, `side` deg around, looking at lookY
    const camAt = (d, h, side = 0, lookY = 0.45) => page.evaluate(async ({ d, h, side, lookY }) => {
      const a = window.sim.app, gt = a.goldToilet;
      if (a.mode !== 'free') window.sim.freeView({ e: gt.e, n: gt.n, dist: 20 });
      a.free.e = gt.e; a.free.n = gt.n;
      const f = (gt.spot.face + side) * Math.PI / 180;
      for (let k = 0; k < 3; k++) {
        a.updateWorld();
        await window.sim.waitIdle(90000);
        const y = gt.y ?? a.terrain.height(gt.e, gt.n, 200);
        a.camera.position.set(gt.e + Math.sin(f) * d, y + h, -(gt.n + Math.cos(f) * d));
        a.camera.lookAt(gt.e, y + lookY, -gt.n);
        a.camera.updateMatrixWorld();
        a.landmarks.update(0);
      }
      return window.sim.goldToilet();
    }, { d, h, side, lookY });
    const step = async (name, fn) => { try { facts[name] = await fn(); console.log(name, JSON.stringify(facts[name])); } catch (e) { facts[name] = { error: String(e && e.stack || e) }; console.log('FAIL', name, e); } };
    const setDate = (iso, force = false) => page.evaluate(async ({ iso, force }) => {
      window.sim.app.simDate.set(iso); window.sim.settings({ tod: 12, night: false });
      window.sim.goldToilet({ force });
      for (let k = 0; k < 60; k++) { window.sim.app.landmarks.update(0); if (window.sim.goldToilet().visible) break; await new Promise((r) => setTimeout(r, 250)); }
      return window.sim.goldToilet();
    }, { iso, force });
    // which object is the big dark shape in a top-down? raycast through the centroid of dark-brown pixels away from the toilet
    const probeDark = () => page.evaluate(async () => {
      const THREE = await import('/vendor/three/three.module.js');
      const a = window.sim.app, gl = a.renderer.getContext(), W = a.renderer.domElement.width, H = a.renderer.domElement.height;
      a.render();
      const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sx = 0, sy = 0, n = 0;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
        const i = (y * W + x) * 4, r = px[i], g = px[i + 1], b = px[i + 2];
        if (r < 70 && r > 18 && r >= g && g >= b && r - b > 8 && Math.hypot(x - W / 2, y - H / 2) > 60) { sx += x; sy += y; n++; }
      }
      if (n < 50) return { darkPx: n };
      const cx = sx / n, cy = sy / n, ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(cx / W * 2 - 1, cy / H * 2 - 1), a.camera);
      const hits = ray.intersectObjects(a.scene.children, true).filter((h) => h.object.visible).slice(0, 3);
      const chain = (o) => { const s = []; for (let p = o; p && s.length < 6; p = p.parent) s.push(p.name || p.type); return s.join(' < '); };
      return { darkPx: n * 4, centroid: [Math.round(cx), Math.round(H - cy)], hits: hits.map((h) => ({ d: +h.distance.toFixed(2), obj: chain(h.object), goldToilet: !!h.object.userData.goldToilet,
        tri: h.face ? [h.face.a, h.face.b, h.face.c] : null })) };
    });

    // A. 2027 stretch ('2021' planting)
    await step('2027', () => setDate('2027-05-26'));
    await step('walkup-2021', async () => { const i = await camAt(2.6, 1.5, 18); await shot('01-walk-up-2021'); return { key: i.key, notice: i.notice, season: i.season }; });
    await step('front-close', async () => { await camAt(1.7, 1.3, 8, 0.85); await shot('03-front-close'); return true; });
    await step('back-close', async () => { await camAt(-1.6, 1.5, -15, 1.1); await shot('04-back-close'); return true; });
    for (const [k, t] of [[1, 0.4], [2, 1.35]]) {
      await step('notice-wave-' + k, async () => {
        await camAt(0.9, 1.55, 62, 1.45);   // from well off to the side, so the bend toward / away from the street shows
        const tip = await page.evaluate((t) => { const gt = window.sim.app.goldToilet; gt.t = t; window.sim.app.landmarks.update(0);
          let z = null; gt.obj.traverse((o) => { if (o.name === 'notice-front' && o.parent.userData.flutter && z === null && o.geometry.attributes.position.count > 20) { const p = o.geometry.attributes.position; z = +p.getZ(0).toFixed(4); } }); return z; }, t);
        await shot(`05-notice-wave-frame${k}`); return { t, topCornerZ: tip };
      });
    }
    await step('top-down-2021', async () => {
      await camAt(0.25, 2.3, 0);
      await page.evaluate(() => { const a = window.sim.app, gt = a.goldToilet; a.camera.lookAt(gt.e, gt.y + 0.5, -gt.n - 0.01); a.camera.updateMatrixWorld(); });
      await shot('06-top-down-2021'); return probeDark();
    });
    // B. 2028 stretch ('2022' planting)
    await step('2028', () => setDate('2028-05-03'));
    await step('walkup-2022', async () => { const i = await camAt(2.8, 1.5, 0); await shot('02-walk-up-2022'); return { key: i.key, planting: i.planting, notice: i.notice }; });
    await step('top-down-2022', async () => {
      await camAt(0.25, 2.3, 0);
      await page.evaluate(() => { const a = window.sim.app, gt = a.goldToilet; a.camera.lookAt(gt.e, gt.y + 0.5, -gt.n - 0.01); a.camera.updateMatrixWorld(); });
      await shot('07-top-down-2022'); return probeDark();
    });
    // B2. the 2027-W09 spot of the v2 shots (06-top-down-2021-planting had a big dark triangle there): same top-down
    // camera, raycast through the pixels the triangle covered (960 x 540, from the top-left)
    await step('w09', () => setDate('2027-03-03', true));
    await step('w09-top-down', async () => {
      await camAt(0.25, 2.3, 0);
      await page.evaluate(() => { const a = window.sim.app, gt = a.goldToilet; a.camera.lookAt(gt.e, gt.y + 0.5, -gt.n - 0.01); a.camera.updateMatrixWorld(); });
      await shot('12-old-W09-top-down');
      return page.evaluate(async () => {
        const THREE = await import('/vendor/three/three.module.js');
        const a = window.sim.app, ray = new THREE.Raycaster(), W = 960, H = 540, out = [];
        const chain = (o) => { const s = []; for (let p = o; p && s.length < 6; p = p.parent) s.push(p.name || p.type); return s.join(' < '); };
        for (const [x, y] of [[560, 330], [600, 300], [580, 400], [540, 360]]) {
          ray.setFromCamera(new THREE.Vector2(x / W * 2 - 1, 1 - y / H * 2), a.camera);
          const h = ray.intersectObjects(a.scene.children, true).filter((q) => q.object.visible && q.object.material && !q.object.material.transparent)[0];
          out.push({ px: [x, y], d: h ? +h.distance.toFixed(2) : null, obj: h ? chain(h.object) : null, at: h ? [h.point.x, h.point.y, -h.point.z].map((v) => +v.toFixed(1)) : null });
        }
        const gt = a.goldToilet; return { toilet: [+gt.e.toFixed(1), +gt.y.toFixed(1), +gt.n.toFixed(1)], hits: out };
      });
    });
    await step('w09-walkup', async () => { await camAt(2.6, 1.5, 18); await shot('13-old-W09-walk-up'); return true; });

    // C. the former 2028-W10 spot (inside a drawn wall before the fix), forced out of storage
    await step('w10', () => setDate('2028-03-08', true));
    await step('w10-walkup', async () => {
      const i = await camAt(2.8, 1.5, 0); await shot('08-former-W10-walk-up');
      const wall = await page.evaluate(async () => {
        const THREE = await import('/vendor/three/three.module.js');
        const a = window.sim.app, gt = a.goldToilet, f = gt.spot.face * Math.PI / 180, ray = new THREE.Raycaster();
        const res = {};
        // directions in (east, north): behind = away from the street, and along the front both ways
        for (const [name, dir] of [['behind', [-Math.sin(f), -Math.cos(f)]], ['alongL', [-Math.cos(f), Math.sin(f)]], ['alongR', [Math.cos(f), -Math.sin(f)]]]) {
          ray.set(new THREE.Vector3(gt.e, gt.y + 1.0, -gt.n), new THREE.Vector3(dir[0], 0, -dir[1]).normalize()); ray.far = 30;
          const h = ray.intersectObjects(a.bld?.group?.children || [], false)[0];
          res[name] = h ? +h.distance.toFixed(2) : null;
        }
        // is the toilet inside a drawn footprint? a ray straight down from 40 m up hits a roof first if so
        ray.set(new THREE.Vector3(gt.e, gt.y + 40, -gt.n), new THREE.Vector3(0, -1, 0)); ray.far = 45;
        res.roofAbove = !!ray.intersectObjects(a.bld?.group?.children || [], false)[0];
        return res;
      });
      await camAt(9, 3, 30); await shot('09-former-W10-wide');
      return { key: i.key, e: +i.e.toFixed(1), n: +i.n.toFixed(1), wallDist: wall };
    });
    // D. the window-taped notice, forced once at the same spot (a wall is ~1.6 m behind it)
    await step('window-notice', async () => {
      const r = await page.evaluate(async () => {
        const gt = window.sim.app.goldToilet;
        const old = []; gt.obj.traverse((o) => { if (o.name === 'notice') old.push(o); }); old.forEach((o) => o.parent.remove(o));
        gt.noticeMode = 'window-pending'; gt.wallTries = 0;
        for (let k = 0; k < 60 && gt.noticeMode === 'window-pending'; k++) { gt.placeWallNotice(); await new Promise((r) => setTimeout(r, 250)); }
        const s = gt.sheet; return { mode: gt.noticeMode, wallDist: gt.wallDist ?? null, at: s ? [s.position.x, s.position.y, s.position.z].map((v) => +v.toFixed(2)) : null };
      });
      if (r.mode === 'window') {
        await page.evaluate(() => { const a = window.sim.app, gt = a.goldToilet, s = gt.sheet, f = gt.spot.face * Math.PI / 180;
          a.camera.position.set(s.position.x + Math.sin(f + 0.3) * 0.85, s.position.y + 0.05, s.position.z - Math.cos(f + 0.3) * 0.85);
          a.camera.lookAt(s.position); a.camera.updateMatrixWorld(); });
        await shot('10-window-notice-close');
        await camAt(3.2, 1.6, 20, 1.0); await shot('11-window-notice-walk-up');
      }
      return r;
    });
    facts.errors = errors.slice(0, 10);
  } catch (e) { facts.run = String(e && e.stack || e); console.log('FAIL run', e); }
  finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'shots.json'), JSON.stringify(facts, null, 1));
    process.exit(facts.run ? 1 : 0);
  }
})();

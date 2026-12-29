// Runway approach clearing (build/aeroway_clear.py approach_filter): from a 3 degree final the runway must be visible
// over the trees. Works on the static demo and the live server.
//   NODE_PATH=<dir with playwright-core> node tests/browser/approach-final.js <site-url> [out-dir] [owner-login]
// For each runway end the plane sits on the extended centreline at 2, 1 and 0.5 NM from the threshold, on a 3 degree
// glide path with the FAA NASR threshold crossing height (16 ft). From a bare camera at the pilot's eye (no airframe:
// the cockpit panel and the chase plane both cover the runway) aimed at the 1,000 ft aiming point it renders four frames
// (everything / no airport layer / no trees / no trees and no airport): the painted runway's pixels are where the
// airport layer changes the frame, so visible share = runway pixels with trees / runway pixels without trees (three's
// Raycaster does not hit the instanced flora, so this is measured in pixels). Pass: >= 0.95 at every distance, and the
// runway is in the frame. Also printed, not checked: 1 and 0.5 NM on a low 2.5 degree path, below the 2.86 degree
// surface, where trees under the surface may still hide part of it (VIEWS_ONLY=1 skips the finals). Screenshots: the pilot's-eye view at each distance (with and without trees), an overhead and an oblique view of each
// cleared approach. Add ?date=2026-07-15 (leaf-on, the worst case) by passing the URL with the query string.
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('./lib');

const NM = 1852, TCH = 16 * 0.3048, GS = 3 * Math.PI / 180;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

async function shot(page, out, name) {
  const url = await page.evaluate(() => { window.sim.app.render?.(); return document.getElementById('view').toDataURL('image/png'); });
  const p = path.join(out, name + '.png');
  fs.writeFileSync(p, Buffer.from(url.split(',')[1], 'base64'));
  console.log('shot', p);
  return p;
}

async function settle(page, ms = 90000) {
  await page.evaluate((t) => window.sim.waitIdle(t), ms);
  await page.evaluate(() => window.sim.advance(0.3, 0.1));
  await page.evaluate((t) => window.sim.waitIdle(t), 30000);
  await page.evaluate(() => window.sim.advance(0.1, 0.1));
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3] || 'approach-shots';
  const owner = process.argv[4];
  fs.mkdirSync(out, { recursive: true });
  const sep = base.includes('?') ? '&' : '?';
  const browser = await launch();
  const { page, errors, failed } = await openPage(browser, base + sep + 'paused=1', { width: 1280, height: 720, owner });
  try {
    await page.evaluate(() => window.sim.settings({ detail: 'medium' }));
    await page.waitForFunction(() => !!window.sim.app.airport, null, { timeout: 60000 });
    const ver = await page.evaluate(() => window.sim.app.manifest.version);
    console.log('tiles', ver);
    await page.evaluate(() => { window.sim.runway('10'); window.sim.vehicle('plane'); window.sim.advance(0.2); });
    await settle(page);
    for (const end of process.env.VIEWS_ONLY ? [] : ['10', '28']) {
      for (const [nm, deg] of [[2, 3], [1, 3], [0.5, 3], [1, 2.5], [0.5, 2.5]]) {
        const GS = deg * Math.PI / 180, low = deg !== 3;
        const tag = `final-${end}-${String(nm).replace('.', '_')}nm` + (low ? '-2_5deg' : '');
        // fly the plane there first so the terrain and flora rings load around it
        await page.evaluate(([end, d, TCH, GS]) => {
          const app = window.sim.app, v = app.vehicle, rw = app.airport.runway.centreline;
          let [we, wn] = rw.west_end, [ee, en] = rw.east_end;
          if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
          const L = Math.hypot(ee - we, en - wn), ux = (ee - we) / L, uy = (en - wn) / L;
          const thr = app.terrain.height(we, wn, 200);
          v.e = we - ux * d; v.n = wn - uy * d; v.heading = Math.atan2(ux, uy);
          v.y = thr + TCH + d * Math.tan(GS); v.onGround = false; v.speed = 33; v.pitch = -GS; v.roll = 0; v.throttle = 0.2;
          app.camMode = 'chase';
          window.sim.advance(0.1, 0.1);
        }, [end, nm * NM, TCH, GS]);
        await settle(page);
        // pilot's eye without the airframe: a bare camera on the 3 degree path (eye = glide path point), looking at
        // the aiming point 1,000 ft past the threshold; the plane model is hidden for these renders
        const m = await page.evaluate(([end, d, TCH, GS]) => {
          const app = window.sim.app, v = app.vehicle, rw = app.airport.runway.centreline, cam = app.camera;
          let [we, wn] = rw.west_end, [ee, en] = rw.east_end;
          if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
          const L = Math.hypot(ee - we, en - wn), ux = (ee - we) / L, uy = (en - wn) / L;
          const thr = app.terrain.drawnHeight(we, wn) ?? app.terrain.height(we, wn, 200);
          const eye = [we - ux * d, thr + TCH + d * Math.tan(GS), wn - uy * d];
          const ae = we + ux * 304.8, an = wn + uy * 304.8, ay = app.terrain.drawnHeight(ae, an) ?? thr;
          const objVis = v.obj.visible; v.obj.visible = false;
          cam.position.set(eye[0], eye[1], -eye[2]); cam.up.set(0, 1, 0); cam.lookAt(ae, ay, -an); cam.updateMatrixWorld();
          app.sky && app.sky.position.copy(cam.position);
          const gl = app.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
          const read = () => { app.renderer.render(app.scene, cam); const b = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, b); return b; };
          const trees = [app.trees && app.trees.group, app.forest && app.forest.group].filter(Boolean);
          const was = trees.map((g) => g.visible);
          const full = read();
          const png = document.getElementById('view').toDataURL('image/png');
          app.airport.group.visible = false; const noA = read();
          trees.forEach((g) => { g.visible = false; }); const noTnoA = read();
          app.airport.group.visible = true; const noT = read();
          const pngNoTrees = document.getElementById('view').toDataURL('image/png');
          trees.forEach((g, i) => { g.visible = was[i]; });
          v.obj.visible = objVis;
          const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) n++; return n; };
          const withTrees = diff(full, noA), withoutTrees = diff(noT, noTnoA);
          return { r: { eyeAboveThr: +(eye[1] - thr).toFixed(1), toThr: Math.round(d), withTrees, withoutTrees,
            share: withoutTrees ? +(withTrees / withoutTrees).toFixed(3) : null }, png, pngNoTrees };
        }, [end, nm * NM, TCH, GS]);
        if (low) console.log(`INFO runway ${end}, ${nm} NM, ${deg} deg (below the 20:1 surface's 2.86 deg): ${JSON.stringify(m.r)}`);
        else check(`runway ${end}, ${nm} NM final (3 deg): runway in frame and >= 95 % of it visible over the trees`,
          m.r.withoutTrees > 40 && m.r.share >= 0.95, m.r);
        fs.writeFileSync(path.join(out, tag + '.png'), Buffer.from(m.png.split(',')[1], 'base64'));
        fs.writeFileSync(path.join(out, tag + '-notrees.png'), Buffer.from(m.pngNoTrees.split(',')[1], 'base64'));
        console.log('shot', path.join(out, tag + '.png'));
      }
    }
    // overhead + oblique of each cleared approach (the surface runs 1,524 m out from each threshold)
    for (const end of ['10', '28']) {
      const views = [['overhead', 450, 650, 1.35], ['oblique', 450, 650, 0.55], ['low', 250, 500, 0.3]];
      for (const [name, along, dist, pitch] of views) {
        await page.evaluate(([end, along, dist, pitch]) => {
          const rw = window.sim.app.airport.runway.centreline;
          let [we, wn] = rw.west_end, [ee, en] = rw.east_end;
          if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
          const L = Math.hypot(ee - we, en - wn), ux = (ee - we) / L, uy = (en - wn) / L;
          // overhead: runway at the top of the frame; oblique: looking across the approach; low: from behind, along it
          const yaw = pitch > 1 ? Math.atan2(ux, uy) : pitch > 0.5 ? Math.atan2(-uy, ux) : Math.atan2(ux, uy);
          const ce = we - ux * along, cn = wn - uy * along;
          window.sim.freeView({ e: ce, n: cn, dist, yaw, pitch }); window.sim.advance(0.3);
        }, [end, along, dist, pitch]);
        await settle(page);
        await shot(page, out, `${name}-approach-${end}`);
      }
    }
    check('no failed requests', failed.length === 0, failed.slice(0, 10));
    check('no console or page errors', errors.length === 0, errors.slice(0, 10));
  } catch (e) {
    check('run completed', false, String(e && e.stack || e));
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
    const bad = results.filter((r) => !r.ok).length;
    console.log(`${results.length - bad}/${results.length} passed`);
    process.exit(bad ? 1 : 0);
  }
})();

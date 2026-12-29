// Render a demo video: deterministic frame stepping in headless Chromium, frames piped to ffmpeg.
//   NODE_PATH=<playwright-core dir> node tools/render_video.js <base-url> <out.mp4> [--tour demo] [--fps 30]
//        [--w 1280 --h 720] [--gpu] [--max-wait 8000] [--seconds N]
// For every frame: sim.advance(1/fps) (scripted tour, fixed clock), then wait until tiles near the camera have
// loaded (bounded by --max-wait ms), then read the canvas (preserveDrawingBuffer) and write it to ffmpeg's stdin.
// A small HUD (title, place, speed, credits line) is drawn into the canvas copy so the video explains itself.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { launch, openPage } = require('../tests/browser/lib');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}

(async () => {
  const base = process.argv[2];
  const out = process.argv[3];
  const tour = arg('tour', 'demo');
  const fps = +arg('fps', 30);
  const W = +arg('w', 1280), H = +arg('h', 720);
  const maxWait = +arg('max-wait', 8000);
  const gpu = !!arg('gpu', false);
  const limit = arg('seconds', null);
  const browser = await launch({ gpu });
  const { page, errors } = await openPage(browser, base + '?paused=1', { width: W, height: H, owner: process.env.OWNER });
  const renderer = await page.evaluate(() => {
    const gl = window.sim.app.renderer.getContext();
    const d = gl.getExtension('WEBGL_debug_renderer_info');
    return (d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'unknown';
  });
  console.log('renderer:', renderer);
  await page.evaluate((detail) => {
    window.sim.settings({ detail, minimap: false, fog: true, tod: 15.5 });
    for (const id of ['hud', 'landing']) document.getElementById(id).style.setProperty('display', 'none', 'important');
  }, arg('detail', 'high'));
  const total = await page.evaluate((t) => { window.sim.tour(t); return window.sim.app.tours[t].reduce((a, s) => a + s.dur, 0); }, tour);
  const seconds = limit ? Math.min(total, +limit) : total;
  const frames = Math.round(seconds * fps);
  console.log(`tour ${tour}: ${seconds} s, ${frames} frames at ${W}x${H}`);
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-r', String(arg('out-fps', fps)), '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  let waits = 0, maxPend = 0;
  // warm-up: load the first view fully
  await page.evaluate(() => window.sim.advance(1 / 30, 1 / 30));
  await page.evaluate((ms) => window.sim.waitIdle(ms), 60000);
  for (let f = 0; f < frames; f++) {
    const segStart = await page.evaluate((dt) => { const before = window.sim.app.tourState?.i; window.sim.advance(dt, dt); return before !== window.sim.app.tourState?.i; }, 1 / fps);
    const pend = await page.evaluate((ms) => window.sim.waitIdle(ms), segStart ? 45000 : (f % fps === 0 ? maxWait * 2 : maxWait));
    maxPend = Math.max(maxPend, pend); if (pend) waits++;
    const jpg = await page.evaluate(() => {
      const app = window.sim.app;
      const c = document.getElementById('view');
      const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
      const g = o.getContext('2d');
      g.drawImage(c, 0, 0);
      const s = c.width / 1280;
      const seg = app.tourState ? app.tourState.segs[app.tourState.i] : null;
      const v = app.vehicle;
      g.font = `600 ${Math.round(22 * s)}px system-ui, sans-serif`;
      const title = seg ? seg.title : '';
      const pad = 12 * s;
      if (title) {
        const w = g.measureText(title).width + pad * 2;
        g.fillStyle = 'rgba(10,14,20,0.62)'; g.fillRect(pad, pad, w, 38 * s);
        g.fillStyle = '#fff'; g.fillText(title, pad * 2, pad + 26 * s);
      }
      const hud = window.sim.hud();
      // the airplane's six-pack of instruments along the bottom (drawn by the app on its own canvas)
      const sp = document.getElementById('sixpack');
      if (v && v.kind === 'plane' && sp.width) {
        const w = 720 * s, h = w / 6;
        g.drawImage(sp, (c.width - w) / 2, c.height - h - 36 * s, w, h);
      }
      g.font = `500 ${Math.round(17 * s)}px system-ui, sans-serif`;
      const line2 = `${hud.place}  ·  ${hud.elev}  ·  ${v ? Math.round(Math.abs(v.speed) * 2.23694) + ' mph' : ''}${v && v.timelapse > 1.2 ? '  ·  time-lapse ' + v.timelapse.toFixed(1) + '×' : ''}`;
      const w2 = g.measureText(line2).width + pad * 2;
      g.fillStyle = 'rgba(10,14,20,0.55)'; g.fillRect(pad, pad + 44 * s, w2, 30 * s);
      g.fillStyle = '#dfe8ef'; g.fillText(line2, pad * 2, pad + 65 * s);
      g.font = `500 ${Math.round(13 * s)}px system-ui, sans-serif`;
      const cred = 'Public data: USGS 3DEP, VGIN VBMP imagery & buildings, Warren County GIS, USGS NHD, FHWA NBI, Chesapeake Conservancy land cover, © OpenStreetMap contributors';
      const w3 = g.measureText(cred).width + pad * 2;
      g.fillStyle = 'rgba(10,14,20,0.5)'; g.fillRect(c.width - w3 - pad, c.height - 30 * s, w3, 24 * s);
      g.fillStyle = '#cfd8df'; g.fillText(cred, c.width - w3, c.height - 13 * s);
      return o.toDataURL('image/jpeg', 0.92).split(',')[1];
    });
    const buf = Buffer.from(jpg, 'base64');
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (f % 30 === 0) {
      const el = (Date.now() - t0) / 1000;
      console.log(`frame ${f}/${frames} ${el.toFixed(0)} s elapsed, eta ${((el / (f + 1)) * (frames - f - 1) / 60).toFixed(1)} min, pending-after-wait frames ${waits}`);
    }
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  const meta = { file: path.basename(out), tour, seconds, fps, width: W, height: H, renderer, gpu: !/SwiftShader/i.test(renderer),
    frames_with_tiles_still_loading: waits, page_errors: errors.length, page_error_samples: errors.slice(0, 5), rendered_utc: new Date().toISOString(), render_minutes: +((Date.now() - t0) / 60000).toFixed(1) };
  fs.writeFileSync(out.replace(/\.mp4$/, '.json'), JSON.stringify(meta, null, 1));
  console.log(JSON.stringify(meta));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });

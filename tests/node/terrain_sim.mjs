// Terrain LOD churn simulation in Node (no browser, no GPU): drives web/js/terrain.js with a scripted camera against
// a running county-sim server and counts level changes, flips and texture churn. Lock-free and fast, so it can run
// before/after on any build.  node tests/node/terrain_sim.mjs <base-url> <web-dir> [out.json]
// env OWNER (identity header), FPS (30), REAL (1 = sleep 1/FPS per frame so fetches race the camera)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const [base, webDir, out] = process.argv.slice(2);
const OWNER = process.env.OWNER || '';
const FPS = +(process.env.FPS || 30);
const REAL = process.env.REAL !== '0';

// load terrain.js / geo.js with 'three' mapped to the vendored build
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'tsim-'));
const threeUrl = pathToFileURL(path.resolve(webDir, 'vendor/three/three.module.js')).href;
for (const f of ['terrain.js', 'geo.js']) {
  const src = fs.readFileSync(path.join(webDir, 'js', f), 'utf8').replace(/from 'three'/g, `from '${threeUrl}'`);
  fs.writeFileSync(path.join(tmp, f), src);
}
globalThis.window = globalThis;
globalThis.performance ??= { now: () => Date.now() };
const realFetch = globalThis.fetch;
let simNow = 0;
globalThis.performance.now = () => simNow;          // terrain timing (dwell, morph, keep-new) follows the sim clock
globalThis.fetch = (u, o = {}) => realFetch(new URL(u, base), { ...o, headers: { ...(o.headers || {}), 'Tailscale-User-Login': OWNER } });
globalThis.createImageBitmap = async () => ({ width: 512, height: 512, close() {} });
const THREE = await import(threeUrl);
const { Terrain } = await import(pathToFileURL(path.join(tmp, 'terrain.js')).href);
const man = await (await fetch('data/manifest.json')).json();
const route = await (await fetch('data/routes/tour-car-downtown.json')).json();

function routeAt(s) {
  const P = route.points;
  let acc = 0;
  for (let i = 1; i < P.length; i++) {
    const L = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    if (acc + L >= s) { const f = (s - acc) / L; return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * f, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * f, P[i - 1][2], (P[i][0] - P[i - 1][0]) / L, (P[i][1] - P[i - 1][1]) / L]; }
    acc += L;
  }
  const p = P[P.length - 1]; return [p[0], p[1], p[2], 1, 0];
}

async function scene(name, frames, camAt) {
  const scene3 = new THREE.Scene();
  const T = new Terrain(scene3, man, { base: '' });
  T.detail = 0.9;
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 200000);
  const rows = [];
  // warm-up: load the first view (as the renderer's warm-up does): nothing pending and no split waiting, 15 frames
  let quiet = 0;
  for (let k = 0; k < 600; k++) { simNow += 1000 / FPS; camAt(0, cam, T); T.update(cam); await new Promise((r) => setTimeout(r, 5)); if (k > 60 && T.pending() === 0 && !(T.stats.deferred > 0)) { if (++quiet >= 15) break; } else quiet = 0; }
  const s0 = { ...T.stats };
  const perTile = new Map();
  let prev = new Set(T.drawSet);
  let coarser = 0, prevUnder = 0;
  for (let f = 0; f < frames; f++) {
    simNow += 1000 / FPS;
    const probe = camAt(f / FPS, cam, T);
    T.update(cam);
    for (const k of T.drawSet) if (!prev.has(k)) perTile.set(k, (perTile.get(k) || 0) + 1);
    prev = new Set(T.drawSet);
    if (probe) {
      let z0 = 0;
      for (let z = T.maxZ; z >= T.minZ; z--) { const [x, y] = T.tileAt(probe[0], probe[1], z); if (T.drawSet.has(`${z}/${x}/${y}`)) { z0 = z; break; } }
      if (prevUnder && z0 && z0 < prevUnder) coarser++;
      prevUnder = z0;
    }
    rows.push(T.drawSet.size);
    await new Promise((r) => setTimeout(r, REAL ? 1000 / FPS : 0));
  }
  const s1 = T.stats, mins = frames / FPS / 60;
  const d = (k) => (s1[k] || 0) - (s0[k] || 0);
  const drawnAvg = rows.reduce((a, b) => a + b, 0) / rows.length;
  const multi = [...perTile.values()].filter((n) => n > 1).length;
  return { scene: name, seconds: +(frames / FPS).toFixed(1), drawnAvg: Math.round(drawnAvg), levelChanges: d('enters'),
    levelChangesPerTilePerMin: +(d('enters') / drawnAvg / mins).toFixed(3), flipsWithin10s: d('flips10s'), tilesEnteringMoreThanOnce: multi,
    merges: d('merges'), coarserUnderVehicle: coarser, texFreed: d('texFreed'), reloadsWithin30s: d('reloads30s'),
    texLoads: d('texLoads'), heightLoads: d('hLoads'), textures: [...T.tiles.values()].filter((t) => t.tex).length };
}

const res = [];
// demo car route: chase camera 11 m behind, 4.5 m up, with a 0.15 m / 2 Hz bob (camera shake)
res.push(await scene('drive (demo car route, chase cam)', 60 * FPS, (t, cam, T) => {
  const s = 4 + Math.min(13.4 * t, 13.4 * t);
  const [e, n, h, tx, ty] = routeAt(4 + 13.4 * t);
  const gy = T.height(e, n, h);
  cam.position.set(e - tx * 11, gy + 4.5 + Math.sin(t * 12.6) * 0.15, -(n - ty * 11));
  cam.lookAt(e + tx * 6, gy + 1.2, -(n + ty * 6));
  cam.updateMatrixWorld();
  T.probe = [e, n];
  void s;
  return [e, n];
}));
// hover over downtown: slow orbit at 700 m
const P = man.places.find((p) => p.id === 'downtown');
res.push(await scene('hover (slow orbit over downtown)', 30 * FPS, (t, cam, T) => {
  const a = 0.6 + t * 0.12;
  const gy = T.height(P.e, P.n, 160);
  cam.position.set(P.e - Math.sin(a) * 600, gy + 370, -(P.n - Math.cos(a) * 600));
  cam.lookAt(P.e, gy, -P.n); cam.updateMatrixWorld(); T.probe = null; return null;
}));
res.push(await scene('still camera over downtown', 30 * FPS, (t, cam, T) => {
  const gy = T.height(P.e, P.n, 160);
  cam.position.set(P.e - 400, gy + 250, -(P.n - 400));
  cam.lookAt(P.e, gy, -P.n); cam.updateMatrixWorld(); T.probe = null; return null;
}));
console.log(JSON.stringify(res, null, 1));
if (out) fs.writeFileSync(out, JSON.stringify(res, null, 1));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);

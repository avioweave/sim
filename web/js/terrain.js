// Terrain PTiles: quadtree LOD around the camera. Each tile = 65 x 65 int16 height grid (decimetres) + a 512 px aerial
// texture. A tile splits into its 4 children when the camera is close relative to the tile size AND all 4 children
// are ready, so there are never holes. Past the deepest data level the client makes "virtual" children by
// interpolating the parent grid (textures still come from deeper aerial imagery). Tiles not used for a while are
// evicted (bounded cache), and fetches are queued with a concurrency cap, nearest first.
import * as THREE from 'three';
import { tileBox, key, makeCoverage } from './geo.js';
import { groundColor } from './sitemode.js';

const G = 65;

export class Terrain {
  constructor(scene, manifest, opts = {}) {
    this.scene = scene;
    this.base = opts.base || '';
    this.layer = manifest.layers.terrain;
    this.cov = makeCoverage(this.layer.coverage);
    this.dataMaxZ = Math.max(...this.cov.zooms);
    this.maxZ = opts.maxZ || 17;            // deepest drawn level (virtual past data)
    this.maxVirtualDepth = 2;               // at most 2 interpolated levels below real data
    this.minZ = this.cov.zooms[0];
    this.texUrl = manifest.layers.tex?.url || null;
    this.noTex = !this.texUrl;              // static demo: no aerial textures, ground shaded from height + slope
    this.url = this.layer.url;
    this.tiles = new Map();                 // key -> tile
    this.queue = [];
    this.active = 0;
    this.maxActive = opts.maxActive || 6;
    this.maxTiles = opts.maxTiles || 640;   // resident cap (heights are 17 KB each; must exceed the visited tree or tiles churn)
    this.maxTex = opts.maxTex || 360;       // GPU texture budget (far tiles decode at 256 px, 0.35 MB; near 512 px, 1.4 MB)
    this.keepNewMs = 10000;                 // a texture loaded in the last 10 s is never freed (prefetch survives)
    this.detail = 1.0;                      // split factor; higher = more detail
    this.exag = 1.0;
    this.href = 150;                        // exaggeration pivot height
    this.frame = 0;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.stats = { requested: 0, loaded: 0, failed: 0, evicted: 0, drawn: 0, texRequested: 0 };
    this.roots = this.cov.tilesAt(this.minZ).map(([x, y]) => [this.minZ, x, y]);
    this.fallbackColor = new THREE.Color(0x4a5a40);
    this.wire = false;
    this.enterCount = new Map();
    this.lastEnter = new Map();
    this.dwellMs = 2000;                    // a tile keeps its level at least this long (unless the camera moved)
    this.morphMs = 500;                     // geomorph duration for split / merge
  }

  hasData(z, x, y) {
    return this.cov.has(z, x, y);
  }

  tile(z, x, y, create = true) {
    const k = key(z, x, y);
    let t = this.tiles.get(k);
    if (!t && create) {
      const box = tileBox(z, x, y);
      t = { z, x, y, k, box, state: 'new', h: null, texState: this.noTex ? 'ready' : 'new', tex: null, mesh: null, used: 0,
            hmin: 100, hmax: 1300, virtual: !this.hasData(z, x, y) };
      this.tiles.set(k, t);
    }
    return t;
  }

  // ------------------------------------------------------------------ loading
  request(t, prio, withTex = false) {
    if (t.state === 'new') {
      t.state = 'queued';
      this.queue.push({ t, kind: 'h', prio });
    }
    if (!withTex) return;
    t.texWanted = this.frame;
    if (t.texState === 'failed' && (t.texTries || 0) < 3 && this.frame > (t.texRetryAt || 0)) t.texState = 'new';
    if (t.texState === 'new') {
      t.texState = 'queued';
      this.queue.push({ t, kind: 'tex', prio: prio + 0.5 });
    }
  }

  pump() {
    if (!this.queue.length) return;
    // drop requests for tiles that were not wanted this frame (the camera moved on); they can be asked again later
    const keep = [];
    for (const j of this.queue) {
      if (j.t.used >= this.frame - 1 && this.tiles.has(j.t.k)) keep.push(j);
      else if (j.kind === 'h') { if (j.t.state === 'queued') j.t.state = 'new'; }
      else if (j.t.texState === 'queued') j.t.texState = 'new';
    }
    this.queue = keep;
    this.queue.sort((a, b) => a.prio - b.prio);
    while (this.active < this.maxActive && this.queue.length) {
      const job = this.queue.shift();
      if (!this.tiles.has(job.t.k)) continue;   // evicted while queued
      if (job.kind === 'h') this.loadHeights(job.t);
      else this.loadTex(job.t);
    }
  }

  async loadHeights(t) {
    if (t.virtual) {
      // interpolate from the parent's grid (parent is ready, it is the reason we are here)
      const p = this.tile(t.z - 1, t.x >> 1, t.y >> 1, false);
      if (!p || !p.h) { t.state = 'new'; return; }
      t.h = upsampleQuadrant(p.h, t.x & 1, t.y & 1);
      t.vdepth = (p.vdepth || 0) + 1;
      t.dataTile = p.dataTile || p;
      finishHeights(t);
      t.state = 'ready';
      return;
    }
    this.active++;
    this.stats.requested++;
    t.state = 'loading';
    try {
      const r = await fetch(this.base + this.url.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y));
      if (!r.ok) throw new Error(r.status);
      const buf = await r.arrayBuffer();
      const i16 = new Int16Array(buf);
      const h = new Float32Array(G * G);
      for (let i = 0; i < h.length; i++) h[i] = i16[i] / 10;
      t.h = h;
      t.dataTile = t;
      finishHeights(t);
      t.state = 'ready';
      this.stats.loaded++;
      this.logLoad('h', t.k);
    } catch (e) {
      t.state = 'failed';
      this.stats.failed++;
    } finally {
      this.active--;
    }
  }

  async loadTex(t) {
    this.active++;
    this.stats.texRequested++;
    t.texState = 'loading';
    try {
      const url = this.base + this.texUrl.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
      const r = await fetch(url);
      if (!r.ok) throw new Error(r.status);
      if (r.headers.get('X-Placeholder') === 'retry') throw new Error('imagery not available yet');
      const blob = await r.blob();
      // tiles farther than ~1.5 tile sizes cover few screen pixels: decode them at 256 px (a quarter of the GPU memory)
      const small = (t.prio || 0) > 1.5;
      const bmp = await createImageBitmap(blob, small ? { imageOrientation: 'flipY', resizeWidth: 256, resizeHeight: 256, resizeQuality: 'medium' } : { imageOrientation: 'flipY' });
      t.texSmall = small;
      const tex = new THREE.Texture(bmp);
      tex.flipY = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.needsUpdate = true;
      if (!this.tiles.has(t.k)) { tex.dispose(); bmp.close?.(); return; }
      const upgrade = !!t.oldTex;   // 256 px -> 512 px as the tile came closer: not a reload
      if (t.oldTex) { t.oldTex.dispose(); t.oldTex = null; if (t.mesh) { t.mesh.geometry.dispose(); t.mesh.material.dispose(); t.mesh = null; } }
      t.tex = tex;
      t.texState = 'ready';
      t.hadTex = true;
      t.texUsed = this.frame;   // a fresh texture counts as used (it is about to be drawn or to complete a split)
      t.texLoadedAt = performance.now();
      this.logLoad(upgrade ? 'texUp' : 'tex', t.k);
    } catch (e) {
      t.texState = 'failed';   // retried a few times; meanwhile an ancestor's texture is used
      t.texTries = (t.texTries || 0) + 1;
      t.texRetryAt = this.frame + 240;
    } finally {
      this.active--;
    }
  }

  // a tile can be drawn once its heights are in; its texture streams in later (an ancestor's texture is used meanwhile)
  ready(t) {
    return t && t.state === 'ready';
  }

  // children replace their parent only once their own texture is in (or has finally failed), so detail never drops
  // (hadTex: a tile whose texture was later freed over budget still counts, so a split never undoes itself because
  // of the texture budget; if it is drawn again it reloads its texture and borrows an ancestor's meanwhile)
  splitReady(t) {
    return t.state === 'ready' && (t.texState === 'ready' || t.hadTex || (t.texState === 'failed' && (t.texTries || 0) >= 3));
  }

  texSource(t) {
    if (t.tex) return t;
    let z = t.z, x = t.x, y = t.y;
    while (z > this.minZ) {
      z--; x >>= 1; y >>= 1;
      const a = this.tiles.get(z + '/' + x + '/' + y);
      if (a && a.tex) return a;
    }
    return null;
  }

  // ------------------------------------------------------------------ meshes
  buildMesh(t, src) {
    const [e0, n0, e1, n1] = t.box;
    // texture coordinates inside the source tile (itself, or an ancestor while our own texture loads)
    let su = 1, ou = 0, ov = 0;
    if (src && src !== t) {
      const d = t.z - src.z;
      su = 1 / (1 << d);
      ou = (t.x - (src.x << d)) * su;
      ov = (t.y - (src.y << d)) * su;   // from the north edge
    }
    const size = e1 - e0;
    const skirt = Math.max(4, size * 0.03);
    const N = G + 2; // with skirt ring
    const pos = new Float32Array(N * N * 3);
    const uv = new Float32Array(N * N * 2);
    const nor = new Float32Array(N * N * 3);
    const col = this.noTex && !src ? new Float32Array(N * N * 3) : null;
    const h = t.h;
    const ex = this.exag;
    const href = this.href;
    const dx = (e1 - e0) / (G - 1);
    const dn = (n1 - n0) / (G - 1);
    const H = (i, j) => href + (h[Math.min(G - 1, Math.max(0, j)) * G + Math.min(G - 1, Math.max(0, i))] - href) * ex;
    for (let jj = 0; jj < N; jj++) {
      for (let ii = 0; ii < N; ii++) {
        const i = Math.min(G - 1, Math.max(0, ii - 1));
        const j = Math.min(G - 1, Math.max(0, jj - 1));
        const edge = ii === 0 || jj === 0 || ii === N - 1 || jj === N - 1;
        const o = (jj * N + ii) * 3;
        pos[o] = e0 + i * dx;
        pos[o + 1] = H(i, j) - (edge ? skirt : 0);
        pos[o + 2] = -(n1 - j * dn);
        const gx = (H(i + 1, j) - H(i - 1, j)) / (2 * dx);
        const gz = (H(i, j + 1) - H(i, j - 1)) / (2 * dn); // j grows south
        // normal of y = f(x, z_world) where z_world = -(n1 - j dn) -> dz_world/dj = +dn
        let nx = -gx, ny = 1, nz = -gz;
        const L = Math.hypot(nx, ny, nz);
        nor[o] = nx / L; nor[o + 1] = ny / L; nor[o + 2] = nz / L;
        if (col) { const c = groundColor(h[j * G + i], Math.hypot(gx, gz) / ex, pos[o], n1 - j * dn); col[o] = c[0]; col[o + 1] = c[1]; col[o + 2] = c[2]; }
        const u = (jj * N + ii) * 2;
        uv[u] = ou + (i / (G - 1)) * su;
        uv[u + 1] = 1 - (ov + (j / (G - 1)) * su);
      }
    }
    const idx = new Uint32Array((N - 1) * (N - 1) * 6);
    let p = 0;
    for (let j = 0; j < N - 1; j++) {
      for (let i = 0; i < N - 1; i++) {
        const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
        idx[p++] = a; idx[p++] = c; idx[p++] = b;
        idx[p++] = b; idx[p++] = c; idx[p++] = d;
      }
    }
    if (t.morph) {
      let f = Math.min(1, ((this.now || performance.now()) - t.morph.t0) / this.morphMs);
      writeHeights(pos, t, t.morph.from, f * f * (3 - 2 * f), ex, href);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    // material ground (material.js): class tiles shaded in the shader, the height/slope colours as fallback
    // realism audit (2027-01-01): Lambert -> Standard on every fallback path (this.ground.material() above is
    // already Standard); receiveShadow so vehicles/trees/buildings actually darken the ground under them.
    const mat = src ? new THREE.MeshStandardMaterial({ map: src.tex, roughness: 0.95 })
      : col && this.ground ? this.ground.material()
      : col ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }) : new THREE.MeshStandardMaterial({ color: this.fallbackColor, roughness: 0.95 });
    mat.wireframe = this.wire;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain:' + t.k;
    mesh.matrixAutoUpdate = false;
    mesh.userData.tile = t.k;
    t.mesh = mesh;
    t.meshExag = this.exag;
    t.meshSrc = src ? src.k : null;
  }

  disposeTile(t) {
    if (t.mesh) {
      this.group.remove(t.mesh);
      t.mesh.geometry.dispose();
      t.mesh.material.dispose();
      t.mesh = null;
    }
    if (t.tex) { t.tex.image?.close?.(); t.tex.dispose(); t.tex = null; }
    this.tiles.delete(t.k);
    this.stats.evicted++;
  }

  // ------------------------------------------------------------------ selection
  // instrumentation: a tile whose heights or texture load again within 30 s of the previous load is a "reload"
  // (the load -> evict -> reload churn this file used to have)
  logLoad(kind, k) {
    this.loadLog ||= new Map();
    const key = kind + ':' + k, now = performance.now();
    const prev = this.loadLog.get(key);
    if (kind !== 'texUp' && prev !== undefined && now - prev < 30000) {
      this.stats.reloads30s = (this.stats.reloads30s || 0) + 1;
      (this.reloadKeys ||= new Set()).add(key);
    }
    this.loadLog.set(key, now);
    const sk = kind + 'Loads';
    this.stats[sk] = (this.stats[sk] || 0) + 1;
  }

  startMorph(t, from, now) {
    t.morph = { from, t0: now };
    if (t.mesh) this.applyMorph(t, now);
  }

  // heights the children showed, sampled at this tile's grid points (for a merge); null unless all 4 are resident
  fromChildren(t, prevSet) {
    const kids = [];
    for (let q = 0; q < 4; q++) {
      const k = `${t.z + 1}/${2 * t.x + (q & 1)}/${2 * t.y + (q >> 1)}`;
      const c = this.tiles.get(k);
      if (!c || !c.h || !prevSet.has(k)) return null;
      kids.push(c);
    }
    const out = new Float32Array(G * G), half = (G - 1) / 2;
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const qx = i < half ? 0 : 1, qy = j < half ? 0 : 1;
      const c = kids[qy * 2 + qx];
      out[j * G + i] = c.h[(2 * j - qy * (G - 1)) * G + (2 * i - qx * (G - 1))];
    }
    return out;
  }

  // blend the mesh heights from morph.from to the tile's own (smoothstep over morphMs); skirts follow
  applyMorph(t, now) {
    const m = t.morph;
    if (!t.mesh) return;
    let f = Math.min(1, (now - m.t0) / this.morphMs);
    f = f * f * (3 - 2 * f);
    writeHeights(t.mesh.geometry.attributes.position.array, t, m.from, f, this.exag, this.href);
    t.mesh.geometry.attributes.position.needsUpdate = true;
    if (f >= 1) { t.morph = null; t.mesh.geometry.computeBoundingSphere(); }
    this.stats.morphing = (this.stats.morphing || 0) + 1;
  }

  // horizontal distance from the probe point (the vehicle, set by the app) to a tile (instrumentation only)
  nearProbe(t) {
    const p = this.probe;
    if (!p) return Infinity;
    const [e0, n0, e1, n1] = t.box;
    return Math.hypot(Math.max(e0 - p[0], 0, p[0] - e1), Math.max(n0 - p[1], 0, p[1] - n1));
  }

  // ahead: optional [e, n, h] point where the vehicle will be in a few seconds; tiles near it split as if the camera
  // were there, so fine tiles (heights + sharp textures) are resident before the vehicle and camera get close
  update(camera, ahead = null) {
    this.frame++;
    const cam = camera.position;
    const now = performance.now();
    this.now = now;
    // LOD is decided from a smoothed camera position (time constant 0.35 s), so camera bob or shake cannot toggle a
    // tile between levels; a jump of more than 250 m (teleport, new vehicle) snaps
    const dtR = this.lastNow ? Math.min(0.5, (now - this.lastNow) / 1000) : 1;
    this.lastNow = now;
    if (!this.camS || Math.hypot(cam.x - this.camS[0], cam.y - this.camS[1], cam.z - this.camS[2]) > 250) this.camS = [cam.x, cam.y, cam.z];
    else { const k = 1 - Math.exp(-dtR / 0.35); this.camS[0] += (cam.x - this.camS[0]) * k; this.camS[1] += (cam.y - this.camS[1]) * k; this.camS[2] += (cam.z - this.camS[2]) * k; }
    const camE = this.camS[0], camN = -this.camS[2], camH = this.camS[1];
    const distTo = (e0, n0, e1, n1, hmin, hmax, pe, pn, ph) => {
      const dE = Math.max(e0 - pe, 0, pe - e1), dN = Math.max(n0 - pn, 0, pn - n1);
      const hmid = Math.max(hmin * this.exag, Math.min(ph, hmax * this.exag));
      return Math.hypot(dE, dN, ph - hmid);
    };
    const draw = [];
    let deferred = 0;
    const want = (t, prio) => { t.used = this.frame; this.request(t, prio); };
    const visit = (z, x, y) => {
      const t = this.tile(z, x, y);
      t.used = this.frame;
      const [e0, n0, e1, n1] = t.box;
      const size = e1 - e0;
      let dist = distTo(e0, n0, e1, n1, t.hmin, t.hmax, camE, camN, camH);
      if (ahead) dist = Math.min(dist, distTo(e0, n0, e1, n1, t.hmin, t.hmax, ahead[0], ahead[1], ahead[2]) * 1.1);
      // request priority: distance in tile sizes (near detail and the coarse overview both come first)
      if (!this.ready(t)) { want(t, dist / size); return false; }
      t.prio = dist / size;
      // hysteresis: split at 1.6 tile sizes, merge back only beyond 2.0 (no flip-flop at the threshold)
      let split = z < this.maxZ && dist < size * this.detail * (t.isSplit ? 2.0 : 1.6);
      // minimum dwell: a tile keeps its level for 2 s unless the camera moved half a tile size since the last change
      if (t.isSplit !== undefined && split !== !!t.isSplit && t.levelT !== undefined) {
        const moved = Math.hypot(camE - t.levelPos[0], camN - t.levelPos[1]);
        if (now - t.levelT < this.dwellMs && moved < size * 0.5) split = !!t.isSplit;
      }
      // never merge back until this tile's own texture is resident (no blurry ancestor stand-in): keep the children
      // drawn meanwhile and fetch it; in the hysteresis band fetch it early so the merge is ready when needed
      const ownTex = t.texState === 'ready' || (t.texState === 'failed' && (t.texTries || 0) >= 3);
      if (t.isSplit && !ownTex && (!split || dist > size * this.detail * 1.6)) this.request(t, dist / size, true);
      if (t.isSplit && !split && !ownTex) split = true;
      if (split) {
        const kids = [];
        let all = true, blocked = false;
        for (const [cz, cx, cy] of [[z + 1, 2 * x, 2 * y], [z + 1, 2 * x + 1, 2 * y], [z + 1, 2 * x, 2 * y + 1], [z + 1, 2 * x + 1, 2 * y + 1]]) {
          const virtual = cz > this.dataMaxZ || !this.hasData(cz, cx, cy);
          if (virtual && (cz > this.maxZ || (t.vdepth || 0) + 1 > this.maxVirtualDepth)) { all = false; blocked = true; break; }
          const c = this.tile(cz, cx, cy);
          c.used = this.frame;
          if (!this.splitReady(c)) { all = false; this.request(c, (2 * dist) / size, true); }
          kids.push([cz, cx, cy]);
        }
        if (!all && !blocked) deferred++;
        if (all && kids.length === 4) {
          for (const [cz, cx, cy] of kids) visit(cz, cx, cy);
          if (!t.isSplit) { t.levelT = now; t.levelPos = [camE, camN]; }
          t.isSplit = true;
          return true;
        }
      }
      if (t.isSplit) { t.levelT = now; t.levelPos = [camE, camN]; }
      t.isSplit = false;
      draw.push(t);
      return true;
    };
    for (const [z, x, y] of this.roots) visit(z, x, y);
    // attach / detach meshes
    const drawSet = new Set(draw.map((t) => t.k));
    // instrumentation: tiles entering the draw set; a "merge" is a tile drawn now whose child was drawn last frame
    const prevSet = this.drawSet || new Set();
    for (const t of draw) {
      if (prevSet.has(t.k)) continue;
      this.stats.enters = (this.stats.enters || 0) + 1;
      const last = this.lastEnter.get(t.k);
      if (last !== undefined && now - last < 10000) this.stats.flips10s = (this.stats.flips10s || 0) + 1;
      this.lastEnter.set(t.k, now);
      // geomorph: start from the heights that were on screen here (the parent's, or the children's) and blend to
      // this tile's own over morphMs, so a level change never pops
      const par = prevSet.has(`${t.z - 1}/${t.x >> 1}/${t.y >> 1}`) ? this.tiles.get(`${t.z - 1}/${t.x >> 1}/${t.y >> 1}`) : null;
      if (par && par.h) this.startMorph(t, upsampleQuadrant(par.h, t.x & 1, t.y & 1), now);
      else {
        const from = this.fromChildren(t, prevSet);
        if (from) this.startMorph(t, from, now);
      }
      const n = (this.enterCount.get(t.k) || 0) + 1;
      this.enterCount.set(t.k, n);
      if (n > 1) this.stats.reenters = (this.stats.reenters || 0) + 1;
      const kidK = [`${t.z + 1}/${2 * t.x}/${2 * t.y}`, `${t.z + 1}/${2 * t.x + 1}/${2 * t.y}`, `${t.z + 1}/${2 * t.x}/${2 * t.y + 1}`, `${t.z + 1}/${2 * t.x + 1}/${2 * t.y + 1}`];
      if (kidK.some((k) => prevSet.has(k))) {
        this.stats.merges = (this.stats.merges || 0) + 1;
        if (this.nearProbe(t) < 300) this.stats.mergesNear = (this.stats.mergesNear || 0) + 1;
      }
      if (prevSet.has(`${t.z - 1}/${t.x >> 1}/${t.y >> 1}`) && this.nearProbe(t) < 300) this.stats.splitsNear = (this.stats.splitsNear || 0) + 1;
    }
    this.drawSet = drawSet;
    for (const child of [...this.group.children]) {
      if (!drawSet.has(child.userData.tile)) { this.group.remove(child); this.drawVersion = (this.drawVersion || 0) + 1; }
    }
    let builds = 0;
    for (const t of draw) {
      if (t.texState === 'ready' && t.texSmall && (t.prio || 0) < 1.0 && this.active < 4) {   // came closer: full-resolution texture
        t.texSmall = false; t.texState = 'new'; t.oldTex = t.tex;
      }
      if (t.texState !== 'ready') this.request(t, t.prio || 0, true);   // only drawn tiles fetch textures
      const src = this.texSource(t);
      const srcK = src ? src.k : null;
      if (!t.mesh || t.meshExag !== this.exag || t.meshSrc !== srcK) {
        if (t.mesh && builds > 24) continue;   // spread rebuilds over frames
        if (t.mesh) { this.group.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.dispose(); }
        const t0 = performance.now();
        this.buildMesh(t, src);
        const ms = performance.now() - t0;
        if (ms > 200) (window.__slow ||= []).push(`terrain mesh ${t.k} ${ms.toFixed(0)} ms`);
        builds++;
      }
      if (t.morph) this.applyMorph(t, now);
      if (this.ground) this.ground.bind(t);
      if (t.mesh.parent !== this.group) { this.group.add(t.mesh); this.drawVersion = (this.drawVersion || 0) + 1; }
      t.texUsed = this.frame;
      if (src) src.texUsed = this.frame;
    }
    this.stats.drawn = draw.length;
    this.stats.deferred = deferred;
    if (this.ground) this.ground.map.pump({ e: camE, n: camN, agl: camH - (this.heightRaw(camE, camN) ?? 200), t: now });
    this.pump();
    this.evict();
    return draw.length;
  }

  evict() {
    // GPU texture budget: free textures not drawn (or lent to a child) for a while, oldest first; heights stay
    // Only when over budget, oldest first, and never a texture that is wanted right now: tiles visited or requested
    // this frame (split candidates waiting for their siblings, prefetch ahead of the vehicle) and the parent and
    // grandparent of every drawn tile (what a merge falls back to). Freeing those used to happen every 30 frames
    // regardless of budget, which made splits toggle (coarse/fine heights: the land rose and fell about once a
    // second) and showed a blurry ancestor texture while the sharp one reloaded.
    if (this.frame % 30 === 0) {
      const withTex = [...this.tiles.values()].filter((t) => t.tex);
      let over = withTex.length - this.maxTex;
      if (over <= 0) return this.evictTiles();
      const keep = new Set();
      for (const k of this.drawSet || []) {
        const [z, x, y] = k.split('/').map(Number);
        keep.add(`${z - 1}/${x >> 1}/${y >> 1}`); keep.add(`${z - 2}/${x >> 2}/${y >> 2}`);
      }
      const now = performance.now();
      const stale = withTex.filter((t) => (t.texUsed || 0) < this.frame - 90 && (t.texWanted || 0) < this.frame - 2 && t.z > 11 && !keep.has(t.k) &&
        now - (t.texLoadedAt || 0) > this.keepNewMs);
      stale.sort((a, b) => (a.texUsed || 0) - (b.texUsed || 0));
      for (const t of stale) {
        if (over <= 0) break;
        if (t.mesh && t.mesh.parent) continue;   // still drawn
        t.tex.image?.close?.(); t.tex.dispose(); t.tex = null; t.texState = 'new';
        if (t.mesh) { t.mesh.geometry.dispose(); t.mesh.material.dispose(); t.mesh = null; }
        this.stats.texFreed = (this.stats.texFreed || 0) + 1;
        over--;
      }
    }
    this.evictTiles();
  }

  evictTiles() {
    if (this.tiles.size <= this.maxTiles) return;
    const cands = [...this.tiles.values()].filter((t) => t.used < this.frame - 2 && t.state !== 'loading' && t.texState !== 'loading' && t.z > this.minZ);
    cands.sort((a, b) => a.used - b.used || b.z - a.z);
    let n = this.tiles.size - Math.floor(this.maxTiles * 0.85);
    for (const t of cands) {
      if (n-- <= 0) break;
      // keep a tile if a resident child's virtual data depends on it (cheap rule: never evict ancestors of drawn)
      this.disposeTile(t);
    }
  }

  // keep full-resolution height data loaded around a point (physics), without textures
  ensureHeights(e, n, radius = 250) {
    const z = this.dataMaxZ;
    for (const zz of [z, 16]) {
      if (zz > this.dataMaxZ) continue;
      const pts = [[e, n], [e - radius, n - radius], [e + radius, n - radius], [e - radius, n + radius], [e + radius, n + radius]];
      for (const [pe, pn] of pts) {
        const xy = this.tileAt(pe, pn, zz);
        if (!xy || !this.hasData(zz, xy[0], xy[1])) continue;
        const t = this.tile(zz, xy[0], xy[1]);
        t.used = this.frame;
        if (t.state === 'new') { t.state = 'queued'; this.queue.push({ t, kind: 'h', prio: -1 }); }
      }
    }
  }

  tileAt(e, n, z) {
    // find tile x,y at zoom z containing local point (cheap via lat/lng)
    const lat = 38.9176 + n / ((Math.PI / 180) * 6371008.8);
    const lng = -78.1905 + e / ((Math.PI / 180) * 6371008.8 * Math.cos((38.9176 * Math.PI) / 180));
    const nn = 2 ** z;
    const s = Math.sin((lat * Math.PI) / 180);
    return [Math.floor(((lng + 180) / 360) * nn), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * nn)];
  }

  // the terrain tile whose mesh is drawn at a point (any LOD), or null
  drawnTileAt(e, n) {
    for (let z = this.maxZ; z >= this.minZ; z--) {
      const [x, y] = this.tileAt(e, n, z);
      const t = this.tiles.get(z + '/' + x + '/' + y);
      if (t && t.mesh && t.mesh.parent === this.group) return t;
    }
    return null;
  }

  // Exaggerated height of the DRAWN terrain surface at a point: same grid, same triangle split and same
  // exaggeration as buildMesh, so anything draped with it (roads) sits exactly on the visible ground at the current
  // level of detail. null where no terrain mesh is drawn.
  drawnHeight(e, n, t = this.drawnTileAt(e, n)) {
    if (!t || !t.h) return null;
    const [e0, n0, e1, n1] = t.box;
    const fx = Math.min(G - 1.000001, Math.max(0, ((e - e0) / (e1 - e0)) * (G - 1)));
    const fy = Math.min(G - 1.000001, Math.max(0, ((n1 - n) / (n1 - n0)) * (G - 1)));   // rows grow south
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    const h = t.h, ex = t.meshExag ?? this.exag, href = this.href;
    const H = (ii, jj) => href + (h[jj * G + ii] - href) * ex;
    // cells are split along the (i+1, j) - (i, j+1) diagonal: triangles a-c-b and b-c-d (see buildMesh)
    if (u + v <= 1) { const a = H(i, j); return a + (H(i + 1, j) - a) * u + (H(i, j + 1) - a) * v; }
    const d = H(i + 1, j + 1);
    return d + (H(i, j + 1) - d) * (1 - u) + (H(i + 1, j) - d) * (1 - v);
  }

  // Exaggerated world height
  // Ground height (metres, before exaggeration) at local point from the finest loaded real data; null if none.
  heightRaw(e, n) {
    for (let z = this.dataMaxZ; z >= this.minZ; z--) {
      const [x, y] = this.tileAt(e, n, z);
      const t = this.tiles.get(z + '/' + x + '/' + y);
      if (t && t.h && !t.virtual) return sampleGrid(t, e, n);
    }
    return null;
  }

  // finest real data zoom loaded at a point (0 if none)
  dataZAt(e, n) {
    for (let z = this.dataMaxZ; z >= this.minZ; z--) {
      const [x, y] = this.tileAt(e, n, z);
      const t = this.tiles.get(z + '/' + x + '/' + y);
      if (t && t.h && !t.virtual) return z;
    }
    return 0;
  }

  // (fallback doubles as a height hint: when a bridge-deck hook is set and the hint is within 3 m below a deck
  // there, the deck height is returned instead, so vehicles drive over bridges and not under them)
  height(e, n, fallback = 0) {
    const h = this.heightRaw(e, n);
    if (h === null) return fallback;
    const v = this.href + (h - this.href) * this.exag;
    if (this.deck) { const d = this.deck(e, n, fallback); if (d !== null && d > v) return d; }
    return v;
  }

  pending() {
    let n = this.active + this.queue.length;
    if (this.ground?.enabled) n += this.ground.map.pending();
    return n;
  }

  setExaggeration(v) {
    this.exag = v;
  }

  setWire(v) {
    this.wire = v;
    for (const t of this.tiles.values()) if (t.mesh) t.mesh.material.wireframe = v;
  }
}

// write vertex heights (with the skirt ring, same layout as buildMesh) blended from `from` to t.h by f
function writeHeights(pos, t, from, f, ex, href) {
  const N = G + 2;
  const [e0, , e1] = t.box;
  const skirt = Math.max(4, (e1 - e0) * 0.03);
  const h = t.h;
  for (let jj = 0; jj < N; jj++) {
    const j = Math.min(G - 1, Math.max(0, jj - 1));
    for (let ii = 0; ii < N; ii++) {
      const i = Math.min(G - 1, Math.max(0, ii - 1));
      const edge = ii === 0 || jj === 0 || ii === N - 1 || jj === N - 1;
      const raw = from[j * G + i] * (1 - f) + h[j * G + i] * f;
      pos[(jj * N + ii) * 3 + 1] = href + (raw - href) * ex - (edge ? skirt : 0);
    }
  }
}

function finishHeights(t) {
  let mn = Infinity, mx = -Infinity;
  for (const v of t.h) { if (v < mn) mn = v; if (v > mx) mx = v; }
  t.hmin = mn; t.hmax = mx;
}

export function sampleGrid(t, e, n) {
  const [e0, n0, e1, n1] = t.box;
  const fx = Math.min(G - 1.0001, Math.max(0, ((e - e0) / (e1 - e0)) * (G - 1)));
  const fy = Math.min(G - 1.0001, Math.max(0, ((n1 - n) / (n1 - n0)) * (G - 1)));
  const i = Math.floor(fx), j = Math.floor(fy);
  const a = fx - i, b = fy - j;
  const h = t.h;
  return (h[j * G + i] * (1 - a) + h[j * G + i + 1] * a) * (1 - b) + (h[(j + 1) * G + i] * (1 - a) + h[(j + 1) * G + i + 1] * a) * b;
}

// child quadrant (qx, qy in {0,1}; qy = 0 is the north half) of a 65-grid, bilinear upsampled to 65
export function upsampleQuadrant(h, qx, qy) {
  const out = new Float32Array(G * G);
  const half = (G - 1) / 2;
  for (let j = 0; j < G; j++) {
    const fy = qy * half + j / 2;
    const j0 = Math.min(G - 2, Math.floor(fy)), b = fy - j0;
    for (let i = 0; i < G; i++) {
      const fx = qx * half + i / 2;
      const i0 = Math.min(G - 2, Math.floor(fx)), a = fx - i0;
      out[j * G + i] = (h[j0 * G + i0] * (1 - a) + h[j0 * G + i0 + 1] * a) * (1 - b) + (h[(j0 + 1) * G + i0] * (1 - a) + h[(j0 + 1) * G + i0 + 1] * a) * b;
    }
  }
  return out;
}

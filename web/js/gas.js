// Gas station canopies (web/js/gasdata.js, built by build/gas_canopies.py), day and night. Footprint sources often
// trace a canopy as a building, so the bld layer drew a solid block (with lit windows) under it. Those footprints are
// the canopy now: the bld layer drops the block (gasmath.js, matched by fingerprint, indices kept) and this module
// draws the same outline raised off the lot, no windows. A footprint whose height is real data (lidar or a mapped OSM
// height) keeps its top and only gets its bottom raised to clearance (OSM min_height, else 5 m, never closer than
// 0.5 m under the top); an estimated height becomes a thin slab (5 to 5.9 m). Stations with no matching footprint get
// a generic box canopy (~20 x 12 m when inferred, tinted with the debug tint). Posts under every canopy.
// By day: unlit roof, fascia and posts. At night: a bright cool-white underside, a pool of light on the lot and a far
// glow pinpoint. Cheap: instanced boxes for the generic canopies and posts, one merged mesh for footprint canopies
// (plus one for their lit undersides), an instanced pool decal tilted to the drawn ground, one Points draw.
import * as THREE from 'three';
import { GAS_CANOPIES } from './gasdata.js';
import { editIndex, applyEdits } from './gasmath.js';

const CLEAR = 5.0;          // canopy underside above the lot (m)
const DEPTH = 0.9;          // canopy fascia depth (m)
const POOL_PAD = 10;        // light pool reaches this far past the canopy edge (m)
const COOL = new THREE.Color(0.86, 0.93, 1.0);
const DRAPE_R = 4000;       // stations nearer than this get re-draped on the drawn LOD

// rounded-rectangle falloff: full inside the canopy footprint, fading to 0 at the pool edge
function poolTexture() {
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), img = g.createImageData(N, N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = Math.abs((i + 0.5) / N * 2 - 1), v = Math.abs((j + 0.5) / N * 2 - 1);
    const du = Math.max(0, u - 0.45) / 0.55, dv = Math.max(0, v - 0.35) / 0.65;
    const d = Math.min(1, Math.hypot(du, dv));
    const a = (1 - d) * (1 - d) * (0.75 + 0.25 * (1 - Math.max(u, v)));
    const k = (j * N + i) * 4;
    img.data[k] = img.data[k + 1] = img.data[k + 2] = Math.round(255 * a); img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  // soft core, no flat disc: brightness falls fast past 0.2 of the radius (a pinpoint, not a circle)
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.08, 'rgba(255,255,255,0.7)');
  grd.addColorStop(0.2, 'rgba(255,255,255,0.22)'); grd.addColorStop(0.4, 'rgba(255,255,255,0.04)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// far glow: a small pinpoint (screen size from a world size, clamped to a few pixels), faded out close in (the canopy
// itself shows), with distance and with camera height, so from the air stations read as points, not white discs
function glowMaterial(tex) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, color: { value: COOL.clone() }, worldSize: { value: 12 }, scale: { value: 360 },
      minPx: { value: 2 }, maxPx: { value: 8 }, near0: { value: 250 }, near1: { value: 900 }, peak: { value: 0.35 },
      agl: { value: 0 } },
    vertexShader: `
      uniform float worldSize, scale, minPx, maxPx, near0, near1, peak, agl;
      varying float vA;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float d = max(1.0, -mv.z);
        mv.xyz *= (d - min(0.5 * d, 300.0)) / d;    // pull towards the camera so the ground in front doesn't cut it
        gl_PointSize = clamp(worldSize * scale / d, minPx, maxPx);
        vA = peak * smoothstep(near0, near1, d) * (1.0 - 0.8 * smoothstep(2000.0, 15000.0, d))
          * (1.0 - 0.6 * smoothstep(300.0, 3000.0, agl));
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D map; uniform vec3 color;
      varying float vA;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float a = texture2D(map, gl_PointCoord).r * vA;
        if (a < 0.003) discard;
        gl_FragColor = vec4(color * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
  });
}

export class GasCanopies {
  constructor(app, list = GAS_CANOPIES) {
    this.app = app;
    this.group = new THREE.Group();
    this.group.name = 'gas-canopies';
    this.group.visible = false;
    this.stations = list.map(([e, n, L, W, yaw, conf, name, osm, fp]) => ({ e, n, L, W, yaw, conf, name, osm, fp: fp || null, y: null, ok: false }));
    const N = this.stations.length;
    // generic canopies only for stations with no footprint; footprint canopies get their posts from the data
    const posts = this.stations.map((s) => (s.fp ? 0 : Math.max(2, Math.min(5, Math.round(s.L / 10)))));
    this.nPosts = posts.reduce((a, b) => a + b, 0);
    this.fpPostList = [];
    this.stations.forEach((s) => { if (s.fp) for (const c of s.fp.c) for (let k = 0; k < c[5].length; k += 2) this.fpPostList.push([s, c, c[5][k], c[5][k + 1]]); });
    const box = new THREE.BoxGeometry(1, 1, 1);
    const down = new THREE.PlaneGeometry(1, 1); down.rotateX(Math.PI / 2);          // faces -y (seen from below)
    const flat = new THREE.PlaneGeometry(1, 1); flat.rotateX(-Math.PI / 2);         // faces +y
    this.mat = {
      roof: new THREE.MeshStandardMaterial({ color: 0xdedfdc, side: THREE.DoubleSide, roughness: 0.75, metalness: 0.1 }),
      post: new THREE.MeshStandardMaterial({ color: 0xc9cbc8, roughness: 0.6, metalness: 0.3 }),
      under: new THREE.MeshStandardMaterial({ color: 0x1a1a1a, emissive: COOL.clone().multiplyScalar(1.6), emissiveIntensity: 1, roughness: 0.6, metalness: 0, toneMapped: false }),
      pool: new THREE.MeshStandardMaterial({ map: poolTexture(), color: 0x1a1a1a, emissive: COOL.clone().multiplyScalar(1.25), emissiveIntensity: 1, transparent: true,
        depthWrite: false, blending: THREE.AdditiveBlending, roughness: 0.6, metalness: 0, toneMapped: false, fog: false,
        polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -24 }),
      glow: glowMaterial(glowTexture()),
    };
    this.roof = new THREE.InstancedMesh(box, this.mat.roof, Math.max(1, N));
    this.under = new THREE.InstancedMesh(down, this.mat.under, Math.max(1, N));
    this.pool = new THREE.InstancedMesh(flat, this.mat.pool, Math.max(1, N));
    this.posts = new THREE.InstancedMesh(box, this.mat.post, Math.max(1, this.nPosts + this.fpPostList.length));
    this.pool.renderOrder = 2;
    for (const m of [this.roof, this.under, this.pool, this.posts]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.castShadow = true; m.receiveShadow = true; this.group.add(m); }
    this.roof.name = 'gas-roof'; this.under.name = 'gas-underside'; this.pool.name = 'gas-pool'; this.posts.name = 'gas-posts';
    this.roof.setColorAt(0, new THREE.Color(1, 1, 1));   // allocates instanceColor (inferred tint)
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < N; i++) { this.roof.setMatrixAt(i, zero); this.under.setMatrixAt(i, zero); }
    // footprint canopies: merged roof (top, fascia, bottom) and lit underside, built once heights are known
    this.fpRoof = new THREE.Mesh(new THREE.BufferGeometry(), this.mat.roof);
    this.fpUnder = new THREE.Mesh(new THREE.BufferGeometry(), this.mat.under);
    this.fpRoof.name = 'gas-fp-roof'; this.fpUnder.name = 'gas-fp-underside';
    for (const m of [this.fpRoof, this.fpUnder]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.castShadow = true; m.receiveShadow = true; this.group.add(m); }
    this.fpKey = null;
    const gp = new THREE.BufferGeometry();
    gp.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(N * 3), 3));
    this.glow = new THREE.Points(gp, this.mat.glow);
    this.glow.name = 'gas-glow'; this.glow.frustumCulled = false; this.glow.renderOrder = 3;
    this.group.add(this.glow);
    this.night = [this.under, this.pool, this.glow, this.fpUnder];      // drawn only at night
    this.postIdx = []; let k = 0;
    for (let i = 0; i < N; i++) { this.postIdx.push([k, posts[i]]); k += posts[i]; }
    this.drawV = -1; this.lastT = -1e9; this.tint = null; this.on = null;
    this.edits = editIndex(list);
    this.hits = new Map();         // tile key -> [{station, kind}] footprints replaced in that tile
    if (app.bld) this.hookBuildings(app.bld);
    const fps = this.stations.filter((s) => s.fp);
    this.stats = { stations: N, inferred: this.stations.filter((s) => s.conf === 2).length, draped: 0,
      footprint: fps.length, realHeight: fps.filter((s) => s.fp.c.some((c) => c[4])).length,
      edits: this.edits.count, hiddenBlocks: 0, cutBlocks: 0 };
  }

  // The bld layer would extrude the canopy footprints as solid blocks with lit windows: drop them (and cut merged store
  // footprints back to the store) before it builds, keeping every building's index so colours don't shift.
  hookBuildings(bld) {
    const build = bld.build, dispose = bld.dispose;
    this.unhookBuildings = () => { bld.build = build; bld.dispose = dispose; this.hits.clear(); };
    bld.build = (t, ctx) => {
      const items = t.data?.b;
      if (!items?.length || !this.edits.size) return build.call(bld, t, ctx);
      const hits = [];
      const out = applyEdits(items, this.edits, hits);
      if (!out) return build.call(bld, t, ctx);
      this.hits.set(t.k, hits);
      this.countHits();
      return build.call(bld, { ...t, data: { ...t.data, b: out } }, ctx);
    };
    bld.dispose = (t) => { if (this.hits.delete(t.k)) this.countHits(); return dispose.call(bld, t); };
  }

  // blocks replaced in the resident bld tiles (stats, so sim.gas() reports them)
  countHits() {
    let hid = 0, cut = 0;
    for (const a of this.hits.values()) for (const h of a) { if (h.kind === 'hide') hid++; else cut++; }
    this.stats.hiddenBlocks = hid; this.stats.cutBlocks = cut;
  }

  // ground height on the drawn LOD where there is one (what the lot looks like), else the finest loaded data
  ground(e, n, fb) {
    const h = this.app.terrain.drawnHeight?.(e, n);
    return h ?? this.app.terrain.height(e, n, fb);
  }

  // world y of a height in data metres (the same exaggeration the bld layer applies)
  wy(h) { const t = this.app.terrain; return t.href + (h - t.href) * (t.exag ?? 1); }

  // footprint part base: the bld record's base, else the lowest ground under the outline
  partBase(c) {
    if (c[1] != null) return c[1];
    let b = Infinity;
    for (let i = 0; i < c[0].length; i += 2) b = Math.min(b, this.app.terrain.height(c[0][i], c[0][i + 1], NaN));
    return Number.isFinite(b) ? b : null;
  }

  buildFootprints() {
    const t = this.app.terrain, parts = [];
    for (const s of this.stations) if (s.fp) for (const c of s.fp.c) { const b = this.partBase(c); if (b != null) parts.push([c, b]); }
    const key = parts.length + ':' + (t.exag ?? 1) + ':' + parts.map((p) => p[1].toFixed(1)).join(',');
    if (key === this.fpKey) return;
    this.fpKey = key;
    const pos = [], up = [];
    for (const [c, base] of parts) {
      const f = c[0], n = f.length / 2;
      const y1 = this.wy(base) + c[2], y0 = this.wy(base) + c[3];
      const pts = []; for (let i = 0; i < n; i++) pts.push(new THREE.Vector2(f[2 * i], f[2 * i + 1]));
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch (e) { tris = []; }
      const ccw = THREE.ShapeUtils.isClockWise(pts) ? -1 : 1;
      for (const tr of tris) {
        let [a, b, d] = tr.map((q) => pts[q]);
        if ((b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x) < 0) [b, d] = [d, b];   // counter-clockwise in (e, n) faces up
        pos.push(a.x, y1, -a.y, b.x, y1, -b.y, d.x, y1, -d.y);
        pos.push(a.x, y0, -a.y, d.x, y0, -d.y, b.x, y0, -b.y);              // bottom faces -y
        up.push(a.x, y0 - 0.03, -a.y, d.x, y0 - 0.03, -d.y, b.x, y0 - 0.03, -b.y);
      }
      for (let i = 0; i < n; i++) {
        let a = pts[i], b = pts[(i + 1) % n];
        if (ccw < 0) [a, b] = [b, a];
        pos.push(a.x, y0, -a.y, b.x, y0, -b.y, b.x, y1, -b.y, a.x, y0, -a.y, b.x, y1, -b.y, a.x, y1, -a.y);
      }
    }
    for (const [m, arr] of [[this.fpRoof, pos], [this.fpUnder, up]]) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      g.computeVertexNormals();
      m.geometry.dispose(); m.geometry = g;
    }
    this.stats.fpParts = parts.length;
  }

  place(i, s, ce, cn) {
    const th = Math.PI / 2 - (s.yaw * Math.PI) / 180;           // local +x along the long side (compass yaw)
    const ax = Math.sin((s.yaw * Math.PI) / 180), an = Math.cos((s.yaw * Math.PI) / 180);   // long axis in e/n
    const bx = an, bn = -ax;                                    // short axis
    const near = Math.hypot(s.e - ce, s.n - cn) < DRAPE_R;
    const fb = s.y ?? 200;
    const h0 = near ? this.ground(s.e, s.n, fb) : this.app.terrain.height(s.e, s.n, fb);
    if (!Number.isFinite(h0)) return;
    const hl = (s.L + 2 * POOL_PAD) / 2, hw = (s.W + 2 * POOL_PAD) / 2;
    let sL = 0, sW = 0, lift = 0.12;
    if (near) {
      const a = this.ground(s.e + ax * hl, s.n + an * hl, h0), b = this.ground(s.e - ax * hl, s.n - an * hl, h0);
      const c = this.ground(s.e + bx * hw, s.n + bn * hw, h0), d = this.ground(s.e - bx * hw, s.n - bn * hw, h0);
      sL = (a - b) / (2 * hl); sW = (c - d) / (2 * hw);
      const mid = (a + b + c + d) / 4;
      lift += Math.max(0, mid - h0) + 0.25;                      // a convex lot bulges above the plane through the centre
    }
    s.y = h0;
    const M = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), th);
    let top = h0 + CLEAR + DEPTH;
    if (!s.fp) {
      // generic roof slab and lit underside
      M.compose(new THREE.Vector3(s.e, h0 + CLEAR + DEPTH / 2, -s.n), q, new THREE.Vector3(s.L + 0.6, DEPTH, s.W + 0.6));
      this.roof.setMatrixAt(i, M);
      M.compose(new THREE.Vector3(s.e, h0 + CLEAR - 0.03, -s.n), q, new THREE.Vector3(s.L + 0.4, 1, s.W + 0.4));
      this.under.setMatrixAt(i, M);
      // posts along the centre line over the pump islands
      const [p0, np] = this.postIdx[i];
      for (let j = 0; j < np; j++) {
        const t = np === 1 ? 0 : (j / (np - 1) - 0.5) * (s.L - 4);
        const pe = s.e + ax * t, pn = s.n + an * t;
        M.compose(new THREE.Vector3(pe, h0 - 0.5 + (CLEAR + 0.5) / 2, -pn), q, new THREE.Vector3(0.45, CLEAR + 0.5, 0.45));
        this.posts.setMatrixAt(p0 + j, M);
      }
    } else {
      const c = s.fp.c[0], b = this.partBase(c);
      if (b != null) top = this.wy(b) + c[2];
    }
    // pool: unit plane in the local frame tilted to the ground slope
    const X = new THREE.Vector3(ax, sL, -an).normalize(), Z = new THREE.Vector3(bx, sW, -bn).normalize();
    // right-handed basis: Y = Z x X, then Z again from X x Y (slopes make X and Z slightly non-orthogonal)
    const Y = new THREE.Vector3().crossVectors(Z, X).normalize();
    const Zr = new THREE.Vector3().crossVectors(X, Y).normalize();
    M.makeBasis(X.multiplyScalar(2 * hl), Y, Zr.multiplyScalar(2 * hw));
    M.setPosition(s.e, h0 + lift, -s.n);
    this.pool.setMatrixAt(i, M);
    this.glow.geometry.attributes.position.setXYZ(i, s.e, top + 0.6, -s.n);
    s.ok = true;
  }

  // posts under footprint canopies: from the drawn ground to the canopy bottom
  placeFpPosts() {
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
    this.fpPostList.forEach(([s, c, e, n], j) => {
      const b = this.partBase(c);
      if (b == null) { this.posts.setMatrixAt(this.nPosts + j, M.makeScale(0, 0, 0)); return; }
      const y0 = this.wy(b) + c[3], g = this.ground(e, n, b) - 0.5;
      const h = Math.max(0.1, y0 - g);
      M.compose(P.set(e, g + h / 2, -n), q, S.set(0.45, h, 0.45));
      this.posts.setMatrixAt(this.nPosts + j, M);
    });
  }

  update(ce, cn) {
    const app = this.app, vis = app.settings?.objects !== false, night = !!app.night;
    this.group.visible = vis;
    if (!vis) return;
    if (night !== this.on) {
      this.on = night;
      for (const m of this.night) m.visible = night;
      // by day the canopy is plain painted metal; at night it picks up a little light from its own lamps
      this.mat.roof.emissive.setHex(night ? 0x3a3f46 : 0x000000);
      this.mat.post.emissive.setHex(night ? 0x1c1f22 : 0x000000);
    }
    const tint = !!app.settings?.tint;
    if (tint !== this.tint) {
      this.tint = tint;
      const c = new THREE.Color();
      this.stations.forEach((s, i) => this.roof.setColorAt(i, tint && s.conf === 2 ? c.setRGB(1.0, 0.12, 0.85) : c.setRGB(1, 1, 1)));
      this.roof.instanceColor.needsUpdate = true;
    }
    this.mat.glow.uniforms.agl.value = app.camAgl || 0;          // camera height above ground (fades the far glow)
    const dv = app.terrain.drawVersion || 0, now = app.clock;
    if (dv === this.drawV && now - this.lastT < 2) return;
    this.drawV = dv; this.lastT = now;
    let n = 0;
    this.stations.forEach((s, i) => { this.place(i, s, ce, cn); if (s.ok) n++; });
    this.buildFootprints();
    this.placeFpPosts();
    this.stats.draped = n;
    for (const m of [this.roof, this.under, this.pool, this.posts]) m.instanceMatrix.needsUpdate = true;
    this.glow.geometry.attributes.position.needsUpdate = true;
    this.mat.glow.uniforms.scale.value = app.renderer.domElement.height / (2 * Math.tan((app.camera.fov * Math.PI) / 360));
  }

  // hover/debug list: each station with its canopy source ("inferred" when the station's canopy place is guessed),
  // the outline used (footprint / osm-roof / overture-roof; with no footprint: 'osm-roof box' or 'guessed') and whether its height is real data
  list() {
    this.countHits();
    return this.stations.map((s) => ({ name: s.name, osm: s.osm, e: s.e, n: s.n, y: s.y, L: s.L, W: s.W,
      canopy: s.conf === 2 ? 'inferred' : 'mapped', outline: s.fp ? s.fp.how : (s.conf === 0 ? 'osm-roof box' : 'guessed'),
      height: s.fp ? (s.fp.c.some((c) => c[4]) ? 'real' : 'estimated') : 'generic',
      parts: s.fp ? s.fp.c.map((c) => ({ flat: c[0], base: c[1], top: c[2], bottom: c[3], real: !!c[4] })) : [],
      hide: s.fp ? s.fp.hide.length : 0, cut: s.fp ? s.fp.cut.length : 0 }));
  }
}

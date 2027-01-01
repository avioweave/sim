// Airport surfaces: the paved runway with its FAA markings, taxiways with yellow centrelines, the apron and helipads,
// from data/routes/airport-surfaces.json (build/airport.py: OpenStreetMap aeroway geometry, FAA NASR runway size and
// marking type, FAA AC 150/5340-1M marking dimensions). Before this the runway existed only in the aerial photo, so
// the static demo (no aerials) showed grass where the plane takes off.
//
// One mesh per site (vertex colours: asphalt, lighter taxiway/apron asphalt, concrete pads, white and yellow paint)
// = one draw call per site in view. Every vertex is draped on the DRAWN terrain (terrain.drawnHeight, the same grid
// and triangle split as the visible mesh at its current level of detail; the build cuts surfaces into <= 6 m cells),
// pavement LIFT_PAVE above it and paint LIFT_PAINT above that, so nothing floats or z-fights (the log depth buffer
// ignores polygonOffset; a few cm is plenty at its precision). A site is re-draped when a terrain tile under it
// changes level of detail, and hidden until every vertex has drawn ground under it.
// Toggle: Settings > "Airport runway, taxiways and apron", or ?airport=0 / ?airport=1.
import * as THREE from 'three';

export const LIFT_PAVE = 0.10;
export const LIFT_PAINT = 0.16;
const PARTS = {
  runway: { color: 0x3c3e41, lift: LIFT_PAVE },
  taxi: { color: 0x56585b, lift: LIFT_PAVE },
  pad: { color: 0x8c8b86, lift: LIFT_PAVE },
  white: { color: 0xecebe6, lift: LIFT_PAINT },
  yellow: { color: 0xd8ad2a, lift: LIFT_PAINT },
};
const VIS = { airport: 30000, pad: 4000 };   // metres from the site edge to the camera within which it is drawn

// Is (e, n) inside an indexed (e, n) triangle mesh {v: [e, n, ...], i: [...]}? (pure; used by the tests)
export function meshContains(m, e, n) {
  const v = m.v, I = m.i;
  for (let k = 0; k < I.length; k += 3) {
    const a = I[k] * 2, b = I[k + 1] * 2, c = I[k + 2] * 2;
    const d1 = (e - v[b]) * (v[a + 1] - v[b + 1]) - (v[a] - v[b]) * (n - v[b + 1]);
    const d2 = (e - v[c]) * (v[b + 1] - v[c + 1]) - (v[b] - v[c]) * (n - v[c + 1]);
    const d3 = (e - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (n - v[a + 1]);
    if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
  }
  return false;
}

// Merge a site's parts into flat arrays: xy (e, n), lift and colour per vertex, one index list (pure).
export function mergeSite(site) {
  let nv = 0, ni = 0;
  const parts = Object.entries(site.parts).filter(([k]) => PARTS[k]);
  for (const [, m] of parts) { nv += m.v.length / 2; ni += m.i.length; }
  const xy = new Float64Array(nv * 2), lift = new Float32Array(nv), col = new Float32Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let ov = 0, oi = 0;
  const c = new THREE.Color();
  for (const [k, m] of parts) {
    c.setHex(PARTS[k].color, THREE.SRGBColorSpace);
    const n = m.v.length / 2;
    for (let j = 0; j < n; j++) {
      xy[(ov + j) * 2] = m.v[2 * j]; xy[(ov + j) * 2 + 1] = m.v[2 * j + 1];
      lift[ov + j] = PARTS[k].lift;
      col[(ov + j) * 3] = c.r; col[(ov + j) * 3 + 1] = c.g; col[(ov + j) * 3 + 2] = c.b;
    }
    for (let j = 0; j < m.i.length; j++) idx[oi + j] = m.i[j] + ov;
    ov += n; oi += m.i.length;
  }
  return { xy, lift, col, idx };
}

export class AirportSurfaces {
  static async load(app, url) {
    const doc = await fetch(url).then((r) => { if (!r.ok) throw new Error(`airport surfaces ${r.status}`); return r.json(); });
    return new AirportSurfaces(app, doc);
  }

  constructor(app, doc) {
    this.app = app;
    this.terrain = app.terrain;
    this.doc = doc;
    this.runway = doc.runway;
    this.group = new THREE.Group();
    this.group.name = 'airport';
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    this.sites = doc.sites.map((s) => {
      const { xy, lift, col, idx } = mergeSite(s);
      const g = new THREE.BufferGeometry();
      const n = lift.length;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
      for (let j = 0; j < n; j++) { pos[j * 3] = xy[j * 2]; pos[j * 3 + 2] = -xy[j * 2 + 1]; nor[j * 3 + 1] = 1; }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      const mesh = new THREE.Mesh(g, this.mat);
      mesh.name = 'airport:' + s.id;
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      return { id: s.id, center: s.center, radius: s.radius, parts: s.parts, xy, lift, mesh, used: null, draped: 0,
        vis: s.id.startsWith('helipad') ? VIS.pad : VIS.airport };
    });
    this.tick = 0;
    this.drapes = 0;
    const q = new URLSearchParams(globalThis.location?.search || '').get('airport');
    this.enabled = q === '0' ? false : q === '1' ? true : app.settings?.airport !== false;
    this.bindSetting();
  }

  bindSetting() {
    const cb = globalThis.document?.querySelector('#settingsForm [name=airport]');
    if (!cb) return;
    cb.closest('label').hidden = false;     // the checkbox shows only when the site has airport surfaces
    cb.checked = this.enabled;
    cb.addEventListener('change', () => {
      this.enabled = cb.checked;
      if (this.app.settings) {
        this.app.settings.airport = cb.checked;
        try { localStorage.setItem('county-sim-settings', JSON.stringify(this.app.settings)); } catch { /* private mode */ }
      }
      this.update(this.lastE ?? 0, this.lastN ?? 0, true);
    });
  }

  site(id = 'FRR') { return this.sites.find((s) => s.id === id); }

  // runway pavement contains (e, n)? (the plane spawn must be on it)
  onRunway(e, n) { const s = this.site(); return !!s && meshContains(s.parts.runway, e, n); }

  update(e, n, force = false) {
    this.lastE = e; this.lastN = n;
    if (!force && (this.tick = (this.tick + 1) % 8) !== 0) return;
    this.group.visible = this.enabled;
    if (!this.enabled) return;
    let budget = 1;   // at most one (re)drape per update: a site is a few thousand drawnHeight calls
    for (const s of this.sites) {
      const d = Math.hypot(s.center[0] - e, s.center[1] - n) - s.radius;
      if (d > s.vis) { s.mesh.visible = false; continue; }
      if (s.draped && this.valid(s)) { s.mesh.visible = true; continue; }
      if (budget-- > 0) s.mesh.visible = this.drape(s) || (s.mesh.visible && s.draped > 0);
    }
  }

  // every terrain mesh the site was draped on is still the one drawn
  valid(s) {
    const T = this.terrain;
    for (const [k, mesh] of s.used) {
      const t = T.tiles.get(k);
      if (!t || t.mesh !== mesh || mesh.parent !== T.group) return false;
    }
    return true;
  }

  drape(s) {
    const T = this.terrain;
    const used = new Map();
    const pos = s.mesh.geometry.attributes.position;
    const a = pos.array, xy = s.xy, n = s.lift.length;
    const ys = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const e = xy[j * 2], nn = xy[j * 2 + 1];
      const t = T.drawnTileAt(e, nn);
      if (!t) return false;           // no ground drawn there yet: keep the old drape (or stay hidden)
      const h = T.drawnHeight(e, nn, t);
      if (h === null) return false;
      if (!used.has(t.k)) used.set(t.k, t.mesh);
      ys[j] = h + s.lift[j];
    }
    for (let j = 0; j < n; j++) {
      a[j * 3 + 1] = ys[j];
    }
    pos.needsUpdate = true;
    s.mesh.geometry.computeBoundingSphere();
    s.mesh.geometry.computeBoundingBox();
    s.used = used;
    s.draped++;
    this.drapes++;
    return true;
  }

  stats() {
    return { enabled: this.enabled, drapes: this.drapes,
      sites: this.sites.map((s) => ({ id: s.id, visible: s.mesh.visible, draped: s.draped, tris: s.mesh.geometry.index.count / 3 })) };
  }
}

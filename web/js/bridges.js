// Bridge decks (tile layer `brg`, z14, build/bridges.py): deck slab, railings and piers for roads and rail that
// cross water (and OSM-tagged road bridges). The bare-earth DEM has no bridges, so without these a draped road dips
// into the river. Decks are drivable: deckAt() gives the deck height to the terrain height hook (vehicles) and to
// the road ribbons. Sources: "osm" / "nbi" (FHWA NBI) / "inferred" (no bridge in any data; HUD says so).
import * as THREE from 'three';
import { RingLayer } from './features.js';
import { fromEnu, latlngToTile, key } from './geo.js';

const titleCase = (s) => (s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const SRC_LABEL = { osm: 'bridge (OpenStreetMap)', nbi: 'bridge (FHWA NBI)', fra: 'bridge (FRA crossing inventory)', inferred: 'bridge (inferred)' };

export class BridgeLayer extends RingLayer {
  constructor(manifest, opts, app) {
    super('brg', manifest, { radius: 2500, cap: 30, ...opts });
    this.app = app;
    this.concrete = new THREE.MeshStandardMaterial({ color: 0xa7a39a, roughness: 0.9, metalness: 0 });
    this.rail = new THREE.MeshStandardMaterial({ color: 0x8b8d90, roughness: 0.4, metalness: 0.6 });
    this.decks = [];          // all loaded decks with their bbox (for deckAt)
  }

  y(h) { const T = this.app.terrain; return T.href + (h - T.href) * T.exag; }

  build(t) {
    const g = new THREE.Group();
    g.name = 'bridges:' + t.k;
    t.decks = [];
    for (const b of t.data.bridges) {
      const c = b.c, n = c.length / 2;
      if (n < 2) continue;
      const Y = b.h.map((h) => this.y(h));
      const top = [], slab = [], rails = [];
      const w = b.w / 2;
      let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), z = Math.min(n - 1, i + 1);
        let tx = c[2 * z] - c[2 * a], ty = c[2 * z + 1] - c[2 * a + 1];
        const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
        const nx = -ty, ny = tx, x = c[2 * i], yv = c[2 * i + 1];
        top.push([x + nx * w, yv + ny * w, x - nx * w, yv - ny * w, Y[i]]);
        e0 = Math.min(e0, x - w); e1 = Math.max(e1, x + w); n0 = Math.min(n0, yv - w); n1 = Math.max(n1, yv + w);
      }
      // slab: top + two sides + bottom as one strip set (deck proper only gets the full 0.9 m slab; ramps 0.3 m)
      const pos = [], idx = [];
      const quad = (A, B, Cc, D) => { const v = pos.length / 3; pos.push(...A, ...B, ...Cc, ...D); idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); };
      for (let i = 0; i < n - 1; i++) {
        const p = top[i], q = top[i + 1];
        const th0 = b.d[i] ? 0.9 : 0.3, th1 = b.d[i + 1] ? 0.9 : 0.3;
        const L0 = [p[0], p[4], -p[1]], R0 = [p[2], p[4], -p[3]], L1 = [q[0], q[4], -q[1]], R1 = [q[2], q[4], -q[3]];
        const L0b = [p[0], p[4] - th0, -p[1]], R0b = [p[2], p[4] - th0, -p[3]], L1b = [q[0], q[4] - th1, -q[1]], R1b = [q[2], q[4] - th1, -q[3]];
        quad(L0, R0, L1, R1);            // top
        quad(L0b, L0, L1b, L1);          // left side
        quad(R0, R0b, R1, R1b);          // right side
        quad(R0b, L0b, R1b, L1b);        // bottom
        if (b.d[i] && b.d[i + 1]) {      // railings on the deck proper: 1.05 m posts-and-rail look as a thin wall
          for (const [s0, s1] of [[[p[0], p[1]], [q[0], q[1]]], [[p[2], p[3]], [q[2], q[3]]]]) {
            const v = rails.length / 3;
            rails.push(s0[0], p[4], -s0[1], s1[0], q[4], -s1[1], s0[0], p[4] + 1.05, -s0[1], s1[0], q[4] + 1.05, -s1[1]);
            slab.push([v, v + 1, v + 2, v + 1, v + 3, v + 2]);
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx); geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, this.concrete);
      mesh.material.side = THREE.DoubleSide;
      g.add(mesh);
      if (rails.length) {
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(rails, 3));
        rg.setIndex(slab.flat()); rg.computeVertexNormals();
        const rm = new THREE.Mesh(rg, this.rail); rm.material.side = THREE.DoubleSide;
        g.add(rm);
      }
      // grade-separation approaches: the raised ramp sits on fill between retaining walls (side walls down to the
      // ground); abutment walls under both ends of the deck proper. Ground = bare terrain (no decks) at build time.
      if (b.gs) {
        const T = this.app.terrain, wp = [], wi = [];
        const wall = (A, B, ya, yb, ga, gb) => { const v = wp.length / 3; wp.push(A[0], ya, -A[1], B[0], yb, -B[1], A[0], ga, -A[1], B[0], gb, -B[1]); wi.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); };
        for (let i = 0; i < n - 1; i++) {
          if (b.d[i] && b.d[i + 1]) continue;
          const p = top[i], q = top[i + 1];
          for (const [ax, ay, bx, by] of [[p[0], p[1], q[0], q[1]], [p[2], p[3], q[2], q[3]]]) {
            const ga = T.height(ax, ay, -1e9) - 0.5, gb = T.height(bx, by, -1e9) - 0.5;
            if (p[4] - 0.3 - ga < 0.4 && q[4] - 0.3 - gb < 0.4) continue;
            wall([ax, ay], [bx, by], p[4] - 0.3, q[4] - 0.3, Math.min(ga, p[4] - 0.3), Math.min(gb, q[4] - 0.3));
          }
        }
        for (let i = 0; i < n - 1; i++) {
          if (b.d[i] === b.d[i + 1]) continue;
          const p = b.d[i + 1] ? top[i + 1] : top[i];
          const ga = T.height(p[0], p[1], -1e9) - 0.5, gb = T.height(p[2], p[3], -1e9) - 0.5, y = p[4] - 0.9;
          if (y - Math.min(ga, gb) > 0.4) wall([p[0], p[1]], [p[2], p[3]], y, y, Math.min(ga, y), Math.min(gb, y));
        }
        if (wp.length) {
          const wg = new THREE.BufferGeometry();
          wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
          wg.setIndex(wi); wg.computeVertexNormals();
          const wm = new THREE.Mesh(wg, this.concrete); wm.name = 'abutments';
          g.add(wm);
        }
      }
      // piers: concrete columns from the ground (below water too) to the slab underside
      const deckY = Math.max(...Y);
      for (const [pe, pn] of b.piers) {
        const gy = this.app.terrain.height(pe, pn, deckY - 10) - 2;
        const hgt = Math.max(1, deckY - 0.9 - gy);
        const col = new THREE.Mesh(new THREE.BoxGeometry(Math.min(b.w - 1, 6), hgt, 1.2), this.concrete);
        col.position.set(pe, gy + hgt / 2, -pn);
        let k = 0, bd = Infinity;
        for (let i = 0; i < n; i++) { const d = Math.hypot(c[2 * i] - pe, c[2 * i + 1] - pn); if (d < bd) { bd = d; k = i; } }
        const a = Math.max(0, k - 1), z = Math.min(n - 1, k + 1);
        col.rotation.y = -Math.atan2(c[2 * z] - c[2 * a], c[2 * z + 1] - c[2 * a + 1]);
        g.add(col);
      }
      t.decks.push({ b, Y, box: [e0, n0, e1, n1] });
      if (b.k === 'rail') this.patchRail(b);
    }
    this.reindex();
    return g;
  }

  // the train follows the rail route's own height profile (smoothed DEM, which sags into the river on long
  // spans): lift it to the deck so the train runs on the bridge; rebuild the track ribbon near the camera
  patchRail(b) {
    const r = this.app.routes?.rail;
    if (!r) return;
    const c = b.c, m = c.length / 2;
    let changed = 0;
    for (let i = 0; i < r.n; i++) {
      const e = r.e[i], n = r.no[i];
      for (let k = 0; k < m - 1; k++) {
        const ax = c[2 * k], ay = c[2 * k + 1], dx = c[2 * k + 2] - ax, dy = c[2 * k + 3] - ay, L2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((e - ax) * dx + (n - ay) * dy) / L2));
        if (Math.hypot(e - ax - dx * u, n - ay - dy * u) > b.w / 2 + 3) continue;
        const h = b.h[k] + (b.h[k + 1] - b.h[k]) * u;
        if (h > r.h[i] + 0.01) { r.h[i] = h; changed++; }
        break;
      }
    }
    // (the rail network train has its own bridge decks in railnet.json: only the old single-route train needs the refresh)
    if (changed) { const tr = this.app.vehicles?.train; if (!tr?.net) tr?.ribbon?.dispose?.(); this.railPatched = (this.railPatched || 0) + changed; }
  }

  dispose(t) { super.dispose(t); t.decks = null; this.reindex(); }

  // true when the bridge tile under a point is built (or there is no bridge tile there)
  readyAt(e, n) {
    const [lat, lng] = fromEnu(e, n);
    const [x, y] = latlngToTile(lat, lng, this.z);
    if (!this.cov.has(this.z, x, y)) return true;
    const t = this.tiles.get(key(this.z, x, y));
    return !!(t && (t.built || t.state === 'failed'));
  }

  reindex() {
    this.decks = [];
    for (const t of this.tiles.values()) if (t.decks) this.decks.push(...t.decks);
  }

  // deck (and ramp) height under a point, or null. dir: optional [tx, ty] of the thing asking (a road ribbon) so a
  // road passing under or across a deck is not lifted onto it; yHint: only decks within 3 m above it (vehicles).
  deckAt(e, n, dir = null, yHint = null) {
    let best = null;
    for (const D of this.decks) {
      const [e0, n0, e1, n1] = D.box;
      if (e < e0 || e > e1 || n < n0 || n > n1) continue;
      const c = D.b.c, m = c.length / 2;
      for (let i = 0; i < m - 1; i++) {
        const ax = c[2 * i], ay = c[2 * i + 1], bx = c[2 * i + 2], by = c[2 * i + 3];
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((e - ax) * dx + (n - ay) * dy) / L2));
        const d = Math.hypot(e - ax - dx * u, n - ay - dy * u);
        if (d > D.b.w / 2 + 0.3) continue;
        if (dir) { const L = Math.sqrt(L2); if (Math.abs((dx * dir[0] + dy * dir[1]) / L) < 0.85) continue; }
        const y = D.Y[i] + (D.Y[i + 1] - D.Y[i]) * u;
        if (yHint !== null && yHint !== undefined && !Number.isNaN(yHint) && yHint < y - 3) continue;
        if (!best || y > best.y) best = { y, b: D.b, onDeck: D.b.d[i] || D.b.d[i + 1] };
      }
    }
    return best;
  }

  label(e, n, y) {
    const d = this.deckAt(e, n, null, y);
    if (!d || !d.onDeck) return '';
    // grade separations name what passes underneath; geometry we had to guess (new, raised or extended decks)
    // says so: "bridge (FHWA NBI, inferred)"
    let src = SRC_LABEL[d.b.src] || 'bridge';
    if (d.b.inferred_geom && d.b.src !== 'inferred') src = src.replace(')', ', inferred)');
    const under = (d.b.gs || []).map((g) => (g.lk === 'rail' ? 'railroad' : titleCase(g.lower))).filter((s, i, a) => s && a.indexOf(s) === i);
    const name = d.b.name && under.length && !/ over /i.test(d.b.name) ? `${d.b.name} over ${under.join(', ')}` : d.b.name;
    return `${src}${name ? ': ' + name : ''}`;
  }

  stats2() {
    const c = {};
    for (const D of this.decks) c[D.b.src] = (c[D.b.src] || 0) + 1;
    return c;
  }
}

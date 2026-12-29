// Lone Pine Day: Front Royal's Earth Day celebration, run by the town's Advisory Committee for Environmental
// Sustainability (ACES) and named for the Lone Pine on the ridge above town (landmarks/lone-pine.js). The event mode
//   - sets the sim date to the town's published Lone Pine Day (Sunday, April 26, 2026; 2024 was Sunday, April 21),
//     late morning, clear weather;
//   - puts up a generic festival downtown where the town holds it: booth tents in the gazebo-anchored Village Commons
//     (East Main and Chester Streets) and along the first block of Chester Street north of Main (Town of Front Royal
//     calendar, 2026; news coverage of the 2025 event). No business or group names on any booth;
//   - offers a camera tour: from downtown looking up at the pine, then flying up the ridge to it.
// Layout points are local metres (ENU, geo.js) from the OSM downtown extract (ODbL): Chester Street way 20535207,
// park relation 8324228 "Front Royal Gazebo", gazebo way 328677065. URL: ?event=lone-pine-day, #tour=lone-pine.
import * as THREE from 'three';
import { mergeGeometries } from '../../vendor/three/addons/utils/BufferGeometryUtils.js';

export const LONE_PINE_DAY = { date: '2026-04-26', hour: 11, title: 'Lone Pine Day' };
export const GAZEBO = [45.9, 7.7];
const CHESTER = [[31, -6], [30, 0], [30, 7], [25, 18], [13, 39], [-7, 76], [-15, 92]];
// tents: [e, n, where] - Chester St curbs every 9 m (5.2 m off the centreline), park lawn rings 13/19/25 m around the
// gazebo inside the park outline, 9 m clear of Main St and 6 m apart (layout script: docs/LANDMARKS.md)
export const TENTS = [
  [24.1, 7.5, 'c'], [33.5, 11.8, 'c'], [20.5, 15.3, 'c'], [29.6, 20.4, 'c'], [16.1, 23.1, 'c'], [25.1, 28.3, 'c'],
  [11.6, 30.9, 'c'], [20.7, 36.1, 'c'], [7.2, 38.9, 'c'], [16.3, 43.8, 'c'], [2.9, 46.8, 'c'], [12.0, 51.7, 'c'],
  [-1.4, 54.7, 'c'], [7.8, 59.6, 'c'], [-5.7, 62.6, 'c'], [3.5, 67.6, 'c'], [-10.0, 70.5, 'c'], [-0.8, 75.5, 'c'],
  [58.9, 7.7, 'p'], [57.2, 14.2, 'p'], [52.4, 19.0, 'p'], [45.9, 20.7, 'p'], [39.4, 19.0, 'p'], [56.2, -0.2, 'p'],
  [64.3, 12.6, 'p'], [59.3, 21.1, 'p'], [50.8, 26.1, 'p'], [41.0, 26.1, 'p'], [63.5, 0.4, 'p'], [70.9, 7.7, 'p'],
  [69.0, 17.3, 'p'], [65.7, 22.9, 'p'], [61.1, 27.5, 'p'], [55.5, 30.8, 'p'], [49.2, 32.5, 'p'], [42.6, 32.5, 'p'],
  [36.3, 30.8, 'p'], [70.0, 1.2, 'p'],
];
// canopy colours of generic pop-up tents (plain, no logos)
const CANOPY = [0xf2f2ee, 0x2f7d4a, 0x2a5d9c, 0xe9e2cf, 0x6b8f3a, 0xf2f2ee, 0x3f8fa0, 0xc9a43a];

function nearestOnLine(pts, e, n) {
  let best = null, bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1;
    const u = Math.max(0, Math.min(1, ((e - ax) * vx + (n - ay) * vy) / L2));
    const qx = ax + u * vx, qy = ay + u * vy, d = Math.hypot(e - qx, n - qy);
    if (d < bd) { bd = d; best = [qx, qy]; }
  }
  return best;
}

// facing (radians about +y in the world frame) so the tent's open front looks at the street / the gazebo
export function tentYaw([e, n, where]) {
  const [te, tn] = where === 'c' ? nearestOnLine(CHESTER, e, n) : GAZEBO;
  return Math.atan2(-(te - e), -(tn - n)) + Math.PI;   // model front = -z
}

export function tentGeometries() {
  const W = 3, legH = 2.15, peak = 0.75;
  const roof = new THREE.ConeGeometry(W / Math.SQRT2, peak, 4, 1, true);
  roof.rotateY(Math.PI / 4); roof.translate(0, legH + peak / 2, 0);
  const valance = new THREE.BoxGeometry(W, 0.22, W); valance.translate(0, legH - 0.05, 0);
  // drop the valance top and bottom faces would be invisible anyway; keep it simple
  const canopy = mergeGeometries([roof.toNonIndexed(), valance.toNonIndexed()]);
  const parts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const g = new THREE.BoxGeometry(0.05, legH, 0.05); g.translate(sx * (W / 2 - 0.03), legH / 2, sz * (W / 2 - 0.03)); parts.push(g.toNonIndexed()); }
  const frame = mergeGeometries(parts);
  const table = new THREE.BoxGeometry(1.85, 0.76, 0.75); table.translate(0, 0.38, -W / 2 + 0.6);
  const crate = new THREE.BoxGeometry(0.5, 0.35, 0.4); crate.translate(0.7, 0.94, -W / 2 + 0.6);
  return { canopy, frame, table: mergeGeometries([table.toNonIndexed(), crate.toNonIndexed()]) };
}

export class LonePineDay {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.group = null;
    this.heightsZ = 0;
  }

  build() {
    const g = tentGeometries();
    const n = TENTS.length;
    const canopy = new THREE.InstancedMesh(g.canopy, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), n);
    const frame = new THREE.InstancedMesh(g.frame, new THREE.MeshLambertMaterial({ color: 0x8a8d90 }), n);
    const table = new THREE.InstancedMesh(g.table, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const c = new THREE.Color(), cloth = [0xf4f1ea, 0x2f5d3a, 0x6a4a2e, 0x2a4f7a];
    for (let i = 0; i < n; i++) {
      canopy.setColorAt(i, c.setHex(CANOPY[(i * 5 + 3) % CANOPY.length]));
      table.setColorAt(i, c.setHex(cloth[(i * 7 + 1) % cloth.length]));
    }
    this.meshes = [canopy, frame, table];
    this.group = new THREE.Group();
    this.group.name = 'event:lone-pine-day';
    for (const m of this.meshes) { m.name = 'festival-tents'; this.group.add(m); }
    this.place();
  }

  // tents stand on the finest loaded ground (the 1 m downtown DEM once z17 terrain is in)
  place() {
    const t = this.app.terrain, m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
    let zmin = 99;
    TENTS.forEach((tt, i) => {
      const [e, n] = tt;
      zmin = Math.min(zmin, t.dataZAt(e, n));
      const y = t.drawnHeight(e, n) ?? t.height(e, n, 160);
      q.setFromAxisAngle(UP, tentYaw(tt));
      m.compose(p.set(e, y - 0.05, -n), q, s);
      for (const mm of this.meshes) mm.setMatrixAt(i, m);
    });
    for (const mm of this.meshes) { mm.instanceMatrix.needsUpdate = true; mm.computeBoundingSphere(); }
    this.heightsZ = zmin;
  }

  start({ tour = false } = {}) {
    const app = this.app;
    if (!this.active) {
      this.prev = { date: app.simDate.iso(), tod: app.settings.tod, night: app.settings.night };
      app.simDate.set(LONE_PINE_DAY.date);
      app.settings.tod = LONE_PINE_DAY.hour; app.settings.night = false; app.applySettings();
      app.weather.modeDefaults(0, 0);   // clear spring day (the user's saved weather comes back on stop)
      if (!this.group) this.build();
      app.scene.add(this.group);
      this.active = true;
      document.body.classList.add('event-lone-pine-day');
      this.banner(`${LONE_PINE_DAY.title} · ${app.simDate.label()} · Earth Day festival at the gazebo, downtown Front Royal`);
    }
    if (tour) app.startTour('lone-pine');
    else if (!app.tourState) { app.stopTour(); app.startFree({ e: GAZEBO[0] - 20, n: GAZEBO[1] + 30, dist: 140, yaw: 2.6, pitch: 0.42 }); }
    return true;
  }

  stop() {
    const app = this.app;
    if (!this.active) return false;
    app.scene.remove(this.group);
    app.simDate.set(this.prev.date);
    app.settings.tod = this.prev.tod; app.settings.night = this.prev.night; app.applySettings();
    app.weather.restoreSaved();
    this.active = false;
    document.body.classList.remove('event-lone-pine-day');
    this.banner(null);
    return true;
  }

  banner(text) {
    let el = document.getElementById('eventBanner');
    if (!el && text) {
      el = document.createElement('div'); el.id = 'eventBanner'; el.className = 'glass';
      el.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);padding:6px 14px;font:600 14px system-ui,sans-serif;z-index:5;pointer-events:none';
      document.body.append(el);
    }
    if (el) { el.textContent = text || ''; el.hidden = !text; }
  }

  // landing panel: an "Events" list (start the festival, with or without the camera tour, and end it)
  menu(afterEl) {
    const h = document.createElement('h2'); h.textContent = 'Events';
    const box = document.createElement('div'); box.id = 'events'; box.className = 'tours';
    for (const [label, fn] of [
      ['Lone Pine Day (Earth Day, Sunday in April)', () => this.start()],
      ['Lone Pine Day + camera tour up to the Lone Pine', () => this.start({ tour: true })],
      ['End Lone Pine Day', () => { this.app.stopTour(); this.stop(); }],
    ]) {
      const b = document.createElement('button'); b.textContent = label; b.onclick = () => { fn(); this.app.closePanels(); document.getElementById('landing').hidden = true; };
      box.append(b);
    }
    afterEl.after(h, box);
  }

  update() {
    if (!this.active || !this.group) return;
    if (this.heightsZ < 17 && (this.app.frameNo % 30) === 0) this.place();
  }

  state() {
    return { active: this.active, date: this.app.simDate.iso(), weekday: this.app.simDate.weekday(), tents: TENTS.length, heightsZ: this.heightsZ };
  }
}

const UP = new THREE.Vector3(0, 1, 0);

// Camera tour (no vehicle): start above the Village Commons looking up at the pine on the ridge, hold, then fly up
// the ridge and finish circling the pine. `lm` = the landmark item (landmarks.js), so the camera aims at the real top.
export function lonePineTour(app, dur = 48) {
  return {
    vehicle: 'free', dur, title: 'Lone Pine Day: from downtown up to the Lone Pine',
    start() {
      this.lm = app.landmarks.get('lone-pine');
      const t = app.terrain;
      const g0 = t.height(GAZEBO[0], GAZEBO[1], 160);
      const [pe, pn] = [this.lm.e, this.lm.n];
      const top = t.height(pe, pn, 520) + this.lm.spec.height;
      // unit vector from the pine toward town (bearing 23 deg), and a side vector
      const ux = GAZEBO[0] - pe, uy = GAZEBO[1] - pn, L = Math.hypot(ux, uy);
      this.u = [ux / L, uy / L];
      const P = (e, n, y) => new THREE.Vector3(e, y, -n);
      const at = (d, side, y) => P(pe + this.u[0] * d - this.u[1] * side, pn + this.u[1] * d + this.u[0] * side, y);
      this.hold = 12;
      this.path = new THREE.CatmullRomCurve3([
        P(GAZEBO[0] - 25, GAZEBO[1] + 40, g0 + 28),
        at(L * 0.62, -400, g0 + 260),
        at(1500, -250, top + 220),
        at(420, -120, top + 70),
        at(90, -35, top + 10),
        at(25, -62, top + 4),
      ], false, 'centripetal');
      this.top = top;
    },
    apply(v, t) {
      const cam = app.camera, lm = this.lm;
      const tgt = new THREE.Vector3(lm.e, (lm.y ?? this.top - lm.spec.height) + lm.spec.height * lm.k * 0.6, -lm.n);
      const f = t < this.hold ? 0 : Math.min(1, (t - this.hold) / (this.dur - this.hold));
      const s = f * f * (3 - 2 * f);
      let p;
      if (s <= 0.9) p = this.path.getPointAt(s / 0.9);
      else {   // finish circling the pine, keeping the last leg's radius and height
        const end = this.path.getPointAt(1);
        const R = Math.hypot(end.x - lm.e, -end.z - lm.n), a0 = Math.atan2(-end.z - lm.n, end.x - lm.e);
        const a = a0 + ((s - 0.9) / 0.1) * 1.4;
        p = new THREE.Vector3(lm.e + Math.cos(a) * R, end.y, -(lm.n + Math.sin(a) * R));
      }
      const gy = app.terrain.height(p.x, -p.z, p.y);
      if (p.y < gy + 12) p.y = gy + 12;
      cam.up.set(0, 1, 0);
      cam.position.copy(p);
      cam.lookAt(tgt);
      app.free = { ...(app.free || {}), e: p.x, n: -p.z, dist: 50, yaw: 0, pitch: 0.3 };
      return null;
    },
  };
}

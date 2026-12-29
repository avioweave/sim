// Landmarks: single, well-known objects that anyone from the area looks for (the Lone Pine on the ridge, the holiday
// star). Each one is a site module (web/js/landmarks/*.js) exporting a spec:
//   { id, name, label, lat, lon, ground, height, clearR, desc, source, build(app), update?(item, app, dt),
//     view: { dist, yaw, pitch } }
// The runtime here places the model on the DRAWN terrain (same surface the eye sees at the current level of detail),
// keeps a floating label over it (same sprite style as the place labels), and gives it the landmark treatment: it is
// never culled by distance or swallowed by the forest. It is drawn at TRUE size (k = 1): the label, which keeps a
// fixed screen size, is what makes it findable from town and from the air. (Scaling far landmarks up to a minimum
// screen size drew the 26.5 m Lone Pine ~210 m tall from 4 km; Lewis: "lone pine tree is gigantic".)
// Optional per-landmark cap `maxK` (default 1 = never larger than life): a site that really needs a boost may set
// maxK > 1 and `minFrac` (share of the screen height it should not drop below, default 0.025); none does today.
import * as THREE from 'three';
import { enu } from './geo.js';
import { makeLabel } from './features.js';

const LABEL_GAP = 6;   // m above the top

// scale factor for a landmark `height` m tall seen from `d` m (screen `vh` px tall, vertical fov in degrees):
// 1 (true size) unless the spec opts in with maxK > 1, and then never more than maxK
export function landmarkScale(spec, d, vh, fovDeg) {
  const maxK = spec.maxK ?? 1;
  if (!(maxK > 1)) return 1;
  const pxPerM = vh / (2 * Math.tan((fovDeg * Math.PI) / 360) * Math.max(1, d));
  const minPx = (spec.minFrac ?? 0.025) * vh;
  return Math.min(maxK, Math.max(1, minPx / (spec.height * pxPerM)));
}

export class Landmarks {
  constructor(app, specs = []) {
    this.app = app;
    this.group = new THREE.Group();
    this.group.name = 'landmarks';
    this.items = [];
    app.scene.add(this.group);
    for (const s of specs) this.add(s);
  }

  add(spec) {
    const app = this.app;
    const [e, n] = enu(spec.lat, spec.lon);
    const root = new THREE.Group();
    root.name = 'landmark:' + spec.id;
    const obj = spec.build(app);
    root.add(obj);
    root.traverse((o) => { o.userData.landmark = spec.id; });
    const label = makeLabel(spec.label, 'poi');
    label.name = 'landmark-label:' + spec.id;
    label.userData.landmark = spec.id;
    this.group.add(root, label);
    // in-app credits line for the landmark's sources (Credits panel is built after this)
    if (spec.credit && app.credits && !app.credits.some((c) => c.layer === spec.credit.layer)) app.credits.push(spec.credit);
    // keep the generic forest (TreeLayer) out of the landmark's own clearing
    if (spec.clearR) (app.trees.clear ||= []).push({ e, n, r: spec.clearR });
    const it = { spec, id: spec.id, e, n, root, obj, label, y: null, k: 1, visible: true };
    this.items.push(it);
    return it;
  }

  get(id) { return this.items.find((i) => i.id === id) || null; }

  // ground under the landmark: the drawn surface when a mesh is drawn there, else the finest data, else the spec's
  // surveyed ground (exaggerated like the terrain)
  groundAt(it) {
    const t = this.app.terrain;
    const d = t.drawnHeight(it.e, it.n);
    if (d !== null && Number.isFinite(d)) return d;
    const fb = t.href + (it.spec.ground - t.href) * t.exag;
    return t.height(it.e, it.n, fb);
  }

  update(dt = 0) {
    const app = this.app, cam = app.camera;
    const vh = app.renderer.domElement.clientHeight || innerHeight || 540;
    const labels = app.settings.labels !== false;
    for (const it of this.items) {
      const s = it.spec;
      const g = this.groundAt(it);
      it.y = g - (s.sink ?? 0.6);
      const d = Math.max(1, Math.hypot(cam.position.x - it.e, cam.position.y - (it.y + s.height / 2), cam.position.z + it.n));
      it.k = landmarkScale(s, d, vh, cam.fov);   // 1 = true size (no larger-than-life drawing by default)
      it.dist = d;
      it.root.position.set(it.e, it.y, -it.n);
      it.root.scale.setScalar(it.k);
      it.root.visible = it.visible;
      it.labelLift = 0;
      s.update?.(it, app, dt);   // may set it.labelLift (m) to clear something drawn above the top (the star's glow)
      it.label.position.set(it.e, it.y + s.height * it.k + LABEL_GAP * Math.max(1, it.k * 0.5) + it.labelLift, -it.n);
      it.label.visible = labels && it.visible && !it.hideLabel;   // a site may hide its label (the Star off-season)
    }
  }

  // Places panel: a "Landmarks" heading and one button per landmark (title = the description)
  placeButtons(listEl, go) {
    if (!this.items.length || typeof document === 'undefined') return;
    const h = document.createElement('h3'); h.textContent = 'Landmarks'; h.className = 'landmarks-head';
    listEl.append(h);
    for (const it of this.items) {
      const b = document.createElement('button');
      b.textContent = it.spec.name; b.title = it.spec.desc; b.dataset.landmark = it.id;
      b.onclick = () => go(it.id);
      listEl.append(b);
    }
  }

  // test / tour helpers: where each landmark is and how big it is on screen
  info() {
    const cam = this.app.camera;
    cam.updateMatrixWorld();
    return this.items.map((it) => {
      const top = new THREE.Vector3(it.e, it.y + it.spec.height * it.k, -it.n).project(cam);
      const base = new THREE.Vector3(it.e, it.y, -it.n).project(cam);
      return { id: it.id, e: it.e, n: it.n, y: it.y, k: it.k, dist: it.dist, top: [top.x, top.y, top.z], base: [base.x, base.y, base.z] };
    });
  }
}

// Holiday red kettles: bell ringers collecting donations outside the stores in the holiday season (Lewis: "we've
// also got the red kettle campaign ... at the shopping centers"; "they also appear at the town square during the
// merry market and chrismas parade on the first saturday of december"). Sources and the charity's name are in
// docs/RED-KETTLES.md only; in the sim everything is generic: a plain red kettle on a tripod stand with a hand bell
// and a bell ringer in a winter coat and red apron. No shield, logo, name or sign text.
//   - Stores: from the day after US Thanksgiving through December 24, store hours only (KETTLE_HOURS, sim time of
//     day; nothing at night or off season). One kettle per major shopping center, two at the largest, beside the
//     main store doors on the sidewalk (KETTLE_SITES, from OSM building outlines).
//   - Town square: on the first Saturday of December (the Merry Market and Christmas parade downtown), two more on
//     the East Main Street sidewalk in front of the Village Commons and gazebo, daytime only (SQUARE_HOURS).
// Exports for other events (the Merry Market / parade helper): redKettle(opts) (the model) and
// placeKettles(points, opts) (a group of kettles on the ground at [{e, n, yaw}] local metres).
import * as THREE from 'three';

export const KETTLE_LABEL = 'Holiday red kettle';
export const KETTLE_DESC = 'Bell ringers collect donations outside the stores during the holiday season.';
export const KETTLE_HOURS = { open: 10, close: 18 };    // store hours, sim time of day (hours)
export const SQUARE_HOURS = { open: 12, close: 17 };    // Merry Market opens at noon; daylight ends about 5 pm
const DAY = 86400000;

// local metres (ENU, geo.js); yaw about +y, model front -z faces out from the store. Door spots: the main facade
// edge of each anchor building (OSM way, ODbL) facing its parking lot, 2.2 m out on the sidewalk and 3 m to the side.
export const KETTLE_SITES = [
  // Riverton Commons (OSM 551700926), the largest center: both Walmart entrances (way 389125275, facade edges 31 / 39)
  { center: 'Riverton Commons', store: 'anchor store, south entrance', e: 167.6, n: 4740.7, yaw: 1.132 },
  { center: 'Riverton Commons', store: 'anchor store, north entrance', e: 199.5, n: 4809.6, yaw: 1.131 },
  // Royal Plaza (OSM 551706836): the anchor on the south side of the lot (way 458541271), north facade
  { center: 'Royal Plaza', store: 'anchor store', e: 293.1, n: -918.0, yaw: -0.09 },
  // the center west of Riverton Commons (OSM landuse=retail 551700925): its department store (way 389125380)
  { center: 'retail center off US 340/522 (west)', store: 'anchor store', e: -227.5, n: 5125.4, yaw: -0.417 },
];
// town square: the north sidewalk of East Main Street (OSM way 894727914) along the Village Commons, clear of the
// Chester Street crosswalk (way 590798251); facing the street
export const TOWN_SQUARE_KETTLES = [
  { center: 'Village Commons (town square)', store: 'Main Street sidewalk by the gazebo', e: 42.6, n: 0.4, yaw: 2.698 },
  { center: 'Village Commons (town square)', store: 'Main Street sidewalk east of the gazebo', e: 52.0, n: -3.0, yaw: 2.836 },
];

// ---------------------------------------------------------------- calendar
export function thanksgivingUTC(y) {
  const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay();
  return Date.UTC(y, 10, 1 + ((4 - nov1 + 7) % 7) + 21);
}
export function firstSaturdayOfDecember(y) {
  const dec1 = new Date(Date.UTC(y, 11, 1)).getUTCDay();
  return Date.UTC(y, 11, 1 + ((6 - dec1 + 7) % 7));
}
// season: the day after Thanksgiving through December 24 (inclusive)
export function kettleSeason(y, m, d) {
  const t = Date.UTC(y, m - 1, d);
  return t >= thanksgivingUTC(y) + DAY && t <= Date.UTC(y, 11, 24);
}
export function isTownSquareDay(y, m, d) { return Date.UTC(y, m - 1, d) === firstSaturdayOfDecember(y); }
// what is out right now: { stores, square }
export function kettlesOut(y, m, d, tod, night = false) {
  const h = ((+tod % 24) + 24) % 24;
  const inH = (w) => !night && h >= w.open && h < w.close;
  return { stores: kettleSeason(y, m, d) && inH(KETTLE_HOURS), square: isTownSquareDay(y, m, d) && inH(SQUARE_HOURS) };
}

// ---------------------------------------------------------------- the model
const lam = (color, o = {}) => new THREE.MeshLambertMaterial({ color, ...o });
const phong = (color, o = {}) => new THREE.MeshPhongMaterial({ color, shininess: 60, specular: 0x444444, ...o });
let MATS = null;
function mats() {
  return MATS ||= {
    red: phong(0xc8102e, { shininess: 80, specular: 0x666666 }), stand: lam(0x26282b), lid: lam(0x3a3c40), chain: lam(0x8c8f93),
    bell: phong(0xd2a63a, { shininess: 110, specular: 0xffffff }), handle: lam(0x1d1d1d), coat: lam(0x2b3550), apron: lam(0xb3141e),
    pants: lam(0x2a2a30), shoes: lam(0x1a1714), skin: lam(0xd9a884), hat: lam(0xa3121c), pom: lam(0xf2f2f2), glove: lam(0x1f1f22),
  };
}
function rod(a, b, r, mat, seg = 6) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return new THREE.Mesh(g, mat);
}
function handBell(M, seg = 12) {
  const g = new THREE.Group(); g.name = 'hand-bell';
  const prof = [[0.0, 0.0], [0.055, 0.0], [0.05, 0.015], [0.035, 0.05], [0.028, 0.085], [0.012, 0.095], [0.0, 0.096]].map(([r, y]) => new THREE.Vector2(r, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, seg), M.bell));
  const h = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.09, 6), M.handle); h.position.y = 0.14; g.add(h);
  return g;
}
// a generic bell ringer, ~1.72 m, facing -z, holding the bell up in the right hand (+x); low poly
function bellRinger(M, seg = 8) {
  const g = new THREE.Group(); g.name = 'bell-ringer';
  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.8, seg), M.pants); leg.position.set(sx * 0.1, 0.42, 0); g.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.24), M.shoes); shoe.position.set(sx * 0.1, 0.035, -0.04); g.add(shoe);
  }
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.235, 0.66, seg), M.coat); torso.position.y = 1.13; g.add(torso);
  const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.25, 0.16, seg), M.coat); hem.position.y = 0.76; g.add(hem);
  const apron = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.62, 0.02), M.apron); apron.position.set(0, 1.0, -0.235); apron.rotation.x = -0.04; g.add(apron);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.08, 6), M.skin); neck.position.y = 1.5; g.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, seg + 2, 6), M.skin); head.position.y = 1.62; head.scale.set(1, 1.12, 1); g.add(head);
  const hat = new THREE.Mesh(new THREE.SphereGeometry(0.118, seg + 2, 4, 0, Math.PI * 2, 0, Math.PI / 2), M.hat); hat.position.y = 1.66; g.add(hat);
  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 4), M.pom); pom.position.y = 1.79; g.add(pom);
  // left arm down
  g.add(rod(new THREE.Vector3(-0.24, 1.4, 0), new THREE.Vector3(-0.28, 0.92, -0.02), 0.055, M.coat, seg));
  const gl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), M.glove); gl.position.set(-0.28, 0.88, -0.02); g.add(gl);
  // right arm on a shoulder pivot, raised forward with the bell (swings when animated)
  const arm = new THREE.Group(); arm.name = 'bell-arm'; arm.position.set(0.24, 1.4, 0);
  arm.add(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.06, -0.26, -0.12), 0.055, M.coat, seg));
  arm.add(rod(new THREE.Vector3(0.06, -0.26, -0.12), new THREE.Vector3(0.08, -0.12, -0.38), 0.048, M.coat, seg));
  const gr = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), M.glove); gr.position.set(0.08, -0.1, -0.41); arm.add(gr);
  const bell = handBell(M); bell.rotation.x = Math.PI; bell.position.set(0.08, -0.08, -0.41); arm.add(bell);
  g.add(arm);
  g.userData.arm = arm;
  return g;
}
// redKettle({ ringer, lod }) -> Group: tripod stand, hanging red kettle with a slotted lid, hand bell (held by the
// ringer beside the stand, or resting on the lid without one). Front -z, feet on y = 0.
export function redKettle({ ringer = true, lod = 'near' } = {}) {
  const M = mats(), near = lod !== 'far', seg = near ? 16 : 8;
  const g = new THREE.Group(); g.name = 'red-kettle';
  const apex = new THREE.Vector3(0, 1.62, 0);
  for (const a of [Math.PI / 2, Math.PI / 2 + 2.094, Math.PI / 2 + 4.189]) {
    g.add(rod(apex, new THREE.Vector3(Math.cos(a) * 0.46, 0, Math.sin(a) * 0.46), 0.014, M.stand, near ? 6 : 4));
  }
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 6), M.stand); cap.position.copy(apex); g.add(cap);
  if (near) g.add(rod(new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0, 1.32, 0), 0.005, M.chain, 4));
  // the kettle: lathed bowl with a rolled rim, wire bail, slotted lid
  const prof = [[0, 0.78], [0.15, 0.785], [0.2, 0.83], [0.228, 0.92], [0.236, 1.02], [0.232, 1.07], [0.25, 1.085], [0.245, 1.1], [0.0, 1.1]].map(([r, y]) => new THREE.Vector2(r, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, seg), M.red));
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.236, 0.236, 0.012, seg), M.lid); lid.position.y = 1.104; g.add(lid);
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.004, 0.018), M.handle); slot.position.y = 1.112; g.add(slot);
  if (near) {
    const bail = new THREE.Mesh(new THREE.TorusGeometry(0.245, 0.006, 4, 16, Math.PI), M.chain);
    bail.position.y = 1.08; bail.scale.y = 0.98; g.add(bail);
  }
  if (ringer) {
    const r = bellRinger(M, near ? 8 : 5); r.position.set(0.78, 0, 0.12); r.rotation.y = -0.25; g.add(r);
    g.userData.arm = r.userData.arm;
  } else {
    const b = handBell(M); b.position.set(0.08, 1.11, 0.05); g.add(b);
  }
  g.userData.kind = 'red-kettle';
  return g;
}

// placeKettles(points, { ground(e, n) -> y, ringer, makeLabel }) -> { group, items }
// points: [{ e, n, yaw }] in local metres; with makeLabel (features.js) each kettle gets the generic floating label
export function placeKettles(points, { ground = () => 0, ringer = true, makeLabel = null } = {}) {
  const group = new THREE.Group(); group.name = 'red-kettles';
  const items = points.map((p) => {
    const obj = redKettle({ ringer });
    obj.rotation.y = p.yaw ?? 0;
    obj.position.set(p.e, ground(p.e, p.n), -p.n);
    group.add(obj);
    let label = null;
    if (makeLabel) {
      label = makeLabel(KETTLE_LABEL, 'poi');
      label.name = 'kettle-label'; label.userData.desc = KETTLE_DESC;
      label.position.set(p.e, obj.position.y + 2.6, -p.n);
      group.add(label);
    }
    obj.userData.desc = KETTLE_DESC;
    return { ...p, obj, label, phase: (p.e * 0.37 + p.n * 0.11) % 6.28 };
  });
  group.userData.items = items;
  return { group, items };
}
// re-seat kettles on the ground and swing the bells (t = seconds)
export function animateKettles(items, t, ground) {
  for (const it of items) {
    if (ground) { const y = ground(it.e, it.n); it.obj.position.y = y; if (it.label) it.label.position.y = y + 2.6; }
    const arm = it.obj.userData.arm;
    if (arm) arm.rotation.x = 0.35 * Math.sin(t * 9 + it.phase);
  }
}

function inScene(o, scene) { for (let p = o; p; p = p.parent) if (p === scene) return true; return false; }

export class RedKettles {
  constructor(app) {
    this.app = app;
    this.sets = {};
    this.key = null;
    this.out = { stores: false, square: false };
    this.makeLabel = null;
    this.external = [];      // kettles other events put up through app.kettles.placeKettles (the Merry Market)
    import('../features.js').then((m) => { this.makeLabel = m.makeLabel; }).catch(() => {});
    app.kettles = this;      // hook for other events (events/merry-market.js calls app.kettles.placeKettles)
  }

  // for other events: kettles at points ([e, n] or { e, n, yaw }; yaw defaults to facing south, toward Main Street),
  // returned as one Object3D for the caller's group. They stand on the ground, ring their bells and show only in
  // daylight (SQUARE_HOURS, not at night); the caller decides the date by showing or hiding its group.
  placeKettles(points, opts = {}) {
    const pts = points.map((p) => (Array.isArray(p) ? { e: p[0], n: p[1], yaw: p[2] ?? opts.yaw ?? Math.PI } : { yaw: opts.yaw ?? Math.PI, ...p }));
    const s = placeKettles(pts, { ground: (e, n) => this.ground(e, n), ringer: opts.ringer ?? true, makeLabel: this.makeLabel });
    s.group.name = 'red-kettles:' + (opts.id || 'event');
    this.external.push(s);
    return s.group;
  }

  ground(e, n) {
    const t = this.app.terrain;
    const d = t.drawnHeight?.(e, n);
    return d !== null && d !== undefined && Number.isFinite(d) ? d : t.height(e, n, 160);
  }

  set(name) {
    if (!this.sets[name]) {
      const pts = name === 'stores' ? KETTLE_SITES : TOWN_SQUARE_KETTLES;
      const s = placeKettles(pts, { ground: (e, n) => this.ground(e, n), makeLabel: this.makeLabel });
      s.group.name = 'red-kettles:' + name;
      s.labelled = !!this.makeLabel;
      this.sets[name] = s;
    }
    return this.sets[name];
  }

  // The drawn buildings (bld layer) come from other footprints than the OSM outlines the door spots were taken from,
  // and can reach a few metres past them. Once the building tile around a kettle is in, look from 30 m out in front
  // of the kettle back toward it at waist height; if a wall comes first, stand the kettle 1.6 m in front of that wall.
  clearOfBuilding(it) {
    const bld = this.app.bld?.group;
    if (!bld) return;
    const R = this._rc ||= { ray: new THREE.Raycaster(), o: new THREE.Vector3(), d: new THREE.Vector3(), c: new THREE.Vector3() };
    const y = this.ground(it.e, it.n) + 1.0;
    R.c.set(it.e, y, -it.n);
    const tiles = bld.children.filter((m) => m.isMesh && m.geometry && (m.geometry.boundingSphere || m.geometry.computeBoundingSphere() || m.geometry.boundingSphere)
      && R.o.copy(m.geometry.boundingSphere.center).applyMatrix4(m.matrixWorld).distanceTo(R.c) < m.geometry.boundingSphere.radius);
    if (!tiles.length) return;                      // building tile not loaded yet: try again later
    const fe = -Math.sin(it.yaw ?? 0), fn = Math.cos(it.yaw ?? 0);
    R.o.set(it.e + fe * 30, y, -(it.n + fn * 30));
    R.d.copy(R.c).sub(R.o).normalize();
    R.ray.set(R.o, R.d); R.ray.far = 31;
    const hit = R.ray.intersectObjects(tiles, false)[0];
    if (hit && hit.distance < 30) {
      const back = 30 - hit.distance;               // metres the wall stands in front of the kettle
      it.e += fe * (back + 1.6); it.n += fn * (back + 1.6); it.moved = true; it.shift = +(back + 1.6).toFixed(2);
    }
    it.clear = true;
  }

  update() {
    const app = this.app, sd = app.simDate, tod = app.settings.tod ?? 12;
    const key = `${sd.iso()}|${tod}|${!!app.night}`;
    if (key !== this.key) { this.key = key; this.out = kettlesOut(sd.y, sd.m, sd.d, tod, !!app.night); }
    const reseat = ((this.tick = (this.tick || 0) + 1) % 10) === 0;
    // kettles another event placed (the Merry Market on the square): daylight only, seated, bells ringing
    const h = ((+tod % 24) + 24) % 24, day = !app.night && h >= SQUARE_HOURS.open && h < SQUARE_HOURS.close;
    let externalUp = false;
    for (const s of this.external) {
      if (!inScene(s.group, app.scene)) continue;
      externalUp = true;
      s.group.visible = day;
      if (!day) continue;
      if (reseat) for (const it of s.items) { if (!it.clear) this.clearOfBuilding(it); const y = this.ground(it.e, it.n); it.obj.position.set(it.e, y, -it.n); if (it.label) it.label.position.set(it.e, y + 2.6, -it.n); }
      animateKettles(s.items, app.clock, null);
    }
    for (const name of ['stores', 'square']) {
      let s = this.sets[name];
      const on = this.out[name] && !(name === 'square' && externalUp);   // the Merry Market brings its own square kettles
      if (on && s && !s.labelled && this.makeLabel) { app.scene.remove(s.group); delete this.sets[name]; s = null; }   // rebuild once labels load
      if (on && !s) s = this.set(name);
      if (!s) continue;
      if (on !== !!s.group.parent) { if (on) app.scene.add(s.group); else app.scene.remove(s.group); }
      if (!on) continue;
      // re-seat each kettle whenever finer ground has loaded under it (it may be built before its tiles arrive)
      if (reseat) {
        for (const it of s.items) {
          if (!it.clear) this.clearOfBuilding(it);
          const y = this.ground(it.e, it.n);
          if (Math.abs(y - it.obj.position.y) > 0.02 || it.moved) { it.moved = false; it.obj.position.set(it.e, y, -it.n); if (it.label) it.label.position.set(it.e, y + 2.6, -it.n); }
        }
      }
      animateKettles(s.items, app.clock, null);
      const cam = app.camera.position, labels = app.settings.labels !== false;
      for (const it of s.items) if (it.label) it.label.visible = labels && Math.hypot(cam.x - it.e, cam.z + it.n) < 400;
    }
  }

  state() {
    const sd = this.app.simDate;
    return { date: sd.iso(), tod: this.app.settings.tod, night: !!this.app.night, out: { ...this.out },
      season: kettleSeason(sd.y, sd.m, sd.d), townSquareDay: isTownSquareDay(sd.y, sd.m, sd.d),
      shown: Object.fromEntries(Object.entries(this.sets).map(([k, s]) => [k, s.group.parent ? s.items.length : 0])),
      moved: Object.values(this.sets).flatMap((s) => s.items.filter((it) => it.shift).map((it) => ({ center: it.center, shift: it.shift }))),
      external: this.external.map((s) => ({ name: s.group.name, inScene: inScene(s.group, this.app.scene), visible: s.group.visible, n: s.items.length })) };
  }
}

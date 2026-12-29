// Camping for Hunger: each November a local radio station broadcasts around the clock for a week from a yellow
// school bus in the Royal Plaza Shopping Center lot on South Street, Front Royal, collecting food donations for the
// county's food pantry (docs/CAMPING-FOR-HUNGER.md has the sources). In the sim it stays generic: no station name,
// call letters, logos or people, only the 'CAMPING FOR HUNGER - FOOD DRIVE - DONATE HERE' banners.
//   - On by the calendar: every year from Monday to Saturday of the week before Thanksgiving week (CFH_SPAN days
//     from US Thanksgiving, the 4th Thursday of November), all day and all night. Nothing changes the date for it.
//   - Event mode (?event=camping-for-hunger, sim.campingForHunger({night, tour}), Landing > Events): sets the sim
//     date to that year's Thursday of the drive, afternoon or night, clear weather; ending it restores date, time of
//     day, night and weather (like events/lone-pine-day.js).
// The setup: a generic school bus (models/school-bus.js) with a mast on the roof, a pop-up canopy, folding tables,
// stacked donation boxes, a pallet of canned goods that grows over the week, a portable light tower, and two donor
// cars that pull in, park a while and leave. At night the bus windows glow, the light tower is on (a lit pool on the
// asphalt, no scene light so nothing else re-compiles) and the canopy lamp glows. Layout: camping-for-hunger-site.js.
import * as THREE from 'three';
import { schoolBus } from '../models/school-bus.js';
import { textTexture } from '../models/kit.js';
import { Car } from '../vehicles.js';
import { CFH_SITE, CFH_CLEAR } from './camping-for-hunger-site.js';
import { inClearing } from '../trees/clearing.js';

// days relative to US Thanksgiving: Monday (-10) through Saturday (-5) of the week before Thanksgiving week. Every
// published run (2016, 2020, 2022, 2023, 2025, 2026) matches; change it here only.
export const CFH_SPAN = { start: -10, end: -5 };
export const CFH_LABEL = 'Camping for Hunger (food drive)';
export const CFH_DESC = 'Each November a local radio station broadcasts around the clock for a week from a school bus here, collecting food donations.';
export const CFH_BANNER = 'CAMPING FOR HUNGER - FOOD DRIVE - DONATE HERE';
const DAY = 86400000;
const pad = (v) => String(v).padStart(2, '0');
const isoOf = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

// US Thanksgiving: the 4th Thursday of November (UTC midnight of that calendar day)
export function thanksgiving(y) {
  const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay();
  return Date.UTC(y, 10, 1 + ((4 - nov1 + 7) % 7) + 21);
}
export function cfhWindow(y, span = CFH_SPAN) {
  const tg = thanksgiving(y);
  return { start: isoOf(tg + span.start * DAY), end: isoOf(tg + span.end * DAY), days: span.end - span.start + 1 };
}
// is the drive on for a calendar day? -> { active, day (0 = first day), days }
export function cfhDay(y, m, d, span = CFH_SPAN) {
  const t = Date.UTC(y, m - 1, d), tg = thanksgiving(y);
  const day = Math.round((t - (tg + span.start * DAY)) / DAY), days = span.end - span.start + 1;
  return { active: day >= 0 && day < days, day, days };
}

// ---------------------------------------------------------------- props
const lam = (color, o = {}) => new THREE.MeshLambertMaterial({ color, ...o });
const boxAt = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
function merged(geos, mat, name) {
  const m = new THREE.Mesh(mergeAll(geos), mat); m.name = name; return m;
}
function mergeAll(geos) {
  let n = 0; for (const g of geos) n += (g.index ? g.toNonIndexed() : g).attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (let g of geos) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
function bannerMat(w, h) {
  // canvas 2048 px wide; the font fits the whole line across (about 0.6 em per capital) and at most 55 % of the height
  const ch = Math.round(2048 * h / w), fs = Math.round(Math.min(ch * 0.55, 2048 / (0.66 * CFH_BANNER.length)));
  const tex = typeof document !== 'undefined'
    ? textTexture(CFH_BANNER, { w: 2048, h: ch, fg: '#ffffff', bg: '#1f5fa8', font: `bold ${fs}px sans-serif` })
    : null;
  return lam(0xffffff, { map: tex, side: THREE.DoubleSide });
}

// a 3 m pop-up canopy (white top, blue valance with the banner on the front), facing -z
export function popupCanopy() {
  const g = new THREE.Group(); g.name = 'canopy';
  const W = 3, legH = 2.1, peak = 0.6;
  const roof = new THREE.ConeGeometry(W / Math.SQRT2, peak, 4, 1, true).rotateY(Math.PI / 4).translate(0, legH + 0.18 + peak / 2, 0);
  const top = new THREE.Mesh(roof, lam(0xf3f3ef, { side: THREE.DoubleSide })); top.name = 'canopy-top';
  const legs = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) legs.push(boxAt(0.04, legH + 0.2, 0.04, sx * (W / 2 - 0.02), (legH + 0.2) / 2, sz * (W / 2 - 0.02)));
  legs.push(boxAt(W, 0.04, 0.04, 0, legH + 0.16, -W / 2 + 0.02), boxAt(W, 0.04, 0.04, 0, legH + 0.16, W / 2 - 0.02));
  const valance = [boxAt(W, 0.25, 0.01, 0, legH + 0.06, W / 2), boxAt(0.01, 0.25, W, -W / 2, legH + 0.06, 0), boxAt(0.01, 0.25, W, W / 2, legH + 0.06, 0)];
  g.add(top, merged(legs, lam(0x9a9ea3), 'canopy-frame'), merged(valance, lam(0x1f5fa8), 'canopy-valance'));
  const front = new THREE.Mesh(new THREE.PlaneGeometry(W, 0.25), bannerMat(W, 0.25));
  front.rotation.y = Math.PI; front.position.set(0, legH + 0.06, -W / 2 - 0.006); front.name = 'banner-canopy';
  // a work lamp under the roof (glows at night)
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 6), lam(0xfff1c8, { emissive: 0x000000 }));
  lamp.position.set(0, legH + 0.05, 0); lamp.name = 'canopy-lamp';
  g.add(front, lamp);
  g.userData.lamp = lamp.material; g.userData.top = top.material;
  return g;
}

// a 6 ft plastic folding table, white top on grey legs, length along x
export function foldingTable() {
  const top = boxAt(1.83, 0.045, 0.76, 0, 0.74, 0);
  const legs = [];
  for (const sx of [-1, 1]) { legs.push(boxAt(0.03, 0.72, 0.6, sx * 0.75, 0.36, 0)); }
  const g = new THREE.Group(); g.name = 'table';
  g.add(merged([top], lam(0xf0f0ec), 'table-top'), merged(legs, lam(0x6d7075), 'table-legs'));
  return g;
}

// cardboard donation boxes, open-top look, `n` stacked in a little pile
export function boxStack(n = 4, seed = 1) {
  const geos = [];
  let r = seed * 9301 + 49297;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < n; i++) {
    const w = 0.42 + rnd() * 0.12, d = 0.3 + rnd() * 0.08, h = 0.28 + rnd() * 0.08;
    const layer = Math.floor(i / 3), k = i % 3;
    geos.push(boxAt(w, h, d, (k - 1) * 0.5 + (rnd() - 0.5) * 0.06, layer * 0.36 + h / 2, (rnd() - 0.5) * 0.08).rotateY(0));
  }
  return merged(geos, lam(0xb58a57), 'donation-boxes');
}

// pallet of canned goods: a wood pallet and case layers (5 cases a layer); setFill(f 0..1) shows the growing stack
export function cannedPallet(maxLayers = 7) {
  const g = new THREE.Group(); g.name = 'canned-pallet';
  const slats = [];
  for (let i = 0; i < 5; i++) slats.push(boxAt(1.22, 0.02, 0.16, 0, 0.135, -0.46 + i * 0.23));
  for (const x of [-0.55, 0, 0.55]) slats.push(boxAt(0.1, 0.1, 1.02, x, 0.075, 0));
  for (let i = 0; i < 3; i++) slats.push(boxAt(1.22, 0.02, 0.14, 0, 0.015, -0.44 + i * 0.44));
  g.add(merged(slats, lam(0xa98a5b), 'pallet'));
  // one case: a shrink-wrapped tray of cans (cylinders tops show as a lighter lid)
  const caseGeo = boxAt(0.38, 0.13, 0.27, 0, 0.065, 0);
  const cols = [0xc23b2e, 0xe0b234, 0x3a7d3f, 0xd9d6cf, 0x2d5e9e, 0xb5652d];
  const per = 9, n = maxLayers * per;
  const inst = new THREE.InstancedMesh(caseGeo, lam(0xffffff), n);
  inst.name = 'canned-cases';
  const m = new THREE.Matrix4(), c = new THREE.Color();
  for (let L = 0; L < maxLayers; L++) for (let i = 0; i < per; i++) {
    const ix = i % 3, iz = Math.floor(i / 3), turn = L % 2;
    const x = turn ? (iz - 1) * 0.4 : (ix - 1) * 0.4, z = turn ? (ix - 1) * 0.3 : (iz - 1) * 0.3;
    m.makeTranslation(x, 0.145 + L * 0.135, z);
    inst.setMatrixAt(L * per + i, m);
    inst.setColorAt(L * per + i, c.setHex(cols[(L * 5 + i * 7) % cols.length]));
  }
  g.add(inst);
  g.userData.setFill = (f) => {
    const k = Math.max(per, Math.round(Math.max(0, Math.min(1, f)) * n));
    inst.count = k; g.userData.cases = k; g.userData.layers = Math.ceil(k / per);
  };
  g.userData.setFill(0.1);
  return g;
}

// portable light tower: a small trailer with outriggers, a 7 m mast and four lamp heads aimed one way (-z)
export function lightTower() {
  const g = new THREE.Group(); g.name = 'light-tower';
  const body = [boxAt(1.3, 1.1, 2.4, 0, 0.95, 0), boxAt(0.08, 0.08, 1.2, 0, 0.45, -1.7)];
  for (const sx of [-1, 1]) body.push(boxAt(1.0, 0.07, 0.07, sx * 1.1, 0.3, 0.9), boxAt(1.0, 0.07, 0.07, sx * 1.1, 0.3, -0.9));
  g.add(merged(body, lam(0xd9d4c3), 'tower-trailer'));
  const tyres = [];
  for (const sx of [-1, 1]) tyres.push(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 12).rotateZ(Math.PI / 2).translate(sx * 0.75, 0.3, 0.2));
  g.add(merged(tyres, lam(0x1a1a1a), 'tower-tyres'));
  g.add(merged([boxAt(0.14, 6.2, 0.14, 0, 4.6, 0.6), boxAt(1.5, 0.08, 0.08, 0, 7.6, 0.6)], lam(0x8f9398), 'tower-mast'));
  const heads = [];
  for (const [x, y] of [[-0.55, 7.75], [0.55, 7.75], [-0.55, 7.35], [0.55, 7.35]]) heads.push(boxAt(0.42, 0.32, 0.12, x, y, 0.5));
  const lamp = lam(0xfff6dc, { emissive: 0x000000 });
  const hm = merged(heads, lamp, 'tower-lamps'); hm.rotation.x = 0; g.add(hm);
  g.userData.lamp = lamp;
  return g;
}

// short broadcast mast on the bus roof: a pole with a crossbar and two whip antennas (bus local frame)
export function roofMast() {
  const geos = [boxAt(0.07, 2.4, 0.07, 0, 1.2, 0), boxAt(0.9, 0.05, 0.05, 0, 2.2, 0), boxAt(0.02, 1.0, 0.02, -0.42, 2.7, 0), boxAt(0.02, 1.0, 0.02, 0.42, 2.7, 0),
    boxAt(0.5, 0.06, 0.5, 0, 0.03, 0), boxAt(0.25, 0.25, 0.25, 0, 2.45, 0)];
  return merged(geos, lam(0x9ea3a8), 'roof-mast');
}

// the lit pool from the light tower on the asphalt (night only); an additive radial texture flat on the ground
function lightPool(r = 16) {
  let tex = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'), grd = x.createRadialGradient(64, 64, 2, 64, 64, 63);
    grd.addColorStop(0, 'rgba(255,240,205,0.34)'); grd.addColorStop(0.45, 'rgba(255,232,190,0.16)'); grd.addColorStop(1, 'rgba(255,230,180,0)');
    x.fillStyle = grd; x.fillRect(0, 0, 128, 128);
    tex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(new THREE.CircleGeometry(r, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
  m.name = 'light-pool'; m.renderOrder = 2;
  return m;
}

// ---------------------------------------------------------------- donor cars: in from South Street, park, leave
const yawOf = (de, dn) => Math.atan2(-de, dn);   // model forward -z
function polyline(pts) {
  const seg = []; let L = 0;
  for (let i = 0; i < pts.length - 1; i++) { const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); seg.push(l); L += l; }
  return {
    L,
    at(s) {
      s = Math.max(0, Math.min(L, s));
      for (let i = 0; i < seg.length; i++) {
        if (s <= seg[i] || i === seg.length - 1) {
          const u = seg[i] ? s / seg[i] : 0, a = pts[i], b = pts[i + 1];
          return { e: a[0] + (b[0] - a[0]) * u, n: a[1] + (b[1] - a[1]) * u, yaw: yawOf(b[0] - a[0], b[1] - a[1]) };
        }
        s -= seg[i];
      }
    },
  };
}
// the aisle the donor cars pull up along (CFH_SITE.aisle, direction of travel) and the heading into their stalls
function aisleFrame() {
  const [[e0, n0], [e1, n1]] = CFH_SITE.aisle, L = Math.hypot(e1 - e0, n1 - n0);
  const a = [(e1 - e0) / L, (n1 - n0) / L], h = CFH_SITE.stallIn;
  return { a, h, e0, n0 };
}
export function donorCarPlan(stall) {
  const [se, sn] = stall, { a, h, e0, n0 } = aisleFrame();
  // Q: where the stall's entry line meets the aisle centre (stall = Q + 7 m along h)
  const q = [se - 7 * h[0], sn - 7 * h[1]];
  const t = (q[0] - e0) * a[0] + (q[1] - n0) * a[1];
  const Q = [e0 + a[0] * t, n0 + a[1] * t];
  const P = (da, dh) => [Q[0] + a[0] * da + h[0] * dh, Q[1] + a[1] * da + h[1] * dh];
  const inP = polyline([...CFH_SITE.inPath, P(-5, 0), P(0, 1.5), [se, sn]]);
  // back out down the aisle and carry on up it, or (leave: 'south', when the aisle's far end is taken) back out up
  // the aisle and drive back down it
  const k = CFH_SITE.leave === 'south' ? -1 : 1;
  const backP = polyline([[se, sn], P(0, 1.2), P(-2.5 * k, -0.4)]);
  const outP = polyline([P(-2.5 * k, -0.4), P(1.5 * k, -0.6), ...CFH_SITE.outPath]);
  // seconds: drive in at ~4 m/s, park, back out at 1.2 m/s, leave, gone a while
  const tIn = inP.L / 4, tPark = 46, tBack = backP.L / 1.2, tOut = outP.L / 4.5, tGone = 9;
  return { inP, backP, outP, tIn, tPark, tBack, tOut, tGone, period: tIn + tPark + tBack + tOut + tGone };
}
// pose of a donor car at time t: { e, n, yaw, visible, phase }
export function donorCarPose(plan, t) {
  let u = ((t % plan.period) + plan.period) % plan.period;
  if (u < plan.tIn) { const p = plan.inP.at(u * 4); return { ...p, visible: true, phase: 'in' }; }
  u -= plan.tIn;
  if (u < plan.tPark) { const p = plan.inP.at(plan.inP.L); return { ...p, visible: true, phase: 'parked' }; }
  u -= plan.tPark;
  if (u < plan.tBack) { const p = plan.backP.at(u * 1.2); return { ...p, yaw: p.yaw + Math.PI, visible: true, phase: 'back' }; }
  u -= plan.tBack;
  if (u < plan.tOut) { const p = plan.outP.at(u * 4.5); return { ...p, visible: true, phase: 'out' }; }
  return { ...plan.outP.at(plan.outP.L), visible: false, phase: 'gone' };
}

const CAR_COLORS = [0x2f4f6f, 0xbfc3c7];

export class CampingForHunger {
  constructor(app) {
    this.app = app;
    this.forced = false;     // event mode (menu / URL / API) on top of the calendar
    this.shown = false;
    this.group = null;
    this.heightsZ = 0;
    this.dayKey = null;
    this.today = { active: false, day: -1, days: 6 };
  }

  build() {
    const S = CFH_SITE, g = new THREE.Group();
    g.name = 'event:camping-for-hunger';
    this.items = [];
    const put = (obj, e, n, yaw = 0, lift = 0) => { obj.rotation.y = yaw; g.add(obj); this.items.push({ obj, e, n, lift }); return obj; };
    this.bus = put(schoolBus({ lod: 'auto' }), S.bus.e, S.bus.n, S.bus.yaw);
    const mast = roofMast(); mast.position.set(0, 3.08, 2.0); this.bus.add(mast);
    // vinyl banner tied along the bus's door side, over the middle windows
    const L = this.bus.userData.layout;
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 0.62), bannerMat(5.2, 0.62));
    banner.rotation.y = Math.PI / 2; banner.position.set(2.44 / 2 + 0.03, 2.18, (L.zC + L.zR) / 2 + 0.6); banner.name = 'banner-bus';
    this.bus.add(banner);
    this.canopy = put(popupCanopy(), S.canopy.e, S.canopy.n, S.canopy.yaw ?? 0);
    S.tables.forEach(([e, n, yaw], i) => {
      const t = put(foldingTable(), e, n, yaw);
      const b = boxStack(2 + (i % 2), 10 + i); b.position.set(-0.3, 0.765, 0); b.scale.setScalar(0.85); t.add(b);   // boxes being filled
    });
    S.boxes.forEach(([e, n, yaw], i) => put(boxStack(3 + (i % 3) * 2, i + 1), e, n, yaw ?? i * 0.4));
    this.pallet = put(cannedPallet(), S.pallet.e, S.pallet.n, S.pallet.yaw ?? 0.1);
    this.tower = put(lightTower(), S.tower.e, S.tower.n, S.tower.yaw);
    this.pool = put(lightPool(13), S.pool.e, S.pool.n, 0, 0.06);   // lit area: canopy, tables, bus door side
    this.cars = S.stalls.map((st, i) => {
      const obj = new Car({}).obj;
      obj.traverse((m) => { if (m.isMesh && m.material?.color?.getHex() === 0xb3202a) { m.material = m.material.clone(); m.material.color.setHex(CAR_COLORS[i % CAR_COLORS.length]); } });
      g.add(obj);
      return { obj, plan: donorCarPlan(st), offset: i * 37 };
    });
    g.traverse((o) => { o.userData.event = 'camping-for-hunger'; });
    this.group = g;
    this.label = null;
    // the floating label (features.js makeLabel, the place-label sprite style), loaded on demand: features.js
    // imports from ../vendor, which a static import would drag into Blueprint Hold's model graph (it serves web/js
    // one level deeper, where that path does not exist)
    if (!this.app.noLabel) {
      import('../features.js').then(({ makeLabel }) => {
        this.label = makeLabel(CFH_LABEL, 'poi');
        this.label.name = 'event-label:camping-for-hunger';
        this.label.userData = { ...this.label.userData, desc: CFH_DESC, event: 'camping-for-hunger' };
        g.add(this.label);
        this.place();
      }).catch(() => {});
    }
    this.place();
  }

  ground(e, n) {
    const t = this.app.terrain;
    const d = t.drawnHeight?.(e, n);
    return d !== null && d !== undefined && Number.isFinite(d) ? d : t.height(e, n, 160);
  }

  // everything stands on the finest loaded ground (drawn surface)
  place() {
    const t = this.app.terrain;
    for (const it of this.items) it.obj.position.set(it.e, this.ground(it.e, it.n) + it.lift, -it.n);
    this.label?.position.set(CFH_SITE.bus.e, this.ground(CFH_SITE.bus.e, CFH_SITE.bus.n) + 9.5, -CFH_SITE.bus.n);
    this.heightsZ = t.dataZAt ? t.dataZAt(CFH_SITE.bus.e, CFH_SITE.bus.n) : 99;
  }

  // The drawn buildings (bld layer) can reach metres past the OSM outlines. Once the building tile around the bus is
  // in, look in at waist and roof height from 40 m out in 16 directions (the kettles' wall check): `gap` = metres
  // from the bus's 11.6 x 2.44 m footprint to the first wall (negative = a wall overlaps the bus; Infinity = none within
  // 40 m), `propGap` = the same from the nearest prop (within 30 m). Read by sim.campingForHunger() and tests/browser/camping-for-hunger.js.
  wallCheck() {
    const bld = this.app.bld?.group, B = CFH_SITE.bus;
    if (!bld || this.wall) return;
    const rc = new THREE.Raycaster(), o = new THREE.Vector3(), d = new THREE.Vector3(), c = new THREE.Vector3(), s = new THREE.Vector3();
    const g0 = this.ground(B.e, B.n);
    c.set(B.e, g0 + 1, -B.n);
    const tiles = bld.children.filter((m) => m.isMesh && m.geometry && (m.geometry.boundingSphere || m.geometry.computeBoundingSphere() || m.geometry.boundingSphere)
      && s.copy(m.geometry.boundingSphere.center).applyMatrix4(m.matrixWorld).distanceTo(c) < m.geometry.boundingSphere.radius);
    if (!tiles.length) return;                         // building tile not loaded yet: try again later
    // nearest wall distance from (e, n) per direction [{ue, un, dist}]: a ray in from `far` out (catches a wall
    // over the point) and a ray out from the point (catches the near wall when the far end starts inside a building,
    // whose walls only face outward)
    const look = (e, n, y, far, dirs) => {
      const out = [];
      for (let i = 0; i < dirs; i++) {
        const ang = (i / dirs) * Math.PI * 2, ue = Math.sin(ang), un = Math.cos(ang);
        o.set(e + ue * far, y, -(n + un * far)); c.set(e, y, -n);
        rc.set(o, d.copy(c).sub(o).normalize()); rc.far = far;
        const hin = rc.intersectObjects(tiles, false)[0];
        rc.set(c, d.negate()); rc.far = far;
        const hout = rc.intersectObjects(tiles, false)[0];
        out.push({ ue, un, dist: Math.min(hin ? far - hin.distance : Infinity, hout ? hout.distance : Infinity) });
      }
      return out;
    };
    const F = CFH_SITE.frame?.f || [-Math.sin(B.yaw), Math.cos(B.yaw)], Rr = [F[1], -F[0]];
    let gap = Infinity;
    for (const h of [1.0, 2.5]) for (const r of look(B.e, B.n, g0 + h, 40, 16)) {
      const uf = Math.abs(r.ue * F[0] + r.un * F[1]), ur = Math.abs(r.ue * Rr[0] + r.un * Rr[1]);
      gap = Math.min(gap, r.dist - Math.min(5.8 / Math.max(uf, 1e-6), 1.22 / Math.max(ur, 1e-6)));
    }
    let propGap = Infinity;
    for (const it of this.items) {
      if (it.obj === this.bus || it.obj === this.pool) continue;
      for (const r of look(it.e, it.n, this.ground(it.e, it.n) + 1.0, 30, 8)) propGap = Math.min(propGap, r.dist);
    }
    this.wall = { gap: +gap.toFixed(2), propGap: +propGap.toFixed(2), tiles: tiles.length };
  }

  // calendar check (cached per sim date)
  checkDate() {
    const sd = this.app.simDate, key = sd.iso();
    if (key !== this.dayKey) { this.dayKey = key; this.today = cfhDay(sd.y, sd.m, sd.d); }
    return this.today;
  }

  active() { return this.forced || this.checkDate().active; }

  show(on) {
    if (on === this.shown) return;
    if (on && !this.group) this.build();
    if (on) this.app.scene.add(this.group); else if (this.group) this.app.scene.remove(this.group);
    this.shown = on;
    this.clearTrees(on);
  }

  // keep the generic trees out of the setup's footprint while it is shown (CFH_CLEAR, the landmarks' TreeLayer.clear
  // list), rebuilding the resident tree tiles under it either way
  clearTrees(on) {
    const L = this.app.trees;
    if (!L) return;
    const list = (L.clear ||= []), i = list.indexOf(CFH_CLEAR);
    if (on && i < 0) list.push(CFH_CLEAR);
    else if (!on && i >= 0) list.splice(i, 1);
    else return;
    L.rebuildClearing?.(CFH_CLEAR);
  }

  // resident generic trees (flora, gap fillers included) standing inside the clearing: 0 while shown
  treesInClearing() {
    let n = 0, fillers = 0;
    for (const t of this.app.trees?.tiles?.values() || []) {
      const T = t.trees;
      if (T) for (let i = 0; i < T.n; i++) if (inClearing([CFH_CLEAR], T.e[i], T.nn[i])) { n++; if (T.fl[i] & 128) fillers++; }
    }
    return { n, fillers };
  }

  update() {
    const app = this.app;
    this.show(this.active());
    if (!this.shown) return;
    if (this.heightsZ < 17 && (app.frameNo % 30) === 0) this.place();
    if (!this.wall && (app.frameNo % 30) === 0) this.wallCheck();
    const day = this.checkDate();
    // the pallet grows over the week: day of the drive plus the hour (a start-of-week stack outside it)
    const f = day.active ? (day.day + (app.settings.tod ?? 12) / 24) / day.days : 0.15;
    if (Math.abs((this.fill ?? -1) - f) > 0.01) { this.fill = f; this.pallet.userData.setFill(0.08 + 0.92 * f); }
    // night: bus interior, light tower, canopy lamp, lit pool on the asphalt
    const night = !!app.night;
    if (this.nightOn !== night) {
      this.nightOn = night;
      this.bus.userData.setInterior(night ? 0.85 : 0);
      this.tower.userData.lamp.emissive.setHex(night ? 0xfff2d0 : 0x000000);
      this.canopy.userData.lamp.emissive.setHex(night ? 0xffe6b0 : 0x000000);
      this.canopy.userData.top.emissive.setHex(night ? 0x3a3428 : 0x000000);
      this.pool.visible = night;
    }
    for (const c of this.cars) {
      const p = donorCarPose(c.plan, app.clock + c.offset);
      c.obj.visible = p.visible;
      if (!p.visible) continue;
      c.obj.position.set(p.e, this.ground(p.e, p.n), -p.n);
      c.obj.rotation.y = p.yaw;
    }
    if (this.label) this.label.visible = app.settings.labels !== false;
  }

  start({ tour = false, night = false } = {}) {
    const app = this.app;
    if (!this.forced) {
      this.prev = { date: app.simDate.iso(), tod: app.settings.tod, night: app.settings.night };
      const w = cfhWindow(app.simDate.y);
      app.simDate.set(isoOf(Date.parse(w.start + 'T00:00:00Z') + 3 * DAY));   // Thursday of the drive
      this.forced = true;
      app.weather.modeDefaults(0, 0);   // clear November day (the user's saved weather comes back on stop)
      document.body.classList.add('event-camping-for-hunger');
    }
    app.settings.tod = night ? 20.5 : 14; app.settings.night = !!night; app.applySettings();
    this.banner(`Camping for Hunger · ${app.simDate.label()} · food drive at the Royal Plaza Shopping Center, Front Royal`);
    this.update();
    if (tour) app.startTour('camping-for-hunger');
    else if (!app.tourState) { app.stopTour(); app.startFree({ e: CFH_SITE.bus.e, n: CFH_SITE.bus.n, ...CFH_SITE.view }); }
    return true;
  }

  stop() {
    const app = this.app;
    if (!this.forced) return false;
    this.forced = false;
    app.simDate.set(this.prev.date);
    app.settings.tod = this.prev.tod; app.settings.night = this.prev.night; app.applySettings();
    app.weather.restoreSaved();
    document.body.classList.remove('event-camping-for-hunger');
    this.banner(null);
    this.update();
    return true;
  }

  banner(text) {
    let el = document.getElementById('eventBanner');
    if (!el && text) {
      el = document.createElement('div'); el.id = 'eventBanner'; el.className = 'glass';
      el.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);padding:6px 14px;font:600 14px system-ui,sans-serif;z-index:5;pointer-events:none';
      document.body.append(el);
    }
    if (el) { el.textContent = text || ''; el.hidden = !text; el.title = text ? CFH_DESC : ''; }
  }

  state() {
    const sd = this.app.simDate, w = cfhWindow(sd.y);
    return { forced: this.forced, shown: this.shown, date: sd.iso(), window: w, today: { ...this.checkDate() }, night: !!this.app.night,
      label: CFH_LABEL, desc: CFH_DESC, heightsZ: this.heightsZ, wall: this.wall || null, trees: this.treesInClearing(),
      pallet: this.pallet ? { cases: this.pallet.userData.cases, layers: this.pallet.userData.layers } : null,
      bus: this.bus ? { e: CFH_SITE.bus.e, n: CFH_SITE.bus.n, y: this.bus.position.y, interior: this.bus.userData.interior } : null,
      cars: this.cars ? this.cars.map((c) => ({ visible: c.obj.visible, e: c.obj.position.x, n: -c.obj.position.z })) : [] };
  }
}

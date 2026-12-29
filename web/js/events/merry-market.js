// Merry Market + Christmas Parade ("Christmas on Main"): the Front Royal-Warren County Chamber of Commerce's day
// downtown on the first Saturday of December (docs/EVENTS-DECEMBER.md has the sources):
//   - Merry Market: vendor tents around the gazebo in the Village Commons (Town calendar: "Main Street & Chester
//     Street"; listing: "Village Commons Gazebo"), market noon to 7 pm (2026; 11 am to 7 pm in 2025);
//   - the parade at 4 pm along the Chamber's published route: line up on Luray Avenue, right onto Main Street, east on
//     Main Street to Chester Street, north on Chester Street to 3rd Street, east on 3rd Street, disband at the Warren
//     County Government Center. Here: generic floats on decorated flatbeds (winter, gifts, gingerbread, tree, candy),
//     three marching-band blocks, fire engines with flashing light bars, classic cars, and Santa's float last; people
//     along the curbs of Main and Chester Streets;
//   - 2 red kettle stands at the square (Lewis: kettles "appear at the town square during the merry market and
//     christmas parade"), through placeKettles() from the kettle helper's module when it exists (TODO hook below).
// Auto on the date: tents, kettles and the crowd all day; the procession runs from 3:30 pm (or with the night
// setting on). Forced (Events / ?event=merry-market): 4 pm, clear, dusk deepens to about 5:25 pm as the parade goes.
// No real names of businesses, groups or people anywhere. Layout points are local metres (ENU) from OSM (ODbL).
import * as THREE from 'three';
import { registerEvent, RecurringEvent, nthWeekday, isoOf, groundY, yawFacing } from './recurring.js';
import { Crowd, curbLine, rnd } from './crowd.js';
import { TENTS, GAZEBO, tentGeometries } from './lone-pine-day.js';
import { paradeFloat, fireTruck, classicCar, animateParadeUnit, CLASSIC_COLORS } from '../models/parade-floats.js';
import { marchingBand, animateBand } from '../models/marching-band.js';

// first Saturday of December (Town of Front Royal 2017 police notice: Dec 2, 2017; Chamber 2025: Dec 6, 2025; Town
// calendar and news 2026: Dec 5, 2026; Virginia Tourism: "Recurring on the 1st Saturday of December")
export const merryMarketDate = (y) => isoOf(y, 12, nthWeekday(y, 12, 6, 1));

// Parade route (OSM centrelines, ODbL): Luray Avenue way 215163017 (last block) -> West Main Street way 20548857 ->
// East Main Street way 215166820 -> Chester Street way 20535207 -> East 3rd Street way 20550704, ending beside the
// Warren County Government Center (OSM way 458388644).
export const PARADE_ROUTE = [
  [-409.2, 11.8], [-391.7, 37.3], [-379.4, 55.0], [-372.6, 66.9], [-367.0, 81.0],
  [-341.1, 72.5], [-319.0, 66.8], [-272.1, 57.7], [-263.7, 56.0],
  [-225.9, 48.2], [-193.3, 41.5], [-154.7, 33.3], [-104.6, 22.0], [-15.5, 3.2], [10.8, -2.9], [30.7, -6.0],
  [30.3, 0.2], [30.0, 6.6], [24.8, 17.7], [13.1, 39.4], [-6.8, 76.1], [-15.5, 92.4], [-29.7, 119.2], [-39.3, 137.4],
  [-82.7, 218.1], [-102.3, 254.1], [-134.6, 315.8], [-165.0, 372.8], [-199.6, 437.2], [-227.5, 489.0], [-262.7, 551.9],
  [-255.2, 554.9], [-206.1, 575.7], [-172.6, 589.1], [-150.0, 592.5],
];
export const MAIN_CHESTER = [30.7, -6.0];
// cross streets on the route (people leave the corners clear)
const CORNERS = [[-263.7, 56], [-226, 48], [-105, 22], [-13, 3], [30.7, -6], [53, -10], [-7, 76], [-39, 137], [-88, 229], [-171, 385], [-206, 576], [-173, 589]];
// red kettle stands at the square: the East Main Street sidewalk in front of the Village Commons and gazebo (the same
// two spots as TOWN_SQUARE_KETTLES in the kettle helper's events/red-kettles.js, feature/camping-for-hunger)
export const KETTLE_POINTS = [[42.6, 0.4], [52.0, -3.0]];
// the market: Lone Pine Day's lawn tents around the gazebo (Chester Street is the parade route that day)
export const MARKET_TENTS = TENTS.filter((t) => t[2] === 'p');
const CANOPY = [0xc81d25, 0xf2f2ee, 0x1f6b34, 0xf2f2ee, 0x8e1b22, 0x2f5d3a, 0xe9e2cf, 0xc81d25];

// the procession, front to back (generic only)
export const UNITS = [
  ['fire', { ladder: true }], ['fire', { ladder: false }], ['car', 0], ['band', { jacket: 0x7d1420, trim: 0xf2efe6 }],
  ['float', 'winter'], ['car', 1], ['float', 'gifts'], ['band', { jacket: 0x1d2d5a, trim: 0xd8b04a, plume: 0xd8b04a }],
  ['float', 'gingerbread'], ['car', 2], ['car', 3], ['float', 'tree'], ['fire', { ladder: false }], ['float', 'candy'],
  ['band', { jacket: 0x1f4d2e, trim: 0xf2efe6 }], ['car', 4], ['float', 'santa'],
];
export const PARADE_SPEED = 1.5;   // m/s, a walking pace
const GAP = 8;

// ---------------------------------------------------------------- polyline helpers
function chaikin(pts, iters = 2) {
  let p = pts;
  for (let k = 0; k < iters; k++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1];
      q.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}
export class Path {
  constructor(pts) {
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.length = this.cum[this.cum.length - 1];
  }
  at(s) {
    s = Math.max(0, Math.min(this.length, s));
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.cum[mid] <= s) lo = mid; else hi = mid; }
    const a = this.pts[lo], b = this.pts[hi], L = this.cum[hi] - this.cum[lo] || 1, u = (s - this.cum[lo]) / L;
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, (b[0] - a[0]) / L, (b[1] - a[1]) / L];
  }
  // arc length of the point nearest (e, n)
  project(e, n) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < this.pts.length - 1; i++) {
      const [ax, ay] = this.pts[i], [bx, by] = this.pts[i + 1], vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1;
      const u = Math.max(0, Math.min(1, ((e - ax) * vx + (n - ay) * vy) / L2));
      const d = Math.hypot(e - ax - u * vx, n - ay - u * vy);
      if (d < bd) { bd = d; best = this.cum[i] + u * Math.sqrt(L2); }
    }
    return best;
  }
}

export class MerryMarketParade extends RecurringEvent {
  constructor(app) {
    super(app);
    Object.assign(this, {
      id: 'merry-market', title: 'Merry Market + Christmas Parade', when: 'first Saturday of December',
      where: 'Merry Market at the gazebo, parade at 4 pm on Main and Chester Streets, downtown Front Royal',
      hour: 16, night: false, tourId: 'merry-market-parade', tourLabel: 'camera tour following the parade',
    });
    this.path = new Path(chaikin(PARADE_ROUTE));
    this.t = 0;
    this.head0 = null;
  }
  dateOf(y) { return merryMarketDate(y); }
  view() { return { e: 38, n: 12, dist: 75, yaw: -0.64, pitch: 0.45 }; }   // from the south-east: market, corner, parade

  build() {
    const g = this.group = new THREE.Group();
    // market tents (Lone Pine Day tent geometry), holiday canopy colours, a bulb string on each valance
    const tg = tentGeometries(), n = MARKET_TENTS.length;
    this.tentMeshes = [
      new THREE.InstancedMesh(tg.canopy, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), n),
      new THREE.InstancedMesh(tg.frame, new THREE.MeshLambertMaterial({ color: 0x8a8d90 }), n),
      new THREE.InstancedMesh(tg.table, new THREE.MeshLambertMaterial({ color: 0xffffff }), n),
      new THREE.InstancedMesh(tentBulbs(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), n),
    ];
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this.tentMeshes[0].setColorAt(i, c.setHex(CANOPY[(i * 5 + 1) % CANOPY.length]));
      this.tentMeshes[2].setColorAt(i, c.setHex([0xf4f1ea, 0x8e1b22, 0x2f5d3a][i % 3]));
    }
    this.tentMeshes.forEach((m, i) => { m.name = ['market-tents', 'market-tent-frames', 'market-tables', 'market-tent-bulbs'][i]; g.add(m); });
    // people: market shoppers on the lawn, spectators along the curbs
    const shoppers = [];
    for (let i = 0; shoppers.length < 70 && i < 2000; i++) {
      const a = rnd(i, 11) * Math.PI * 2, r = 6 + rnd(i, 12) * 22, e = GAZEBO[0] + Math.cos(a) * r, nn = GAZEBO[1] + Math.sin(a) * r;
      if (nn < -2 || MARKET_TENTS.some(([te, tn]) => Math.hypot(te - e, tn - nn) < 2.6) || Math.hypot(e - GAZEBO[0], nn - GAZEBO[1]) < 4.5) continue;
      shoppers.push([e, nn, rnd(i, 13) * 6.28, rnd(i, 14) < 0.2 ? 'c' : 'a']);
    }
    const nearCorner = (e, nn) => CORNERS.some(([ce, cn]) => Math.hypot(ce - e, cn - nn) < 9) || KETTLE_POINTS.some(([ke, kn]) => Math.hypot(ke - e, kn - nn) < 1.8);
    const main = PARADE_ROUTE.slice(8, 16), chester = PARADE_ROUTE.slice(16, 26);
    this.shoppers = new Crowd(shoppers, { seed: 5, name: 'market-shoppers' });
    this.spectators = new Crowd([
      ...curbLine(main, { offset: 5.3, side: 1, seed: 21, skip: nearCorner }), ...curbLine(main, { offset: 5.3, side: -1, seed: 22, skip: nearCorner }),
      ...curbLine(chester, { offset: 4.7, side: 1, seed: 23, skip: nearCorner }), ...curbLine(chester, { offset: 4.7, side: -1, seed: 24, skip: nearCorner }),
    ], { seed: 9, name: 'parade-spectators' });
    g.add(this.shoppers.group, this.spectators.group);
    // the procession
    this.parade = new THREE.Group(); this.parade.name = 'parade';
    let off = 0;
    this.units = UNITS.map(([kind, arg], i) => {
      const obj = kind === 'fire' ? fireTruck(arg) : kind === 'car' ? classicCar({ color: CLASSIC_COLORS[arg % CLASSIC_COLORS.length] })
        : kind === 'band' ? marchingBand(arg) : paradeFloat({ theme: arg, seed: i });
      const len = obj.userData.length;
      const u = { obj, kind, len, off: off + len / 2 };
      off += len + GAP;
      this.parade.add(obj);
      return u;
    });
    this.procession = off - GAP;
    g.add(this.parade);
    // Kettles: the kettle helper's events/red-kettles.js (RedKettles as app.redKettles, on feature/camping-for-hunger,
    // not on master yet) draws these two town-square kettles itself on this date, noon to 5 pm, so nothing is added
    // here when it is present (adding ours too would double them). TODO(kettles): if that module lands without its
    // town-square set, draw them here with its placeKettles(KETTLE_POINTS.map(([e, n]) => ({ e, n, yaw: 2.7 })),
    // { ground: (e, n) => groundY(this.app, e, n) }).group.
  }

  place() {
    const app = this.app, m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    let zmin = 99;
    MARKET_TENTS.forEach(([e, n], i) => {
      zmin = Math.min(zmin, app.terrain.dataZAt?.(e, n) ?? 0);
      q.setFromAxisAngle(up, yawFacing(GAZEBO[0] - e, GAZEBO[1] - n));   // open front toward the gazebo
      m.compose(p.set(e, groundY(app, e, n) - 0.05, -n), q, s);
      for (const mm of this.tentMeshes) mm.setMatrixAt(i, m);
    });
    for (const mm of this.tentMeshes) { mm.instanceMatrix.needsUpdate = true; mm.computeBoundingSphere(); }
    zmin = Math.min(zmin, this.shoppers.place(app), this.spectators.place(app));
    this.heightsZ = zmin;
  }

  paradeOn() { return this.shown === 'forced' || this.app.settings.night || this.app.settings.tod >= 15.5; }
  // arc length of the head of the procession: forced = from where start() put it; auto = from the hour (4 pm start)
  head() {
    const cycle = this.path.length + this.procession + 60;
    const h0 = this.shown === 'forced' && this.head0 !== null ? this.head0 : (this.app.settings.tod - 16) * 3600 * PARADE_SPEED;
    return ((h0 + PARADE_SPEED * this.t) % cycle + cycle) % cycle;
  }
  onStart() {
    this.t = 0;
    this.duskT = 0;
    // lead units just past the Main / Chester corner, bands and floats coming along Main Street past the gazebo
    this.head0 = this.path.project(...MAIN_CHESTER) + 70;
  }
  onHide() { this.head0 = null; }

  update(dt) {
    this.t += dt;
    const on = this.paradeOn();
    this.parade.visible = on;
    if (on) this.poseUnits();
    if (this.shown === 'forced' && !this.app.settings.night) {   // dusk falls as the parade goes (4:00 -> ~5:25 pm)
      this.duskT += dt;
      if ((this.app.frameNo % 10) === 0) this.app.setTimeOfDay(Math.min(17.42, this.hour + this.duskT / 3600 * 60));
    }
  }
  poseUnits() {
    const app = this.app, P = this.path, head = this.head(), X = new THREE.Vector3(1, 0, 0), up = new THREE.Vector3(0, 1, 0);
    const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();
    for (const u of this.units) {
      const s = head - u.off;
      const vis = s + u.len / 2 > 0 && s - u.len / 2 < P.length;
      u.obj.visible = vis;
      u.s = s;
      if (!vis) continue;
      const f = P.at(s + u.len * 0.4), b = P.at(s - u.len * 0.4), c = P.at(s);
      const hf = groundY(app, f[0], f[1]), hb = groundY(app, b[0], b[1]);
      q1.setFromAxisAngle(up, yawFacing(f[0] - b[0], f[1] - b[1]));
      q2.setFromAxisAngle(X, Math.atan2(hf - hb, u.len * 0.8));
      u.obj.quaternion.copy(q1).multiply(q2);
      u.obj.position.set(c[0], (hf + hb) / 2, -c[1]);
      if (u.kind === 'band') animateBand(u.obj, this.t); else animateParadeUnit(u.obj, this.t);
    }
  }
  santa() { return this.units[this.units.length - 1]; }
  stats() {
    const vis = this.units?.filter((u) => u.obj.visible).length ?? 0;
    return { tents: MARKET_TENTS.length, units: this.units?.length ?? 0, unitsVisible: vis, paradeOn: this.group ? this.paradeOn() : false,
      head: this.units ? +this.head().toFixed(1) : null, routeLength: +this.path.length.toFixed(1), procession: this.procession ? +this.procession.toFixed(1) : null,
      spectators: this.spectators?.points.length ?? 0, kettlesBy: this.app.redKettles ? 'red-kettles.js' : 'none yet (TODO hook)' };
  }

  // Camera tour: over the market, then alongside the procession from the fire engines back to Santa's float, ending
  // on Santa passing the crowd.
  tour() {
    const ev = this;
    return {
      vehicle: 'free', dur: 80, title: 'Christmas Parade: along the procession to Santa',
      start() { if (ev.shown !== 'forced') ev.app.recurring.start(ev.id); },
      apply(v, t) {
        const app = ev.app, cam = app.camera, P = ev.path;
        if (!ev.units) return null;
        ev.poseUnits();
        const head = ev.head(), tail = ev.santa();
        let pos, look;
        if (t < 10) {   // over the Commons: market tents, the crowd, the parade coming up Main Street
          const k = t / 10;
          const c = P.at(P.project(...MAIN_CHESTER));
          pos = [GAZEBO[0] + 70 - 30 * k, GAZEBO[1] - 60 + 10 * k, 55 - 20 * k];
          look = [c[0] - 40 * k, c[1] + 10, 2];
        } else {
          const k = Math.min(1, (t - 10) / 58), sk = k * k * (3 - 2 * k);
          const sCam = head - 4 - sk * (tail.off - 4);
          const c = P.at(sCam), side = [-c[3], c[2]];   // left of travel, over the curb (buildings stand 5-9 m out)
          const d = 3.6, h = 7.5 - 2.5 * sk;
          pos = [c[0] + side[0] * d - c[2] * 7, c[1] + side[1] * d - c[3] * 7, h];
          const a = P.at(sCam + 4);
          look = [a[0], a[1], 1.6];
        }
        const gy = groundY(app, pos[0], pos[1]);
        cam.up.set(0, 1, 0);
        cam.position.set(pos[0], gy + pos[2], -pos[1]);
        cam.lookAt(look[0], groundY(app, look[0], look[1]) + look[2], -look[1]);
        app.free = { ...(app.free || {}), e: look[0], n: look[1], dist: 30, yaw: 0, pitch: 0.3 };
        return null;
      },
    };
  }
}

// bulbs on a tent valance: 3 per side, alternating colours (vertex colours, one geometry per tent instance)
function tentBulbs() {
  const W = 3, y = 2.12, cols = [0xff3b30, 0x34c759, 0xffd60a, 0xffffff], pos = [], col = [], c = new THREE.Color();
  const sphere = new THREE.SphereGeometry(0.06, 5, 3).toNonIndexed(), sp = sphere.attributes.position;
  let k = 0;
  for (let side = 0; side < 4; side++) for (let i = 0; i < 4; i++) {
    const t = -W / 2 + (i + 0.5) * (W / 4), o = W / 2 + 0.02;
    const [x, z] = [[t, -o], [o, t], [-t, o], [-o, -t]][side];
    c.setHex(cols[k++ % cols.length]);
    for (let j = 0; j < sp.count; j++) { pos.push(sp.getX(j) + x, sp.getY(j) + y, sp.getZ(j) + z); col.push(c.r, c.g, c.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

registerEvent((app) => new MerryMarketParade(app));

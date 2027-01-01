// Vehicles: car, airplane, train, canoe. Each exposes obj (THREE.Object3D), step(dt, input), pose for the cameras,
// speed (m/s) and a HUD line. Headings are compass radians (0 = north, clockwise); local frame E/N, world z = -N.
import * as THREE from 'three';
import { RouteRibbon, stripGeometry } from './routes.js';
import { planeV2LOD } from './models/plane-v2.js';
import { PROP_RPM } from './models/prop-disc.js';
import { stepFlaps, moveFlaps, flapAero, flapOverspeed } from './flaps.js';

const G = 9.81;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

function mat(color, opts = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...opts }); }
function box(w, h, d, m) { const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }

// place a vehicle object: position (e, y, n) with heading, pitch (nose up +), roll (right wing down +)
function pose(obj, e, y, n, heading, pitch = 0, roll = 0) {
  obj.position.set(e, y, -n);
  obj.rotation.order = 'YXZ';
  obj.rotation.set(pitch, -heading, -roll);
}

class Vehicle {
  constructor(ctx) {
    this.ctx = ctx;
    this.obj = new THREE.Group();
    this.e = 0; this.n = 0; this.y = 0;
    this.heading = 0; this.pitch = 0; this.roll = 0;
    this.speed = 0;
    this.message = '';
    this.camDist = 10; this.camHeight = 3.5; this.cockpit = new THREE.Vector3(0, 1.2, 0);
  }
  forward() { return [Math.sin(this.heading), Math.cos(this.heading)]; }
  // height hint = the vehicle's own height (3 m deck rule); right after a teleport (settleTop) any deck counts, so
  // a car dropped on a bridge lands on its deck, not on the river bank under it
  ground(e, n) {
    const T = this.ctx.terrain;
    if (this.settleTop) { const h = T.height(e, n, NaN); if (!Number.isNaN(h)) return h; }   // NaN = no data yet
    return T.height(e, n, this.y);
  }
  dispose() {}
  extraObjects() { return []; }
  update() {}
}

// ---------------------------------------------------------------- car
export class Car extends Vehicle {
  constructor(ctx) {
    super(ctx);
    this.kind = 'car';
    this.title = 'Car';
    const body = mat(0xb3202a), dark = mat(0x1d1f22), glass = mat(0x24374a), light = mat(0xfff3c4, { emissive: 0x665a30 });
    const g = this.obj;
    const b1 = box(1.85, 0.62, 4.4, body); b1.position.y = 0.62; g.add(b1);
    const b2 = box(1.6, 0.55, 2.3, glass); b2.position.set(0, 1.18, 0.25); g.add(b2);
    const roof = box(1.55, 0.08, 2.0, body); roof.position.set(0, 1.48, 0.3); g.add(roof);
    for (const [x, z] of [[-0.85, -1.4], [0.85, -1.4], [-0.85, 1.35], [0.85, 1.35]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 14), dark);
      w.rotation.z = Math.PI / 2; w.position.set(x, 0.36, z); g.add(w);
    }
    for (const x of [-0.6, 0.6]) { const l = box(0.35, 0.14, 0.05, light); l.position.set(x, 0.72, -2.21); g.add(l); }
    const tail = mat(0x900000, { emissive: 0x400000 });
    for (const x of [-0.6, 0.6]) { const l = box(0.35, 0.14, 0.05, tail); l.position.set(x, 0.75, 2.21); g.add(l); }
    this.lampMats = { head: light, tail };   // headlights.js: lamps on at night / in fog, brake lights
    this.camDist = 9; this.camHeight = 3.2; this.cockpit.set(-0.35, 1.25, -0.1);
    this.vmax = 45;   // m/s (~100 mph)
    this.snap = false;
    this.road = null;
  }

  spawn(e, n, heading) {
    this.e = e; this.n = n; this.heading = heading; this.speed = 0;
    this.y = this.ground(e, n);
  }

  step(dt, inp) {
    const v = this.speed;
    let a = 0;
    if (inp.throttle > 0) a = (v < 0 ? 9 : 5.5 * (1 - Math.max(0, v) / this.vmax)) * inp.throttle;
    else if (inp.throttle < 0) a = (v > 0.5 ? 10 : (v > -8 ? 3.5 : 0)) * inp.throttle;
    if (inp.brake) a += -Math.sign(v) * 11;
    this.braking = !!inp.brake || (inp.throttle < 0 && v > 0.5);
    // grade
    const [fx, fy] = this.forward();
    const hf = this.ground(this.e + fx * 2, this.n + fy * 2), hb = this.ground(this.e - fx * 2, this.n - fy * 2);
    const slope = Math.atan2(hf - hb, 4);
    a -= G * Math.sin(slope) * 0.6;
    a -= 0.00042 * v * Math.abs(v) + 0.25 * Math.sign(v);
    this.speed = v + a * dt;
    if (Math.abs(this.speed) < 0.15 && inp.throttle === 0) this.speed = 0;
    // steering: tighter at low speed
    const steerRate = inp.steer * clamp(this.speed / 5, -1, 1) * (1.5 / (1 + Math.abs(this.speed) / 16));
    this.heading = wrap(this.heading + steerRate * dt);
    // road assist: align with the nearest road centreline and pull toward it
    this.road = this.ctx.vec ? this.ctx.vec.nearestRoad(this.e, this.n, this.snap ? 14 : 40) : null;
    if (this.snap && this.road && Math.abs(this.speed) > 1.5 && this.road.d < 14) {
      let th = Math.atan2(this.road.tx, this.road.ty);
      if (Math.abs(wrap(th - this.heading)) > Math.PI / 2) th = wrap(th + Math.PI);
      const k = Math.abs(inp.steer) > 0.3 ? 0.4 : 2.2;
      this.heading = wrap(this.heading + wrap(th - this.heading) * Math.min(1, k * dt));
      const pull = Math.min(1, 1.2 * dt);
      this.e += (this.road.px - this.e) * pull * 0.5;
      this.n += (this.road.py - this.n) * pull * 0.5;
    }
    const [gx, gy] = this.forward();
    this.e += gx * this.speed * dt;
    this.n += gy * this.speed * dt;
    this.groundPose(dt);
  }

  groundPose(dt) {
    const [hx, hy] = this.forward();
    const pF = this.ground(this.e + hx * 1.4, this.n + hy * 1.4), pB = this.ground(this.e - hx * 1.4, this.n - hy * 1.4);
    const pR = this.ground(this.e + hy * 0.9, this.n - hx * 0.9), pL = this.ground(this.e - hy * 0.9, this.n + hx * 0.9);
    const k = Math.min(1, 8 * dt);
    this.pitch += (Math.atan2(pF - pB, 2.8) - this.pitch) * k;
    this.roll += (Math.atan2(pL - pR, 1.8) - this.roll) * k;
    // wheel average, but never below the ground right under the car (on a crest the average of four slopes dips
    // into it by up to ~0.15 m: ramp tops, the rim of an underpass cut)
    this.y = Math.max((pF + pB + pR + pL) / 4, this.ground(this.e, this.n));
    pose(this.obj, this.e, this.y, this.n, this.heading, this.pitch, this.roll);
  }

  hud() {
    return this.road ? this.road.name : '';
  }
}

// ---------------------------------------------------------------- airplane
// The player airplane draws the v2 model (models/plane-v2.js: four LOD levels, hinged control surfaces, doors, lights)
// by default; ?models=v1 (or #models=v1) brings back the original block plane for one page load.
export const PLANE_MODELS_DEFAULT = 'v2';
export function planeModels() {
  const q = typeof location !== 'undefined' ? /[?&#]models=(v1|v2)\b/.exec((location.search || '') + (location.hash || '')) : null;
  return q ? q[1] : PLANE_MODELS_DEFAULT;
}
// the original v1 block plane (kept as a builder: Blueprint Hold's v1 row and ?models=v1)
export function buildPlaneV1(g = new THREE.Group()) {
  const white = mat(0xf2f2ee), red = mat(0xb8242b), dark = mat(0x22262b), glass = mat(0x2b4256);
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.32, 7.6, 12), white);
  fus.rotation.x = Math.PI / 2; fus.position.set(0, 1.55, 0.6); g.add(fus);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.0, 12), white); nose.rotation.x = -Math.PI / 2; nose.position.set(0, 1.55, -3.7); g.add(nose);
  const cab = box(1.15, 0.7, 1.8, glass); cab.position.set(0, 2.15, -1.3); g.add(cab);
  const wing = box(11, 0.16, 1.55, white); wing.position.set(0, 2.55, -1.0); g.add(wing);
  for (const x of [-4.9, 4.9]) { const tip = box(1.2, 0.18, 1.56, red); tip.position.set(x, 2.55, -1.0); g.add(tip); }
  const stripe = box(1.26, 0.18, 5.5, red); stripe.position.set(0, 1.35, 0.8); stripe.scale.set(1, 1, 1); g.add(stripe);
  const hs = box(3.8, 0.1, 1.0, white); hs.position.set(0, 1.75, 4.1); g.add(hs);
  const vs = box(0.1, 1.5, 1.2, red); vs.position.set(0, 2.45, 4.1); g.add(vs);
  for (const [x, z] of [[-1.2, -0.6], [1.2, -0.6], [0, -2.9]]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 12), dark); w.rotation.z = Math.PI / 2; w.position.set(x, 0.3, z); g.add(w);
    const s = box(0.08, 0.9, 0.08, dark); s.position.set(x, 0.75, z); g.add(s);
  }
  const prop = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, 0.05), dark); prop.position.set(0, 1.55, -4.25); g.add(prop);
  return { group: g, prop };
}

export class Plane extends Vehicle {
  constructor(ctx, runway) {
    super(ctx);
    this.kind = 'plane';
    this.title = 'Airplane';
    this.runway = runway;
    this.models = ctx?.planeModels || planeModels();
    if (this.models === 'v1') {
      this.prop = buildPlaneV1(this.obj).prop;
      this.cockpit.set(-0.3, 2.25, -1.4);
    } else {
      // v2: THREE.LOD hero / near / mid / far; this.prop is a proxy whose rotation.z the model copies each frame
      // (tours spin v.prop directly), control surfaces, doors and lights follow this.ps (see poseModel)
      this.model = planeV2LOD();
      this.obj.add(this.model);
      this.prop = new THREE.Object3D();
      this.ps = { elevator: 0, aileron: 0, rudder: 0, steer: 0, flaps: 0, doors: 0, prop: 0, rpm: PROP_RPM.idle, t: 0, night: false, nav: true, strobes: true, beacon: true, landing: true };
      this.model.setPlaneState(this.ps);
      const up = this.model.update;
      this.model.update = (cam) => { this.ps.prop = this.prop.rotation.z; up(cam); };
      this.cockpit.copy(this.model.rigs[0].cockpit);
      this.doors = 0; this.doorsTarget = 0; this.t = 0;
    }
    this.gear = 0.0;
    this.flaps = 0; this.flapsSet = 0;   // actual flap angle and the selected detent (0 / 10 / 20 / 30, flaps.js)
    this.camDist = 22; this.camHeight = 6;
    this.throttle = 0;
    this.engineOn = true; this.rpm = PROP_RPM.idle;   // engine idling at the hold short line
    this.vs = 0;
    this.onGround = true;
    this.crashT = 0;
    this.stall = false;
  }

  spawn(end = '10') {
    const r = this.runway;
    // runway 10: start 60 m in from the west end rolling east; runway 28: from the east end rolling west
    // (both ends and the heading come from the OSM runway way)
    let [we, wn] = r.west_end, [ee, en] = r.east_end;
    if (end === '28') [we, wn, ee, en] = [ee, en, we, wn];
    this.end = end;
    const L = Math.hypot(ee - we, en - wn);
    const ux = (ee - we) / L, uy = (en - wn) / L;
    this.e = we + ux * 60; this.n = wn + uy * 60;
    this.heading = Math.atan2(ux, uy);
    this.speed = 0; this.throttle = 0; this.pitch = 0; this.roll = 0; this.vs = 0;
    this.y = this.ground(this.e, this.n);
    this.onGround = true; this.crashT = 0; this.message = '';
    this.flaps = this.flapsSet = 0;
    if (this.model) this.doors = this.doorsTarget = 0;
  }

  step(dt, inp) {
    if (this.crashT > 0) {
      this.crashT -= dt;
      this.obj.rotation.z += dt * 2;
      if (this.crashT <= 0) this.spawn(this.end);
      return;
    }
    this.throttle = clamp(this.throttle + inp.throttleDelta * dt * 0.6, 0, 1);
    // inclinometer ball: rudder without matching bank skids the ball to the outside of the yaw
    this.slip = (this.slip || 0) + ((-(inp.yaw || 0) * 0.3) - (this.slip || 0)) * Math.min(1, 4 * dt);
    if (inp.throttleSet !== undefined && inp.throttleSet !== null) this.throttle = inp.throttleSet;
    const v = this.speed;
    const thrust = this.throttle * 6.2;
    // flaps: the motor runs toward the selected detent; they lower the stall and rotation speeds and add drag
    if (inp.flapsSet !== undefined && inp.flapsSet !== null) this.flapsSet = inp.flapsSet;
    this.flaps = moveFlaps(this.flaps, this.flapsSet, dt);
    const fa = flapAero(this.flaps);
    const drag = 0.00095 * v * v * (1 + fa.drag) + (this.onGround ? 0.35 + (inp.brake ? 4 : 0) : 0);
    this.speed = Math.max(0, v + (thrust - drag - G * Math.sin(this.pitch)) * dt);
    const vr = fa.vr, vstall = fa.stall;
    if (this.onGround) {
      this.roll += (0 - this.roll) * Math.min(1, 5 * dt);
      this.heading = wrap(this.heading + (inp.yaw + inp.steer * 0.6) * clamp(this.speed / 10, 0, 1) * 0.35 * dt);
      const pitchCmd = this.speed > vr ? clamp(inp.pitch, 0, 1) * 0.2 : 0;
      this.pitch += (pitchCmd - this.pitch) * Math.min(1, 2.5 * dt);
      if (this.speed > vr + 2 && this.pitch > 0.05) { this.onGround = false; this.vs = 1; }
    } else {
      this.roll = clamp(this.roll + inp.roll * 1.15 * dt, -1.2, 1.2);
      if (Math.abs(inp.roll) < 0.05) this.roll += (0 - this.roll) * Math.min(1, 0.35 * dt);
      this.pitch = clamp(this.pitch + inp.pitch * 0.55 * dt * Math.cos(this.roll), -0.6, 0.5);
      this.heading = wrap(this.heading + (G * Math.tan(this.roll) / Math.max(this.speed, 15) + inp.yaw * 0.2) * dt);
      this.stall = this.speed < vstall + 3;
      if (this.speed < vstall) this.pitch -= (vstall - this.speed) * 0.04 * dt + 0.25 * dt;
    }
    const cp = Math.cos(this.pitch);
    const [fx, fy] = this.forward();
    this.e += fx * this.speed * cp * dt;
    this.n += fy * this.speed * cp * dt;
    let vz = this.speed * Math.sin(this.pitch);
    if (!this.onGround && this.speed < vstall) vz -= (vstall - this.speed) * 1.2;
    this.vs = vz;
    this.y += vz * dt;
    const gnd = this.ground(this.e, this.n);
    if (this.onGround) this.y = gnd;
    else if (this.y < gnd) {
      if (vz > -4.5 && Math.abs(this.roll) < 0.25 && this.pitch > -0.12) {
        this.y = gnd; this.onGround = true; this.message = 'Touchdown';
        this.pitch = Math.max(0, this.pitch);
      } else {
        this.y = gnd; this.crashT = 2.5; this.speed = 0; this.message = 'Crashed into the terrain. Respawning on the runway...';
      }
    }
    // engine rpm: idle about 700, full throttle about 2,400 static; spools up in about a second, winds down slower,
    // and coasts to a stop with the engine off. The prop turns at the real rate (the model shows a blur disc).
    const rpmWant = this.engineOn ? PROP_RPM.idle + (PROP_RPM.max - PROP_RPM.idle) * this.throttle : 0;
    this.rpm += (rpmWant - this.rpm) * Math.min(1, (rpmWant > this.rpm ? 2.5 : this.engineOn ? 1.2 : 0.8) * dt);
    if (!this.engineOn) this.rpm = Math.max(0, this.rpm - 40 * dt);
    this.prop.rotation.z += this.rpm * (Math.PI / 30) * dt;
    pose(this.obj, this.e, this.y, this.n, this.heading, this.pitch, this.roll);
    this.poseModel(dt, inp);
  }

  // v2 model: control surfaces follow the stick and pedals (eased), nose wheel steers on the ground, doors swing,
  // lights: nav + tail steady and landing light at night, strobes double-flash, beacon flashes (models/plane-v2.js)
  poseModel(dt, inp) {
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) this.message = ''; }
    if (!this.model) return;
    const ps = this.ps, k = Math.min(1, 12 * dt);
    this.t += dt;
    ps.elevator += (clamp(inp.pitch || 0, -1, 1) - ps.elevator) * k;
    ps.aileron += (clamp(inp.roll || 0, -1, 1) - ps.aileron) * k;
    ps.rudder += (clamp(inp.yaw || 0, -1, 1) - ps.rudder) * k;
    const steer = this.onGround ? clamp((inp.yaw || 0) + (inp.steer || 0) * 0.6, -1, 1) : 0;
    ps.steer += (steer - ps.steer) * k;
    if (this.doorsTarget && (!this.onGround || this.speed > 2)) { this.doorsTarget = 0; this.message = 'Doors closed for the takeoff roll'; this.msgT = 2; }
    this.doors += clamp(this.doorsTarget - this.doors, -0.8 * dt, 0.8 * dt);
    ps.doors = this.doors;
    ps.flaps = this.flaps;
    ps.t = this.t; ps.night = !!this.night;
    ps.rpm = this.rpm;
  }

  // flaps one detent down (dir +1) or up (dir -1): F7 / F6 or ] / [ (main.js), the multi panel's flaps lever
  stepFlaps(dir) {
    this.flapsSet = stepFlaps(this.flapsSet, dir);
    this.message = `Flaps ${this.flapsSet}°` + (flapOverspeed(Math.max(this.flapsSet, 1), this.speed) && this.flapsSet > 0 ? ' (too fast for flaps: slow down)' : ''); this.msgT = 2;
    return this.flapsSet;
  }

  // O key (main.js): open / close both cabin doors, only when stopped on the ground
  toggleDoors() {
    if (!this.model) return false;
    if (!this.onGround || this.speed > 0.5) { this.message = 'Doors open only when stopped on the ground'; this.msgT = 2; return false; }
    this.doorsTarget = this.doorsTarget ? 0 : 1;
    this.message = this.doorsTarget ? 'Doors open (O closes)' : 'Doors closed'; this.msgT = 2;
    return true;
  }

  agl() { return this.y - this.ground(this.e, this.n); }

  hud() {
    const t = `Throttle ${Math.round(this.throttle * 100)}%` + (this.flapsSet || this.flaps > 0.5 ? ` · flaps ${Math.round(this.flaps)}°${Math.round(this.flaps) !== this.flapsSet ? ` → ${this.flapsSet}°` : ''}` : '');
    const a = this.agl();
    return this.onGround ? `${t} · on the ground` : `${t} · ${Math.round(a)} m (${Math.round(a * 3.28084).toLocaleString('en-US')} ft) above ground · climb ${Math.round(this.vs * 196.85)} ft/min`;
  }
}

// ---------------------------------------------------------------- train
export class Train extends Vehicle {
  constructor(ctx, route) {
    super(ctx);
    this.kind = 'train';
    this.title = 'Train';
    this.route = route;
    this.s = 200;
    this.dir = 1;
    this.vmax = 31;
    const loco = new THREE.Group();
    const body = mat(0x1f2a36), stripe = mat(0xd8d2c0), dark = mat(0x16181b), glass = mat(0x34526b);
    const b = box(3.0, 3.2, 20, body); b.position.y = 2.6; loco.add(b);
    const cab = box(3.0, 1.0, 4.0, body); cab.position.set(0, 4.6, -6.8); loco.add(cab);
    const win = box(3.05, 0.6, 0.1, glass); win.position.set(0, 4.6, -8.82); loco.add(win);
    const st = box(3.04, 0.35, 20.02, stripe); st.position.y = 2.1; loco.add(st);
    for (const z of [-7, 7]) { const t = box(2.6, 0.9, 4, dark); t.position.set(0, 0.75, z); loco.add(t); }
    const head = box(0.5, 0.3, 0.1, mat(0xfff1b0, { emissive: 0x887040 })); head.position.set(0, 4.0, -10.02); loco.add(head);
    this.cars = [loco];
    const colors = [0x6b3b2a, 0x31523e, 0x5d5a55];
    for (let i = 0; i < 4; i++) {
      const c = new THREE.Group();
      const cb = box(3.0, 3.0, 16, mat(colors[i % 3])); cb.position.y = 2.6; c.add(cb);
      for (const z of [-5.5, 5.5]) { const t = box(2.6, 0.9, 3, dark); t.position.set(0, 0.75, z); c.add(t); }
      this.cars.push(c);
    }
    for (const c of this.cars) this.obj.add(c);
    this.camDist = 55; this.camHeight = 14; this.cockpit.set(-0.8, 4.7, -8.0);
    // track: ballast with embankment sides, two rails, sleepers; streamed in chunks near the camera
    const ballastMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x8e8f92, roughness: 0.4, metalness: 0.6 });
    const tieMat = new THREE.MeshStandardMaterial({ color: 0x4a3b2e, roughness: 0.85, metalness: 0 });
    const tieGeo = new THREE.BoxGeometry(2.6, 0.18, 0.25);
    this.ribbon = new RouteRibbon(route, (r, i0, i1) => {
      const grp = new THREE.Group();
      const y = (i) => r.h[i];
      const ballast1 = new THREE.Mesh(stripGeometry(r, i0, i1, 2.4, -2.4, (i) => y(i) + 0.15, 0x7b7066), ballastMat);
      ballast1.receiveShadow = true; grp.add(ballast1);
      const gl = (i) => Math.min(y(i) - 3.5, ctx.terrain.height(r.e[i], r.no[i], y(i) - 3.5) - 0.5);
      const ballast2 = new THREE.Mesh(stripGeometry(r, i0, i1, 6.5, 2.4, (i) => [gl(i), y(i) + 0.15], 0x6a6256), ballastMat);
      ballast2.receiveShadow = true; grp.add(ballast2);
      const ballast3 = new THREE.Mesh(stripGeometry(r, i0, i1, -2.4, -6.5, (i) => [y(i) + 0.15, gl(i)], 0x6a6256), ballastMat);
      ballast3.receiveShadow = true; grp.add(ballast3);
      for (const off of [0.72, -0.72]) {
        const rail = new THREE.Mesh(stripGeometry(r, i0, i1, off + 0.05, off - 0.05, (i) => y(i) + 0.42, 0x8e8f92), railMat);
        rail.castShadow = true; rail.receiveShadow = true; grp.add(rail);
      }
      const ns = Math.floor((r.s[i1] - r.s[i0]) / 0.65);
      const ties = new THREE.InstancedMesh(tieGeo, tieMat, ns);
      ties.castShadow = true; ties.receiveShadow = true;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
      for (let k = 0; k < ns; k++) {
        const a = r.at(r.s[i0] + k * 0.65);
        p.set(a.e, a.h + 0.28, -a.n);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(a.tx, a.ty));
        m.compose(p, q, sc);
        ties.setMatrixAt(k, m);
      }
      ties.computeBoundingSphere();
      grp.add(ties);
      return grp;
    }, { chunk: 100, radius: 2200 });
  }

  extraObjects() { return [this.ribbon.group]; }

  spawn(s) {
    if (s !== undefined) this.s = s;
    this.speed = 0;
    this.place();
  }

  step(dt, inp) {
    let a = 0;
    if (inp.throttle > 0) a = 1.1 * inp.throttle * (1 - this.speed / this.vmax);
    if (inp.throttle < 0) a = 1.8 * inp.throttle;
    if (inp.brake) a -= 2.5;
    const prev = this.speed;
    this.speed = clamp(this.speed + a * dt - 0.02 * Math.sign(this.speed) * dt, 0, this.vmax);
    if (prev === 0 && this.speed === 0 && inp.reverse) this.dir = -this.dir;
    this.s = clamp(this.s + this.dir * this.speed * dt, 60, this.route.length - 60);
    if (this.s <= 60 || this.s >= this.route.length - 60) this.speed = 0;
    this.place();
  }

  place() {
    let off = 0;
    for (let i = 0; i < this.cars.length; i++) {
      const len = i === 0 ? 20 : 16;
      const sc = this.s - this.dir * (off + len / 2);
      const a = this.route.at(sc), b = this.route.at(sc + this.dir * 4), c = this.route.at(sc - this.dir * 4);
      const heading = Math.atan2(a.tx * this.dir, a.ty * this.dir);
      const pitch = Math.atan2(b.h - c.h, 8);
      pose(this.cars[i], a.e, a.h + 0.45, a.n, heading, pitch, 0);
      this.cars[i].position.sub(this.obj.position);
      if (i === 0) { this.e = a.e; this.n = a.n; this.y = a.h + 0.45; this.heading = heading; this.pitch = pitch; }
      off += len + 1.2;
    }
    // the group itself sits at the origin; cars carry world positions
    this.obj.position.set(0, 0, 0);
    for (const c of this.cars) c.position.add(new THREE.Vector3(0, 0, 0));
  }

  update(camE, camN) { this.ribbon.update(camE, camN); }

  hud() {
    return `Milepost ${(this.s / 1609.344).toFixed(2)} of ${(this.route.length / 1609.344).toFixed(1)} (${(this.s / 1000).toFixed(1)} of ${(this.route.length / 1000).toFixed(1)} km) · ${this.dir > 0 ? 'northbound' : 'southbound'}`;
  }
}

// ---------------------------------------------------------------- canoe
export class Canoe extends Vehicle {
  constructor(ctx, route) {
    super(ctx);
    this.kind = 'canoe';
    this.title = 'Canoe';
    this.setRoute(route);
    const hullM = mat(0x2e7d4f), seat = mat(0x8a6a44), skin = mat(0xd9a77f), shirt = mat(0xd9832b), dark = mat(0x222222);
    const g = this.obj;
    // hull: a pointed "lens" outline extruded upward, with a lighter inside floor and gunwale
    const outline = (scale) => {
      const sh = new THREE.Shape();
      const N = 24;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const z = -2.5 + 5 * t;
        const hw = 0.45 * scale * Math.pow(Math.max(0, 1 - (2 * t - 1) ** 2), 0.65);
        i === 0 ? sh.moveTo(hw, z) : sh.lineTo(hw, z);
      }
      for (let i = N; i >= 0; i--) {
        const t = i / N;
        const z = -2.5 + 5 * t;
        const hw = 0.45 * scale * Math.pow(Math.max(0, 1 - (2 * t - 1) ** 2), 0.65);
        sh.lineTo(-hw, z);
      }
      return sh;
    };
    const hullGeo = new THREE.ExtrudeGeometry(outline(1), { depth: 0.42, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.05, bevelSegments: 2, curveSegments: 4 });
    hullGeo.rotateX(Math.PI / 2);          // extrusion axis -> down; shape plane -> horizontal
    hullGeo.translate(0, 0.3, 0);
    const hull = new THREE.Mesh(hullGeo, hullM); g.add(hull);
    const inner = new THREE.Mesh(new THREE.ShapeGeometry(outline(0.86)), mat(0xc9b48a));
    inner.rotation.x = -Math.PI / 2; inner.position.y = 0.31; inner.scale.set(1, 0.97, 1);
    // ShapeGeometry lies in XY with +y = shape z; after rotating -90 deg about X, shape y maps to world -z
    inner.rotation.z = 0; g.add(inner);
    const bench = box(0.7, 0.05, 0.25, seat); bench.position.set(0, 0.4, 0.4); g.add(bench);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.6, 8), shirt); body.position.set(0, 0.72, 0.35); g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), skin); head.position.set(0, 1.13, 0.35); g.add(head);
    const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 10), mat(0x2b3a55)); hat.position.set(0, 1.23, 0.35); g.add(hat);
    this.paddle = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.5, 6), seat); shaft.rotation.z = Math.PI / 2.4; this.paddle.add(shaft);
    const blade = box(0.2, 0.02, 0.35, dark); blade.position.set(0.7, -0.35, 0); this.paddle.add(blade);
    this.paddle.position.set(0, 0.85, 0.2); g.add(this.paddle);
    this.camDist = 7.5; this.camHeight = 2.6; this.cockpit.set(0, 1.1, 0.0);
    this.ve = 0; this.vn = 0; this.t = 0;
    this.current = 1.0;
    const waterMat = new THREE.MeshPhongMaterial({ color: 0x31607a, specular: 0x9fc3d6, shininess: 100, vertexColors: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 });
    this.waterMat = waterMat;
  }

  setRoute(route) {
    this.route = route;
    if (this.ribbon) { this.ribbon.dispose(); }
    this.ribbon = new RouteRibbon(route, (r, i0, i1) => new THREE.Mesh(
      stripGeometry(r, i0, i1, (i) => r.hw[i] + 3, (i) => -(r.hw[i] + 3), (i) => r.h[i] + 0.35, 0x31607a), this.waterMat), { chunk: 80, radius: 2000 });
    this.hint = -1;
  }

  extraObjects() { return [this.ribbon.group]; }

  spawn(index) {
    const r = this.route;
    const i = index !== undefined ? index : (r.doc.landing ? r.doc.landing.index : 10);
    const a = r.at(r.s[Math.max(0, Math.min(r.n - 1, i))]);
    this.e = a.e; this.n = a.n; this.y = a.h;
    this.heading = Math.atan2(a.tx, a.ty);
    this.ve = 0; this.vn = 0; this.speed = 0; this.hint = a.i;
  }

  step(dt, inp) {
    this.t += dt;
    const r = this.route;
    const near = r.nearest(this.e, this.n, this.hint, 60);
    if (near.d === Infinity) { this.spawn(); return; }
    this.hint = near.i;
    this.heading = wrap(this.heading + inp.steer * 0.85 * dt);
    const [fx, fy] = this.forward();
    const thrust = 0.7 * inp.throttle;
    // water-relative velocity decays; the current flows along the centreline (downstream = increasing index)
    const ce = near.tx * this.current, cn = near.ty * this.current;
    let re = this.ve - ce, rn = this.vn - cn;
    re += fx * thrust * dt; rn += fy * thrust * dt;
    const damp = Math.exp(-0.45 * dt);
    // keel: sideways motion relative to water decays faster
    const along = re * fx + rn * fy;
    const side = re * fy - rn * fx;
    const a2 = along * damp, s2 = side * Math.exp(-2.5 * dt);
    re = fx * a2 + fy * s2; rn = fy * a2 - fx * s2;
    this.ve = re + ce; this.vn = rn + cn;
    this.e += this.ve * dt; this.n += this.vn * dt;
    // stay inside the water: soft wall at the bank
    const n2 = r.nearest(this.e, this.n, this.hint, 30);
    const lim = Math.max(3, n2.hw - 3);
    if (n2.d > lim) {
      const ox = (this.e - n2.px) / n2.d, oy = (this.n - n2.py) / n2.d;
      this.e = n2.px + ox * lim; this.n = n2.py + oy * lim;
      const vo = this.ve * ox + this.vn * oy;
      if (vo > 0) { this.ve -= vo * ox * 1.6; this.vn -= vo * oy * 1.6; }
    }
    this.speed = Math.hypot(this.ve, this.vn);
    this.y = n2.h + 0.35 + Math.sin(this.t * 1.7) * 0.04;
    this.roll = Math.sin(this.t * 1.3) * 0.03 + inp.steer * 0.05;
    this.pitch = Math.sin(this.t * 1.1) * 0.015;
    const stroke = Math.abs(inp.throttle) > 0.05 || Math.abs(inp.steer) > 0.05;
    this.paddle.rotation.y = stroke ? Math.sin(this.t * 4) * 0.6 : 0.2;
    this.paddle.rotation.x = stroke ? Math.cos(this.t * 4) * 0.35 : 0;
    this.paddle.position.x = Math.sin(this.t * 2) > 0 || !stroke ? 0.1 : -0.1;
    pose(this.obj, this.e, this.y, this.n, this.heading, this.pitch, this.roll);
    this.mile = n2.s;
  }

  update(camE, camN) { this.ribbon.update(camE, camN); }

  hud() {
    return `${this.route.doc.title} · river mile ${((this.mile || 0) / 1609.344).toFixed(2)} · current ${this.current.toFixed(1)} m/s`;
  }
}

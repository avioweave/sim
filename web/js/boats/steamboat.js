// Stern-wheel steamboat on the Shenandoah, labeled "from long ago" (packets never ran this reach in living memory; it
// is an idea from Lewis's backlog). The boat is Kognabo's Calliope Run steamer (MIT, web/vendor/calliope-boat,
// unchanged), built and merged by steamboat-model.js. This file drives it: telegraph + rudder on the river route, the
// stern wheel turned by the engine, stack smoke, wake, the landing stage, an optional calliope, and a far LOD.
// Frame: like every vehicle (vehicles.js), obj sits at (e, y, -n) facing -z, waterline at y = 0.
import * as THREE from 'three';
import { RouteRibbon, stripGeometry } from '../routes.js';
import { driftSmoke, driftWake, driftCalliopeSteam } from './calliope-boat/index.js';
import { SCALE, BOAT_NAME, MODEL_CREDIT, buildSteamboatModel, modelStats } from './steamboat-model.js';
import { CalliopeVoice } from './calliope-audio.js';
import { SteamboatSound } from './steamboat-audio.js';
import { RiverDrift, currentAt, flowSign } from './steamboat-current.js';
import { Boiler } from './steamboat-boiler.js';

export { SCALE, BOAT_NAME, MODEL_CREDIT, buildSteamboatModel, modelStats };

export const KNOT = 0.514444;
// telegraph notches -> water speed the engine settles at (m/s). Full ahead 7 kn: a small packet's cruising speed.
// A stern-wheeler backs poorly (the wheel throws water under her flat stern), so astern tops out near half ahead.
export const TELEGRAPH = [
  { label: 'Full astern', v: -3.5 * KNOT, power: -0.85 },
  { label: 'Half astern', v: -2.5 * KNOT, power: -0.6 },
  { label: 'Slow astern', v: -1.2 * KNOT, power: -0.3 },
  { label: 'Stop', v: 0, power: 0 },
  { label: 'Slow ahead', v: 2.5 * KNOT, power: 0.35 },
  { label: 'Half ahead', v: 4.5 * KNOT, power: 0.65 },
  { label: 'Full ahead', v: 7 * KNOT, power: 1 },
];
export const STOP = 3;
const HALF_BEAM = 3.05 * SCALE;               // over the guards (STERN_GUARD_HALF_WIDTH)
const BOW = 6.8 * SCALE, STERN = 7.0 * SCALE; // hull ends either side of the origin (bow wedge, guards aft)
const WHEEL_R = 1.55 * SCALE;
const SPEED_TAU = 14;                         // s: she takes a while to come up to speed and to lose it
const ANSWER_S = 1.6;                         // s from the bell to the engine room answering
export const FAR_PEOPLE = 350, FAR_EFFECTS = 1500;   // m: hide passengers / smoke, wake, steam beyond these
export const SPAWN = { route: 'river-south-fork', index: 3170 };   // main stem below the forks, 100-120 m wide
const _ray = new THREE.Raycaster(), _down = new THREE.Vector3(0, -1, 0), _from = new THREE.Vector3();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (a) => POINTS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];

// the telegraph dial as text for the HUD line: FA HA SA [STOP] SA HA FA, the current notch bracketed
const SHORT = ['FA', 'HA', 'SA', 'STOP', 'SA', 'HA', 'FA'];
export function telegraphBar(order) { return SHORT.map((s, i) => (i === order ? `▶${s}◀` : s.toLowerCase())).join(' '); }

// ---------------------------------------------------------------- the vehicle
export class Steamboat {
  constructor(ctx, route) {
    this.ctx = ctx;
    this.kind = 'steamboat';
    this.title = 'Steamboat (from long ago)';
    const m = buildSteamboatModel();
    this.obj = m.obj; this.rig = m.rig; this.owned = m.owned;
    this.e = 0; this.n = 0; this.y = 0; this.heading = 0; this.pitch = 0; this.roll = 0;
    this.speed = 0; this.message = ''; this.msgT = 0;
    this.camDist = 48; this.camHeight = 16; this.ahead = 12;
    this.cockpit = new THREE.Vector3(0, 5.45 * SCALE, -3.0 * SCALE);    // pilot house, just ahead of the front glass
    this.ve = 0; this.vn = 0; this.t = 0;
    this.current = 0.8;                       // m/s down the centreline (canoe uses 1.0; the main stem is slower)
    this.order = STOP; this.answered = STOP; this.orderT = 0; this.power = 0; this.rudder = 0;
    this.stage = 0; this.stageWant = 0;
    this.calliopeOn = false; this.voice = 0; this.sounding = [];
    this.aboard = 18;
    this.lift = 0; this.liftT = 0;           // metres the drawn water (vec layer polygons) stands above the ribbon
    this.wheelAngle = 0;
    this.prevThr = 0; this.repeatT = 0;
    this.calliopeAudio = new CalliopeVoice();
    this.addWhistle();
    this.sound = new SteamboatSound();        // telegraph gongs, engine beat, paddles (whistle, bell)
    this.drift = new RiverDrift();            // foam, leaves and sticks carried by the current around her
    this.boiler = new Boiler();               // steam pressure, water glass, wood aboard (the gauge board)
    this.waterMat = new THREE.MeshPhongMaterial({ color: 0x31607a, specular: 0x9fc3d6, shininess: 100,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 });
    if (route) this.setRoute(route);
  }

  setRoute(route) {
    this.route = route;
    if (this.ribbon) this.ribbon.dispose();
    if (route?.n) this.ribbon = new RouteRibbon(route, (r, i0, i1) => new THREE.Mesh(
      stripGeometry(r, i0, i1, (i) => r.hw[i] + 3, (i) => -(r.hw[i] + 3), (i) => r.h[i] + 0.35, 0x31607a), this.waterMat), { chunk: 80, radius: 2000 });
    else this.ribbon = null;
    this.hint = -1;
    this.flow = flowSign(route);              // +1: the river runs the way the route is drawn (downhill)
  }

  // a brass whistle on the pilot-house roof between the stacks, and the steam it blows (a clone of the calliope's puffs)
  addWhistle() {
    const mat = new THREE.MeshPhongMaterial({ color: 0xc9a13b, specular: 0xfff0c0, shininess: 60 });
    const geo = new THREE.LatheGeometry([[0, 0], [0.05, 0], [0.05, 0.3], [0.09, 0.32], [0.09, 0.52], [0.04, 0.56], [0.03, 0.66], [0, 0.7]].map(([x, y]) => new THREE.Vector2(x, y)), 10);
    const w = new THREE.Mesh(geo, mat);
    w.position.set(0, 6.05, -2.6);            // rig units: roof top y 6.06, between the stacks (z -2.6)
    this.rig.group.add(w);
    this.owned.push(geo);
    const N = 36, pos = new Float32Array(N * 3).fill(0);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.whistleAge = new Float32Array(N).fill(99);
    const m = this.rig.calliopeSteam.material.clone();
    m.opacity = 0; m.vertexColors = false;
    this.whistleSteam = new THREE.Points(g, m);
    this.whistleSteam.frustumCulled = false;
    this.rig.group.add(this.whistleSteam);
    this.owned.push(g);
    this.whistleMouth = { x: 0, y: 6.7, z: -2.6 };
  }
  driftWhistle(dt) {
    const p = this.whistleSteam.geometry.attributes.position, a = this.whistleAge, M = this.whistleMouth;
    const astern = Math.max(0, (this.waterSpeed || 0) / SCALE) + 0.6;
    let alive = 0;
    for (let i = 0; i < a.length; i++) {
      a[i] += dt;
      if (a[i] > 1.6 && this.whistling && Math.random() < dt * 30) {    // a fresh puff at the mouth
        a[i] = 0; p.setXYZ(i, M.x + (Math.random() - 0.5) * 0.1, M.y, M.z);
      }
      if (a[i] < 1.6) {
        alive++;
        p.setXYZ(i, p.getX(i) + (Math.random() - 0.5) * 0.4 * dt, p.getY(i) + (2.6 - a[i]) * dt, p.getZ(i) + astern * dt);
      } else p.setXYZ(i, M.x, -50, M.z);   // parked out of sight
    }
    p.needsUpdate = true;
    const m = this.whistleSteam.material;
    m.opacity += ((this.whistling ? 0.85 : 0) - m.opacity) * Math.min(1, dt * (this.whistling ? 8 : 2));
    this.whistleSteam.visible = alive > 0 && m.opacity > 0.02;
  }

  extraObjects() { return this.ribbon ? [this.ribbon.group, this.drift.object] : [this.drift.object]; }
  forward() { return [Math.sin(this.heading), Math.cos(this.heading)]; }

  spawn(index) {
    const r = this.route;
    const i = index !== undefined ? index : (r.name === SPAWN.route ? SPAWN.index : (r.doc.landing ? r.doc.landing.index : 10));
    const a = r.at(r.s[clamp(i, 0, r.n - 1)]);
    this.e = a.e; this.n = a.n; this.y = a.h + 0.35;
    this.heading = Math.atan2(a.tx, a.ty);    // downstream
    this.ve = a.tx * this.current; this.vn = a.ty * this.current; this.speed = this.current; this.hint = a.i;
    this.order = STOP; this.answered = STOP; this.power = 0; this.rudder = 0; this.stageWant = 0;
    this.boiler.reset();                      // fresh wood, steam up
  }

  telegraph(d) {
    const o = clamp(this.order + d, 0, TELEGRAPH.length - 1);
    if (o === this.order) return;
    this.order = o; this.orderT = 0;
    this.message = `Telegraph: ${TELEGRAPH[o].label}`; this.msgT = 2;
    this.sound.telegraph(1);                  // one ring on the gong per notch
  }
  toggleStage() {
    if (this.stageWant > 0.5) { this.stageWant = 0; this.message = 'Landing stage up'; }
    else if (Math.abs(this.waterSpeed || 0) > 0.6) this.message = 'Slow to a stop to lower the landing stage';
    else { this.stageWant = 1; this.message = 'Landing stage down'; }
    this.msgT = 2;
  }
  ringBell() { this.sound.bell(); this.message = 'Bell (B)'; this.msgT = 1.2; }
  // quiet everything when the player leaves the boat (main.js setVehicle)
  silence() { if (this.calliopeOn) this.toggleCalliope(); this.whistling = false; this.sound.silence(); }
  toggleCalliope() {
    this.calliopeOn = !this.calliopeOn;
    this.message = this.calliopeOn ? 'Calliope on (O)' : 'Calliope off (O)'; this.msgT = 2;
    if (this.calliopeOn) this.calliopeAudio.start(); else this.calliopeAudio.stop();
  }

  step(dt, inp) {
    this.t += dt;
    const r = this.route;
    const near = r.nearest(this.e, this.n, this.hint, 60);
    if (near.d === Infinity) { this.spawn(); return; }
    this.hint = near.i;
    this.aground = false;
    // telegraph: W/S (or the stick) moves the lever one notch per push, repeating every 0.6 s while held
    const thr = inp.throttle || 0;
    if (Math.abs(thr) > 0.5 && Math.abs(this.prevThr) <= 0.5) { this.telegraph(Math.sign(thr)); this.repeatT = 0.8; }
    else if (Math.abs(thr) > 0.5) { this.repeatT -= dt; if (this.repeatT <= 0) { this.telegraph(Math.sign(thr)); this.repeatT = 0.6; } }
    this.prevThr = thr;
    // whistle: held on Space (the brake key of the other vehicles), as long as the cord is pulled
    this.whistling = !!inp.brake;
    this.sound.whistle(this.whistling, this.pressureFrac ?? 1);
    this.orderT += dt;
    if (this.answered !== this.order && this.orderT >= ANSWER_S) { this.answered = this.order; this.sound.answer(); }   // engine room answers
    const want = TELEGRAPH[this.answered];
    // the boiler: what the engine can have (falls off when pressure drops, e.g. out of wood)
    const hadWood = this.boiler.wood > 0;
    const pf = this.boiler.step(dt, { power: this.power, whistle: this.whistling, calliope: this.voice });
    this.pressureFrac = this.boiler.pressureFrac; this.valveLifting = this.boiler.valve;
    if (hadWood && this.boiler.wood <= 0) { this.message = 'Out of wood: the fire is dying and steam is falling (Respawn to wood up)'; this.msgT = 6; }
    this.power += clamp(want.power * pf - this.power, -0.25 * dt, 0.25 * dt);                  // steam takes time
    // rudder: A/D wind the wheel, it eases back to midships when let go
    const steer = inp.steer || 0;
    if (Math.abs(steer) > 0.05) this.rudder = clamp(this.rudder + steer * 0.7 * dt, -1, 1);
    else this.rudder -= clamp(this.rudder, -0.8 * dt, 0.8 * dt);
    // water-relative velocity: along the keel relaxes toward the telegraph speed, sideways dies fast (flat hull)
    const [fx, fy] = this.forward();
    // the current where she is: down the river, full mid-channel, slack by the banks (she drifts with it when stopped)
    this.currentHere = currentAt(this.current, near.d, near.hw) * (this.flow ?? 1);
    const ce = near.tx * this.currentHere, cn = near.ty * this.currentHere;
    let re = this.ve - ce, rn = this.vn - cn;
    let along = re * fx + rn * fy, side = re * fy - rn * fx;
    const target = want.v * Math.abs(this.power / (want.power || 1));
    along += (target - along) * (1 - Math.exp(-dt / SPEED_TAU));
    side *= Math.exp(-1.2 * dt);
    this.waterSpeed = along;
    // turning needs water past the rudder: her way through the water plus the wheel's wash (rudders sit ahead of it)
    const flow = Math.abs(along) + 0.9 * Math.abs(this.power);
    this.yawRate = -this.rudder * 0.016 * flow * (along < -0.05 ? -1 : 1);
    this.heading = wrap(this.heading - this.yawRate * dt);
    const [gx, gy] = this.forward();
    re = gx * along + gy * side; rn = gy * along - gx * side;
    this.ve = re + ce; this.vn = rn + cn;
    this.e += this.ve * dt; this.n += this.vn * dt;
    // stay in the water: the bow, the middle and the stern each keep a beam's width off the bank
    for (const k of [BOW * 0.85, 0, -STERN * 0.85]) {
      const pe = this.e + gx * k, pn = this.n + gy * k;
      const q = r.nearest(pe, pn, this.hint, 40);
      if (q.d === Infinity) continue;
      const lim = Math.max(2, q.hw - HALF_BEAM - 1.5);
      if (q.d > lim) {
        const ox = (pe - q.px) / q.d, oy = (pn - q.py) / q.d, push = q.d - lim;
        this.e -= ox * push; this.n -= oy * push;
        const vo = this.ve * ox + this.vn * oy;
        if (vo > 0) { this.ve -= vo * ox * 1.3; this.vn -= vo * oy * 1.3; }
        this.aground = true;
      }
    }
    const n2 = r.nearest(this.e, this.n, this.hint, 30);
    this.speed = Math.hypot(this.ve, this.vn);
    this.mile = n2.s;
    // ride the water that is drawn on top: the route ribbon (h + 0.35), or the vec layer's river polygon where it
    // stands higher (it is draped from the DEM at its shoreline vertices, so mid-river it can sit 1-3 m above the
    // ribbon and would swamp the main deck). Sampled every 0.1 s and eased (0.3 s), so the hull never jumps when a water polygon pops in.
    const ribbonY = n2.h + 0.35;
    this.liftT -= dt;
    if (this.liftT <= 0) {
      this.liftT = 0.1;
      const w = this.drawnWater(this.e, this.n);
      this.liftWant = w === null ? 0 : clamp(w - ribbonY, 0, 6);
    }
    this.lift += ((this.liftWant || 0) - this.lift) * (1 - Math.exp(-dt / 0.3));
    this.surface = ribbonY + this.lift;
    this.y = this.surface + Math.sin(this.t * 0.9) * 0.03;
    this.roll = Math.sin(this.t * 0.7) * 0.004 + this.rudder * 0.02 * clamp(Math.abs(along) / 3.6, 0, 1);
    this.pitch = Math.sin(this.t * 0.55) * 0.003 + this.power * 0.004;
    this.obj.position.set(this.e, this.y, -this.n);
    this.obj.rotation.order = 'YXZ';
    this.obj.rotation.set(this.pitch, -this.heading, -this.roll);
    // stern wheel: driven by the engine (slips at low speed), bottom of the wheel moving aft when going ahead
    const omega = (this.power * TELEGRAPH[TELEGRAPH.length - 1].v * 1.15) / WHEEL_R;
    this.wheelAngle += omega * dt;
    this.rig.wheel.rotation.x = -this.wheelAngle;
    // landing stage swings over ~3 s; raised automatically if she gets under way
    if (this.stageWant > 0.5 && Math.abs(along) > 1.0) { this.stageWant = 0; this.message = 'Landing stage up (under way)'; this.msgT = 2; }
    this.stage += clamp(this.stageWant - this.stage, -dt / 3, dt / 3);
    this.rig.setStage(this.stage);
    // calliope: pipes come up over ~1.5 s; the audio voice tells which pipes are sounding
    this.voice += clamp((this.calliopeOn ? 1 : 0) - this.voice, -dt / 1.5, dt / 1.5);
    this.sounding = this.calliopeOn ? this.calliopeAudio.sounding(this.t) : [];
    this.rig.setCalliope(this.voice, this.sounding);
    this.rig.setElapsed(this.t);
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) this.message = ''; }
    this.dtLast = dt;
  }

  // per frame, after the camera moved: far LOD for people and point clouds, then animate what is shown
  frame(camera, dt) {
    const d = camera.position.distanceTo(this.obj.position);
    this.camDistance = d;
    const people = d < FAR_PEOPLE, fx = d < FAR_EFFECTS;
    this.obj.traverse((o) => { if (o.isInstancedMesh) o.visible = people; });
    this.rig.smoke.visible = fx; this.rig.wake.visible = fx;
    if (people) this.rig.setPassengers(this.aboard, this.t, { nearLanding: this.stage > 0.5, nearTraffic: false, alongside: this.stage > 0.9 });
    if (fx) {
      const u = (this.waterSpeed || 0) / SCALE;
      driftSmoke(this.rig.smoke, dt, Math.max(0, u) + Math.abs(this.power) * 0.6);
      driftWake(this.rig.wake, dt, Math.max(0, u));
      driftCalliopeSteam(this.rig.calliopeSteam, dt, this.voice, this.rig.mouthsFor(this.sounding));
      this.driftWhistle(dt);
      this.drift.update(dt, this, d < FAR_EFFECTS * 0.4);
    } else { this.rig.calliopeSteam.visible = false; this.whistleSteam.visible = false; this.drift.object.visible = false; }
    this.calliopeAudio.update(this.calliopeOn, d);
    this.sound.update({ dist: d, power: this.power, wheelAngle: this.wheelAngle, valve: !!this.valveLifting });
  }

  // height of the vec layer's water polygon straight under (e, n), or null (none loaded / not over one)
  drawnWater(e, n) {
    const L = this.ctx?.vec;
    if (!L?.tiles) return null;
    const meshes = [];
    for (const t of L.tiles.values()) if (t.obj) for (const c of t.obj.children) if (c.isMesh && c.name.startsWith('water:')) meshes.push(c);
    if (!meshes.length) return null;
    _ray.set(_from.set(e, 5000, -n), _down);
    const hit = _ray.intersectObjects(meshes, false)[0];
    return hit ? hit.point.y : null;
  }

  update(camE, camN) { if (this.ribbon) this.ribbon.update(camE, camN); }

  dispose() { this.calliopeAudio.stop(); this.sound.silence(); this.rig.dispose(); for (const g of this.owned) g.dispose(); if (this.ribbon) this.ribbon.dispose(); this.drift.dispose(); }

  // what the gauge board shows (steamboat-gauges.js, drawn by main.js)
  gaugeState() {
    const b = this.boiler;
    return { order: this.order, answered: this.answered, psi: b.psi, valve: b.valve, water: b.water, bob: b.bob, wood: b.wood,
      firing: b.firing, sog: (this.speed || 0) / KNOT, stw: (this.waterSpeed || 0) / KNOT, current: Math.abs(this.currentHere || 0) / KNOT,
      heading: this.heading, currentDir: this.currentDir() };
  }

  // compass bearing (rad, 0 = north, clockwise) the water is moving where she is
  currentDir() {
    const q = this.route?.nearest(this.e, this.n, this.hint, 30);
    if (!q || q.d === Infinity) return 0;
    const s = Math.sign(this.currentHere || this.flow || 1);
    return Math.atan2(q.tx * s, q.ty * s);
  }

  hud() {
    const kn = (this.waterSpeed || 0) / KNOT;
    const tel = `Telegraph ${TELEGRAPH[this.order].label} [${telegraphBar(this.order)}]` + (this.answered !== this.order ? ' (ringing...)' : '');
    return `${tel} · ${kn.toFixed(1)} kn through the water · landing stage ${this.stage > 0.95 ? 'down' : this.stage < 0.05 ? 'up' : 'moving'} (L) · calliope ${this.calliopeOn ? 'on' : 'off'} (O) · whistle (hold Space) · bell (B) · current ${(Math.abs(this.currentHere || 0) / KNOT).toFixed(1)} kn toward ${compass(this.currentDir())} · river mile ${((this.mile || 0) / 1609.344).toFixed(2)}`;
  }
}

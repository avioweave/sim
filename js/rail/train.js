// Train on the rail network: same locomotive, physics and cameras as the route train, but it runs along a TrackPath
// through the track graph (routes/railnet.json). Before each facing switch the HUD asks which way to go (A/D or ←/→, or the left
// stick): the switch is thrown (points move, the stand's target turns) and the train takes that branch. Trailing
// switches are run through and re-lined behind the train.
import * as THREE from 'three';
import { Train } from '../vehicles.js';
import { TrackPath } from './railnet.js';
import { LightRig } from '../../vendor/avioweave-railroad/src/index.js';
import { makeConsist } from './rolling.js';

// horn for public crossings (49 CFR 222.21): long, long, short, long, starting 15-20 s ahead, the last long held
// until the locomotive occupies the crossing (times are seconds before arrival)
export const HORN = [[20, 17], [16.2, 13.2], [12.4, 11.4], [10.6, 0]];

const LOCK = 45;     // metres: closer than this the route through the switch is committed

export class NetTrain extends Train {
  constructor(ctx, net, layer, oldRail, opts = {}) {
    super(ctx, [...net.edges.values()][0].route);
    this.ribbon.dispose();
    this.net = net;
    this.layer = layer;
    this.ribbon = layer;           // update(e, n) / group / dispose, like the old route ribbon
    this.oldRail = oldRail;
    this.title = 'Train';
    this.pending = null;
    this.ctx = ctx;
    this.setConsist(makeConsist(opts.cars ?? 16, opts.locos ?? 2), false);
    this.cockpit.set(-0.75, 3.95, -8.5);
    // lead unit lamps: headlight and ditch lights (49 CFR 229.125; ditch lights flash while the horn sounds for a
    // crossing), end-of-train marker on the last car (flashing red)
    const rig = new LightRig(this.cars[0]);
    rig.add('head', { pos: [0, 3.15, -10.8], color: 0xfff4d6, size: 0.6, minPx: 7, cone: { dir: [0, 0, -1], deg: 18 } });
    rig.add('ditch:l', { pos: [-1.15, 1.35, -11.32], color: 0xfff0c8, size: 0.45, minPx: 6, cone: { dir: [-0.12, 0, -1], deg: 22 }, pattern: () => this.ditch(0) });
    rig.add('ditch:r', { pos: [1.15, 1.35, -11.32], color: 0xfff0c8, size: 0.45, minPx: 6, cone: { dir: [0.12, 0, -1], deg: 22 }, pattern: () => this.ditch(1) });
    this.rigs = [rig];
    // the headlight lights the track ahead (a real spot light; visible at night)
    this.beam = new THREE.SpotLight(0xfff2d8, 0, 260, 0.22, 0.5, 1.6);
    this.beam.position.set(0, 3.15, -10.9); this.beam.target.position.set(0, 0.5, -80);
    this.cars[0].add(this.beam, this.beam.target);
    this.attachEot();
    this.clock = 0;
  }

  // the rail layer is a world layer (main.js adds it once): never remove it with the vehicle
  extraObjects() { return []; }

  // replace the train's units (rolling.js consist); keeps the lamps on the lead unit / last car
  setConsist(cars, rerig = true) {
    this.obj.clear();
    this.cars = cars;
    for (const c of cars) this.obj.add(c);
    this.length = cars.reduce((a, c) => a + c.userData.len + 1.0, 0);
    if (rerig && this.eot) this.attachEot();
  }

  // place every unit by its two truck centres on the path (bodies chord the curve, trucks follow the rails),
  // with ~1 m between couplers; wheelsets turn with the distance run
  place() {
    const r = this.route, dir = this.dir;
    let off = 0;
    this.odo = (this.odo || 0) + Math.abs((this.s - (this._lastS ?? this.s)));
    this._lastS = this.s;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i], u = c.userData;
      const sc = this.s - dir * (off + u.len / 2);
      const A = r.at(sc + dir * u.truckC), B = r.at(sc - dir * u.truckC);
      const dx = A.e - B.e, dy = A.n - B.n, hz = Math.hypot(dx, dy) || 1;
      const heading = Math.atan2(dx, dy), pitch = Math.atan2(A.h - B.h, hz);
      const e = (A.e + B.e) / 2, n = (A.n + B.n) / 2, h = (A.h + B.h) / 2 + 0.45;
      c.position.set(e, h, -n);
      c.rotation.order = 'YXZ';
      c.rotation.set(pitch, -heading, 0);
      for (const [k, T] of u.trucks.entries()) {
        const P = k === 0 ? A : B;
        let d = Math.atan2(P.tx * dir, P.ty * dir) - heading;
        while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        T.rotation.y = -d;
        for (const w of T.userData.wheels) w.rotation.x = -this.odo / T.userData.r * dir;
      }
      if (i === 0) { this.e = A.e + Math.sin(heading) * (u.len / 2 - u.truckC); this.n = A.n + Math.cos(heading) * (u.len / 2 - u.truckC); this.y = h; this.heading = heading; this.pitch = pitch; }
      off += u.len + 1.0;
    }
    this.obj.position.set(0, 0, 0);
  }

  attachEot() {
    if (this.eot) { this.eot.dispose(); this.rigs = this.rigs.filter((r) => r !== this.eot); }
    const tail = this.cars[this.cars.length - 1];
    this.eot = new LightRig(tail);
    this.eot.add('eot', { pos: [0.95, 1.9, (tail.userData.len || 16) / 2 + 0.1], color: 0xff2010, size: 0.3, minPx: 5, pattern: (t) => ((t % 1.5) < 0.2 ? 1 : 0) });
    this.rigs.push(this.eot);
  }

  // public crossings (FRA inventory) along the current path, ahead in the direction of travel
  nextCrossing() {
    const xs = this.net.crossings || [];
    if (!this._xs || this._xsV !== this.path.version || this._xsP !== this.path) {
      this._xs = xs.map((c) => { const r = this.path.route.nearest(c.e, c.n); return r.d < 40 ? { c, s: r.s } : null; }).filter(Boolean).sort((a, b) => a.s - b.s);
      this._xsV = this.path.version; this._xsP = this.path;
    }
    let best = null;
    for (const x of this._xs) {
      const d = (x.s - this.s) * this.dir;
      if (d > -2 && (!best || d < best.d)) best = { c: x.c, d, tau: d / Math.max(0.1, this.speed) };
    }
    return best;
  }
  hornNote() {
    const n = this.nextCrossing();
    if (!n || n.c.whistle_ban === 'Yes' || this.speed < 0.5) return -1;
    return HORN.findIndex(([a, b]) => n.tau <= a && n.tau >= b);
  }
  ditch(side) {
    const n = this.nextCrossing();
    if (!n || !(n.tau <= 20 && n.tau >= 0) || this.speed < 0.5) return 1;
    return Math.floor(this.clock * 2) % 2 === side ? 1 : 0.15;
  }

  update(camE, camN) {
    this.ribbon.update(camE, camN);
    const cam = this.ctx.camera;
    if (cam) for (const r of this.rigs) r.update(this.clock, cam);
    this.beam.intensity = this.ctx.night ? 60000 : 0;
  }

  // start on the nearest main/branch track at (e, n), facing heading
  spawnAt(e, n, heading) {
    const ne = this.net.nearestEdge(e, n, (ed) => !ed.service) || this.net.nearestEdge(e, n);
    const ed = this.net.edges.get(ne.id);
    const fwd = ne.r.tx * Math.sin(heading) + ne.r.ty * Math.cos(heading) >= 0 ? 1 : -1;
    this.path = new TrackPath(this.net, ne.id, ne.r.s, fwd);
    this.s = this.path.startS;
    this.dir = 1;
    this.speed = 0;
    this.s += this.path.maintain(this.s, 1);
    this.route = this.path.route;
    void ed;
    this.place();
  }

  // start on a given track piece at arc length s, moving toward its b end (dir 1) or a end (dir -1)
  spawnOnEdge(id, s, dir = 1) {
    this.path = new TrackPath(this.net, id, s, dir);
    this.s = this.path.startS; this.dir = 1; this.speed = 0;
    this.s += this.path.maintain(this.s, 1);
    this.route = this.path.route;
    this.place();
  }

  spawn(sOld) {
    const r = this.oldRail;
    const a = r.at(sOld ?? this.sOld ?? 300);
    this.sOld = sOld;
    this.spawnAt(a.e, a.n, Math.atan2(a.tx, a.ty));
  }

  // move to arc length s on the path (scripted tours / scenes), extending the path as needed
  advanceTo(s) {
    this.s = s;
    this.s += this.path.maintain(this.s, this.dir);
    this.route = this.path.route;
    this.place();
  }

  // pick the branch at the next facing switch: side 'L' or 'R' as seen from the cab
  choose(side) {
    const up = this.path.upcoming(this.s, this.dir);
    if (!up || up.d < LOCK) return false;
    const want = side === up.sw.side ? 1 : 0;
    if (this.net.state.get(up.node) !== want) { this.net.state.set(up.node, want); this.net.version++; }
    return true;
  }

  step(dt, inp) {
    this.clock += dt;
    const up = this.path.upcoming(this.s, this.dir);
    this.pending = up && up.d < 700 ? up : null;
    if (this.pending && Math.abs(inp.steer) > 0.5) this.choose(inp.steer < 0 ? 'L' : 'R');
    let a = 0;
    if (inp.throttle > 0) a = 1.1 * inp.throttle * (1 - this.speed / this.vmax);
    if (inp.throttle < 0) a = 1.8 * inp.throttle;
    if (inp.brake) a -= 2.5;
    const prev = this.speed;
    this.speed = Math.max(0, Math.min(this.vmax, this.speed + a * dt - 0.02 * Math.sign(this.speed) * dt));
    // reverse (X): only when stopped or creeping (< 0.3 m/s), once per key press (a held key must not flip every frame)
    if (inp.reverse && !this._revHeld && this.speed < 0.3) { this.speed = 0; this.dir = -this.dir; }
    this._revHeld = !!inp.reverse;
    void prev;
    // end of track ahead: brake automatically (0.9 m/s2) to stop just short of the bumping post
    let endMsg = '';
    const de = this.path.deadEnd(this.dir);
    if (de) {
      const d = (de.stopS - this.s) * this.dir;
      const vmax = Math.sqrt(2 * 0.9 * Math.max(0, d - 0.5));
      if (this.speed > vmax) { this.speed = Math.max(0, Math.min(this.speed, vmax)); if (d > 1) endMsg = 'Braking for the end of track'; }
      if (d < 40 && this.speed < 0.5) endMsg = de.type === 'border' ? 'End of the modeled area (Warren County line) · X to reverse' : 'End of track (bumping post) · X to reverse';
      this.endAhead = { ...de, d };
    } else this.endAhead = null;
    this.s += this.dir * this.speed * dt;
    if (de) { const d = (de.stopS - this.s) * this.dir; if (d < 0) { this.s = de.stopS; this.speed = 0; } }
    this.s += this.path.maintain(this.s, this.dir);
    this.route = this.path.route;
    const len = this.route.length;
    this.message = endMsg;
    if (this.s < 8 || this.s > len - 8) { this.s = Math.max(8, Math.min(len - 8, this.s)); this.speed = 0; }
    this.net.animate(dt);
    this.place();
    // the next facing switch is shown by the switch indicator (main.js railHud) and the minimap, not the warning toast
    const hn = this.hornNote();
    if (hn >= 0) this.message = `Horn ${['▬', '▬', '▪', '▬'].map((x, i) => (i === hn ? `[${x}]` : x)).join(' ')} for ${this.nextCrossing().c.street.toLowerCase()} · ditch lights flashing${this.message ? ' · ' + this.message : ''}`;
  }

  // the next facing switch for the HUD and minimap: distance, which way it is lined, what is left / right
  switchInfo() {
    const up = this.pending;
    if (!up) return null;
    const sw = up.sw, st = this.net.state.get(up.node);
    const leg = (i) => ({ id: sw.legs[i], label: this.net.label(sw.legs[i]), straight: i === 0 });
    const left = sw.side === 'L' ? leg(1) : leg(0), right = sw.side === 'L' ? leg(0) : leg(1);
    const lined = (st === 1) === (sw.side === 'L') ? 'left' : 'right';
    return { node: up.node, d: up.d, locked: up.d < LOCK, lined, linedLeg: sw.legs[st], left, right,
      turnout: sw.turnout || null, detected: sw.placed_by === 'detected' };
  }

  switchPrompt(up) {
    const sw = up.sw, st = this.net.state.get(up.node);
    const div = this.net.label(sw.legs[1]), str = this.net.label(sw.legs[0]);
    const left = sw.side === 'L' ? div : str, right = sw.side === 'L' ? str : div;
    const lined = (st === 1) === (sw.side === 'L') ? 'left' : 'right';
    return up.d < LOCK ? `Switch: lined ${lined} (${st ? div : str})` : `Switch in ${Math.round(up.d)} m · ← left: ${left} · → right: ${right} · lined ${lined}`;
  }

  // arc length of a crossing (e, n) along the current path, for the crossing gates
  sAt(a) {
    if (a.ce === undefined) return a.s;
    if (!a._sv || a._sv.v !== this.path.version || a._sv.p !== this.path) {
      const r = this.path.route.nearest(a.ce, a.cn);
      a._sv = { v: this.path.version, p: this.path, s: r.d < 40 ? r.s : null };
    }
    return a._sv.s;
  }

  edgeHere() {
    let acc = 0;
    for (const g of this.path.segs) { const L = this.net.edges.get(g.id).len; if (this.s <= acc + L) return g.id; acc += L; }
    return this.path.segs[this.path.segs.length - 1].id;
  }

  hud() {
    const id = this.edgeHere(), e = this.net.edges.get(id);
    const n = this.nextCrossing();
    const xc = n && n.d < 2000 ? ` · crossing ${n.c.street.toLowerCase()} ${Math.round(n.d)} m (${n.c.gates ? 'gates' : n.c.flasher_pairs ? 'flashers' : 'crossbucks'})` : '';
    return `Track: ${this.net.label(id)}${e.name ? ` (${e.name})` : ''}${e.bridge ? ' · on a bridge' : ''}${xc} · ${this.dir > 0 ? 'forward' : 'reverse'} · A/D at switches`;
  }
  hudOld() {
    const id = this.edgeHere(), e = this.net.edges.get(id);
    return `Track: ${this.net.label(id)}${e.name ? ` (${e.name})` : ''}${e.bridge ? ' · on a bridge' : ''} · ${this.dir > 0 ? 'forward' : 'reverse'} · A/D at switches`;
  }
}

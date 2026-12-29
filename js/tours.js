// Scripted, deterministic tours for demos and recordings. A tour is a list of segments; each segment drives one
// vehicle along a path as a function of time (no physics randomness), with a cinematic camera offset.
// URL: #tour=car-downtown | flight-county | train | canoe | demo     API: window.sim.tour(name)
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (x) => x * x * (3 - 2 * x);

function headingOf(tx, ty) { return Math.atan2(tx, ty); }

// distance covered after t seconds when accelerating at a up to v1, starting at v0
function rampDist(t, v0, v1, a) {
  const ta = (v1 - v0) / a;
  if (t <= ta) return v0 * t + 0.5 * a * t * t;
  return v0 * ta + 0.5 * a * ta * ta + v1 * (t - ta);
}

export function makeTours(app) {
  const R = app.routes;
  const nearestS = (route, e, n) => route.nearest(e, n).s;

  const car = (dur) => ({
    vehicle: 'car', dur, title: 'Car: downtown Front Royal (Main St to Royal Ave)',
    start() { this.route = R['tour-car-downtown']; },
    apply(v, t) {
      const r = this.route;
      const s = clamp(4 + rampDist(t, 0, 13.4, 2.5), 0, r.length - 5);
      const a = r.at(s);
      // drive on the right: offset 1.8 m to the right of the centreline
      const e = a.e + a.ty * 1.8, n = a.n - a.tx * 1.8;
      v.e = e; v.n = n; v.speed = Math.min(13.4, 2.5 * t);
      const hd = headingOf(a.tx, a.ty);
      v.heading = hd;
      v.road = app.vec ? app.vec.nearestRoad(e, n, 30) : null;
      v.groundPose(app.dt || 1 / 30);
      return { yaw: 0.35 * Math.sin(t * 0.18) - 0.15, pitch: 0.16, dist: 11 + 2 * Math.sin(t * 0.25) };
    },
  });

  const flight = (dur, fast = false) => ({
    vehicle: 'plane', dur, title: 'Airplane: takeoff from FRR, over Front Royal to the forks of the Shenandoah',
    start(v) {
      const rw = app.runway;
      const [we, wn] = rw.west_end, [ee, en] = rw.east_end;
      const L = Math.hypot(ee - we, en - wn);
      this.ux = (ee - we) / L; this.uy = (en - wn) / L;
      this.w0 = [we + this.ux * 60, wn + this.uy * 60];
      this.g0 = app.terrain.height(this.w0[0], this.w0[1], 210);
      this.rollT = 13;            // takeoff roll (s)
      this.vRot = 33;
      // climb-out and cruise waypoints (local metres, absolute metres): public places from the manifest
      const P = (id) => app.manifest.places.find((p) => p.id === id);
      const lift = this.w0[0] + this.ux * 0.5 * 2.6 * this.rollT * this.rollT;
      const pts = [
        [lift, this.w0[1] + this.uy * 0.5 * 2.6 * this.rollT * this.rollT, this.g0 + 2],
        [lift + this.ux * 900, this.w0[1] + this.uy * 900 + 40, this.g0 + 120],
        [P('downtown').e - 1800, P('downtown').n - 600, 520],
        [P('downtown').e, P('downtown').n + 300, 600],
        [P('forks').e + 600, P('forks').n + 1600, 680],
        [P('forks').e + 3600, P('forks').n + 2600, 760],
        [P('linden').e - 2000, P('linden').n + 3000, 900],
      ];
      this.curve = new THREE.CatmullRomCurve3(pts.map(([e, n, h]) => new THREE.Vector3(e, h, -n)), false, 'centripetal');
      this.len = this.curve.getLength();
      v.spawn();
    },
    apply(v, t) {
      if (t < this.rollT) {
        const d = 0.5 * 2.6 * t * t;
        v.e = this.w0[0] + this.ux * d; v.n = this.w0[1] + this.uy * d;
        v.heading = headingOf(this.ux, this.uy);
        v.speed = 2.6 * t; v.throttle = 1; v.onGround = true;
        v.y = app.terrain.height(v.e, v.n, this.g0);
        v.pitch = t > this.rollT - 2 ? (t - (this.rollT - 2)) * 0.05 : 0;
        v.roll = 0;
      } else {
        const tt = t - this.rollT;
        // speed ramps to a time-lapse cruise so the tour covers the county in a short clip (labelled on screen)
        const [acc, vmax] = fast ? [30, 600] : [9, 230];
        const dist = rampDist(tt, this.vRot, vmax, acc);
        const u = clamp(dist / this.len, 0, 1);
        const p = this.curve.getPointAt(u), q = this.curve.getPointAt(Math.min(1, u + 0.004)), q2 = this.curve.getPointAt(Math.min(1, u + 0.012));
        const dx = q.x - p.x, dz = q.z - p.z, dy = q.y - p.y;
        v.e = p.x; v.n = -p.z; v.y = Math.max(p.y, app.terrain.height(p.x, -p.z, p.y) + 3);
        v.heading = Math.atan2(dx, -dz);
        const h2 = Math.atan2(q2.x - q.x, -(q2.z - q.z));
        let dh = h2 - v.heading; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
        v.roll += (clamp(dh * 9, -0.7, 0.7) - v.roll) * 0.08;
        v.pitch = Math.atan2(dy, Math.hypot(dx, dz));
        v.speed = Math.min(60, this.vRot + tt * 3); v.onGround = false; v.throttle = 0.85;
        v.timelapse = Math.max(1, Math.min(vmax, this.vRot + acc * tt) / 55);
      }
      v.prop.rotation.z += 1.2;
      v.obj.position.set(v.e, v.y, -v.n);
      v.obj.rotation.order = 'YXZ';
      v.obj.rotation.set(v.pitch, -v.heading, -v.roll);
      return { yaw: t < this.rollT ? 0.9 - t * 0.05 : 0.25 * Math.sin(t * 0.15), pitch: t < this.rollT ? 0.08 : 0.16, dist: t < this.rollT ? 20 : 30 };
    },
  });

  const train = (dur) => ({
    vehicle: 'train', dur, title: 'Train: Norfolk Southern line through Front Royal',
    start(v) {
      const r = R.rail;
      const P = app.manifest.places.find((p) => p.id === 'downtown');
      this.s0 = Math.max(300, nearestS(r, P.e, P.n) - 700);
      v.dir = 1; v.spawn(this.s0);
    },
    apply(v, t) {
      v.speed = Math.min(22, 4 + 2 * t);
      v.s = this.s0 + rampDist(t, 4, 22, 2);
      v.place();
      return { yaw: 1.0 - t * 0.06, pitch: 0.28, dist: 48 };
    },
  });

  const canoe = (dur) => ({
    vehicle: 'canoe', dur, title: 'Canoe: South Fork of the Shenandoah',
    start(v) {
      app.setRiver('river-south-fork');
      const r = v.route;
      this.s0 = r.doc.landing ? r.s[r.doc.landing.index] + 30 : 200;
      v.spawn(r.indexAt(this.s0));
    },
    apply(v, t) {
      const r = v.route;
      const s = this.s0 + rampDist(t, 0.5, 2.4, 0.5);
      const a = r.at(s);
      const off = Math.sin(t * 0.21) * Math.min(6, a.hw * 0.25);
      v.e = a.e - a.ty * off; v.n = a.n + a.tx * off;
      v.heading = headingOf(a.tx, a.ty) + Math.cos(t * 0.21) * 0.08;
      v.t = t; v.speed = Math.min(2.4, 0.5 + 0.5 * t);
      v.y = a.h + 0.35 + Math.sin(t * 1.7) * 0.04;
      v.roll = Math.sin(t * 1.3) * 0.03;
      v.paddle.rotation.y = Math.sin(t * 4) * 0.6; v.paddle.rotation.x = Math.cos(t * 4) * 0.35;
      v.obj.position.set(v.e, v.y, -v.n);
      v.obj.rotation.order = 'YXZ';
      v.obj.rotation.set(0, -v.heading, -v.roll);
      v.mile = s;
      return { yaw: -0.5 + 0.4 * Math.sin(t * 0.2), pitch: 0.12, dist: 8 };
    },
  });

  return {
    'car-downtown': [car(60)],
    'flight-county': [flight(75)],
    train: [train(60)],
    canoe: [canoe(60)],
    demo: [car(24), flight(36, true), train(20), canoe(20)],
  };
}

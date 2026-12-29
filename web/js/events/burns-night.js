// Burns Night ("Robby Burns Night", as Lewis calls it) at the Virginia Beer Museum (OSM way
// 590798269, tourism=museum, so the label may use its name). The museum's annual Robert Burns celebration: an evening
// with a piper, poetry, kilts and tartans (Royal Examiner 2020 and 2026). Sources and dates: docs/EVENTS-BEER-MUSEUM.md.
//   - Date: Burns Night is January 25 (the poet's birthday). The museum holds it on a Saturday evening: Jan 27 2018,
//     Jan 26 2019, Jan 25 2020 (the Saturday nearest Jan 25), then Feb 3 2024 and Feb 7 2026 (the first Saturday of
//     February). Rule here: those published dates; other years up to 2020 the Saturday nearest Jan 25, from 2021 the
//     first Saturday of February (estimated: the two latest published dates follow it).
//   - Look: warm window glow on the museum's Chester Street front, a lantern by the door, a piper out front (generic
//     kilt in a generic tartan; models/piper.js), a few guests outside. Auto: from 4 pm or with the night setting on.
//     Forced (Events / ?event=burns-night): 7 pm, night, clear.
//   - Sound: a faint synthesized bagpipe drone near the door (two tenor drones on A and the bass drone an octave
//     below; our own Web Audio synthesis, no recording), silent past ~45 m; Events > Event sounds turns it off.
// No logos and no brewery or brand names on anything.
import * as THREE from 'three';
import { registerEvent, RecurringEvent, nearestWeekday, nthWeekday, isoOf, groundY, yawFacing } from './recurring.js';
import { Crowd, rnd } from './crowd.js';
import { eventAudio } from './event-audio.js';
import { piper, animatePiper } from '../models/piper.js';

// the museum's front wall on Chester Street (OSM footprint edge, local metres) and its outward normal
export const MUSEUM_FRONT = [[-11.0, 68.4], [-16.9, 79.4]];
const FL = Math.hypot(MUSEUM_FRONT[1][0] - MUSEUM_FRONT[0][0], MUSEUM_FRONT[1][1] - MUSEUM_FRONT[0][1]);
export const FRONT_DIR = [(MUSEUM_FRONT[1][0] - MUSEUM_FRONT[0][0]) / FL, (MUSEUM_FRONT[1][1] - MUSEUM_FRONT[0][1]) / FL];
export const FRONT_OUT = [-FRONT_DIR[1], FRONT_DIR[0]].map((v) => -v);   // toward Chester Street (east-north-east)
export const frontAt = (t, out = 0) => [MUSEUM_FRONT[0][0] + FRONT_DIR[0] * FL * t + FRONT_OUT[0] * out, MUSEUM_FRONT[0][1] + FRONT_DIR[1] * FL * t + FRONT_OUT[1] * out];

export const BURNS_KNOWN = { 2018: '2018-01-27', 2019: '2019-01-26', 2020: '2020-01-25', 2024: '2024-02-03', 2026: '2026-02-07' };
export function burnsNightDate(y) {
  if (BURNS_KNOWN[y]) return BURNS_KNOWN[y];
  if (y <= 2020) { const [m, d] = nearestWeekday(y, 1, 25, 6); return isoOf(y, m, d); }
  return isoOf(y, 2, nthWeekday(y, 2, 6, 1));
}

// windows and door along the front (fraction along the wall, width, height, sill)
const PANES = [[0.14, 1.2, 1.6, 0.85], [0.31, 1.2, 1.6, 0.85], [0.5, 1.15, 2.2, 0.02], [0.69, 1.2, 1.6, 0.85], [0.86, 1.2, 1.6, 0.85]];

export class BurnsNight extends RecurringEvent {
  constructor(app) {
    super(app);
    Object.assign(this, {
      id: 'burns-night', title: 'Burns Night', when: 'a Saturday near January 25',
      where: 'a museum on Chester Street, downtown Front Royal', hour: 19, night: true,
    });
    this.t = 0;
  }
  dateOf(y) { return burnsNightDate(y); }
  // from the gazebo-park side of Chester Street, north-east of the door, looking at the front and the piper
  view() { const [e, n] = frontAt(0.4, (this.wallOut || 0) + 1.6); return { e, n, dist: 26, yaw: Math.atan2(-FRONT_OUT[0], -FRONT_OUT[1]) - 0.55, pitch: 0.2 }; }
  timeOn() { return this.shown === 'forced' || this.app.settings.night || this.app.settings.tod >= 16; }

  build() {
    const g = this.group = new THREE.Group();
    // warm window glow: emissive panes just off the wall plus a soft glow sprite in front of each
    const pane = new THREE.MeshBasicMaterial({ color: 0xffb868, toneMapped: false, side: THREE.DoubleSide });
    const mull = new THREE.MeshBasicMaterial({ color: 0x2a1c12 });
    this.panes = new THREE.Group(); this.panes.name = 'burns-window-glow';
    const glowPts = [];
    for (const [t, w, h, sill] of PANES) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), pane); m.userData = { t, sill, h };
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.06, h), mull); bar.position.z = 0.005; m.add(bar);
      const bar2 = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.06), mull); bar2.position.z = 0.005; m.add(bar2);
      this.panes.add(m);
      glowPts.push([t, sill + h / 2]);
    }
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd28a, toneMapped: false }));
    lantern.userData = { t: 0.43, sill: 2.35, h: 0, out: 0.2 };
    this.panes.add(lantern);
    glowPts.push([0.43, 2.35]);
    g.add(this.panes);
    this.glowSpec = glowPts;
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const cx = c.getContext('2d'), gr = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,200,130,0.9)'); gr.addColorStop(1, 'rgba(255,170,90,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
    this.glow = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 3.2, map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.glow.name = 'burns-glow';
    g.add(this.glow);
    // the piper out front, beside the door, facing the street; guests on the sidewalk
    this.piper = piper();
    g.add(this.piper);
    const guests = [];
    this.guestTO = [];   // [t along the front, metres out] so place() can move them with the drawn wall
    for (let i = 0; guests.length < 8 && i < 200; i++) {
      const t = 0.3 + rnd(i, 31) * 0.55, out = 2.0 + rnd(i, 32) * 2.3, [e, n] = frontAt(t, out);
      const [pe, pn] = frontAt(0.4, 1.6);
      if (Math.hypot(e - pe, n - pn) < 1.4 || guests.some(([ge, gn]) => Math.hypot(ge - e, gn - n) < 0.8)) continue;
      guests.push([e, n, yawFacing(pe - e, pn - n), 'a']);
      this.guestTO.push([t, out]);
    }
    this.guests = new Crowd(guests, { seed: 41, name: 'burns-guests', coats: [0x1d1d22, 0x26364f, 0x4b4b52, 0x2f4a33, 0x6b4a2e, 0x7a1f1f] });
    g.add(this.guests.group);
  }

  // where the drawn building's front wall is, in metres out from the OSM footprint edge (the extruded footprint can
  // differ from OSM's): cast rays from the street at the windows' height into the building layer
  findWall() {
    const bld = this.app.bld?.group;
    if (!bld) return null;
    const rc = new THREE.Raycaster(), hits = [];
    for (const t of [0.2, 0.5, 0.8]) {
      const [e, n] = frontAt(t, 8), y = groundY(this.app, e, n) + 1.6;
      rc.set(new THREE.Vector3(e, y, -n), new THREE.Vector3(-FRONT_OUT[0], 0, FRONT_OUT[1]));
      rc.far = 14;
      const h = rc.intersectObject(bld, true)[0];
      if (h) hits.push(8 - h.distance);
    }
    if (!hits.length) return null;
    hits.sort((a, b) => a - b);
    return hits[Math.floor(hits.length / 2)];
  }

  place() {
    const app = this.app, yaw = yawFacing(...FRONT_OUT);
    if (this.wallOut == null) { const w = this.findWall(); this.wallTries = (this.wallTries || 0) + 1; if (w !== null) this.wallOut = w; }
    const W0 = this.wallOut ?? 0;
    let zmin = 99;
    for (const m of this.panes.children) {
      const { t, sill, h, out = 0.07 } = m.userData, [e, n] = frontAt(t, W0 + out);
      zmin = Math.min(zmin, app.terrain.dataZAt?.(e, n) ?? 0);
      m.position.set(e, groundY(app, e, n) + sill + h / 2, -n);
      m.rotation.set(0, yaw + Math.PI, 0);   // plane normal (+z) out toward the street
    }
    const gp = [];
    for (const [t, y] of this.glowSpec) { const [e, n] = frontAt(t, W0 + 0.6); gp.push(e, groundY(app, e, n) + y, -n); }
    this.glow.geometry.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    this.glow.geometry.computeBoundingSphere();
    const [pe, pn] = frontAt(0.4, W0 + 1.6);
    this.piper.position.set(pe, groundY(app, pe, pn), -pn);
    this.piper.rotation.y = yaw;
    this.guestTO.forEach(([t, out], i) => { const [e, n] = frontAt(t, W0 + out), p = this.guests.points[i]; p[0] = e; p[1] = n; p[2] = yawFacing(pe - e, pn - n); });
    this.heightsZ = Math.min(zmin, this.guests.place(app));
    if (this.wallOut == null && this.wallTries < 40) this.heightsZ = Math.min(this.heightsZ, 16);   // try again when buildings load
  }

  update(dt) {
    this.t += dt;
    const on = this.timeOn();
    this.group.visible = on;
    if (on) animatePiper(this.piper, this.t);
    const [e, n] = frontAt(0.45, 1);
    if (on) eventAudio().play('burns-drone', bagpipeDrone, { pos: [e, groundY(this.app, e, n) + 1.5, n], range: 45, gain: 0.12 });
    else eventAudio().stop('burns-drone');
  }
  onHide() { eventAudio().stop('burns-drone'); }
  stats() {
    const p = this.piper?.position;
    return { piper: !!this.piper, panes: PANES.length, guests: this.guests?.points.length ?? 0, timeOn: this.group ? this.timeOn() : false,
      wallOut: this.wallOut ?? null, piperAt: p ? [+p.x.toFixed(1), +(-p.z).toFixed(1), +p.y.toFixed(1)] : null };
  }
}

// Highland pipe drones: two tenor drones on A (~240 Hz, modern pipes sit near 475 Hz on the chanter's A) and the bass
// an octave below, each a slightly detuned buzzy reed tone (sawtooth through a resonant low-pass), with a slow swell.
export function bagpipeDrone(ctx, out) {
  const nodes = [];
  const sw = ctx.createGain(); sw.gain.value = 0.9; sw.connect(out);   // slow swell of the bag pressure
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800; lp.Q.value = 2; lp.connect(sw);
  for (const [f, g] of [[119.0, 0.5], [238.3, 0.32], [237.8, 0.32]]) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const v = ctx.createGain(); v.gain.value = g;
    o.connect(v); v.connect(lp); o.start();
    nodes.push(o);
  }
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
  const lg = ctx.createGain(); lg.gain.value = 0.1;
  lfo.connect(lg); lg.connect(sw.gain); lfo.start(); nodes.push(lfo);
  return () => { for (const o of nodes) { try { o.stop(); } catch { /* stopped */ } } sw.disconnect(); };
}

registerEvent((app) => new BurnsNight(app));

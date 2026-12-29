// Oktoberfest at the Virginia Beer Museum (OSM way 590798269, tourism=museum, so the label may use
// its name). Sources and dates: docs/EVENTS-BEER-MUSEUM.md.
//   - Date: a Saturday at the end of September. Royal Examiner: Sat Sept 26, 2020 ("If it's late September ...") and
//     Sat Sept 25, 2021 (the fifth Oktoberfest and anniversary); Town of Front Royal calendar: Sat Oct 14, 2017,
//     9 am-6 pm. Rule here: those published dates, otherwise the last Saturday of September (estimated from 2020/2021).
//   - Look (daytime): the beer-garden tent in the parking area behind the museum (news: "the tent was up", food
//     "stage left in the biergarten/parking area"), beer-garden tables and benches inside and beside it, blue-and-white
//     lozenge bunting along the museum's Chester Street front and the tent eaves, two lozenge banners by the door,
//     a few people. Auto: all day on the date; forced (Events / ?event=oktoberfest): 2 pm, clear.
//   - Sound: faint oom-pah (tuba on the beat, accordion chords off the beat, a plain I-V vamp in F), synthesized in the
//     browser (no recording), near the tent only; Events > Event sounds turns it off.
// No logos and no brewery or brand names anywhere.
import * as THREE from 'three';
import { registerEvent, RecurringEvent, lastWeekday, isoOf, groundY, yawFacing } from './recurring.js';
import { Crowd, rnd } from './crowd.js';
import { eventAudio } from './event-audio.js';
import { beerGardenTent, beerTable, bunting, lozengeBanner } from '../models/beer-garden-tent.js';
import { Kit } from '../models/kit.js';

// museum front on Chester Street (OSM footprint edge) and the garden in the parking area behind (OSM way 465798788)
const FRONT = [[-11.0, 68.4], [-16.9, 79.4]];
const FLEN = Math.hypot(FRONT[1][0] - FRONT[0][0], FRONT[1][1] - FRONT[0][1]);
export const DIR = [(FRONT[1][0] - FRONT[0][0]) / FLEN, (FRONT[1][1] - FRONT[0][1]) / FLEN];   // along the front, NNW
export const OUT = [DIR[1], -DIR[0]];                                                          // toward Chester St
const frontAt = (t, out = 0) => [FRONT[0][0] + DIR[0] * FLEN * t + OUT[0] * out, FRONT[0][1] + DIR[1] * FLEN * t + OUT[1] * out];
export const GARDEN = [-41.0, 88.0];   // tent centre, inside the parking area outline

export const OKTOBERFEST_KNOWN = { 2017: '2017-10-14', 2020: '2020-09-26', 2021: '2021-09-25' };
export const oktoberfestDate = (y) => OKTOBERFEST_KNOWN[y] || isoOf(y, 9, lastWeekday(y, 9, 6));

// garden-local frame: x along OUT (toward the museum / street), z along -DIR (tent long axis)
const toWorld = (x, z) => [GARDEN[0] + OUT[0] * x - DIR[0] * z, GARDEN[1] + OUT[1] * x - DIR[1] * z];

export class Oktoberfest extends RecurringEvent {
  constructor(app) {
    super(app);
    Object.assign(this, {
      id: 'oktoberfest', title: 'Oktoberfest', when: 'last Saturday of September',
      where: 'beer garden behind a museum on Chester Street, downtown Front Royal', hour: 14, night: false,
    });
  }
  dateOf(y) { return oktoberfestDate(y); }
  view() { return { e: GARDEN[0] + 10, n: GARDEN[1] - 8, dist: 60, yaw: Math.atan2(-OUT[0], -OUT[1]) - 0.5, pitch: 0.45 }; }

  build() {
    const g = this.group = new THREE.Group();
    // the garden: tent with tables and eave bunting, three more tables between the tent and the museum
    this.garden = new THREE.Group(); this.garden.name = 'oktoberfest-garden';
    const tent = beerGardenTent({ length: 10, width: 6, tables: 4 });
    this.garden.add(tent);
    const k = new Kit();
    for (const z of [-3.2, 0, 3.2]) beerTable(k, 5.6, z, 0);
    lozengeBanner(k, 3.6, -5.6); lozengeBanner(k, 3.6, 5.6);
    k.build(this.garden);
    g.add(this.garden);
    // front: bunting swags along the museum's Chester Street wall and two banners by the door (built in place())
    this.front = new THREE.Group(); this.front.name = 'oktoberfest-front';
    g.add(this.front);
    // people: in the garden (standing at the tables and on the lawn) and a few on the front sidewalk
    const pts = [];
    for (let i = 0; pts.length < 22 && i < 400; i++) {
      const x = -2.5 + rnd(i, 51) * 10, z = -6 + rnd(i, 52) * 12;
      if (Math.abs(x - 5.6) < 1.1 && Math.abs(z) < 4.5) continue;            // outside tables
      if (Math.abs(Math.abs(x) - 1.35) < 0.6 && Math.abs(z) < 4.6 && x < 3) continue;   // tables inside the tent
      const [e, n] = toWorld(x, z);
      if (pts.some(([pe, pn]) => Math.hypot(pe - e, pn - n) < 0.9)) continue;
      pts.push([e, n, rnd(i, 53) * 6.28, rnd(i, 54) < 0.15 ? 'c' : 'a']);
    }
    this.frontTO = [];   // front-sidewalk people as [t, metres out], moved with the drawn wall in place()
    for (let i = 0; i < 4; i++) { const t = 0.3 + i * 0.13, out = 2.4 + rnd(i, 55), [e, n] = frontAt(t, out); this.frontTO.push([pts.length, t, out]); pts.push([e, n, yawFacing(-OUT[0], -OUT[1]), 'a']); }
    this.people = new Crowd(pts, { seed: 61, name: 'oktoberfest-people', coats: [0x2a5d9c, 0xf2f2ee, 0x6b4a2e, 0x2f4a33, 0x7a1f1f, 0x8a6f3a, 0x3a5a8c, 0x4b4b52] });
    g.add(this.people.group);
  }

  // the drawn building's front wall, metres out from the OSM footprint edge (rays from the street into the bld layer)
  findWall() {
    const bld = this.app.bld?.group;
    if (!bld) return null;
    const rc = new THREE.Raycaster(), hits = [];
    for (const t of [0.2, 0.5, 0.8]) {
      const [e, n] = frontAt(t, 8), y = groundY(this.app, e, n) + 2.5;
      rc.set(new THREE.Vector3(e, y, -n), new THREE.Vector3(-OUT[0], 0, OUT[1]));
      rc.far = 14;
      const h = rc.intersectObject(bld, true)[0];
      if (h) hits.push(8 - h.distance);
    }
    if (!hits.length) return null;
    hits.sort((a, b) => a - b);
    return hits[Math.floor(hits.length / 2)];
  }

  place() {
    const app = this.app;
    if (this.wallOut == null) { const w = this.findWall(); this.wallTries = (this.wallTries || 0) + 1; if (w !== null) this.wallOut = w; }
    const W0 = this.wallOut ?? 0;
    const gy = groundY(app, ...GARDEN);
    this.garden.position.set(GARDEN[0], gy, -GARDEN[1]);
    this.garden.rotation.y = Math.atan2(OUT[1], OUT[0]);   // local x -> OUT, local z (tent long axis) -> -DIR
    this.front.clear();
    const swag = [];
    for (let i = 0; i <= 4; i++) { const [e, n] = frontAt(i / 4, W0 + 0.15); swag.push(new THREE.Vector3(e, groundY(app, e, n) + 3.1, -n)); }
    this.front.add(bunting(swag, { sag: 0.45 }));
    for (const t of [0.36, 0.64]) { const [e, n] = frontAt(t, W0 + 0.9); const y = groundY(app, e, n); const b = new Kit(); lozengeBanner(b, 0, 0); const bg = b.build(new THREE.Group()); bg.position.set(e, y, -n); bg.rotation.y = yawFacing(...OUT); this.front.add(bg); }
    for (const [i, t, out] of this.frontTO) { const [e, n] = frontAt(t, W0 + out); this.people.points[i][0] = e; this.people.points[i][1] = n; }
    this.heightsZ = Math.min(app.terrain.dataZAt?.(...GARDEN) ?? 0, this.people.place(app));
    if (this.wallOut == null && this.wallTries < 40) this.heightsZ = Math.min(this.heightsZ, 16);   // try again when buildings load
  }

  update() {
    const [e, n] = GARDEN;
    eventAudio().play('oktoberfest-oompah', oompah, { pos: [e, groundY(this.app, e, n) + 1.5, n], range: 60, gain: 0.1 });
  }
  onHide() { eventAudio().stop('oktoberfest-oompah'); }
  stats() { return { tent: !!this.garden, people: this.people?.points.length ?? 0, wallOut: this.wallOut ?? null }; }
}

// oom-pah vamp: tuba (sine + soft triangle) on beats 1 and 3 alternating root and fifth, accordion chord (detuned
// squares through a low-pass) on 2 and 4; I-I-V-V in F major at 112 bpm. A plain accompaniment pattern, not a tune.
export function oompah(ctx, out) {
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; lp.connect(out);
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const BAR = [[41, [65, 69, 72]], [41, [65, 69, 72]], [36, [64, 67, 70]], [36, [64, 67, 70]]];   // F, F, C7, C7
  const beat = 60 / 112;
  let next = ctx.currentTime + 0.1, n = 0;
  const note = (t, f, dur, type, vol) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
    const v = ctx.createGain(); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(vol, t + 0.015); v.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(v); v.connect(lp); o.start(t); o.stop(t + dur + 0.05);
  };
  const tick = () => {
    while (next < ctx.currentTime + 0.3) {
      const [root, chord] = BAR[Math.floor(n / 4) % 4], b = n % 4;
      if (b === 0 || b === 2) { const m = b === 0 ? root : root + 7; note(next, hz(m), beat * 0.8, 'sine', 0.5); note(next, hz(m), beat * 0.6, 'triangle', 0.2); }
      else for (const c of chord) { note(next, hz(c), beat * 0.45, 'square', 0.05); note(next, hz(c) * 1.004, beat * 0.45, 'square', 0.04); }
      next += beat; n++;
    }
  };
  tick();
  const id = setInterval(tick, 100);
  return () => { clearInterval(id); lp.disconnect(); };
}

registerEvent((app) => new Oktoberfest(app));

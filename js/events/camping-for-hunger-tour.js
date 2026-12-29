// Camping for Hunger: the camera tour and the Landing panel > Events entries (events/camping-for-hunger.js has
// the setup). Tour (#tour=camping-for-hunger, Events > "... + camera tour"), 34 s, camera only: in from the south
// high over the plaza, down the east lot toward the bus at its north edge, past its nose and door and along its door
// side, ending low beside the canopy looking at the donation tables. The path is in the bus frame
// (f toward the nose, r toward the door side; CFH_SITE.frame), so it follows the bus if the site moves.
import * as THREE from 'three';
import { CFH_SITE, cfhAt } from './camping-for-hunger-site.js';
import { CFH_DESC } from './camping-for-hunger.js';

export function campingForHungerTour(app, dur = 34) {
  return {
    vehicle: 'free', dur, title: 'Camping for Hunger: the food drive bus at Royal Plaza',
    start() {
      const ev = app.campingForHunger;
      if (!ev.active()) ev.start({});            // outside the November week: switch the event on (restored on End)
      const b = CFH_SITE.bus, t = app.terrain;
      const g = t.height(b.e, b.n, 165);
      this.g = g;
      const P = (f, r, h) => { const [e, n] = cfhAt(f, r); return new THREE.Vector3(e, g + h, -n); };
      this.path = new THREE.CatmullRomCurve3([
        P(60, 300, 75), P(25, 120, 34), P(10, 45, 16), P(6, 18, 9), P(-8, 15, 7), P(-4, 13.5, 3.6),
      ], false, 'centripetal');
      this.busAt = new THREE.Vector3(b.e, g + 1.8, -b.n);
      const [te, tn] = cfhAt(-1.2, 4.8);                // between the canopy's tables
      this.canopyAt = new THREE.Vector3(te, g + 1.0, -tn);
    },
    apply(v, t) {
      const f = Math.min(1, t / this.dur), s = f * f * (3 - 2 * f);
      const p = this.path.getPointAt(s);
      const gy = app.terrain.height(p.x, -p.z, p.y);
      if (p.y < gy + 3) p.y = gy + 3;
      const k = Math.max(0, Math.min(1, (s - 0.75) / 0.25));
      const tgt = this.busAt.clone().lerp(this.canopyAt, k * k * (3 - 2 * k));
      const cam = app.camera;
      cam.up.set(0, 1, 0);
      cam.position.copy(p);
      cam.lookAt(tgt);
      app.free = { ...(app.free || {}), e: tgt.x, n: -tgt.z, dist: 40, yaw: Math.atan2(tgt.x - p.x, -(tgt.z - p.z)), pitch: 0.3 };
      return null;
    },
  };
}

// Landing panel > Events: add the Camping for Hunger buttons to the Events list (made by events/lone-pine-day.js),
// or start the list if it is not there
export function campingForHungerMenu(app, afterEl) {
  let box = document.getElementById('events');
  if (!box) {
    const h = document.createElement('h2'); h.textContent = 'Events';
    box = document.createElement('div'); box.id = 'events'; box.className = 'tours';
    afterEl.after(h, box);
  }
  const ev = app.campingForHunger;
  for (const [label, fn] of [
    ['Camping for Hunger (food drive, week before Thanksgiving week)', () => ev.start()],
    ['Camping for Hunger at night (on the air 24/7)', () => ev.start({ night: true })],
    ['Camping for Hunger + camera tour', () => ev.start({ tour: true })],
    ['End Camping for Hunger', () => { app.stopTour(); ev.stop(); }],
  ]) {
    const b = document.createElement('button'); b.textContent = label; b.title = CFH_DESC; b.dataset.event = 'camping-for-hunger';
    b.onclick = () => { fn(); app.closePanels(); document.getElementById('landing').hidden = true; };
    box.append(b);
  }
}

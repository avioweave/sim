// The traveling gold toilet ("the golden throne") in the sim: out for one ~month-long stretch each spring (placement.js
// SEASON/seasonFor, estimated: 4 weekly moves starting on a Monday picked from the year, March to June); in season it stands at this week's spot (placement.js) on the drawn
// ground, facing the street, with the laminated notice in its wire holder (or, about 1 week in 4, taped to the host's
// window when a wall is within 8 m), a gentle glint in sunshine, a label on hover or approach, a "Found it!" toast
// within 15 m (finds remembered per week in localStorage), a general-area hint under Places > Landmarks, and a small
// welcome group around it on move day (Monday, 10 am to 2 pm). Off season it is in storage (hidden; the Places entry
// says so). ?toiletWeek=YYYY-Www pins a week; ?event=golden-throne (or Events > The golden throne) brings it out off
// season. Planting by year: odd years the '2021' style, even years '2022'. Hooked from main.js with one line; it rides
// the landmarks update (landmarks.js is not edited).
import * as THREE from 'three';
import { enu } from '../geo.js';
import { makeLabel } from '../features.js';
import { goldToilet, goldMaterial, makeNotice, flutterNotice, plantingForYear, NOTICE_SIZE } from '../models/gold-toilet.js';
import { isoWeek, weekKey, parseWeekKey, pickSpot, inSeason, seasonFor, forceOverride } from './placement.js';
import { weekOverride } from './placement.js';

export const NAME = 'The golden throne (traveling gold toilet)';
export const DESC = 'A local charity fundraiser: a gold-painted toilet turned flower planter that turns up around town for about a month each spring. '
  + 'Whoever finds it in front of their place can pay to have it taken away or sent to a friend, or buy "plumbing insurance" '
  + 'so it won\'t come back. Can you find it this week?';
export const STORAGE_HINT = 'The golden throne: in storage (it travels for about a month each spring)';
const WALL_MAX = 8;                 // m: tape the notice to a wall this close behind it, else use the wire holder
const ARRIVAL_HOURS = [10, 14];     // move day (Monday): a welcome group around it, sim time
export const FOUND_R = 15;          // m: "Found it!"
const LEAVE_R = 30;                 // m: must go this far away before another toast
const LABEL_R = 60;                 // m: label shows on approach
const HOVER_PX = 30;
const STORE = 'county-sim-gold-toilet-found';
const GLINT_MAX = 2500;             // m
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();

export function loadFinds() {
  try { return JSON.parse(globalThis.localStorage?.getItem(STORE) || '{}') || {}; } catch { return {}; }
}
function saveFinds(f) { try { globalThis.localStorage?.setItem(STORE, JSON.stringify(f)); } catch { /* private mode */ } }

export class GoldToilet {
  constructor(app) {
    this.app = app;
    this.group = new THREE.Group(); this.group.name = 'gold-toilet';
    app.scene.add(this.group);
    this.label = makeLabel(NAME, 'poi'); this.label.name = 'gold-toilet-label'; this.label.visible = false;
    this.group.add(this.label);
    this.inside = false; this.hovered = false; this.mouse = null; this.t = 0;
    this.spot = null; this.obj = null; this.y = null; this.dist = Infinity;
    this.finds = loadFinds();
    this.forced = forceOverride();
    this.ui();
    this.move();
    app.simDate?.onChange?.(() => this.move());
    // ride the landmarks update (main.js calls it every frame) instead of editing main.js's loop
    const lm = app.landmarks;
    if (lm) { const up = lm.update.bind(lm); lm.update = (dt) => { up(dt); this.update(dt); }; }
    const cv = app.renderer?.domElement;
    cv?.addEventListener?.('pointermove', (e) => { const r = cv.getBoundingClientRect(); this.mouse = [e.clientX - r.left, e.clientY - r.top, e.clientX, e.clientY]; });
    cv?.addEventListener?.('pointerleave', () => { this.mouse = null; });
    if (app.credits && !app.credits.some((c) => c.layer === 'Traveling gold toilet (easter egg)')) {
      app.credits.push({ layer: 'Traveling gold toilet (easter egg)', source: 'Spots: OpenStreetMap POIs and streets, Overture Maps buildings; town limits: US Census TIGERweb Places (Front Royal, GEOID 5129968); hint areas: USGS GNIS. Public and commercial frontages only; generic model, no organization named; spring season estimated from the 2021 and 2022 campaigns',
        license: 'ODbL 1.0 (OSM, Overture); public domain (Census, USGS)', credit: 'OpenStreetMap contributors; Overture Maps Foundation; U.S. Census Bureau; U.S. Geological Survey', link: 'https://www.openstreetmap.org/copyright' });
    }
    this.attachApi();
    this.menu();
    // ?toiletWeek=YYYY-Www (testing): pin the week whatever the sim date
    const ov = weekOverride();
    if (ov) { this.week = () => ov; this.move(); }
  }

  // out of storage? in season by the sim date, or pinned (?toiletWeek), or forced (?event=golden-throne, Events menu)
  active() {
    if (this.forced || weekOverride()) return true;
    const d = this.app.simDate;
    if (!d) { const [y, m, dd] = new Date().toISOString().slice(0, 10).split('-').map(Number); return inSeason(y, m, dd); }
    return inSeason(d.y, d.m, d.d);
  }
  setForced(on) { this.forced = !!on; this.refreshHint(); return this.info(); }

  // the week the sim is in (sim calendar date; ISO weeks roll over on Monday)
  week() { const d = this.app.simDate; return d ? isoWeek(d.y, d.m, d.d) : isoWeek(...new Date().toISOString().slice(0, 10).split('-').map(Number)); }

  move() {
    const wk = this.week(), key = weekKey(wk);
    if (this.spot?.key === key) return;
    this.spot = pickSpot(parseWeekKey(key));
    const [e, n] = enu(this.spot.lat, this.spot.lon);
    this.e = e; this.n = n;
    const dispose = (o) => { if (!o) return; o.parent?.remove(o); o.traverse((m) => { if (m.isMesh && !m.isInstancedMesh) m.geometry.dispose(); }); };
    dispose(this.obj); dispose(this.sheet); this.sheet = null;
    if (this.crowd) { this.crowd.group.parent?.remove(this.crowd.group); this.crowd = null; }
    this.planting = plantingForYear(this.spot.year);
    // notice: in the wire holder in the tank, or (window weeks) taped to the host's wall once the building is found
    this.noticeMode = this.spot.window ? 'window-pending' : 'holder';
    this.wallTries = 0;
    this.obj = goldToilet({ glint: true, planting: this.planting,
      notice: this.spot.window ? 'none' : 'holder', seed: this.spot.week * 31 + this.spot.year });
    this.obj.rotation.y = -this.spot.face * Math.PI / 180;   // model forward (-z) -> compass bearing `face`
    this.obj.traverse((o) => { o.userData.goldToilet = true; });
    this.glint = this.obj.getObjectByName('glint');
    this.group.add(this.obj);
    this.y = null; this.inside = false;
    this.refreshHint();
  }

  // window weeks: look from 0.5 m in front of the toilet back toward the host at eye height; the first drawn wall
  // within WALL_MAX gets the laminated sheet taped to it (facing the street). No building tile after a while, or no
  // wall that close: the notice goes in the wire holder instead.
  placeWallNotice() {
    const app = this.app, bld = app.bld?.group;
    const f = this.spot.face * Math.PI / 180, fe = Math.sin(f), fn = Math.cos(f);
    const eye = this.y + 1.5;
    const R = this._rc ||= { ray: new THREE.Raycaster(), o: new THREE.Vector3(), d: new THREE.Vector3() };
    const tiles = bld ? bld.children.filter((m) => m.isMesh && m.geometry && (m.geometry.boundingSphere || (m.geometry.computeBoundingSphere(), m.geometry.boundingSphere))
      && _v1.copy(m.geometry.boundingSphere.center).applyMatrix4(m.matrixWorld).distanceTo(_v2.set(this.e, eye, -this.n)) < m.geometry.boundingSphere.radius + WALL_MAX) : [];
    if (!tiles.length) { if (++this.wallTries > 40) this.useHolder(); return; }
    let best = null;
    for (const side of [0, 1.2, -1.2]) {   // the middle, then a little to each side along the front
      const sx = fn * side, sn = -fe * side;
      R.o.set(this.e + fe * 0.5 + sx, eye, -(this.n + fn * 0.5 + sn));
      R.d.set(-fe, 0, fn).normalize();      // world direction toward the host (opposite the facing)
      R.ray.set(R.o, R.d); R.ray.far = WALL_MAX + 0.5;
      const hit = R.ray.intersectObjects(tiles, false)[0];
      if (hit && (!best || hit.distance < best.distance)) best = hit;
    }
    if (!best) { this.useHolder(); return; }
    const nrm = best.face ? best.face.normal.clone().transformDirection(best.object.matrixWorld) : R.d.clone().negate();
    nrm.y = 0; if (nrm.lengthSq() < 1e-6 || nrm.dot(R.d) > 0) nrm.copy(R.d).negate(); nrm.normalize();
    const sheet = makeNotice('sheet');
    sheet.position.copy(best.point).addScaledVector(nrm, 0.02);
    sheet.position.y = this.y + 1.5;
    sheet.rotation.y = Math.atan2(-nrm.x, -nrm.z);   // the sheet's front (-z) faces out along the wall normal
    sheet.traverse((o) => { o.userData.goldToilet = true; });
    this.sheet = sheet; this.group.add(sheet);
    this.noticeMode = 'window'; this.wallDist = +best.distance.toFixed(2);
  }
  useHolder() {
    const h = makeNotice('holder', 0);
    h.traverse((o) => { o.userData.goldToilet = true; });
    this.obj.add(h);
    this.noticeMode = 'holder';
  }

  // move day (the Monday it arrives), 10 am to 2 pm sim time, daylight: 3-6 generic people welcoming it, one holding
  // up a phone for a photo (events/crowd.js figures; loaded on first use)
  arrivalNow() {
    const d = this.app.simDate, tod = +(this.app.settings?.tod ?? 12);
    if (!d || this.app.night || this.app.settings?.night) return false;
    return d.iso?.() === this.spot.monday && tod >= ARRIVAL_HOURS[0] && tod < ARRIVAL_HOURS[1];
  }
  arrival(show) {
    if (!show) { if (this.crowd) this.crowd.group.visible = false; return; }
    if (this.crowd) { this.crowd.group.visible = true; if (!this.crowd.placed && Number.isFinite(this.y)) { this.crowd.place(this.app); this.crowd.placed = true; } return; }
    if (this._crowdLoading) return;
    this._crowdLoading = true;
    const key = this.spot.key;
    import('../events/crowd.js').then(({ Crowd }) => {
      this._crowdLoading = false;
      if (this.spot.key !== key || this.crowd) return;
      const f = this.spot.face * Math.PI / 180, fe = Math.sin(f), fn = Math.cos(f), re = fn, rn = -fe;   // forward, right
      const k = 3 + ((this.spot.week * 7 + this.spot.year) % 4);   // 3..6 people
      const slots = [[2.6, 0], [1.5, -1.4], [1.6, 1.5], [0.4, -1.6], [0.5, 1.7], [2.2, -2.4]];
      const pts = slots.slice(0, k).map(([a, b], i) => {
        const pe = this.e + fe * a + re * b, pn = this.n + fn * a + rn * b;
        return [pe, pn, Math.atan2(-(this.e - pe), this.n - pn), i === 5 ? 'c' : 'a'];   // facing the throne
      });
      const c = new Crowd(pts, { seed: this.spot.week, name: 'gold-toilet-arrival' });
      // the photographer (first slot, straight out front) holds up a phone at face height
      const phone = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.15, 0.01), new THREE.MeshLambertMaterial({ color: 0x18181c }));
      phone.name = 'gold-toilet-phone';
      c.group.add(phone);
      c.place = ((place) => (app) => {
        const z = place.call(c, app);
        const [pe, pn] = pts[0], y = app.terrain.drawnHeight?.(pe, pn) ?? this.y;
        phone.position.set(pe - fe * 0.32, (Number.isFinite(y) ? y : this.y) + 1.55, -(pn - fn * 0.32));
        phone.rotation.y = -f;
        return z;
      })(c.place);
      c.group.traverse((o) => { o.userData.goldToilet = true; });
      this.crowd = c; this.group.add(c.group);
      if (Number.isFinite(this.y)) { c.place(this.app); c.placed = true; }
    }).catch((e) => { this._crowdLoading = false; console.warn('gold toilet arrival', e); });
  }

  found(key = this.spot?.key) { return !!this.finds[key]; }

  // player position: the vehicle in drive mode, else the camera (free view / tours)
  playerPos() {
    const app = this.app;
    const v = app.vehicle?.chaseTarget ? app.vehicle.chaseTarget() : app.vehicle;
    if (app.mode === 'drive' && v && Number.isFinite(v.e)) return [v.e, v.n, v.y];
    const c = app.camera.position;
    return [c.x, -c.z, c.y];
  }

  update(dt = 0) {
    const app = this.app;
    if (!this.spot) return;
    this.t += dt;
    if (weekKey(this.week()) !== this.spot.key) this.move();
    const on = this.active();
    if (on !== this.wasOn) { this.wasOn = on; this.refreshHint(); }
    if (!on) {   // in storage: nothing drawn, no label, no find
      this.obj.visible = false; this.label.visible = false; if (this.sheet) this.sheet.visible = false;
      this.arrival(false); this.hovered = false; this.card(false); this.inside = false;
      return;
    }
    const t = app.terrain;
    let g = t.drawnHeight?.(this.e, this.n);
    if (g === null || g === undefined || !Number.isFinite(g)) g = t.height(this.e, this.n, NaN);
    const ready = Number.isFinite(g);
    if (ready) this.y = g - 0.02;
    this.obj.visible = ready;
    if (this.sheet) this.sheet.visible = ready;
    if (!ready) { this.label.visible = false; return; }
    this.obj.position.set(this.e, this.y, -this.n);
    if (this.noticeMode === 'window-pending' && (app.frameNo ?? 0) % 15 === 0) this.placeWallNotice();
    this.arrival(this.arrivalNow());
    if (this.crowd && !this.crowd.placed) { this.crowd.place(app); this.crowd.placed = true; }
    const cam = app.camera;
    this.dist = Math.hypot(cam.position.x - this.e, cam.position.y - (this.y + 0.5), cam.position.z + this.n);
    // the held notice waves in the wind (its bottom edge in the top ring); only up close, where it can be seen
    if (this.dist < 40) flutterNotice(this.obj, this.t, app.weather?.state > 0 ? 1 : 0.7);
    // daylight: sun elevation (0 at night), used for the glint and the paint's sky reflection
    const sunUp = app.night || app.settings?.night ? 0 : Math.max(0, Math.min(1, ((app.sunDir?.y ?? 0.6) - 0.05) / 0.35));
    goldMaterial().envMapIntensity = 0.12 + 0.88 * sunUp;
    if (this.glint) {
      // a slow, uneven twinkle (two incommensurate sines), brighter on a sunny day, fading with distance; never
      // drawn up close (the model itself shows) or past GLINT_MAX
      const tw = Math.pow(Math.max(0, Math.sin(this.t * 1.7) * 0.6 + Math.sin(this.t * 0.63 + 1.3) * 0.5), 3);
      const far = 1 - Math.min(1, Math.max(0, (this.dist - 900) / (GLINT_MAX - 900)));
      const near = Math.min(1, Math.max(0, (this.dist - 10) / 30));
      const fog = app.weather?.fog > 0 || app.weather?.state > 0 ? 0.3 : 1;   // fog or snow: no sun glint to speak of
      this.glint.material.opacity = Math.min(0.9, sunUp * near * far * fog * (0.3 + 0.6 * tw));
      this.glint.visible = this.glint.material.opacity > 0.01;
      const vh = app.renderer.domElement.clientHeight || 540;
      this.glint.scale.setScalar((0.026 + 0.02 * Math.min(1, tw)) * (540 / Math.max(300, vh)) ** 0.2);   // ~15-27 px
      // pull the glint toward the camera (same pixel size: no size attenuation) so the ground and nearby roofs in
      // front of it don't cut the additive star in half; it still hides behind anything farther in front
      if (this.glint.visible) {
        const top = _v1.set(this.e, this.y + 0.8, -this.n), d = _v2.copy(cam.position).sub(top), L = d.length();
        top.addScaledVector(d.multiplyScalar(1 / Math.max(L, 1e-6)), Math.min(0.5 * L, 40));
        this.obj.updateMatrixWorld();
        this.glint.position.copy(this.obj.worldToLocal(top));
      }
    }
    // hover: the toilet's screen position near the pointer
    this.hovered = false;
    if (this.mouse && this.dist < 3000) {
      const el = app.renderer.domElement;
      const p = new THREE.Vector3(this.e, this.y + 0.45, -this.n).project(cam);
      if (p.z < 1) {
        const sx = (p.x + 1) / 2 * el.clientWidth, sy = (1 - p.y) / 2 * el.clientHeight;
        this.hovered = Math.hypot(sx - this.mouse[0], sy - this.mouse[1]) < HOVER_PX;
      }
    }
    const labels = app.settings?.labels !== false;
    this.label.visible = (labels && this.dist < LABEL_R) || this.hovered;
    this.label.position.set(this.e, this.y + 1.75, -this.n);   // above the notice in its holder
    this.card(this.hovered);
    // found it?
    const [pe, pn, py] = this.playerPos();
    const hd = Math.hypot(pe - this.e, pn - this.n);
    if (!this.inside && hd <= FOUND_R && Math.abs(py - this.y) < 25) {
      this.inside = true;
      const again = this.found();
      if (!again) { this.finds[this.spot.key] = app.simDate?.iso?.() || new Date().toISOString().slice(0, 10); saveFinds(this.finds); this.refreshHint(); }
      this.toast(again ? `Found it again! (already counted for ${this.spot.key})` : `Found it! You've been honored with the golden throne (this week's traveling gold toilet).`);
    } else if (this.inside && hd > LEAVE_R) this.inside = false;
  }

  // ---------------------------------------------------------------- DOM: toast, hover card, Places hint
  ui() {
    if (typeof document === 'undefined') return;
    const mk = (id, css) => { const d = document.createElement('div'); d.id = id; d.hidden = true; d.style.cssText = css; document.body.append(d); return d; };
    this.toastEl = mk('goldToiletToast', 'position:fixed;top:118px;left:50%;transform:translateX(-50%);z-index:30;background:rgba(122,92,18,0.92);color:#fff8dc;padding:9px 18px;border-radius:8px;font:600 15px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.35);pointer-events:none');
    this.cardEl = mk('goldToiletCard', 'position:fixed;z-index:30;max-width:280px;background:rgba(12,16,22,0.86);color:#fff;padding:8px 11px;border-radius:8px;font:13px/1.35 system-ui,sans-serif;pointer-events:none');
  }

  toast(msg) {
    this.lastToast = msg;
    if (!this.toastEl) return;
    this.toastEl.textContent = msg; this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastEl.hidden = true; }, 5000);
  }

  card(show) {
    if (!this.cardEl) return;
    if (!show || !this.mouse) { this.cardEl.hidden = true; return; }
    this.cardEl.innerHTML = `<b style="color:#ffd96a">${NAME}</b><br>${DESC}${this.found() ? '<br><i>You found it this week.</i>' : ''}`;
    this.cardEl.style.left = `${this.mouse[2] + 16}px`; this.cardEl.style.top = `${this.mouse[3] + 12}px`;
    this.cardEl.hidden = false;
  }

  hintText() {
    const s = this.spot;
    if (!this.active()) return 'It travels around town for about a month each spring, sometime from March to June; until then it is in storage.';
    return `This week it's ${s.hint}.${this.found() ? ' You found it!' : ''}`;
  }

  // Places > Landmarks: one button with the week's general area only (it does not take you there)
  refreshHint() {
    if (typeof document === 'undefined' || !this.spot) return;
    const list = document.getElementById('placesList');
    if (!list) return;
    let b = list.querySelector('button[data-gold-toilet]');
    if (!b) {
      b = document.createElement('button'); b.dataset.goldToilet = '1';
      const marks = list.querySelectorAll('button[data-landmark]');
      const after = marks[marks.length - 1] || list.querySelector('.landmarks-head');
      if (after) after.after(b);
      else { const h = document.createElement('h3'); h.textContent = 'Landmarks'; h.className = 'landmarks-head'; list.append(h, b); }
      b.onclick = () => this.toast(`${NAME}: ${this.hintText()}`);
    }
    b.textContent = this.active() ? `${NAME}: ${this.spot.hint}${this.found() ? ' (found!)' : ''}` : STORAGE_HINT;
    b.title = `${DESC} ${this.hintText()}`;
  }

  // test / tour API: sim.goldToilet()
  info() {
    const s = this.spot;
    return { key: s.key, monday: s.monday, inTown: s.inTown, hint: s.hint, hintText: this.hintText(), e: this.e, n: this.n, y: this.y,
      face: s.face, lidUp: s.lidUp, season: (({ start, end }) => ({ start, end }))(seasonFor(this.app.simDate?.y ?? s.year)), visible: !!this.obj?.visible, dist: this.dist, labelVisible: this.label.visible,
      hovered: this.hovered, found: this.found(), finds: { ...this.finds }, lastToast: this.lastToast || '',
      glint: this.glint ? +this.glint.material.opacity.toFixed(3) : 0, active: this.active(), forced: !!this.forced,
      planting: this.planting, notice: this.noticeMode, wallDist: this.wallDist ?? null, preferred: !!s.preferred,
      arrival: !!this.crowd?.group.visible && !!this.crowd.group.parent, arrivalPeople: this.crowd?.points.length || 0 };
  }

  // Landing panel > Events: bring it out of storage now (off season) / put it back (none of this moves the camera)
  menu() {
    if (typeof document === 'undefined') return;
    const add = () => {
      const box = document.getElementById('events');
      if (!box) return false;
      for (const [label, on] of [['The golden throne: bring it out of storage now', true], ['The golden throne: back to its season', false]]) {
        const b = document.createElement('button'); b.textContent = label; b.dataset.event = 'golden-throne';
        b.onclick = () => { this.setForced(on); this.toast(on ? `${NAME} is out: ${this.hintText()}` : (this.active() ? `${NAME}: ${this.hintText()}` : STORAGE_HINT)); };
        box.append(b);
      }
      return true;
    };
    if (!add()) { let k = 0; const iv = setInterval(() => { if (add() || ++k > 50) clearInterval(iv); }, 200); }
  }

  attachApi() {
    if (typeof window === 'undefined') return;
    // sim.goldToilet() = info; sim.goldToilet({ force: true | false }) brings it out of storage / back to its season
    const add = () => { if (!window.sim) return false; window.sim.goldToilet = (o) => { if (o && 'force' in o) this.setForced(o.force); return this.info(); }; return true; };
    if (!add()) { const iv = setInterval(() => { if (add()) clearInterval(iv); }, 200); }
  }
}

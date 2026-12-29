// Recurring town events (one module per event in events/*.js, docs/EVENTS-*.md). Each event module calls
// registerEvent(factory) when main.js imports it; RecurringEvents (made once in main.js) then
//   - turns an event on by itself on its computed date in sim time (simdate.js), props only: the player's time of
//     day, night setting and weather are left alone ("auto");
//   - lists every event under Landing panel > Events (start, start with its camera tour, end), next to Lone Pine Day;
//   - starts one from the URL: ?event=<id> (add #tour=<tour id> for the camera tour);
//   - "forced" starts set the sim date to the event's next date, its hour, night and weather, and ending the event
//     restores the date, time of day, night setting and weather (same rule as events/lone-pine-day.js).
// The date helpers below are plain functions with no three.js, so tests/js/recurring.test.mjs runs them in node.
import * as THREE from 'three';
import { eventAudio } from './event-audio.js';

const pad = (v) => String(v).padStart(2, '0');
export const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
export const weekdayOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();   // 0 = Sunday
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// day of the month of the n-th (1-based) weekday wd (0 = Sunday) in month m of year y
export function nthWeekday(y, m, wd, n) {
  const first = weekdayOf(y, m, 1);
  return 1 + ((wd - first + 7) % 7) + 7 * (n - 1);
}
// day of the month of the last weekday wd in month m
export function lastWeekday(y, m, wd) {
  const last = daysIn(y, m), lw = weekdayOf(y, m, last);
  return last - ((lw - wd + 7) % 7);
}
// [month, day] of the weekday wd nearest to y-m-d (the day itself when it already is that weekday; ties go later)
export function nearestWeekday(y, m, d, wd) {
  const w = weekdayOf(y, m, d);
  let k = (wd - w + 7) % 7;
  if (k > 3) k -= 7;
  const t = new Date(Date.UTC(y, m - 1, d + k));
  return [t.getUTCMonth() + 1, t.getUTCDate()];
}
// the event's next date on or after fromIso: this year's if it hasn't passed, else next year's (dateOf(y) -> iso)
export function nextOccurrence(dateOf, fromIso) {
  const y = +fromIso.slice(0, 4);
  const a = dateOf(y);
  return a >= fromIso ? a : dateOf(y + 1);
}

export function groundY(app, e, n) {
  const t = app.terrain;
  return t.drawnHeight?.(e, n) ?? t.height(e, n, 160);
}
// local metres (e, n) -> world position (three.js: x east, y up, z south)
export const W = (e, y, n) => new THREE.Vector3(e, y, -n);
// yaw about +y that turns a model's front (-z) to face the ENU direction (de, dn)
export const yawFacing = (de, dn) => Math.atan2(-de, dn);

// ---------------------------------------------------------------- registry
const REGISTRY = [];
export function registerEvent(factory) { REGISTRY.push(factory); }

// Base class: subclasses set id, title, tourId, hour, night, snow, fog and implement dateOf(year), build() (fills
// this.group), view() (free-view camera {e, n, dist, yaw, pitch}), and optionally update(dt), tour(), activeAt().
export class RecurringEvent {
  constructor(app) {
    this.app = app;
    this.group = null;
    this.shown = null;     // null | 'auto' | 'forced'
    this.heightsZ = 0;
  }
  nextDate(fromIso) { return nextOccurrence((y) => this.dateOf(y), fromIso); }
  isOn(iso) { return this.dateOf(+iso.slice(0, 4)) === iso; }

  show(mode) {
    if (!this.group) { this.build(); this.group.name = 'event:' + this.id; this.place(); }
    if (!this.group.parent) this.app.scene.add(this.group);
    this.shown = mode;
    document.body.classList.add('event-' + this.id);
  }
  hide() {
    if (this.group?.parent) this.group.parent.remove(this.group);
    this.shown = null;
    document.body.classList.remove('event-' + this.id);
    this.onHide?.();
  }
  place() {}   // subclasses stand props on the ground (called again until the fine terrain is in)

  start({ tour = false } = {}) {
    const app = this.app;
    if (this.shown !== 'forced') {
      this.prev = { date: app.simDate.iso(), tod: app.settings.tod, night: app.settings.night };
      this.shown = 'forced';   // before the date change, so the auto check leaves it alone
      app.simDate.set(this.nextDate(app.simDate.iso()));
      app.settings.tod = this.hour; app.settings.night = !!this.night; app.applySettings();
      app.weather.modeDefaults(this.snow || 0, this.fog || 0);   // the user's saved weather comes back on stop
      this.show('forced');
      banner(`${this.title} · ${app.simDate.label()} · ${this.where}`);
      this.onStart?.();
    }
    if (tour && this.tourId) app.startTour(this.tourId);
    else if (!app.tourState) { app.stopTour(); app.startFree(this.view()); app.updateFree(0, { throttle: 0, steer: 0, throttleDelta: 0 }); }
    return true;
  }
  stop() {
    const app = this.app;
    if (this.shown !== 'forced') return false;
    this.hide();
    app.simDate.set(this.prev.date);
    app.settings.tod = this.prev.tod; app.settings.night = this.prev.night; app.applySettings();
    app.weather.restoreSaved();
    banner(null);
    return true;
  }
  tick(dt) {
    if (this.heightsZ < 17 && (this.app.frameNo % 30) === 0) this.place();
    this.update?.(dt);
  }
  state() {
    return { id: this.id, shown: this.shown, date: this.app.simDate.iso(), next: this.nextDate(this.app.simDate.iso()), heightsZ: this.heightsZ, ...(this.stats?.() || {}) };
  }
}

export function banner(text) {
  let el = document.getElementById('eventBanner');
  if (!el && text) {
    el = document.createElement('div'); el.id = 'eventBanner'; el.className = 'glass';
    el.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);padding:6px 14px;font:600 14px system-ui,sans-serif;z-index:5;pointer-events:none';
    document.body.append(el);
  }
  if (el) { el.textContent = text || ''; el.hidden = !text; }
}

export class RecurringEvents {
  constructor(app) {
    this.app = app;
    this.list = REGISTRY.map((f) => f(app));
    for (const ev of this.list) if (ev.tourId && ev.tour) app.tours[ev.tourId] = [ev.tour()];
    app.simDate.onChange(() => this.sync());
    this.sync();
  }
  get(id) { return this.list.find((e) => e.id === id) || null; }

  // date check: turn auto events on/off; forced events stay until ended
  sync() {
    const iso = this.app.simDate.iso();
    for (const ev of this.list) {
      if (ev.shown === 'forced') continue;
      const on = ev.isOn(iso);
      if (on && !ev.shown) ev.show('auto');
      else if (!on && ev.shown) ev.hide();
    }
  }
  start(id, o = {}) {
    const ev = this.get(id);
    if (!ev) return false;
    for (const x of this.list) if (x !== ev && x.shown === 'forced') x.stop();
    if (this.app.lonePineDay?.active) this.app.lonePineDay.stop();
    return ev.start(o);
  }
  stop(id) {
    const ev = id ? this.get(id) : this.list.find((x) => x.shown === 'forced');
    if (!ev) return false;
    this.app.stopTour();
    return ev.stop();
  }
  update(dt) {
    if ((this.app.frameNo % 30) === 0) this.sync();   // a date set without notify (tests) still counts
    for (const ev of this.list) if (ev.shown) ev.tick(dt);
    if (this.list.some((e) => e.shown)) eventAudio().update(this.app.camera.position);
  }
  // ?event=<id> (and #tour=<tour id>); returns true when it started one
  fromUrl() {
    const q = location.search + location.hash;
    const m = q.match(/[?&#]event=([a-z0-9-]+)/);
    const ev = m && this.get(m[1]);
    if (!ev) return false;
    const t = location.hash.match(/tour=([a-z-]+)/);
    return this.start(ev.id, { tour: !!t && t[1] === ev.tourId });
  }
  // buttons under Landing panel > Events (the list Lone Pine Day creates; made here if it isn't there)
  menu() {
    let box = document.getElementById('events');
    if (!box) {
      const h = document.createElement('h2'); h.textContent = 'Events';
      box = document.createElement('div'); box.id = 'events'; box.className = 'tours';
      document.getElementById('tours')?.after(h, box);
    }
    for (const ev of this.list) {
      const items = [[`${ev.title} (${ev.when})`, () => this.start(ev.id)]];
      if (ev.tourId) items.push([`${ev.title} + ${ev.tourLabel}`, () => this.start(ev.id, { tour: true })]);
      items.push([`End ${ev.title}`, () => this.stop(ev.id)]);
      for (const [label, fn] of items) {
        const b = document.createElement('button'); b.textContent = label; b.dataset.event = ev.id;
        b.onclick = () => { fn(); this.app.closePanels(); document.getElementById('landing').hidden = true; };
        box.append(b);
      }
    }
    const snd = document.createElement('button');
    const label = () => { snd.textContent = `Event sounds (faint, synthesized): ${eventAudio().enabled ? 'on' : 'off'}`; };
    snd.onclick = () => { eventAudio().setEnabled(!eventAudio().enabled); label(); };
    label(); box.append(snd);
  }
  // sim.events(): list; sim.events(id, {tour}) start; sim.events(id, false) end
  api(id, o) {
    if (!id) return this.list.map((e) => e.state());
    const ev = this.get(id);
    if (!ev) return null;
    if (o === false) this.stop(id);
    else if (o !== undefined) this.start(id, o || {});
    return ev.state();
  }
}

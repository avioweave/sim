// Santa's delivery GPS (pure logic, no three.js, so node --test can run it).
// Picks the next "Nice house" from building footprints already loaded around the camera: small detached footprints
// (the building tiles carry no use tags, so house-like = 50-400 m2 and under 12 m tall). A target must be ahead
// (within +-70 deg of the lead reindeer's heading), 400-1,500 m away, reachable without a U-turn at the current speed
// (outside both minimum-radius turn circles) and at least 1.5 km inside the Warren County line. If nothing qualifies
// the pick is steered back toward town. Miss rule (with hysteresis): if the target falls behind (> 100 deg off the
// heading) and is over 300 m away, or it is behind and inside a turn circle (needs a sharp U-turn), it is dropped and
// a new house is chosen. Privacy: houses are only ever labelled "Nice house #N" (no addresses, streets or names).
// Present drop physics live here too so the DROP cue and the falling present use the same model.

export const PICK = { coneDeg: 70, minM: 400, maxM: 1500, marginM: 1500, bankMax: 0.6 };
export const MISS = { behindDeg: 100, farM: 300, holdS: 0.5, graceS: 2.5 };
export const HIT_M = 35;          // generous: the yard and the house both count
export const CARRY = 0.2;          // Santa's magic: a present keeps only 20% of the sleigh's speed, so it falls almost straight down
export const HOME = { rangeM: 400, maxV: 45 };   // under its chute a present drifts toward the house it was aimed at
export const TOWN = { e: -61, n: 33 };
const G = 9.81;
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export function pointInPoly(e, n, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > n) !== (yj > n) && e < ((xj - xi) * (n - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// signed distance to the outline: + inside, - outside (m)
export function margin(e, n, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((e - ax) * dx + (n - ay) * dy) / L));
    best = Math.min(best, Math.hypot(e - ax - dx * t, n - ay - dy * t));
  }
  return pointInPoly(e, n, poly) ? best : -best;
}

export function turnRadius(speed) { return Math.max(30, (speed * speed) / (G * Math.tan(PICK.bankMax))); }

// relative geometry of a point from a pose {e, n, heading}
export function rel(p, pose) {
  const de = p.e - pose.e, dn = p.n - pose.n;
  return { dist: Math.hypot(de, dn), off: wrap(Math.atan2(de, dn) - pose.heading) };
}

export function reachable(p, pose, speed) {
  const R = turnRadius(speed), rx = Math.cos(pose.heading), ry = -Math.sin(pose.heading);
  for (const s of [-1, 1]) if (Math.hypot(p.e - (pose.e + rx * s * R), p.n - (pose.n + ry * s * R)) < R * 0.98) return false;
  return true;
}

// house-like footprints from building tile items [base, height, est, flatXY]
export function housesFromItems(items, out = []) {
  for (const it of items) {
    const [base, height, , flat] = it;
    const n = flat.length / 2;
    if (n < 3 || height > 12) continue;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, x0 = flat[2 * i], y0 = flat[2 * i + 1], x1 = flat[2 * j], y1 = flat[2 * j + 1];
      const c = x0 * y1 - x1 * y0; a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
    }
    a /= 2;
    if (Math.abs(a) < 50 || Math.abs(a) > 400) continue;
    out.push({ e: cx / (6 * a), n: cy / (6 * a), base, height, area: Math.abs(a) });
  }
  return out;
}

export function qualifies(h, pose, speed, poly) {
  const r = rel(h, pose);
  return r.dist >= PICK.minM && r.dist <= PICK.maxM && Math.abs(r.off) <= (PICK.coneDeg * Math.PI) / 180 &&
    reachable(h, pose, speed) && margin(h.e, h.n, poly) >= PICK.marginM;
}

// choose the next house; rng() in [0,1). Returns {house, fallback} or null when no house is loaded at all.
export function pickHouse(houses, pose, speed, poly, rng = Math.random, exclude = null) {
  const ok = houses.filter((h) => (!exclude || !exclude(h)) && qualifies(h, pose, speed, poly));
  if (ok.length) return { house: ok[Math.floor(rng() * ok.length)], fallback: false };
  // steer back toward town: among houses in the cone and the county margin (any distance >= 300 m), the one nearest
  // downtown Front Royal
  const cone = houses.filter((h) => { const r = rel(h, pose); return r.dist > 300 && Math.abs(r.off) <= (PICK.coneDeg * Math.PI) / 180 && margin(h.e, h.n, poly) >= PICK.marginM && reachable(h, pose, speed); });
  if (cone.length) {
    cone.sort((a, b) => Math.hypot(a.e - TOWN.e, a.n - TOWN.n) - Math.hypot(b.e - TOWN.e, b.n - TOWN.n));
    return { house: cone[0], fallback: true };
  }
  return null;
}

// miss rule: true when the target should be replaced (caller applies the hold time / grace hysteresis)
export function missed(h, pose, speed) {
  const r = rel(h, pose);
  const behind = Math.abs(r.off) > (MISS.behindDeg * Math.PI) / 180;
  return behind && (r.dist > MISS.farM || !reachable(h, pose, speed));
}

// present physics (shared by the falling present and the DROP cue): free fall, chute opens after 0.7 s, then a steady
// descent with strong horizontal drag
export const CHUTE_T = 0.7, CHUTE_VY = -12;
export function presentStep(p, dt) {
  p.t += dt;
  const chute = p.t > CHUTE_T;
  const drag = chute ? 1.5 : 0.1;
  p.ve -= p.ve * drag * dt; p.vn -= p.vn * drag * dt;
  p.vy = chute ? p.vy + (CHUTE_VY - p.vy) * Math.min(1, 2.5 * dt) : p.vy - G * dt;
  p.e += p.ve * dt; p.n += p.vn * dt; p.y += p.vy * dt;
  return chute;
}

// Every present drifts down toward a house. Under the chute it steers so it arrives by the time it touches down:
// the speed it needs is distance / time left to fall (capped), so even a drop far off still reaches its house.
export function presentHome(p, target, dt, groundY = null) {
  if (!target || p.t <= CHUTE_T) return;
  const de = target.e - p.e, dn = target.n - p.n, d = Math.hypot(de, dn);
  if (d < 0.5) { p.ve *= 0.9; p.vn *= 0.9; return; }
  const tLeft = groundY == null ? 8 : Math.max(0.6, (p.y - groundY) / -CHUTE_VY);
  const want = Math.min(HOME.maxV, d / tLeft * 1.15);
  const k = Math.min(1, 3 * dt);
  p.ve += ((de / d) * want - p.ve) * k; p.vn += ((dn / d) * want - p.vn) * k;
}

// which house a present goes to: the GPS house if it is within reach, else the nearest house not yet delivered
export function presentTarget(drop, gpsTarget, houses, isDone, reachM = HOME.rangeM) {
  if (gpsTarget && Math.hypot(gpsTarget.e - drop.e, gpsTarget.n - drop.n) <= reachM) return gpsTarget;
  let best = null, bd = Infinity;
  for (const h of houses || []) {
    if (isDone && isDone(h)) continue;
    const d = Math.hypot(h.e - drop.e, h.n - drop.n);
    if (d < bd) { bd = d; best = h; }
  }
  if (best && bd <= reachM) return best;
  return gpsTarget || best;
}

// where a present dropped now lands (simulated with the same model), height `drop` metres above the landing level
export function predictLanding(start, drop, dt = 0.05) {
  const p = { ...start, t: 0 };
  const yEnd = start.y - drop;
  let n = 0;
  while (p.y > yEnd && n++ < 4000) presentStep(p, dt);
  return { e: p.e, n: p.n, t: p.t };
}

// DROP cue: along-track/cross-track error of the predicted landing point from the target, in the sleigh's frame
export function dropCue(target, landing, heading) {
  const fx = Math.sin(heading), fy = Math.cos(heading);
  const de = target.e - landing.e, dn = target.n - landing.n;
  const along = de * fx + dn * fy, cross = de * fy - dn * fx;   // cross > 0: target is to the right
  let state = 'far';
  if (along < 350 && along > -40) state = 'ready';
  if (Math.abs(along) <= 30 && Math.abs(cross) <= HIT_M) state = 'drop';
  return { along, cross, state };
}

// The delivery state machine (used by Santa mode and by the tests).
//   update(dt, lead, sleigh, houses, groundAt) each frame; lead = {e, n, heading, speed}; sleigh = {e, n, y, heading,
//   speed, vs}; houses = candidate list (refreshed by the caller from loaded tiles); groundAt(e, n) = terrain height.
//   landed(e, n) when a present touches down -> 'hit' | 'near-miss'.
export class DeliveryGPS {
  constructor(poly, rng = Math.random) {
    this.poly = poly; this.rng = rng;
    this.target = null; this.num = 0; this.delivered = 0; this.misses = 0;
    this.missT = 0; this.grace = 0; this.cue = null; this.event = null; this.eventT = 0; this.fallback = false;
    this.done = new Set();
  }

  key(h) { return Math.round(h.e) + ',' + Math.round(h.n); }

  choose(lead, houses) {
    const r = pickHouse(houses, lead, lead.speed, this.poly, this.rng, (h) => this.done.has(this.key(h)));
    if (!r) { this.target = null; return null; }
    this.num++;
    this.target = { ...r.house, num: this.num, label: `Nice house #${this.num}` };
    this.fallback = r.fallback; this.grace = MISS.graceS; this.missT = 0;
    return this.target;
  }

  flash(text, t = 2.5) { this.event = text; this.eventT = t; }

  update(dt, lead, sleigh, houses, groundAt) {
    if (this.eventT > 0 && (this.eventT -= dt) <= 0) this.event = null;
    this.grace -= dt;
    if (this.paused) { this.target = null; this.cue = null; return this.status(lead); }
    if (!this.target) { if (houses.length) this.choose(lead, houses); this.cue = null; return this.status(lead); }
    // miss rule with hysteresis: the condition must hold for holdS, and never within graceS of a new pick
    if (this.grace <= 0 && !this.hold && missed(this.target, lead, lead.speed)) this.missT += dt; else this.missT = 0;
    if (this.missT >= MISS.holdS) {
      this.misses++;
      this.flash('Missed, finding the next house…', 2.5);
      this.choose(lead, houses);
      if (!this.target) return this.status(lead);
    }
    const T = this.target;
    const gy = groundAt(T.e, T.n) ?? T.base;
    const start = { e: sleigh.e, n: sleigh.n, y: sleigh.y, ve: Math.sin(sleigh.heading) * sleigh.speed * CARRY, vn: Math.cos(sleigh.heading) * sleigh.speed * CARRY, vy: sleigh.vs || 0 };
    const land = predictLanding(start, Math.max(0, sleigh.y - gy));
    this.cue = dropCue(T, land, sleigh.heading);
    this.cue.fallT = land.t;
    return this.status(lead);
  }

  // T: the house the present was aimed at. It still counts if the GPS has moved on to a new house while it fell.
  landed(e, n, T = this.target, near = 60) {
    if (!T) return 'none';
    const d = Math.hypot(e - T.e, n - T.n);
    if (d <= HIT_M) {
      this.delivered++; this.done.add(this.key(T));
      this.flash('Delivered!', 3);
      this.lastHit = { ...T };
      if (T === this.target || this.key(T) === (this.target && this.key(this.target))) this.target = null;            // the next pick happens on the next update
      return 'hit';
    }
    if (d < near * 4) this.flash('Missed! So close: line up and try again', 2.5);
    return 'near-miss';
  }

  status(lead) {
    const T = this.target;
    const r = T ? rel(T, lead) : rel(TOWN, lead);
    return { target: T ? { e: T.e, n: T.n, label: T.label, num: T.num } : null, toTown: !T, dist: r.dist, off: r.off,
      cue: this.cue, event: this.event, delivered: this.delivered, misses: this.misses, fallback: this.fallback };
  }
}

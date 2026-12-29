// Santa team kinematics (pure, no three.js so node --test can run it).
// The red-nosed lead reindeer (Rudolph, in code only) is the steered body. Everything else follows him:
//  - a breadcrumb trail records where the lead has been (3D position + bank);
//  - each pair sits a fixed path distance behind the lead on that trail (so a pair goes exactly where the pair ahead
//    went, turning later the further back it is), with its own heading (trail tangent), bank and pitch;
//  - the sleigh rides the same trail SLEIGH_BACK m behind the lead, so the whole team and the sleigh form one arc.
// Headings are compass radians (0 = north, clockwise); E/N metres; y = height.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export const PAIR_SPACING = 3.0;     // path metres between the lead and each pair behind
export const PAIR_HALF = 0.75;       // half the side-by-side gap in a pair
export const N_PAIRS = 4;
export const SLEIGH_BACK = PAIR_SPACING * N_PAIRS + 4.4;   // sleigh centre, path metres behind the lead
export const ROPE_MIN = 3.0, ROPE_MAX = 5.6;               // sleigh centre to wheel-pair midpoint (m)

// height above ground for a trail point: crumbs remember the ground of the moment the lead passed, and the terrain
// refines (finer LOD) afterwards, so up to ~0.5 m of stale excess is absorbed (continuous at 1.5 m)
export function settle(y, g) {
  if (g == null) return y;
  const x = y - g;
  return x < 1.5 ? g + Math.max(0, x - 0.5) * 1.5 : y;
}

export class Trail {
  constructor(keep = 160, step = 0.3) { this.keep = keep; this.step = step; this.pts = []; }

  // prefill a straight trail behind the head; on the ground it follows the terrain (so a sloped runway doesn't leave
  // the team and sleigh hovering above it)
  reset(e, n, y, heading, len = 60, groundY = null) {
    this.pts = [];
    const fx = Math.sin(heading), fy = Math.cos(heading);
    for (let d = len; d >= 0; d -= this.step) {
      const pe = e - fx * d, pn = n - fy * d, g = groundY ? groundY(pe, pn) : null;
      this.pts.push({ e: pe, n: pn, y: g == null ? y : g, roll: 0, s: len - d });
    }
    if (this.pts[this.pts.length - 1].s < len) this.pts.push({ e, n, y, roll: 0, s: len });
  }

  // record the lead's current position as the head of the trail
  push(e, n, y, roll) {
    const P = this.pts;
    const last = P[P.length - 1], prev = P[P.length - 2];
    const base = prev && last.s - prev.s < this.step ? prev : last;
    const d = Math.hypot(e - base.e, n - base.n, y - base.y);
    const p = { e, n, y, roll, s: base.s + d };
    if (base === prev) P[P.length - 1] = p; else if (d > 1e-6) P.push(p); else last.roll = roll;
    // drop crumbs far behind (in chunks, so this stays cheap)
    if (P.length > 64 && p.s - P[48].s > this.keep) P.splice(0, 48);
  }

  get head() { return this.pts[this.pts.length - 1]; }

  // the point `back` path metres behind the head (interpolated); heading = path tangent there
  at(back) {
    const P = this.pts, s = this.head.s - back;
    let lo = 0, hi = P.length - 1;
    if (s <= P[0].s) hi = 1;
    else { while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s <= s) lo = m; else hi = m; } }
    const a = P[lo], b = P[hi];
    const t = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1);
    const pt = { e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t, y: a.y + (b.y - a.y) * t, roll: a.roll + (b.roll - a.roll) * t };
    // tangent over a ~2 m baseline, for a stable heading/pitch
    const f = this.raw(s + 1), r = this.raw(s - 1);
    pt.heading = Math.atan2(f.e - r.e, f.n - r.n);
    pt.pitch = Math.atan2(f.y - r.y, Math.max(1e-3, Math.hypot(f.e - r.e, f.n - r.n)));
    return pt;
  }

  raw(s) {
    const P = this.pts;
    if (s >= this.head.s) return this.head;
    if (s <= P[0].s) return P[0];
    let lo = 0, hi = P.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s <= s) lo = m; else hi = m; }
    const a = P[lo], b = P[hi], t = (s - a.s) / Math.max(1e-6, b.s - a.s);
    return { e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t, y: a.y + (b.y - a.y) * t };
  }
}

// Team layout: members[0] = lead, then pairs (left, right) from front to back; sleigh separately.
export class Team {
  constructor() { this.trail = new Trail(); this.members = []; this.sleigh = null; this.swing = 0; this.dev = { e: 0, n: 0, y: 0 }; }

  // onGround: pass ground(e, n) to lay the prefilled trail on the terrain
  reset(e, n, y, heading, groundY = null) {
    this.trail.reset(e, n, y, heading, 60, groundY);
    this.swing = 0; this.dev = { e: 0, n: 0, y: 0 };
    this.layout();
    const s = this.trail.at(SLEIGH_BACK);
    this.sleigh = { e: s.e, n: s.n, y: s.y, heading, pitch: 0, roll: 0, rope: 0 };
    this.updateSleigh(0, 0, 0, () => null);
  }

  // ground(e, n) -> terrain height (or null): nobody goes below it
  step(dt, lead, speed, turnRate, ground = () => null) {
    this.trail.push(lead.e, lead.n, lead.y, lead.roll);
    this.layout(ground);
    this.updateSleigh(dt, speed, turnRate, ground);
  }

  layout(ground = () => null) {
    const M = this.members = [];
    const h = this.trail.head;
    const h0 = this.trail.at(0);
    M.push({ e: h.e, n: h.n, y: h.y, heading: h0.heading, pitch: h0.pitch, roll: h.roll, row: 0, side: 0, back: 0 });
    for (let r = 1; r <= N_PAIRS; r++) {
      const p = this.trail.at(r * PAIR_SPACING);
      const rx = Math.cos(p.heading), ry = -Math.sin(p.heading);     // right-hand vector
      for (const side of [-1, 1]) {
        const e = p.e + rx * side * PAIR_HALF, n = p.n + ry * side * PAIR_HALF;
        const g = ground(e, n);
        M.push({ e, n, y: settle(p.y, g), heading: p.heading, pitch: p.pitch, roll: p.roll, row: r, side, back: r * PAIR_SPACING });
      }
    }
  }

  hitch() {
    const w = this.members.filter((m) => m.row === N_PAIRS);
    return { e: (w[0].e + w[1].e) / 2, n: (w[0].n + w[1].n) / 2, y: (w[0].y + w[1].y) / 2 };
  }

  // the sleigh rides ON the team's arc: it sits on the lead's trail SLEIGH_BACK m back, faces along the trail and
  // banks with it, exactly like the pairs, so lead, pairs and sleigh make one smooth curve in a turn
  updateSleigh(dt, speed, turnRate, ground) {
    const p = this.trail.at(SLEIGH_BACK);
    const S = this.sleigh;
    const g = ground(p.e, p.n);
    const y = settle(p.y, g);
    const H = this.hitch();
    S.e = p.e; S.n = p.n; S.y = y;
    S.rope = Math.hypot(p.e - H.e, p.n - H.n);
    S.heading = p.heading;
    S.pitch = clamp(p.pitch, -0.5, 0.5);
    S.roll = clamp(p.roll, -0.8, 0.8);
    this.swing = 0; this.dev = { e: 0, n: 0, y: 0 };
  }

  // checks for tests: headings along the chain and spacing between neighbours
  chainStats() {
    const M = this.members, S = this.sleigh;
    const rowH = [M[0].heading];
    for (let r = 1; r <= N_PAIRS; r++) rowH.push(M[1 + (r - 1) * 2].heading);
    rowH.push(S.heading);
    const gaps = [];
    const mid = (r) => { if (r === 0) return M[0]; const a = M[1 + (r - 1) * 2], b = M[2 + (r - 1) * 2]; return { e: (a.e + b.e) / 2, n: (a.n + b.n) / 2, y: (a.y + b.y) / 2 }; };
    for (let r = 1; r <= N_PAIRS; r++) { const a = mid(r - 1), b = mid(r); gaps.push(Math.hypot(a.e - b.e, a.n - b.n, a.y - b.y)); }
    const H = this.hitch();
    return { headings: rowH, gaps, rope: Math.hypot(S.e - H.e, S.n - H.n), pairWidth: M.slice(1).reduce((m, x, i, a) => (i % 2 ? Math.min(m, Math.hypot(x.e - a[i - 1].e, x.n - a[i - 1].n)) : m), 9) };
  }
}

export { wrap, clamp };

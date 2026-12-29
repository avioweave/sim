// auto-calibration.js - the automatic calibration: one instruction at a time, no Next button. It watches the raw
// numbers and moves on by itself. Pure logic (no browser, no device, no timers): the page feeds it every report and
// calls tick() now and then so it notices when nothing has changed for a while.
//
//   const cal = createAutoCalibration();
//   pedals.addEventListener('report', (e) => cal.feed(e.detail.raw, performance.now()));
//   setInterval(() => cal.tick(performance.now()), 100);
//   cal.state      // { step, key, text, axis, value, min, max, hold, hint, done, ... } for drawing
//   cal.back(); cal.skip(); cal.cancel();
//   cal.result()   // when done: { calibration, axes, rows (vs the defaults), findings }
//
// Steps: left toe brake full, right toe brake full, rudder full left, rudder full right, then let go of everything
// (the rudder's center and the brakes' rest are read when all is still).
//
// A step finishes when the watched number has traveled most of the way from where it started, then either
//   - reaches near the end of its raw range and holds steady (within a little jitter) for HOLD_MS, or
//   - comes back at least halfway after its farthest point (pressed and let go; for units that never reach the end).
// If nothing moves for TIMEOUT_MS, the step shows a hint ("No movement seen. Is this the right device?") and keeps
// watching. Which raw axis is a toe brake isn't assumed: the brake steps watch X and Y and take the one that moves
// (the right brake step ignores the axis the left brake took), so swapped or inverted brakes calibrate correctly.

import { RAW_MAX } from './report.js';
import { DEFAULT_CALIBRATION, DEFAULT_AXES, normCalibration } from './calibration.js';

export const AUTO_DEFAULTS = Object.freeze({
  holdMs: 500,         // how long a number must stay put near the end
  timeoutMs: 10000,    // no movement for this long -> hint
  nearEnd: 0.06,       // "near the end" = within 6% of the raw range from 0 or the top
  travel: 0.6,         // must travel 60% of the room it had (start to the end it moved toward)
  comeBack: 0.5,       // "came back" = moved back at least half of the distance it traveled
  jitter: 0.02,        // changes under 2% of the range (at least 2 counts) count as standing still
});

export const AUTO_STEPS = Object.freeze([
  { key: 'leftBrake', text: 'Press the LEFT toe brake all the way down.', axes: ['x', 'y'] },
  { key: 'rightBrake', text: 'Press the RIGHT toe brake all the way down.', axes: ['x', 'y'] },
  { key: 'rudderLeft', text: 'Push the LEFT pedal all the way forward (full left rudder).', axes: ['rz'] },
  { key: 'rudderRight', text: 'Push the RIGHT pedal all the way forward (full right rudder).', axes: ['rz'] },
  { key: 'release', text: 'Let go of everything and keep your feet still.', axes: ['x', 'y', 'rz'] },
]);

export const NO_MOVEMENT_HINT = 'No movement seen. Is this the right device?';
export const RELEASE_HINT = 'Still waiting: let go of both toe brakes and let the pedals come back to the middle.';

const tolOf = (axis, o) => Math.max(2, Math.round(RAW_MAX[axis] * o.jitter));

export function createAutoCalibration(options = {}) {
  const o = { ...AUTO_DEFAULTS, ...options };
  let index = 0, done = false, cancelled = false;
  const captures = {};            // key -> { axis, start, peak } | { raw } (release) | { skipped: true }
  let w = null;                   // the current step's watch state
  let last = null, lastTime = 0;  // the newest raw numbers

  const step = () => AUTO_STEPS[index];
  const takenBrakeAxis = () => captures.leftBrake?.axis;

  function begin(now) {
    w = { since: now, start: last ? { ...last } : null, seen: {}, peak: {}, hold: {}, moved: false, lastMove: now, hint: '' };
    if (last) for (const a of ['x', 'y', 'rz']) observe(a, last[a], now, true);
  }
  function observe(a, v, now, first = false) {
    const s = w.seen[a] || (w.seen[a] = { min: v, max: v });
    s.min = Math.min(s.min, v); s.max = Math.max(s.max, v);
    if (!w.start) w.start = { ...last };
    const start = w.start[a], tol = tolOf(a, o);
    if (!first && Math.abs(v - start) > tol) { if (!w.moved) w.hint = ''; w.moved = true; w.lastMove = now; }
    const p = w.peak[a];
    if (p === undefined || Math.abs(v - start) > Math.abs(p - start)) w.peak[a] = v;
    const h = w.hold[a];
    if (!h || Math.abs(v - h.ref) > tol) w.hold[a] = { ref: v, since: now };
  }

  /** The axes this step may watch (the right brake step skips the axis the left brake took). */
  function watched() {
    const s = step();
    if (s.key === 'rightBrake' && takenBrakeAxis()) return s.axes.filter((a) => a !== takenBrakeAxis());
    return s.axes;
  }
  /** For a moving step: the watched axis that has traveled farthest from where the step began. */
  function lead() {
    const list = watched();
    if (!w.start) return list[0];
    let best = list[0], d = -1;
    for (const a of list) { const x = Math.abs((w.peak[a] ?? w.start[a]) - w.start[a]) / RAW_MAX[a]; if (x > d) { d = x; best = a; } }
    return best;
  }
  /** Rudder right must go the other way from the captured left. */
  function allowedDir(a) {
    if (step().key === 'rudderRight' && captures.rudderLeft?.peak !== undefined && a === 'rz') {
      const lc = captures.rudderLeft; return Math.sign(lc.peak - lc.start) * -1 || null;
    }
    return null;
  }

  function judge(now) {
    if (done || cancelled || !w || !last) return;
    const s = step();
    if (s.key === 'release') return judgeRelease(now);
    const a = lead(), start = w.start[a], M = RAW_MAX[a], v = last[a];
    let peak = w.peak[a] ?? start;
    const dirLimit = allowedDir(a);
    if (dirLimit && Math.sign(peak - start) !== dirLimit) {
      // only movement the right way counts: recompute the peak on that side
      peak = start; for (const x of [w.seen[a].min, w.seen[a].max]) if (Math.sign(x - start) === dirLimit && Math.abs(x - start) > Math.abs(peak - start)) peak = x;
    }
    const dir = Math.sign(peak - start);
    if (!dir) return;
    const room = dir > 0 ? M - start : start;
    const traveled = Math.abs(peak - start);
    if (room <= 0 || traveled < o.travel * room) return;
    const nearEnd = dir > 0 ? v >= M - o.nearEnd * M : v <= o.nearEnd * M;
    const h = w.hold[a];
    const holding = h && now - h.since >= o.holdMs;
    const cameBack = Math.abs(v - peak) >= o.comeBack * traveled;
    if ((nearEnd && holding) || cameBack) finish({ axis: a, start, peak, how: cameBack ? 'came back' : 'held' }, now);
  }

  function restOK() {
    const ok = [];
    for (const k of ['leftBrake', 'rightBrake']) {
      const c = captures[k];
      const a = c?.axis || DEFAULT_AXES[k];
      const restGuess = c?.axis ? c.start : DEFAULT_CALIBRATION[k].min;
      const span = c?.axis ? Math.abs(c.peak - c.start) : RAW_MAX[a];
      ok.push(Math.abs(last[a] - restGuess) <= 0.25 * span);
    }
    const L = captures.rudderLeft?.peak, Rr = captures.rudderRight?.peak;
    const lo = L !== undefined && Rr !== undefined ? Math.min(L, Rr) : DEFAULT_CALIBRATION.rudder.min;
    const hi = L !== undefined && Rr !== undefined ? Math.max(L, Rr) : DEFAULT_CALIBRATION.rudder.max;
    ok.push(Math.abs(last.rz - (lo + hi) / 2) <= 0.25 * (hi - lo) / 2 + tolOf('rz', o));
    return ok.every(Boolean);
  }
  function judgeRelease(now) {
    const still = ['x', 'y', 'rz'].every((a) => { const h = w.hold[a]; return h && now - h.since >= o.holdMs; });
    if (still && restOK()) finish({ raw: { ...last }, how: 'still' }, now);
  }

  function finish(capture, now) {
    captures[step().key] = capture;
    advance(now);
  }
  function advance(now) {
    index++;
    if (index >= AUTO_STEPS.length) { done = true; w = null; return; }
    begin(now);
  }

  function timeouts(now) {
    if (!w || done || cancelled) return;
    if (step().key === 'release') { if (now - w.since >= o.timeoutMs) w.hint = RELEASE_HINT; return; }
    if (now - w.lastMove >= o.timeoutMs && !w.moved) w.hint = NO_MOVEMENT_HINT;
  }

  const api = {
    /** One report's raw numbers { x, y, rz } at time now (ms). Returns the state. */
    feed(raw, now) {
      if (done || cancelled) return api.state;
      last = { x: raw.x, y: raw.y, rz: raw.rz }; lastTime = now;
      if (!w) begin(now);
      else for (const a of ['x', 'y', 'rz']) observe(a, last[a], now);
      judge(now); timeouts(now);
      return api.state;
    },
    /** Call regularly (every 100 ms is plenty): finishes holds and shows the no-movement hint. Returns the state. */
    tick(now) {
      lastTime = Math.max(lastTime, now);
      if (!w && !done && !cancelled) begin(now);
      judge(now); timeouts(now);
      return api.state;
    },
    /** Go back one step (forgets that step's reading). */
    back(now = lastTime) {
      if (cancelled) return api.state;
      if (done) { done = false; index = AUTO_STEPS.length; }
      if (index > 0) { index--; delete captures[AUTO_STEPS[index].key]; }
      if (step().key === 'leftBrake') delete captures.rightBrake;   // the right brake depends on the left's axis
      begin(now);
      return api.state;
    },
    /** Skip this step: that part keeps its default calibration. */
    skip(now = lastTime) { if (!done && !cancelled) { captures[step().key] = { skipped: true }; advance(now); } return api.state; },
    cancel() { cancelled = true; w = null; return api.state; },
    get captures() { return JSON.parse(JSON.stringify(captures)); },
    /** Everything a page needs to draw the current step. */
    get state() {
      if (cancelled) return { cancelled: true, done: false };
      if (done) return { done: true, step: AUTO_STEPS.length, total: AUTO_STEPS.length, captures: api.captures };
      const s = step();
      const st = { done: false, cancelled: false, step: index, total: AUTO_STEPS.length, key: s.key, text: s.text, hint: w?.hint || '' };
      if (!w || !last) return { ...st, axis: s.key === 'release' ? 'rz' : watched()[0], value: null, min: null, max: null, hold: 0, range: RAW_MAX[watched()[0]] };
      const a = s.key === 'release' ? 'rz' : lead();
      const h = w.hold[a];
      const holds = s.key === 'release' ? Math.min(...['x', 'y', 'rz'].map((k) => (w.hold[k] ? (lastTime - w.hold[k].since) : 0))) : (h ? lastTime - h.since : 0);
      return { ...st, axis: a, value: last[a], min: w.seen[a]?.min ?? last[a], max: w.seen[a]?.max ?? last[a], range: RAW_MAX[a], hold: Math.max(0, Math.min(1, holds / o.holdMs)), watched: watched() };
    },
    /** When done: the calibration and axis map it found, a comparison with the defaults, and plain-words findings. */
    result() { return autoResult(captures); },
  };
  return api;
}

/** Captures (from createAutoCalibration) -> { calibration, axes, rows, findings }. Skipped steps keep the defaults. */
export function autoResult(captures) {
  const D = DEFAULT_CALIBRATION, axes = { ...DEFAULT_AXES }, patch = {}, findings = [];
  const rest = captures.release?.raw;
  for (const [k, side] of [['leftBrake', 'Left'], ['rightBrake', 'Right']]) {
    const c = captures[k];
    if (!c?.axis) { findings.push(`${side} toe brake: skipped, defaults kept.`); continue; }
    axes[k] = c.axis;
    const released = rest ? rest[c.axis] : c.start;
    patch[k] = { min: Math.min(released, c.peak), max: Math.max(released, c.peak), invert: c.peak < released };
    findings.push(`${side} toe brake moves ${c.axis.toUpperCase()}: released ${released}, pressed ${c.peak}${c.peak < released ? ' (goes down when pressed: invert on)' : ''}.`);
  }
  if (axes.leftBrake === axes.rightBrake) { axes.rightBrake = axes.leftBrake === 'x' ? 'y' : 'x'; findings.push('Both brake steps moved the same axis; the right brake was given the other one.'); }
  const L = captures.rudderLeft, Rr = captures.rudderRight;
  if (L?.peak !== undefined && Rr?.peak !== undefined) {
    const min = Math.min(L.peak, Rr.peak), max = Math.max(L.peak, Rr.peak);
    let center = rest ? rest.rz : Math.round((min + max) / 2);
    if (!(center > min && center < max)) center = Math.round((min + max) / 2);
    patch.rudder = { min, max, center, invert: L.peak > Rr.peak };
    findings.push(`Rudder (Rz): full left ${L.peak}, center ${center}, full right ${Rr.peak}${L.peak > Rr.peak ? ' (runs the other way: invert on)' : ''}.`);
  } else findings.push('Rudder: a step was skipped, defaults kept.');
  let calibration;
  try { calibration = normCalibration(patch); } catch (err) { findings.push(`Could not use the readings (${err.message}); defaults kept.`); calibration = normCalibration({}); }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const brakeRow = (k, name) => ({ control: name, default: `${DEFAULT_AXES[k].toUpperCase()} ${D[k].min}..${D[k].max}${D[k].invert ? ' inverted' : ''}`, measured: `${axes[k].toUpperCase()} ${calibration[k].min}..${calibration[k].max}${calibration[k].invert ? ' inverted' : ''}` });
  const rows = [
    { control: 'Rudder', default: `Rz ${D.rudder.min} / ${D.rudder.center} / ${D.rudder.max}`, measured: `Rz ${calibration.rudder.min} / ${calibration.rudder.center} / ${calibration.rudder.max}${calibration.rudder.invert ? ' inverted' : ''}` },
    brakeRow('leftBrake', 'Left brake'), brakeRow('rightBrake', 'Right brake'),
  ];
  const matchesAxes = same(axes, { ...DEFAULT_AXES }) && !calibration.rudder.invert && !calibration.leftBrake.invert && !calibration.rightBrake.invert;
  findings.push(matchesAxes ? 'Axes and directions match the defaults.' : 'Axes or directions DIFFER from the defaults.');
  return { calibration, axes, rows, findings, matchesDefaults: matchesAxes };
}

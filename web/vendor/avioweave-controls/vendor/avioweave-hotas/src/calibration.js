// calibration.js - a step-by-step stick calibration that moves on by itself: no Next button. Each step waits until
// the stick is in the asked position and held there about half a second, records it, and advances. Back, Skip and
// Cancel are the only controls. If nothing really moves for 10 seconds, a hint says what to do.
//
// Jitter: a real stick's axes wobble by themselves, so "held steady" means "stayed inside a band of about 1.5% of
// the range", never "the number didn't change", and the 10-second hint counts only moves bigger than that band.
//
// Direction is learned, not assumed: "tilt LEFT" accepts either end of the X axis, records which end it was, and
// the next step ("tilt RIGHT") waits for the other end. If left turned out to be the high end, the result says
// invert: true. Pure: the page calls update(raw, timeMs) on every frame (even when no report arrives, so the timers
// run), with the raw axis numbers ({ X, Y, Rz, Rx, Ry }).
//
//   const cal = createCalibration({ ranges: { X: [0, 65535], ... } });          // the stick
//   const cal = createCalibration({ steps: THROTTLE_CAL_STEPS, ranges, centered: ['Rx', 'Ry'] });   // the throttle
//   every frame:  const s = cal.update(stick.state.raw, performance.now());
//                 show s.text, s.hint, s.holding; when s.done: for each [axis, c] of s.result: stick.setCalibration(axis, c)
//   buttons:      cal.back(), cal.skip(), cal.cancel()

// Each pair of steps covers one axis: the FIRST step accepts either end (unless it says `expect`) and records which
// one it was; the second
// waits for the other end. `low: true` = this position should read the LOW value (-1, or 0 for a lever/dial); if
// the axis turns out to run the other way, the result says invert: true.
export const STICK_CAL_STEPS = [
  { id: 'center', text: 'Let go of the stick and the thumb stick so they rest in the middle, and keep still' },
  { id: 'left', axis: 'X', first: true, low: true, text: 'Tilt the stick all the way LEFT and hold it there' },
  { id: 'right', axis: 'X', pairOf: 'left', text: 'Tilt the stick all the way RIGHT and hold it there' },
  { id: 'push', axis: 'Y', first: true, low: true, text: 'PUSH the stick all the way forward and hold it there' },
  { id: 'pull', axis: 'Y', pairOf: 'push', text: 'PULL the stick all the way back and hold it there' },
  { id: 'twistLeft', axis: 'Rz', first: true, low: true, text: 'TWIST the stick all the way LEFT and hold it there' },
  { id: 'twistRight', axis: 'Rz', pairOf: 'twistLeft', text: 'TWIST the stick all the way RIGHT and hold it there' },
  { id: 'thumbLeft', axis: 'Rx', first: true, low: true, text: 'Push the small THUMB STICK all the way LEFT and hold it there' },
  { id: 'thumbRight', axis: 'Rx', pairOf: 'thumbLeft', text: 'Push the THUMB STICK all the way RIGHT and hold it there' },
  { id: 'thumbUp', axis: 'Ry', first: true, low: true, text: 'Push the THUMB STICK all the way UP (away from you) and hold it there' },
  { id: 'thumbDown', axis: 'Ry', pairOf: 'thumbUp', text: 'Pull the THUMB STICK all the way DOWN (toward you) and hold it there' },
];
/**
 * The same idea for the throttle: both levers, the two dials, the thumb stick and RTY3 / RTY4. Here the ends are
 * KNOWN (seen on a real throttle: lever forward = low raw number, clockwise = high), so each first step waits for
 * its own end (`expect`). That matters because levers and dials rest at an end: an "either end" step would take
 * the idle stop for "forward" before you moved anything.
 */
export const THROTTLE_CAL_STEPS = [
  { id: 'center', text: 'Let go of the thumb stick on the right lever so it rests in the middle, and keep still' },
  // where dials F and G rest; a step after each dial's turns checks whether it went back there (checkSpring)
  { id: 'dialRest', rest: ['Z', 'Rz'], text: 'Let go of dials F and G (on the right lever) so they rest, and keep still' },
  { id: 'leftForward', axis: 'X', first: true, low: false, expect: 'min', text: 'Push the LEFT lever all the way FORWARD (full power) and hold it there' },
  { id: 'leftBack', axis: 'X', pairOf: 'leftForward', text: 'Pull the LEFT lever all the way BACK (idle) and hold it there' },
  { id: 'rightForward', axis: 'Y', first: true, low: false, expect: 'min', text: 'Push the RIGHT lever all the way FORWARD and hold it there' },
  { id: 'rightBack', axis: 'Y', pairOf: 'rightForward', text: 'Pull the RIGHT lever all the way BACK and hold it there' },
  { id: 'dialFCw', axis: 'Z', first: true, low: false, expect: 'max', text: 'Turn dial F (top of the right lever) all the way CLOCKWISE and hold' },
  { id: 'dialFCcw', axis: 'Z', pairOf: 'dialFCw', text: 'Turn dial F all the way COUNTER-CLOCKWISE and hold' },
  { id: 'dialGCw', axis: 'Rz', first: true, low: false, expect: 'max', checkSpring: 'Z', text: 'Turn dial G (lower on the right lever) all the way CLOCKWISE and hold' },
  { id: 'dialGCcw', axis: 'Rz', pairOf: 'dialGCw', text: 'Turn dial G all the way COUNTER-CLOCKWISE and hold' },
  { id: 'thumbPush', axis: 'Rx', first: true, low: false, expect: 'max', checkSpring: 'Rz', text: 'PUSH the thumb stick all the way forward and hold it there' },
  { id: 'thumbPull', axis: 'Rx', pairOf: 'thumbPush', text: 'PULL the thumb stick all the way back and hold it there' },
  { id: 'thumbUp', axis: 'Ry', first: true, low: true, expect: 'min', text: 'Push the thumb stick all the way UP and hold it there' },
  { id: 'thumbDown', axis: 'Ry', pairOf: 'thumbUp', text: 'Push the thumb stick all the way DOWN and hold it there' },
  { id: 'rty3Cw', axis: 'Dial', first: true, low: false, expect: 'max', text: 'Turn RTY3 (on the base) all the way CLOCKWISE and hold' },
  { id: 'rty3Ccw', axis: 'Dial', pairOf: 'rty3Cw', text: 'Turn RTY3 all the way COUNTER-CLOCKWISE and hold' },
  { id: 'rty4Cw', axis: 'Slider', first: true, low: false, expect: 'max', text: 'Turn RTY4 (on the base) all the way CLOCKWISE and hold' },
  { id: 'rty4Ccw', axis: 'Slider', pairOf: 'rty4Cw', text: 'Turn RTY4 all the way COUNTER-CLOCKWISE and hold' },
];
export const CAL_STEPS = STICK_CAL_STEPS;
export const CAL_DEFAULTS = Object.freeze({
  holdMs: 500,          // how long a position must be held
  steadyPercent: 1.5,   // "held steady": stays within this share (%) of the range; tolerates jitter
  endZone: 0.2,         // "at the end": within this share of the range from either end
  centerZone: 0.2,      // "in the middle": within this share of the range from the middle
  idleMs: 10000,        // no real movement for this long shows the hint
  ranges: { X: [0, 65535], Y: [0, 65535], Rz: [0, 4095], Rx: [0, 255], Ry: [0, 255] },
  steps: STICK_CAL_STEPS,
  centered: null,       // the axes the 'center' step checks (default: every axis in ranges)
});

export function createCalibration(options = {}) {
  const o = { ...CAL_DEFAULTS, ...options, ranges: options.ranges ? { ...options.ranges } : { ...CAL_DEFAULTS.ranges } };
  const axes = Object.keys(o.ranges);
  const centerAxes = (o.centered || axes).filter((a) => o.ranges[a]);
  const span = (a) => o.ranges[a][1] - o.ranges[a][0];
  const band = (a) => Math.max(1, (span(a) * o.steadyPercent) / 100);
  const steps = o.steps.filter((s) => !s.axis || o.ranges[s.axis]);    // skip steps for axes the stick lacks
  let index = 0, done = false, cancelled = false, lastT = 0;
  let hold = null;                   // { since, ref, lo, hi } while the position is held
  let moveRef = null, lastMoveAt = null;
  const record = {};                 // step id -> { value, end: 'min' | 'max' } (center: { values })

  const endOf = (a, v) => {
    const [lo, hi] = o.ranges[a];
    if (v <= lo + o.endZone * span(a)) return 'min';
    if (v >= hi - o.endZone * span(a)) return 'max';
    return null;
  };
  const wanted = (step) => {
    if (step.expect) return step.expect;
    if (!step.pairOf) return null;   // either end
    const first = record[step.pairOf];
    return first ? (first.end === 'min' ? 'max' : 'min') : null;
  };
  const inPlace = (step, r) => {
    if (step.rest) return true;                                     // any steady position: where the dials rest
    if (step.id === 'center') return centerAxes.every((a) => r[a] == null || Math.abs(r[a] - (o.ranges[a][0] + o.ranges[a][1]) / 2) <= o.centerZone * span(a));
    const end = endOf(step.axis, r[step.axis]);
    if (!end) return false;
    const w = wanted(step);
    return !w || w === end;
  };
  const restart = (t) => { hold = null; lastMoveAt = t; moveRef = null; };
  const advance = (t) => { index++; restart(t); if (index >= steps.length) done = true; };
  const steady = (r) => axes.every((a) => r[a] == null || hold.ref[a] == null || Math.abs(r[a] - hold.ref[a]) <= band(a));

  function result() {
    const out = {};
    const c = record.center?.values || {};
    for (const s of steps.filter((x) => x.first)) {
      const a = s.axis, first = record[s.id], second = record[steps.find((x) => x.pairOf === s.id)?.id];
      const cal = {};
      const ends = [first, second].filter(Boolean);
      for (const e of ends) cal[e.end] = e.value;
      if (c[a] != null) cal.center = c[a];
      const lowEnd = (e, isFirst) => (isFirst === (s.low !== false) ? e.end === 'min' : e.end === 'max');
      if (first) cal.invert = !lowEnd(first, true);              // e.g. left / push turned out to be the high end
      else if (second) cal.invert = !lowEnd(second, false);
      if (Object.keys(cal).length) out[a] = cal;
    }
    return out;
  }

  /** Dials F (Z) and G (Rz): { Z: { rest, springs? }, Rz: ... } from the rest step and the spring checks. */
  function dials() {
    const out = {};
    for (const a of ['Z', 'Rz']) {
      const rest = record.dialRest?.values[a], sp = record[`spring${a}`];
      if (rest == null && !sp) continue;
      out[a] = { ...(rest != null ? { rest } : {}), ...(sp ? { springs: sp.springs } : {}) };
    }
    return out;
  }

  function state() {
    const step = steps[index];
    const holding = hold ? Math.min(1, (lastT - hold.since) / o.holdMs) : 0;
    const idle = !done && !cancelled && lastMoveAt != null && lastT - lastMoveAt >= o.idleMs;
    return {
      index, step: step?.id ?? null, axis: step?.axis ?? null, count: steps.length, text: step?.text ?? '', holding, done, cancelled,
      hint: idle ? `Nothing has moved for ${Math.round(o.idleMs / 1000)} seconds. ${step.text}, or press Skip.` : '',
      recorded: JSON.parse(JSON.stringify(record)), result: done ? result() : null, dials: done ? dials() : null,
    };
  }

  return {
    /** Feed the current raw axes ({ X, Y, Rz, Rx, Ry }) and the time (ms). Returns the state for the page to show. */
    update(raw, t) {
      lastT = t;
      if (done || cancelled || !raw || axes.every((a) => raw[a] == null)) return state();
      if (lastMoveAt == null) lastMoveAt = t;
      // a real move = any axis leaves the band around where it was last seen moving (jitter stays inside)
      if (!moveRef) moveRef = { ...raw };
      else if (axes.some((a) => raw[a] != null && moveRef[a] != null && Math.abs(raw[a] - moveRef[a]) > band(a))) { moveRef = { ...raw }; lastMoveAt = t; }
      const step = steps[index];
      if (!inPlace(step, raw)) { hold = null; return state(); }
      if (!hold || !steady(raw)) hold = { since: t, ref: { ...raw }, lo: { ...raw }, hi: { ...raw }, sum: {}, n: 0 };
      for (const a of axes) if (raw[a] != null) {
        hold.lo[a] = Math.min(hold.lo[a], raw[a]); hold.hi[a] = Math.max(hold.hi[a], raw[a]);
        hold.sum[a] = (hold.sum[a] || 0) + raw[a];
      }
      hold.n++;
      if (t - hold.since >= o.holdMs) {
        if (step.checkSpring && record.dialRest?.values[step.checkSpring] != null && raw[step.checkSpring] != null) {
          // a step later, is the dial back at its resting point (springs) or still where it was turned (stays)?
          const a = step.checkSpring, near = Math.max(band(a) * 2, 0.06 * span(a)), rest = record.dialRest.values[a];
          const ends = steps.filter((x) => x.axis === a).map((x) => record[x.id]?.value).filter((x) => x != null);
          // if the dial rested at one of its ends, "back at rest" and "left at that end" look the same: don't guess
          if (!ends.some((e) => Math.abs(e - rest) <= near)) record[`spring${a}`] = { springs: Math.abs(raw[a] - rest) <= near };
        }
        if (step.rest) record.dialRest = { values: Object.fromEntries(step.rest.filter((a) => hold.sum[a] != null).map((a) => [a, Math.round(hold.sum[a] / hold.n)])) };
        else if (step.id === 'center') record.center = { values: Object.fromEntries(centerAxes.filter((a) => hold.sum[a] != null).map((a) => [a, Math.round(hold.sum[a] / hold.n)])) };
        else {
          const end = endOf(step.axis, raw[step.axis]);
          // the stop is the furthest value seen while holding (jitter can only make it a little generous)
          record[step.id] = { end, value: end === 'min' ? hold.lo[step.axis] : hold.hi[step.axis] };
        }
        advance(t);
      }
      return state();
    },
    /** Go back one step (its old recording is dropped). */
    back() { if (cancelled) return state(); if (done) done = false; if (index > 0) index--; delete record[steps[index].id]; restart(lastT); return state(); },
    /** Leave this step's value as it is and go on. */
    skip() { if (!done && !cancelled) advance(lastT); return state(); },
    /** Stop; nothing is applied. */
    cancel() { cancelled = true; return state(); },
    get state() { return state(); },
    steps,
  };
}

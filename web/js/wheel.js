// Wheel events -> zoom or pan, for a Mac trackpad as well as a mouse (no DOM; unit-tested in tests/js/wheel.test.mjs).
//
// One wheel event reaches the page for every small step of a trackpad gesture (dozens per swipe, then momentum
// events), but only one per notch of a mouse wheel. Counting each event as a full zoom step made trackpad zoom almost
// instant, so every amount here is proportional to the event's delta instead.
//
// Which device sent it (heuristic; browsers don't say):
//   - ctrlKey                         -> 'pinch'    (a trackpad pinch arrives as wheel + ctrlKey; Ctrl + mouse wheel too)
//   - otherwise, a gesture continues  -> same kind as its first event (events < GAP_MS apart, so momentum and fast
//                                        wheel spins never flip between pan and zoom halfway)
//   - deltaMode line/page             -> 'mouse'    (Firefox reports mouse notches in lines)
//   - deltaX != 0                     -> 'trackpad' (two-finger swipes are never perfectly vertical; mouse wheels are)
//   - wheelDeltaY a multiple of 120 that is NOT -3 x deltaY -> 'mouse' (Chrome/Safari: trackpads report
//                                        wheelDeltaY = -3 x deltaY; a mouse notch is 120 per notch whatever deltaY is)
//   - |deltaY| >= MOUSE_PX (after line/page -> pixels), whole number -> 'mouse' (Chrome mouse notch = 100 px)
//   - anything else                   -> 'trackpad'
// 'pinch' and 'mouse' zoom; 'trackpad' pans (free view) like Google Maps. Settings can force pan or zoom.
export const LINE_PX = 16, PAGE_PX = 800;
export const GAP_MS = 120, MOUSE_PX = 50;
export const K = { pinch: 0.012, mouse: 0.0015, trackpad: 0.002 };   // natural-log zoom per pixel of deltaY
export const MAX_STEP = 0.35;                                         // largest zoom (log) one event may ask for

export function wheelPixels(e) {
  const m = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
  return { dx: (e.deltaX || 0) * m, dy: (e.deltaY || 0) * m };
}

export function rawKind(e) {
  if (e.ctrlKey) return 'pinch';
  if (e.deltaMode === 1 || e.deltaMode === 2) return 'mouse';
  if (e.deltaX) return 'trackpad';
  const w = e.wheelDeltaY;
  if (w && w % 120 === 0 && w !== -3 * e.deltaY) return 'mouse';
  const dy = wheelPixels(e).dy;
  if (Math.abs(dy) >= MOUSE_PX && Number.isInteger(dy)) return 'mouse';
  return 'trackpad';
}

// log zoom amount (dist *= exp(z)) for one event of a kind, clamped
export function zoomStep(kind, dy) {
  const z = dy * (K[kind] ?? K.mouse);
  return Math.max(-MAX_STEP, Math.min(MAX_STEP, z));
}

// Sticky per-gesture classifier. mode: 'auto' | 'pan' (scroll always pans) | 'zoom' (scroll always zooms)
export class WheelClassifier {
  constructor() { this.kind = null; this.last = -1e9; }
  classify(e, now, mode = 'auto') {
    let kind;
    if (e.ctrlKey) kind = 'pinch';
    else if (this.kind && this.kind !== 'pinch' && now - this.last < GAP_MS) kind = this.kind;
    else kind = rawKind(e);
    this.kind = kind; this.last = now;
    if (kind === 'pinch') return 'pinch';
    if (mode === 'pan') return 'trackpad';
    if (mode === 'zoom') return 'mouse';
    return kind;
  }
  // -> { zoom } (log units) or { panX, panY } (screen px the view should scroll; the map moves the other way,
  //    so the content follows the fingers like a scrolled page)
  handle(e, now, mode) {
    const kind = this.classify(e, now, mode);
    const { dx, dy } = wheelPixels(e);
    if (kind === 'trackpad') return { kind, zoom: 0, panX: dx, panY: dy, zoomIfNoPan: zoomStep('trackpad', dy) };
    return { kind, zoom: zoomStep(kind, dy), panX: 0, panY: 0 };
  }
}

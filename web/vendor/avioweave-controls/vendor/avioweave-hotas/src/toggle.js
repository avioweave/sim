// toggle.js - turn momentary buttons into on / off switches, in software. Generic: nothing here knows which button
// does what; a page decides that (the demo's bindings live in demo/bindings.js).
//
// Many buttons on a stick or throttle are MOMENTARY: they report "pressed" only while you hold them and spring back.
// To use one as a light switch, count presses instead: press = on, press again = off. That is a toggle (a "latch").
// Two details matter with real switches:
//   - an EDGE is the moment a button changes: the press edge (released -> pressed) and the release edge. A toggle
//     flips on the press edge only, so holding a button down flips it once, not over and over.
//   - BOUNCE: a mechanical contact can chatter for a few milliseconds when it closes or opens, so the computer may see
//     pressed, released, pressed within a moment. A change that comes sooner than `debounceMs` after the last
//     accepted change is ignored.
// A two-way switch with one button for up and one for down (such as a toggle switch that reports "up" and "down")
// fits createSwitchPair(): up turns it on, down turns it off. That works whether the switch springs back or stays.

export const DEFAULT_DEBOUNCE_MS = 30;

/**
 * A toggle: flips on each press edge. Returns { on, held, update(pressed, now) -> true when `on` changed, set(on),
 * reset() }. `now` is in milliseconds (performance.now(), an event's timeStamp, or a test's clock).
 */
export function createToggle({ on = false, debounceMs = DEFAULT_DEBOUNCE_MS } = {}) {
  let last = -Infinity;
  const t = {
    on: !!on,
    held: false,               // the debounced button state
    update(pressed, now = 0) {
      pressed = !!pressed;
      if (pressed === t.held) return false;
      if (now - last < debounceMs) return false;           // bounce: too soon after the last accepted change
      t.held = pressed; last = now;
      if (!pressed) return false;                          // release edge: nothing to do
      t.on = !t.on;
      return true;
    },
    set(v) { const was = t.on; t.on = !!v; return was !== t.on; },
    reset() { t.on = !!on; t.held = false; last = -Infinity; },
  };
  return t;
}

/**
 * A switch with separate up and down buttons: up edge = on, down edge = off (each debounced on its own).
 * Returns { on, update(upPressed, downPressed, now) -> true when `on` changed, set(on), reset() }.
 */
export function createSwitchPair({ on = false, debounceMs = DEFAULT_DEBOUNCE_MS } = {}) {
  const up = createToggle({ debounceMs }), down = createToggle({ debounceMs });
  const s = {
    on: !!on,
    update(upPressed, downPressed, now = 0) {
      const was = s.on;
      if (up.update(upPressed, now)) s.on = true;
      if (down.update(downPressed, now)) s.on = false;
      return was !== s.on;
    },
    set(v) { const was = s.on; s.on = !!v; return was !== s.on; },
    reset() { s.on = !!on; up.reset(); down.reset(); },
  };
  return s;
}

/**
 * Latch button `number` of a part (any EventTarget that sends 'button' events with detail { number, pressed }, such
 * as a HotasPart): a toggle that flips on each press. onChange(on) is called when it flips.
 * Returns { toggle, stop() }; stop() removes the listener.
 */
export function latch(part, number, { onChange, debounceMs = DEFAULT_DEBOUNCE_MS, on = false, now = () => performance.now() } = {}) {
  const toggle = createToggle({ on, debounceMs });
  const listener = (e) => {
    if (e.detail?.number !== number) return;
    if (toggle.update(e.detail.pressed, now()) && onChange) onChange(toggle.on);
  };
  part.addEventListener('button', listener);
  return { toggle, stop: () => part.removeEventListener('button', listener) };
}

// autopilot.js - a tiny pretend autopilot for the demo. It lives here, in the page, not in the library: the panel
// itself only reports switches and shows the digits and lights it is sent.
//
// The knob changes the value the selector points at; each button toggles its own light; with AP on, the pretend
// airplane slowly follows the selected heading (HDG), altitude (ALT) or vertical speed (VS), and the selected speed
// (IAS, only while AUTO THROTTLE is armed). NAV, APR and REV only toggle their lights.

const STEP = { ALT: 100, VS: 100, IAS: 1, HDG: 1, CRS: 1 };          // change per knob click
const LIMITS = { ALT: [0, 45000], VS: [-6000, 6000], IAS: [40, 350] };

export function createAutopilot() {
  return {
    selected: { ALT: 5000, VS: 700, IAS: 110, HDG: 360, CRS: 90 },
    lights: { AP: false, HDG: false, NAV: false, IAS: false, ALT: false, VS: false, APR: false, REV: false },
    autoThrottle: false,
    flaps: 0,                                     // notches 0-3, one per push of the flaps lever
    trim: 0,                                      // clicks of the trim wheel, + = nose up
    plane: { alt: 3000, vs: 0, ias: 100, hdg: 350 },
  };
}

export function turnKnob(ap, mode, delta) {
  if (!mode) return;
  let v = ap.selected[mode] + delta * STEP[mode];
  if (mode === 'HDG' || mode === 'CRS') v = ((v - 1 + 360) % 360) + 1;   // compass: 360 is followed by 1
  else v = Math.min(LIMITS[mode][1], Math.max(LIMITS[mode][0], v));
  ap.selected[mode] = v;
}

export function pressButton(ap, name) { ap.lights[name] = !ap.lights[name]; }
export function setAutoThrottle(ap, armed) { ap.autoThrottle = armed; }
export function moveFlaps(ap, position) {
  if (position === 'up') ap.flaps = Math.max(0, ap.flaps - 1);
  if (position === 'down') ap.flaps = Math.min(3, ap.flaps + 1);
}
export function turnTrim(ap, delta) { ap.trim = Math.max(-20, Math.min(20, ap.trim + delta)); }

/** The two rows for the selector position: ALT and VS show altitude over vertical speed, the others one value. */
export function displayFor(ap, mode) {
  const s = ap.selected;
  if (mode === 'ALT' || mode === 'VS') return { top: s.ALT, bottom: s.VS };
  if (mode === 'IAS') return { top: s.IAS, bottom: '' };
  if (mode === 'HDG' || mode === 'CRS') return { top: String(s[mode]).padStart(3, '0'), bottom: '' };
  return { top: '', bottom: '' };                 // selector position not known yet
}

/** Move the pretend airplane `dt` seconds. */
export function step(ap, dt) {
  const p = ap.plane, s = ap.selected, on = ap.lights.AP;
  if (on && ap.lights.HDG) {
    const diff = ((s.HDG - p.hdg + 540) % 360) - 180;            // shortest way round, -180..180
    p.hdg = ((p.hdg + Math.sign(diff) * Math.min(Math.abs(diff), 3 * dt)) % 360 + 360) % 360 || 360;
  }
  let vs = 0;
  if (on && ap.lights.ALT) {
    const diff = s.ALT - p.alt;                                   // climb or descend at the selected rate, level off
    vs = Math.sign(diff) * Math.min(Math.abs(s.VS) || 500, Math.abs(diff) * 6);
  } else if (on && ap.lights.VS) vs = s.VS;
  p.vs += (vs - p.vs) * Math.min(1, dt);
  p.alt = Math.max(0, p.alt + p.vs / 60 * dt);
  if (on && ap.lights.IAS && ap.autoThrottle) p.ias += Math.sign(s.IAS - p.ias) * Math.min(Math.abs(s.IAS - p.ias), 2 * dt);
}

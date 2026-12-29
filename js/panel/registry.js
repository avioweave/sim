// Instrument panel screens registry. A screen is
//   { id, title, short, vehicles: [...kinds], draw(ctx, s, prefs), onKnob?(delta, s, prefs), onButton?(s, prefs) }
// - draw paints the whole 320x240 panel display; s is the vehicle state from controller.js readState()
// - onKnob gets the LEFT knob (the right knob and the up/down buttons page through the screens)
// - onButton runs when the screen's own soft button is pressed again while it is showing
// - prefs is a per-panel object the screen may keep settings in (heading bug, zoom, ...); it is remembered
// Screens list themselves in import order; each vehicle shows the screens whose `vehicles` include its kind.
import airspeed from './screens/airspeed.js';
import attitude from './screens/attitude.js';
import altimeter from './screens/altimeter.js';
import turn from './screens/turn.js';
import heading from './screens/heading.js';
import vsi from './screens/vsi.js';
import sleighFlight from './screens/sleigh-flight.js';
import sleighPresents from './screens/sleigh-presents.js';
import speedometer from './screens/speedometer.js';
import fuel from './screens/fuel.js';
import map from './screens/map.js';

export const SCREENS = [airspeed, attitude, altimeter, turn, heading, vsi, sleighFlight, sleighPresents, speedometer, fuel, map];

export function screensFor(kind) { return SCREENS.filter((s) => s.vehicles.includes(kind)); }

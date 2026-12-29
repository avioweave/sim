# Controls

## Your own keys and USB controllers (AvioWeave Controls)

Keys, game controllers and USB flight hardware (yoke, rudder pedals, throttle quadrant, HOTAS, lever box, knob,
switch and radio panels, other joysticks) come from [AvioWeave Controls](https://avioweave.github.io/controls/):
set them up there, per vehicle type, and the sim uses them (same browser, same site; the setup is saved in the
browser). The defaults below are Controls' defaults for each vehicle (plane = light single, train = diesel
locomotive). Controls can also export and import the setup as a file, or one controller's bindings.

- A USB device the browser has been allowed to use once (in Controls, *Add device*) connects by itself in the sim.
  The multi panel and the instrument panel keep the sim's own panel code (sections below).
- **Cockpit view:** when a cockpit config from the [cockpit designer](https://avioweave.github.io/cockpit-designer/)
  (*Export* > *Pilot view*) was imported in Controls for the vehicle, C's cockpit camera uses its eye point, look
  direction and field of view, and the look actions (numpad, the HOTAS hat) turn the head within its limits;
  numpad 5 recenters. Without one the sim keeps its built-in cockpit camera.
- **Train:** W/S move the throttle one notch (0-8); ; and ' apply and release the train brake, [ and ] the
  locomotive brake, Space is the emergency brake, X moves the reverser (the train turns around once stopped),
  A/D or Q/E pick the way at the next switch.
- `?controls=0` in the URL turns Controls off and brings back the built-in keys listed below.

## Everywhere

| Action | Keyboard / mouse | Touch (iPad) |
|---|---|---|
| Orbit the camera | drag | drag the view |
| Zoom the chase camera | mouse wheel, pinch, or two-finger swipe up/down (in proportion to the gesture) | pinch |
| Chase / cockpit camera | C (or the Camera button) | Camera button |
| Minimap on/off | M | Settings |
| Night (lamps, signals, aviation lights, lit windows) | N | Settings |
| Free view: pan / zoom / turn over the county | see [Free view](#free-view) | Vehicles → Free view |
| 3D objects, inferred stop signs, inferred town wires, debug tint of inferred objects | — | Settings (inferred layers and tint are off by default) |
| Debug overlay (FPS, tiles loaded) | ` (backquote) or F3 | Debug button |
| Close panels | Esc | × |
| Respawn | Respawn button | Respawn button |

The chase camera drifts back behind the vehicle a few seconds after you stop dragging.

## Free view

Works like an online map. Trackpad first, and a mouse works too.

| Action | Mac trackpad | Mouse | Keyboard | Touch |
|---|---|---|---|---|
| Pan (the ground follows your finger) | click and drag, or two-finger swipe | left-drag | W/A/S/D or arrows | one-finger drag |
| Zoom toward the pointer | pinch, or Ctrl + two-finger swipe | scroll wheel (or Ctrl + wheel) | R / F or + / − | pinch |
| Turn and tilt | two-finger-click drag, or Shift / Ctrl / Option / Cmd + drag | right-drag, or Shift + drag | Q / E turn | two-finger drag |

- Zoom follows how far you move, not how many events arrive: a long pinch zooms more than a short one, and
  every change eases in over about 150 ms. One mouse notch is about 1.16x.
- Pan speed (keys) scales with the camera's height, so it feels the same up high and near the ground.
- Dragging right turns the view so the far ground moves right with your finger; dragging down tilts toward
  straight down. Settings → "Free view: invert turning" flips the left/right turn.
- Shift on its own does nothing in free view (it used to zoom in).
- How a swipe is told apart from a mouse wheel (`web/js/wheel.js`): a pinch comes with Ctrl held; any sideways
  movement, or small uneven steps, mean a trackpad; whole steps of 50 px or more with no sideways movement (or a
  line/page step, or Chrome's 120-per-notch value) mean a mouse wheel. If it guesses wrong on your setup, Settings →
  "Free view two-finger swipe / scroll wheel" can force pan or zoom.

## Car

| Action | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Gas / brake and reverse | W / S or ↑ / ↓ | left stick up/down, triggers | left stick up/down |
| Steer | A / D or ← / → | left stick | left stick left/right |
| Handbrake | Space | A | |
| Road assist (snap to road) | T (or Settings) | | Settings |

Road assist steers the car along the nearest county road centreline (from the county E911 road layer) and pulls
it back toward the road.

## Airplane (Front Royal-Warren County Airport, runway 10)

| Action | Keyboard | Touch |
|---|---|---|
| Throttle up / down | Shift / Ctrl, or R / F | right stick up/down |
| Pull up (nose up) | S or ↓ | left stick down |
| Push down (nose down) | W or ↑ | left stick up |
| Roll left / right | A / D | left stick left/right |
| Rudder | Q / E | right stick left/right |
| Wheel brakes (on the ground) | Space | |
| Open / close both cabin doors (stopped on the ground) | O | |
| Flaps down / up one notch (0, 10, 20, 30°) | F7 / F6, or ] / [ | multi panel flaps lever |

Pick runway 10 (take off east, toward Front Royal) or runway 28 (take off west) in the Places panel.

The airplane is the v2 high-wing trainer (docs/MODELS.md): the elevator, ailerons and rudder move with your stick
and pedals, the nose wheel steers on the ground, and the lights run by themselves (red/green nav and white tail
light at night, double-flash white strobes, flashing red beacon on the fin, landing light lighting the runway at
night below about 500 ft). The doors open only when you are stopped on the ground and close if you start rolling.
Flaps have four notches (0, 10, 20, 30°) and an electric motor that takes about 8 s from up to full down; the HUD
shows the angle. They lower the stall speed (about 48 kt clean to 40 kt at 30°), let you rotate a little sooner
and add drag (most past 20°). Above the flap limit speeds (110 kt for 10°, 85 kt for more) the sim warns you. Add `?models=v1` to the URL to fly the old block plane.

Along the bottom of the screen, in both chase and cockpit cameras, the classic six-pack of round instruments
is driven by the flight model: airspeed (knots), attitude indicator (pitch and bank), altimeter (feet above mean
sea level from the USGS terrain datum NAVD88, three pointers plus a numeric drum), turn coordinator (turn rate,
standard rate = 3°/s at the marks, with the slip/skid ball), heading indicator (true heading) and vertical speed
(±2,000 ft/min). On narrow screens the row scales to the width and the HUD and touch sticks move above it.

Full throttle, then pull back gently once the speed passes about 60 mph (55 knots). Below about 50 mph (23 m/s) in
the air the wing stalls: a warning shows and the nose drops. Hitting the terrain respawns you on the runway.

## Train

| Action | Keyboard | Touch |
|---|---|---|
| Throttle | W or ↑ | left stick up |
| Brake | S or ↓ | left stick down |
| Emergency brake | Space | |
| Reverse direction (while stopped) | X | |
| Pick the way at the next switch (left / right, shown as straight or diverging) | A or ← / D or → | left stick left/right |

The train runs on the rail network (routes/railnet.json, built by build/railnet.py from the avioweave-terrain track
graph): every mapped track, sidings, yard tracks and spurs. Within 700 m of a facing switch the switch indicator under
the top bar shows the distance, the estimated turnout number, what is to the left and right and which way the points
are lined; A/D (or the left stick) throws them until the train is 45 m away. Trailing switches line themselves for the
track the train comes from. At the end of a track the train brakes to a stop at the bumping post; press X to reverse.
The minimap shows the tracks around the train, the path ahead (yellow) and the next switch (green = the way it is
lined, red = the other leg). Newly detected tracks that nobody has confirmed yet are left out; add `?rail=all` to the
URL to drive them too (shown dashed orange on the minimap and labelled "detected, unverified").

Manual corrections in the track graph (avioweave-terrain 0.5.0) add or remove track, set bumping posts and record how
much a track is used (`activity`: active, light, disused, unknown). Disused and lightly used track stays drivable;
`web/js/rail/usage.js` draws it with rustier rails and darker, weedier ballast and keeps generated (non-player)
traffic off disused and unverified track (`railnet.trafficOk(id)`).

## Canoe

| Action | Keyboard | Touch |
|---|---|---|
| Paddle forward / back | W / S | left stick up/down |
| Turn | A / D | left stick left/right |

The current (about 1 m/s) carries you downstream; the banks of the river polygon keep you in the water.

## Steamboat (from long ago)

Vehicles panel: "Steamboat (from long ago)", or add `#vehicle=steamboat` to the URL. She starts on the main stem
below the forks (South Fork route, river mile ~29.3, 100-120 m wide), stopped and pointing downstream.

| Action | Keyboard | Touch |
|---|---|---|
| Engine telegraph one notch ahead / astern (Full, Half, Slow astern, Stop, Slow, Half, Full ahead); each notch rings the gong, the engine room rings back when it answers | W / S or ↑ / ↓ (hold to repeat) | left stick up/down |
| Rudder (winds while held, eases back to midships) | A / D | left stick left/right |
| Landing stage down / up (down only when stopped; rises by itself once under way) | L | |
| Calliope on / off ("Daisy Bell", synthesized; steam puffs from the pipes that sound) | O | |
| Steam whistle (three-chime, blows while held; steam plume from the whistle on the pilot-house roof) | Space (hold) | gamepad A |
| Ship's bell (one stroke per press) | B | |

The engine room answers the telegraph about 1.6 s after the bell (you hear its gong ring twice), steam comes up over
~4 s and she takes ~14 s to gather or lose way; full ahead is 7 knots through the water, plus the ~0.8 m/s current,
full astern about 3.5 knots. The exhaust beat and the paddles quicken and slow with the engine. The HUD line shows
the dial (FA HA SA STOP SA HA FA) with the ordered notch marked. The rudder needs water past it, so she barely steers
when stopped. The banks of the river polygon keep her (bow, middle and stern) in the water. Model: Calliope Run by
kognabo (MIT), see docs/MODELS.md.

Gauge board along the bottom of the screen: telegraph (order and engine-room answer), steam pressure, boiler water
glass, wood aboard, knots (over the ground and through the water, plus the current) and a compass with the current's
set. Foam lines, leaves and sticks on the water drift with the current, so you can see which way and how fast it runs
(faster mid-channel, slack by the banks); with the telegraph at Stop she drifts with it. More in docs/STEAMBOAT.md.

## Scripted tours (for demos and recordings)

Add to the URL: `#tour=car-downtown`, `#tour=flight-county`, `#tour=train`, `#tour=canoe`, or `#tour=demo`
(all four in a row, about 100 seconds). Or pick one under "Scripted tours" in the Vehicles panel.


## Santa's sleigh (`?mode=santa`, demo flight `?mode=santa&demo=1`)

Same keys as the airplane: Shift/Ctrl (R/F) reins, S/Down climb, W/Up dive, A/D bank, Q/E turn; touch sticks as the
airplane. The red-nosed lead reindeer is steered; the pairs follow his trail and the sleigh is towed last.
P drop a present (watch for "DROP NOW!"), C camera (chase, Santa's view, side, lead reindeer), G demo flight on/off,
H hide the HUD, M music, V voice, B bells, volume slider in the GPS panel.

## Weather (all modes)

K snow: off / falling / falling + snow on the ground; J fog: off / light / thick. Buttons Snow and Fog in the top bar,
URL `?snow=0|1|2&fog=0|1|2`, remembered. Santa mode starts with falling snow and light fog (still toggleable).

## Instrument panel (USB flight instrument panel, all modes)

Settings → Instrument panel → **Connect panel**, pick the panel in each window Chrome shows (if it asks, click the
**Step 2 of 2: allow knobs & buttons** button once) (Chrome or Edge; works with the
Logitech G Flight Instrument Panel). The panel starts on the **input test**: every button and knob lights up on its
screen and on the Settings mirror. Hold **UP + DOWN** together to leave it. Then:

- **S1-S6**: pick the vehicle's screen 1-6; press the showing screen's button again for its option (map: north-up / track-up)
- **Right knob** or **▲ / ▼**: previous / next screen
- **Left knob**: the screen's setting (heading bug, altimeter setting, map zoom)
- LEDs: the showing screen's button, both arrows when there are more screens

Screens: airplane = airspeed, attitude, altimeter, turn coordinator, heading, vertical speed, map; sleigh = flight
(speed, height, heading), presents (sack, next drop), map; car = speedometer (with beam tell-tales), fuel (simulated),
map; train and canoe = map. Details: docs/INSTRUMENT-PANEL.md.

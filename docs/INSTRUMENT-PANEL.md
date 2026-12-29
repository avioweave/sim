# Instrument panel (USB flight instrument panel)

The sim can drive a USB flight instrument panel: a 320 × 240 colour screen with six soft buttons (S1-S6, each with
an LED), up/down page buttons (LEDs 7/8) and two knobs. Lewis tested it on his MacBook in Chrome on Dec 25 2026
(Logitech G Flight Instrument Panel, M/N J-U0008, USB `06A3:A2AE`): custom display, all buttons, both knobs and the
button LEDs work, map animation smooth, colours normal.

## How it connects

- `web/vendor/avioweave-instrument-panel/`: vendored copy of our own AvioWeave Flight Instrument Panel library
  (MIT; part of the AvioWeave family of browser-based flight simulator peripherals), version and source commit in its
  `VERSION.md`. Screen + LEDs over **WebUSB** (the panel's vendor-specific interface), buttons + knobs over
  **WebHID** (browsers block WebUSB on HID interfaces). Chrome or Edge, secure context (the Tailnet HTTPS URL is one).
- `web/js/panel/controller.js`: Settings section, connect/reconnect, per-panel screen choice (remembered per
  vehicle), LEDs, button/knob mapping, vehicle state for the screens, on-page preview. Two `main.js` hooks.
- `web/js/panel/registry.js` + `web/js/panel/screens/*.js`: one file per screen
  `{ id, title, short, vehicles, draw(ctx, state, prefs), onKnob?, onButton? }`.
- Several panels work at once; each has its own screen. Panels are named by USB serial number (or "panel N").

## Screens (first pass)

| Vehicle | Screens |
| --- | --- |
| Airplane | airspeed, attitude, altimeter (left knob: setting), turn coordinator, heading (left knob: bug), vertical speed, map |
| Santa's sleigh | flight (speed, height above the roofs, heading), presents (sack of 100, delivered/missed, next Nice house + DROP cue), map |
| Car | speedometer with low/high beam tell-tales, fuel (simulated: 14 gal, 28 mpg, refilled on respawn), map |
| Train, canoe | map |

The map draws the roads and railway from the vector tiles already loaded around the camera (no extra fetches);
left knob zooms (150 m - 2.5 km), its button again toggles north-up / track-up. Pictures go out at most ~10 times a
second and only when changed; USB full speed carries about 4-5 full frames a second.

## Test steps for Lewis (MacBook, Chrome)

1. Plug the panel in. Open http://127.0.0.1:8080/ (your local server) in **Chrome**.
2. **Settings** → *Instrument panel (USB)* → **Connect panel** → pick "Pro Flight Instrument Panel" → Connect.
   Chrome then opens a second window for the knobs and buttons → pick the panel again → Connect.
3. If Chrome doesn't open that second window by itself, a big **Step 2 of 2: allow knobs & buttons** button
   appears: click it and pick the panel (Chrome asks separately for the screen and for the buttons, and wants a
   fresh click for each). On later visits both come back by themselves, no clicks.
4. The panel (and the mirror under the buttons in Settings) shows the **input test**. Press each S button,
   ▲/▼, turn both knobs: each control should light up and the counters move. If the mirror reacts but the panel's
   screen stays dark, tell us what the status line says.
5. Hold **▲ + ▼** together to leave the test. Pick the airplane; turn the right knob to page through the gauges.
6. Note anything odd: picture upside down or red/blue swapped (tick the boxes in Settings), knobs backwards.

Unknown until real hardware: whether this panel answers the init request the same way as the captured ones,
whether the button report needs a report ID, the exact up/down bit positions, and frame rate in practice.

## Sources

Protocol reimplemented from published notes (no code copied): EasyNetDev Saitek-FIP (Apache-2.0) USB captures,
leenr directoutput-libusb (MIT) field layout and button bits, Logitech/Saitek DirectOutput SDK docs (cited only),
Chrome's "Building a device for WebUSB" platform notes. Full notes in the library README.

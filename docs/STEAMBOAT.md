# Steamboat (from long ago)

A stern-wheel packet on the Shenandoah below the forks: Vehicles panel → "Steamboat (from long ago)", or
`#vehicle=steamboat`. Model: Kognabo's Calliope Run steamer (MIT, `web/vendor/calliope-boat`, see docs/MODELS.md).
Keys: docs/CONTROLS.md (Steamboat section) and the Help panel.

## Files

| File | What it does |
|---|---|
| `web/js/boats/steamboat.js` | The vehicle: telegraph, rudder, current, banks, water height, wheel, stage, calliope, whistle, HUD line |
| `web/js/boats/steamboat-model.js` | Builds and merges the vendored model (the stern wheel is kept as its own moving part) |
| `web/js/boats/steamboat-audio.js` | Synthesized sounds: telegraph gong and engine-room answer, ship's bell, three-chime whistle, exhaust beat, paddles, safety valve |
| `web/js/boats/calliope-audio.js` | The calliope ("Daisy Bell", 1892, public domain), synthesized |
| `web/js/boats/steamboat-current.js` | Foam lines, foam clots, leaves and sticks carried by the current near the boat; current profile across the channel |
| `web/js/boats/steamboat-boiler.js` | Boiler model: steam pressure, water glass, wood aboard, fireman, safety valve |
| `web/js/boats/steamboat-gauges.js` | The gauge board along the bottom of the screen |

All sound is made in code (Web Audio); there are no recordings, so nothing to license.

## Gauge board (first pass)

Left to right: **telegraph** (black lever = the pilot's order, red pointer = the engine room's answer; "RINGING" until
they match), **steam** pressure (green 130-160 lb, red from the 165 lb safety valve; "BLOWING OFF" when it lifts),
boiler **water** glass with try-cocks, **wood** aboard (4 cords at the start, a cord every ~20 minutes at full fire, the
fire % under it), **knots** (black needle over the ground, red needle through the water, current in figures) and the
**compass** (ship's head at the lubber line, blue feather = which way the current is setting).

The fireman is automatic: he fires harder for more steam and damps the fire when the gauge climbs past 150 lb. Steam
falls below ~130 lb if the wood runs out (or the whistle and calliope are used hard), and the engine loses power with it.
Respawn wood up and raises steam again. Numbers are rounded game values for a small wood-burning packet, not data from
a particular boat.

## River current

The current runs down the river route toward its lower end (NHD centreline with DEM heights; the South Fork route runs
north to Front Royal), 0.8 m/s mid-channel and about a quarter of that at the banks. The boat and the floaters use the
same profile, so with the telegraph at Stop she drifts downstream, slower near a bank. Floaters live only within ~120 m
of the boat (one draw call).

## Later (not built yet)

- River chart / map in the pilot house: channel, landings, bars and the bridges, with the boat's track.
- Firing the boiler yourself (fire door, damper, feed pump / "doctor"), low-water danger, priming and foaming.
- Wooding up at landings (deckhands carry cordwood aboard) instead of Respawn; coal as an option.
- More whistle choices (single-chime, five-chime, "mocking-bird" wildcat), whistle signals for passing and landing,
  and a bell rope with a proper bell swing.
- Engine-room view: cut-off lever, throttle, reversing gear, cylinder cocks, a real double-acting engine model.
- Pressure and water drawn as full-size cockpit instruments for the USB panels (docs/INSTRUMENT-PANEL.md).
- Sounding the depth (leadsmen calling "mark twain"), sandbars and shoals (needs a depth source), running aground.
- Landing at real river access points with the stage on the bank; passengers and freight on and off.
- Night running: lamps on the stacks, the searchlight, and the gauges lit by an oil lamp.

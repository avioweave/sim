# Holiday giving sounds (Camping for Hunger radio, red kettle bells)

Code: `web/js/events/holiday-sounds.js`, one import line in `main.js`. All synthesized in code (no recordings, so
nothing to license), played through the shared event sound player (`events/event-audio.js`): silent until the first
click or key (browser rule), volume falls off with camera distance, Landing > Events > "Event sounds" turns every
event sound off, `?eventsound=0` mutes.

- **Camping for Hunger:** a soft radio from the bus, as if a station is on the air through the open door: a quiet
  band-passed hiss and a plain triangle-wave chord pad (A, G, F, G; our own chords, no tune), through a small-speaker
  band filter. Audible within about 35 m of the bus, gain 0.08, whenever the setup is shown (24/7 in the week).
- **Holiday red kettles:** a small hand bell, four inharmonic sine partials (1, 2.76, 5.4, 8.9 x 1,320 Hz) with fast
  decays, rung in bursts of 3-5 strokes 0.42 s apart with 1-3 s pauses. Audible within about 20 m of each kettle,
  gain 0.07, only while that kettle is out (store hours in season; daylight on the square).

The module wraps `CampingForHunger.update` and `RedKettles.update`, so it has no hooks inside those modules;
removing its import line removes the sound and nothing else. Offline render check (4 s, OfflineAudioContext): radio
rms 0.061 / peak 0.15, bell rms 0.047 / peak 0.43 (before the player's distance gain).

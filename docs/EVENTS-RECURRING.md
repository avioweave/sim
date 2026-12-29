# Recurring town events

Code: `web/js/events/recurring.js` (runner + date helpers), `events/crowd.js` (instanced generic people),
`events/event-audio.js` (faint synthesized event sounds), one module per event in `web/js/events/`, each imported
once from `main.js` (a side-effect import that calls `registerEvent`). Tests: `tests/js/recurring.test.mjs` plus one
date test per event; browser check `tests/browser/recurring-events.js`.

How an event behaves:

- **Auto**: on its computed date in sim time (`simdate.js`, `?date=YYYY-MM-DD`) its props appear by themselves.
  Your time of day, night setting and weather stay as they are. Some props follow the hour (each event's doc says
  which).
- **Forced**: Landing panel > Events (start, start with its camera tour, end), `?event=<id>` (add `#tour=<tour id>`
  for the tour) or `sim.events(id, {tour})`. The sim date jumps to the event's next date on or after the current sim
  date, with the event's hour, night setting and weather. Ending it (`sim.events(id, false)` or the End button)
  restores the date, time of day, night setting and weather, the same rule Lone Pine Day uses. Starting one event
  ends any other forced one.
- `sim.events()` lists every event's state (id, shown = auto/forced/null, its next date, terrain zoom under it).
- Sounds are synthesized in the browser (no recordings), start only after a click or key press, fade out with
  distance (silent past ~60 m), and can be turned off with Events > "Event sounds" (remembered) or `?eventsound=0`.

Events: Merry Market + Christmas Parade (`docs/EVENTS-DECEMBER.md`), Burns Night and Oktoberfest at the Virginia Beer
Museum (`docs/EVENTS-BEER-MUSEUM.md`).

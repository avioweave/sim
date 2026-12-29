# Models (vehicles, Santa's team, trees) and the Blueprint Hold catalog

The sim's procedural models live in two versions:

- **v1**: the original low-poly models inside `web/js/vehicles.js` (car, airplane, train, canoe), `web/js/santa.js`
  (`buildSleigh`, `buildReindeer`) and the flora layer's tree generator (`web/js/trees/`).
- **v2**: detailed versions in `web/js/models/*-v2.js` with three LOD levels (near / mid / far). Same frame and API as
  v1 (forward -z, +y up, ground or rail top at y = 0), so the sim can swap them in. Parts that share a material are
  merged (`models/kit.js` `Kit`), so v2 uses fewer draw calls than v1 even with more triangles.

| model | v2 adds | v1 tris | v2 near / mid / far tris |
|---|---|---|---|
| car (`car-v2.js`) | shaped body with wheel arches, glass greenhouse and pillars, tires with five-spoke rims, head/tail/turn/reverse lamps, grille, bumpers, mirrors, door handles, panel seams, plates | 308 | 3,996 / 2,512 / 788 |
| airplane (`plane-v2.js`) | high-wing trainer lofted to published dimensions: one fuselage skin with the wraparound windshield, thin A-pillars, two front-hinged doors (windows move with them), rear side windows and the sloping rear top window cut flush into it, cabin interior; NACA 2412 wing continuous over the roof with root fillets (constant-chord inner, tapered outer panel), lift and jury struts, hinged flaps / ailerons / elevator / rudder, swept fin + dorsal fillet, tricycle gear on the published wheelbase and track with steerable nose wheel, two round cowl inlets, spinner and twisted two-blade prop, nav / double-flash strobe / beacon / tail / landing lights with night glows, pitot, stall-warning inlet, static port, com whips, transponder blade, ELT whip, fuel caps, 12 in registration marks per 14 CFR 45.25/45.29 (made-up N0WRN), five paint patterns x six palettes with seeded liveries | 348 | 9,108 / 6,702 / 4,000 / 2,312 (hero / near / mid / far, with the prop disc; 9,660 / 7,110 / 4,248 / 2,312 before the paint texture; was 4,038 / 2,696 / 1,712) |
| locomotive (`train-v2.js`) | six-axle road switcher: deck, short hood, cab with windows, long hood with doors, louvres, radiator grilles and fans, dynamic brake blister, horn, headlights, ditch lights, number boards, handrails, steps, plows, knuckle couplers, three-axle trucks, fuel tank, air reservoirs; road name WARREN VALLEY (made up) | 84 | 5,840 / 3,424 / 1,500 |
| freight cars (`train-v2.js`) | boxcar (posts, sliding door and tracks, end ribs), covered hopper (three bays, trough hatch), tank car (heads, bands, dome platform, ladders); trucks, couplers, corner ladders, brake wheel, markings | 36 | 3,436 / 2,296 / 568 (boxcar) |
| Santa (`santa-v2.js`) | face (eyes, spectacles, nose, rosy cheeks, lip), layered curly beard and moustache, fur trim on coat, cuffs and hat, belt with buckle, gloves, boots with soles and heels, drooping hat with pom-pom | 2,580 | 8,766 / 4,181 / 1,604 |
| sleigh (`santa-v2.js`) | paneled sides with scrollwork, gold trim and rub rails, tufted seat and backrest, dash board, curled runners with steel shoes, struts and knee braces, lantern with cage, sleigh bells on a strap, burlap sack with presents | 8,262 (with Santa) | 23,221 / 12,787 / 4,501 (with Santa) |
| reindeer (`santa-v2.js`) | barrel body with coat gradient and white rump, neck ruff, shaped head with ears, eyes and chin, branched antlers (brow, bez, rear, top tines), jointed legs (shoulder/thigh, knee/hock, fetlock, pastern), cloven hooves and dewclaws, harness (collar with bells, breast strap, girth, pad, back strap) | 2,136 | 6,452 / 3,340 / 1,888 |
| trees (`tree-v2.js`) | per-species bark patterns (furrowed, plated, shaggy, smooth, blocky, lenticels, patchy) with ridges in the trunk geometry, root flare, ~1.9x crown points, satellite leaf cards per cluster, one skeleton shared by near and mid | median 3,364 / 544 / 46 | median 8,476 / 2,010 / 50 |

Recount with `node tests/node/model_tris.mjs [--trees]` (no browser).

Landmark: `county-holiday-star` (`models/holiday-star.js`): the lit holiday star on a wooden pole (halyard, hanger bar) with a wire-outline star of 60 + 12 bulbs and 2 guy wires from its feet; near / far levels plus a glow card; `lit`, `hoisted` and per-part frame toggles. Model `r0` = the first build (frozen `holiday-star-r0.js`), `r1` = after Lewis's Dec 27 corrections (slim points, circle through the inner corners, no white outline in the glow, hanger a third up the top point). docs/THE-STAR.md.

## In the sim

- Santa mode draws the v2 team by default (lead reindeer at near detail, the pairs at mid, the sleigh at near);
  `?models=v1` brings back the original models for one page load (`SANTA_MODELS_DEFAULT` in `santa.js`).
  Measured with `tests/browser/santa-models.js` (SwiftShader, night, chase cam over town): v1 473 draw calls /
  27.5k triangles / 16.3 ms median frame; v2 203 calls / 56.4k triangles / 14.9 ms.
- The player airplane flies the v2 model (`Plane` in `vehicles.js` holds `planeV2LOD()`: hero under 30 m, near to
  120 m, mid to 400 m, far beyond) with the unchanged flight model. Each step `Plane.poseModel` eases the elevator,
  ailerons and rudder toward the stick and pedals, steers the nose wheel on the ground, swings the doors (O, only
  when stopped on the ground; they close by themselves if the plane rolls) and runs the lights: nav + tail and the
  landing light at night, strobes double-flashing and the beacon flashing day and night. `this.prop` is a proxy
  Object3D (tours spin it) copied into the model each frame. At night below ~150 m the landing light aims the one
  shared headlight SpotLight (`headlights.js`) down the runway. `?models=v1` (or `#models=v1`) flies the old block
  plane for one page load (`PLANE_MODELS_DEFAULT`); `buildPlaneV1()` keeps it as a builder for Blueprint Hold's v1
  row. feature/reel-activities' `aircraft/trainer.js` edits the same constructor: whichever merges second adapts.
- The v2 car and train exist with the sim's APIs (`buildCarV2().lampMats`) but are not wired into `vehicles.js`
  yet: feature/reel-engine replaces the car with the trolley.
- The v2 trees are not in the sim: the flora layer is on feature/trees. `tree-v2.js` builds from the same
  generator, atlas and seasonal material, so the forest can adopt `buildGeometryV2` per LOD bucket.

## Airplane v2 (high-wing trainer, `plane-v2.js`)

Target: look as much like the most common US four-seat high-wing trainer (the Cessna 172, the plane Lewis flies in
sims) as possible, from published numbers only, with no maker name, logo or paint scheme in the model or the UI
("high-wing trainer" on screen). Published figures used (owner's-manual three-view notes and maintenance-manual
dimensions): span 36 ft 1 in (11.0 m, over the strobes), length 26 ft 11 in (8.2 m), height 8 ft 11 in (2.72 m to
the beacon), wheelbase 65 in (1.65 m), main track 100.4 in (2.55 m), prop clearance about 11 in (model 0.35 m),
75 in prop, constant 1.63 m inner chord tapering to about 1.13 m, nose strut on the firewall, tubular spring-steel
mains. `tests/js/plane-v2.test.mjs` checks span, length, height, wheelbase, track and prop clearance.

Construction: the fuselage is one loft through monotone-cubic section curves (top, bottom, widest waterline, half
width, squareness) sampled on rings whose angles bend around the window and door outlines, so the glass and the
door openings are regions of the same skin (flush; no panels stuck on). The cowl top rises gently to the
windshield base at the firewall (y 1.95 m) and the windshield rakes up from there to the roof under the wing.
Moving parts sit on hinge pivots (`rig.hinges`: flapL/R, aileronL/R, elevatorL/R, rudder, nose; `rig.doors`: L/R);
`applyPlaneState(rig, state)` poses them and switches the lights; `planeV2LOD()` holds the four levels (switch at
30 / 120 / 400 m) and applies the state to whichever level is drawn.

Lights: red left / green right nav and white tail light steady at night; white wingtip strobes double-flash (two
50 ms flashes 140 ms apart every 1.2 s, smaller glow by day); red beacon on the fin top flashes once a second; the
landing light in the left wing leading edge. Sensors: pitot tube under the left wing, stall-warning inlet in the
left leading edge, static port on the left side of the fuselage ahead of the door, com 1 whip on the cabin top, com 2 whip on the belly,
transponder blade on the belly, ELT whip on the tail cone, a fuel cap on top of each wing.

Registration marks (14 CFR 45.25(b)(2) and 45.29, US government text, public domain): marks go horizontally on
both sides of the fuselage between the wing trailing edge and the horizontal stabilizer leading edge (or on both
sides of the fin); for fixed-wing aircraft they must be at least 12 in high (45.29(b)(1); the 2-3 in exceptions are
for older, glider, experimental/exhibition or antique cases, not a production trainer), characters two-thirds as
wide as high, strokes one-sixth of the height, gaps at least a quarter of the character width. The model uses the
fuselage option: 12 in (0.305 m) high, 8 in wide characters, 2.4 in gaps, centred at station z 1.35 m on the tail
cone above the stripes (z 0.71 to 1.99 m, between the wing trailing edge at -0.39 and the stabilizer leading edge at 3.2), laid on the
curved skin as a conformal patch. Common practice on small private planes (a general description, not traced from
any picture): high-wing trainers like this one usually carry the full-size N-number in one line along the rear
fuselage behind the rear windows and ahead of the tail; low-wing four-seaters usually do the same on the aft
fuselage between the wing and the tail, and some older or restored planes carry small marks on the fin instead.

Recognisable features matched: high strut-braced wing with constant-chord inner and tapered outer panels and red
tips; swept fin with a dorsal fillet; the rear top window sloping back and tapering to a point on the tail-cone
top, plus rear side windows tapering to a point; two-door cabin with a wide wraparound windshield and thin, slanted
A-pillars; cowl front with two round inlets beside the spinner; spring-steel mains with wheel fairings at the
published track; nose wheel under the cowl, just ahead of the firewall, at the published wheelbase; strobes, nav,
beacon and antennas in the real places.
Still off: the cowl and nose-gear details are simplified (no cowl flap or oil door seam, oleo without torque link
or shimmy damper); the fin and rudder are flat-ish airfoil slabs without the rudder horn balance; the wing has no
washout twist, no fuel vents or tie-down rings; the interior is a simple liner, panel slab and box seats; the
cheat-line paint is generic; the windshield has no visible frame trim; tailwheel conversion not built (Lewis keeps
the tricycle gear).

Flaps and control surfaces follow one plain state object (`applyPlaneState(rig, {elevator, aileron, rudder, steer,
flaps, doors, ...})`). Flaps have the type's four notches (0, 10, 20, 30 deg, `web/js/flaps.js`); besides turning on
their hinge they run aft (15 cm at full travel) and 3.5 cm down on their tracks, more of it in the first notch, so a
slot opens behind the wing like the real single-slotted flaps. The sim's flight model takes the actual flap angle:
an electric-flap motor at 3.5 deg/s, stall 48 kt clean to 40 kt at 30 deg, rotation a little sooner with 10-20 deg,
drag rising steeply past 20 deg, a warning above the flap limit speeds (110 kt for 10 deg, 85 kt beyond). Keys
F7 / ] down one notch, F6 / [ up; the multi panel's flaps lever moves one notch per push.

Liveries (`buildPlaneV2({pattern, colors, registration})`, `liveryFromSeed(seed)`): five paint patterns of our own
(stripes = the original red-over-navy cheat lines and the default, swoosh, two-tone, ribbon, chevron) in six generic
palettes (base, primary, accent). The paint is one canvas texture per livery laid on the fuselage skin and the doors'
outer skin in side-view coordinates (u along the length, v from keel to top of the local section), so it follows
the cowl, cabin and tail cone on every LOD (the far level now shows it too), moves with the doors and costs no
triangles (the old stripe ribbons were about 550 triangles at hero). Wingtips, elevator and rudder take the
primary color; swoosh also paints the fin, swoosh and two-tone paint the spinner. `liveryFromSeed` is pure
arithmetic on the seed (same seed, same plane on every visit): a pattern, a palette and a made-up mark N0 + 2 digits
+ a letter (5 characters like N0WRN, so the marks keep their place; never a real US mark). Marks take the darkest
livery color that contrasts with the base (45.21(c)). `tests/js/plane-v2.test.mjs` checks that no pattern paints
under the marks and that every palette's marks contrast.


`web/js/models/index.js` (BUILDERS: id -> params => Object3D) and `county-catalog.json` (written by
`build/models_catalog.py` from species.json) are read by Blueprint Hold through its `tools/link-county-sim.sh`
symlink to `web/js`. Rows: `county-car`, `county-airplane`, `county-canoe` (v1 only), `county-train-engine`,
`county-train-car`, `county-santa`, `county-sleigh`, `county-reindeer`, `county-sleigh-team`, `county-native-tree`
(species param) and one `county-tree-<species>` row per species. Params: `model` (v1 | v2), `lod` (auto | near |
mid | far), plus per-object ones (`seed`, `season`, `snow`, `height`, `lead`, `car`, `santa`, `track`).
Every airplane version can be compared on the `county-airplane` row (param `model`): `v1` = the block plane the
sim flew 2026-12-24..26 (`vehicles.js buildPlaneV1`), `v2-original` = plane-v2 as first built for Blueprint Hold on
2026-12-25 (frozen copy `models/plane-v2-r0.js`, commit 923004b), `v2` = the fixed plane-v2 the sim flies since
2026-12-26, `mac-r1` = the MacBook agent's round-1 trainer from 2026-12-26 (`models/trainer-mac-r1.js`, copied
unchanged from feature/trainer-mac bb6726e `web/js/aircraft/trainer.js`; `seed` 1+ picks its seeded livery).
`web/js/trees/{generator,render,phenology}.js` and `species.json` are byte-identical to feature/trees (landed early
for the catalog; nothing on master loads them otherwise).


## Steamboat (from Kognabo's Calliope Run)

The stern-wheel packet the sim's steamboat drives is the boat from **Calliope Run** by kognabo
(https://git.lewismoten.com/kognabo/calliope-run, commit 552d24d; MIT, Copyright (c) 2026 kognabo). It is vendored
unchanged as plain ES modules in `web/vendor/calliope-boat/` (types stripped mechanically; license, source paths and
the regenerate command in its `VERSION.md`, script `tools/regen-calliope-boat.mjs`).

- `web/js/boats/steamboat-model.js` `buildSteamboatModel(name)`: builds the source rig, merges every rigid part per
  material into its moving parent (hull, stern wheel, landing stage, flag, calliope hands; what moves is found by
  calling the rig's setters and diffing), scales it to 2 m per game unit (people 1.8 m; ~29 m over the wheel and the
  stage, 8.4 m beam, ~1.2 m draft) and scales the point sprites to match. 388 meshes become 30 merged meshes + 9
  instanced (passengers, calliope pipes) + 3 point clouds (stack smoke, wake, calliope steam); 12,166 triangles,
  unchanged by the merge.
- Blueprint Hold row `county-steamboat` ("Stern-wheel steamboat (from Kognabo Calliope Run)", v1 only). Params:
  `name` (boards; default "Massanutten Lark", made up), `stage`, `passengers` (0-26), `smoke`, `calliope`.
  Blueprint Hold links only `web/js`, so the boat is imported through the tracked symlink
  `web/js/boats/calliope-boat -> ../../vendor/calliope-boat` (same relative URL in both apps; no Blueprint Hold change).
- The vehicle (`web/js/boats/steamboat.js`, docs/CONTROLS.md): far LOD hides the passengers beyond 350 m and the
  smoke, wake and steam beyond 1.5 km. The calliope sound (`boats/calliope-audio.js`) is our own Web Audio synth
  (voice recipe from the Calliope Run README: two detuned saws scooping up into the pitch, a puff of noise as the
  valve opens) playing "Daisy Bell" (Harry Dacre, 1892, public domain); no recordings.


## Landmark models

- `county-lone-pine` (`models/lone-pine.js`): the Lone Pine, built with the tree library (white pine colours, needle atlas, seasonal material). Levels hero / mid / far / impostor: 5,290 / 1,676 / 254 / 2 triangles, one draw call per level. Facts and lidar: docs/LANDMARKS.md.



Landmark: `county-silk-mill-water-tower` (`models/water-tower.js`): the Old Silk Mill water tower (1922), sized from the lidar; hero / mid / far / impostor 4,184 / 1,404 / 526 / 134 triangles, one vertex-coloured material; params legs, heights, radii, paint. docs/SILK-MILL-WATER-TOWER.md.



Easter egg: `county-gold-toilet` (`models/gold-toilet.js`): the traveling gold toilet, a generic two-piece toilet spray-painted gold (real size 0.44 x 0.71 x 0.79 m); near / mid / far 2,052 / 854 / 52 triangles, one gold material; params lid, sign, glint, paint seed. MIT, no organization named. docs/GOLD-TOILET.md.

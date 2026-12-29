#!/usr/bin/env python3
"""Writes web/js/models/county-catalog.json: the Blueprint Hold rows for the sim's models (vehicles, Santa's team and
one row per tree species from web/js/trees/species.json, plus a generic tree with a species param). Blueprint Hold
reads the file through its tools/link-county-sim.sh symlink; web/js/models/index.js has the matching BUILDERS.
Run after adding a species or a model:  python3 build/models_catalog.py"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, '..', 'web', 'js')
SPECIES = json.load(open(os.path.join(WEB, 'trees', 'species.json')))['species']

MODEL = {'type': 'string', 'enum': ['v1', 'v2'], 'default': 'v1',
         'description': "v1 = the model the sim draws today; v2 = the detailed version (more parts, LOD levels)."}
MODEL_V1 = {'type': 'string', 'enum': ['v1'], 'default': 'v1', 'description': 'Only the sim model exists so far.'}
LOD = {'type': 'string', 'enum': ['auto', 'near', 'mid', 'far'], 'default': 'auto',
       'description': "Level of detail: auto switches by camera distance (THREE.LOD, v2); near / mid / far pin one level (v1 trees: the flora layer's LOD 0 / 1 / 2)."}
SEED = {'type': 'integer', 'minimum': 0, 'maximum': 9999, 'default': 7,
        'description': 'Tree variant (the sim hashes species, LOD and variant into the generator seed).'}
SEASON = {'type': 'string', 'enum': ['spring', 'flowering', 'summer', 'fall', 'winter'], 'default': 'summer',
          'description': "Phenology date from the species table (leaf-out, bloom, fall color, bare)."}
SNOW = {'type': 'boolean', 'default': False, 'description': 'Snow on the upward faces (the sim\'s winter setting).'}
TRACK = {'type': 'boolean', 'default': True, 'description': 'v2: stand it on a short display track (rails, tie plates, ties, ballast).'}
SRC = 'county-sim (Warren County Drive & Fly)'
V2_READY = True    # v2 builders exist (web/js/models/*-v2.js)
if not V2_READY:
    MODEL = {**MODEL_V1, 'description': 'The model the sim draws today.'}
    LOD = {**LOD, 'description': 'Level of detail (v1 trees: near / mid / far = the flora layer LOD 0 / 1 / 2; auto = near).'}


def schema(**props):
    return {'type': 'object', 'properties': props, 'additionalProperties': False}


def row(id_, name, file, fn, desc, tags, props):
    # "... v2 adds ...": the v1 text is the seeded description; the v2 sentence rides in v2_description, which the
    # Blueprint Hold version-2 update (tools/county-sim-v2.mjs there) appends when it bumps the row to model v2
    v1, _, v2 = desc.partition(' v2 ')
    r = {'id': id_, 'name': name, 'source_file': file, 'source_function': fn, 'description': v1.strip(),
         'tags': ['county-sim'] + tags, 'param_schema': schema(**props)}
    if V2_READY and v2 and props.get('model') is MODEL:
        r['v2_description'] = 'v2 ' + v2.strip()
    return r


objects = [
    row('county-car', 'Car (Drive & Fly player car)', 'web/js/vehicles.js', 'Car',
        "The car you drive in the Warren County sim: a red sedan, 4.4 m long. v2 adds a shaped body with wheel arches, "
        "rims and tires, glass, head/tail lamps, mirrors, door seams, bumpers and plates.",
        ['vehicle', 'car', 'road'], {'model': MODEL, 'lod': LOD}),
    row('county-airplane', 'High-wing trainer airplane', 'web/js/vehicles.js', 'Plane',
        "The sim's airplane (a four-seat high-wing trainer, generic paint): 11 m span. v2 is "
        "lofted to published trainer dimensions: one continuous fuselage skin with the wraparound windshield, thin "
        "posts, two front-hinged doors and the rear window cut flush into it; constant-chord inner and tapered outer "
        "wing over the cabin roof, lift struts, swept fin with dorsal fillet, hinged flaps, ailerons, elevator and "
        "rudder, spring-steel mains and steerable nose wheel with fairings, two round cowl inlets, nav, double-flash "
        "strobe, beacon, tail and landing lights, pitot, stall-warning inlet, static port, antennas, fuel caps, and "
        "12-inch registration marks placed per 14 CFR 45.25 (made-up N0WRN).",
        ['vehicle', 'aircraft', 'airplane'],
        {'model': {**MODEL, 'enum': ['v1', 'v2-original', 'v2', 'mac-r1'],
                   'description': "Every airplane version, to compare: v1 = the block plane the sim flew 2026-12-24 to "
                                  "12-26 (vehicles.js buildPlaneV1); v2-original = plane-v2 as first built for Blueprint "
                                  "Hold on 2026-12-25 (frozen plane-v2-r0.js, commit 923004b); v2 = the fixed plane-v2 "
                                  "the sim flies since 2026-12-26; mac-r1 = the MacBook agent's round-1 trainer from "
                                  "2026-12-26 (feature/trainer-mac bb6726e aircraft/trainer.js, copied unchanged)."},
         'seed': {'type': 'integer', 'minimum': 0, 'maximum': 9999, 'default': 0,
                  'description': "v2 and mac-r1: 0 = the default livery, 1+ = a seeded livery (pattern, colors, made-up mark); v2: liveryFromSeed in plane-v2.js."},
         'lod': {**LOD, 'enum': ['auto', 'hero', 'near', 'mid', 'far'],
                 'description': "Level of detail: auto switches by camera distance (v2: hero under 30 m, near to 120 m, "
                                "mid to 400 m, far beyond); hero / near / mid / far pin one level."},
         'doorsOpen': {'type': 'number', 'minimum': 0, 'maximum': 1, 'default': 0,
                       'description': 'v2: both cabin doors, 0 closed .. 1 open (hinged at the front edge).'},
         'flaps': {'type': 'number', 'minimum': 0, 'maximum': 30, 'default': 0, 'description': 'v2: flap angle, degrees.'},
         'lights': {'type': 'boolean', 'default': False,
                    'description': 'v2: night glows on (nav, strobes, beacon, landing light).'}}),
    row('county-canoe', 'Canoe with paddler', 'web/js/vehicles.js', 'Canoe',
        "The South Fork Shenandoah canoe: a 5 m green hull, bench, paddler and paddle, as drawn in the sim.",
        ['vehicle', 'boat', 'river'], {'model': MODEL_V1}),
    row('county-train-engine', 'Diesel locomotive', 'web/js/vehicles.js', 'Train (cars[0])',
        "The locomotive at the head of the sim's freight train (20 m). v2 is a generic road-switcher: long hood with "
        "louvres and radiator fans, cab with windows, two three-axle trucks, couplers, handrails, steps and ladders, "
        "headlights and ditch lights, fuel tank, made-up road name.",
        ['vehicle', 'train', 'rail', 'locomotive'], {'model': MODEL, 'lod': LOD, 'track': TRACK}),
    row('county-train-car', 'Freight car', 'web/js/vehicles.js', 'Train (cars[1..4])',
        "One of the four freight cars behind the sim's locomotive (16 m; car 0-3 picks the color the sim cycles). "
        "v2 gives each a real type: boxcar, covered hopper, tank car, second boxcar, with trucks, couplers, ladders, "
        "brake wheel and generic markings.",
        ['vehicle', 'train', 'rail', 'freight'],
        {'model': MODEL, 'lod': LOD, 'track': TRACK, 'car': {'type': 'integer', 'minimum': 0, 'maximum': 3, 'default': 0,
                                             'description': 'Which car in the consist (0 = right behind the engine).'}}),
    row('county-santa', 'Santa (seated)', 'web/js/santa.js', 'buildSleigh().santa',
        "Santa from the sim's Christmas mode, seated with the reins. v2 adds a face (eyes, cheeks, nose), a full "
        "layered beard and moustache, fur trim on coat and hat, belt with buckle, gloves, boots and a drooping hat.",
        ['character', 'christmas', 'santa'], {'model': MODEL, 'lod': LOD}),
    row('county-sleigh', "Santa's sleigh", 'web/js/santa.js', 'buildSleigh',
        "The sleigh from the sim's Christmas mode with Santa, the sack of presents, sleigh bells and a dash lantern. "
        "v2 adds paneled sides with scrollwork, curled runners on struts, a tufted seat, dashboard and a fuller sack.",
        ['vehicle', 'christmas', 'sleigh'],
        {'model': MODEL, 'lod': LOD, 'santa': {'type': 'boolean', 'default': True, 'description': 'Include Santa (v2; v1 always seats him).'}}),
    row('county-reindeer', 'Reindeer', 'web/js/santa.js', 'buildReindeer',
        "A reindeer from the sleigh team; lead = the red-nosed lead reindeer. v2 adds jointed legs (shoulder, knee, "
        "fetlock, cloven hooves), a shaped head with ears, branched antlers, a neck ruff and a harness with bells.",
        ['animal', 'christmas', 'reindeer'],
        {'model': MODEL, 'lod': LOD, 'lead': {'type': 'boolean', 'default': False, 'description': 'Red glowing nose (the lead reindeer).'}}),
    row('county-sleigh-team', 'Sleigh and reindeer team', 'web/js/santa.js', 'buildSleigh + buildReindeer',
        "The whole Christmas team standing on a straight trail: the red-nosed lead, four pairs and the sleigh, spaced as "
        "in santachain.js. v2 uses the detailed models plus traces and reins.",
        ['christmas', 'sleigh', 'reindeer', 'composite'], {'model': MODEL, 'lod': LOD}),
    # Christmas parade set (events/merry-market.js): our own procedural models, MIT
    row('county-parade-float', 'Christmas parade float (generic themes)', 'web/js/models/parade-floats.js', 'paradeFloat',
        "A holiday parade float as the sim's Christmas Parade draws it: a pickup pulling a decorated flatbed (8 m deck, "
        "shimmering skirt, garland, a string of coloured bulbs with glow) carrying one generic theme: winter (snowmen, "
        "flake stars), gifts (wrapped boxes), gingerbread house, a lit tree, candy (canes and lollipops) or Santa's "
        "sleigh with Santa waving. No names, logos or lettering. Our own procedural model; license MIT.",
        ['christmas', 'parade', 'float', 'event', 'mit'],
        {'model': MODEL_V1,
         'theme': {'type': 'string', 'enum': ['winter', 'gifts', 'gingerbread', 'tree', 'candy', 'santa'], 'default': 'winter',
                   'description': 'What rides on the deck.'},
         'seed': {'type': 'integer', 'minimum': 0, 'maximum': 99, 'default': 1, 'description': 'Picks the pickup colour.'}}),
    row('county-fire-engine-parade', 'Fire engine (parade, generic markings)', 'web/js/models/parade-floats.js', 'fireTruck',
        "A generic red fire engine for the Christmas Parade: extruded cab-forward body with windows, reflective band, "
        "compartment doors, three axles, an optional roof ladder and a red/white light bar that flashes in the sim. "
        "No department name or lettering. Our own procedural model; license MIT.",
        ['parade', 'fire', 'vehicle', 'event', 'mit'],
        {'model': MODEL_V1,
         'ladder': {'type': 'boolean', 'default': True, 'description': 'Ladder on the roof.'},
         'flash': {'type': 'boolean', 'default': True, 'description': 'Still frame with the red heads lit (off = white heads lit).'}}),
    row('county-classic-car', 'Classic car (1950s-style sedan)', 'web/js/models/parade-floats.js', 'classicCar',
        "A generic 1950s-style two-tone sedan with tail fins, chrome bumpers and side spear, whitewall tires and a "
        "wreath on the grille, as it rides in the sim's Christmas Parade. Not a copy of any make or model. Our own "
        "procedural model; license MIT.",
        ['parade', 'car', 'vehicle', 'classic', 'event', 'mit'],
        {'model': MODEL_V1,
         'color': {'type': 'integer', 'minimum': 0, 'maximum': 6, 'default': 0,
                   'description': 'Body colour: 0 seafoam, 1 red, 2 cream, 3 navy, 4 pink, 5 black, 6 green (white roof).'}}),
    row('county-marching-band', 'Marching band block', 'web/js/models/marching-band.js', 'marchingBand',
        "A marching band block for the Christmas Parade: a drum major with mace out front, then rows of bandsmen in a "
        "generic uniform (jacket, white cross belt, shako with plume): brass in front, snare and bass drums behind, "
        "sousaphones last. Every member is an instance; the legs swing in step in the sim. No school name, letters or "
        "crest. Our own procedural model; license MIT.",
        ['parade', 'band', 'people', 'music', 'event', 'mit'],
        {'model': MODEL_V1,
         'rows': {'type': 'integer', 'minimum': 2, 'maximum': 12, 'default': 6, 'description': 'Rows including the drum major row.'},
         'cols': {'type': 'integer', 'minimum': 1, 'maximum': 8, 'default': 4, 'description': 'Members per row.'},
         'jacket': {'type': 'string', 'enum': ['#7d1420', '#1d2d5a', '#1f4d2e', '#3b3b3f'], 'default': '#7d1420', 'description': 'Uniform jacket colour.'},
         'step': {'type': 'number', 'minimum': 0, 'maximum': 1, 'default': 0.25, 'description': 'Stride phase of the still frame.'}}),
]
objects.append(row(
    'county-red-kettle', 'Red kettle stand (generic)', 'web/js/events/red-kettles.js', 'redKettle',
    "A generic holiday donation kettle: a plain red kettle with a slotted lid and wire bail hanging from a black "
    "tripod stand, a small brass hand bell, and (optional) a low-poly bell ringer in a dark winter coat, red apron and "
    "knit hat, ringing the bell. No charity shield, logo, name or sign text. In the sim it stands beside the main "
    "store doors at the shopping centers from the day after Thanksgiving through December 24 (10 am to 6 pm), and on "
    "the town square on the first Saturday of December. License: MIT (county-sim).",
    ['prop', 'holiday', 'christmas', 'front-royal', 'mit'],
    {'model': MODEL_V1,
     'ringer': {'type': 'boolean', 'default': True, 'description': 'Include the bell ringer (without one the bell rests on the lid).'},
     'lod': {'type': 'string', 'enum': ['near', 'far'], 'default': 'near', 'description': 'near = full detail; far = fewer segments, no chain or bail.'}}))



objects.append(row(
    'county-holiday-star', "The Star (Front Royal's lit holiday star)", 'web/js/models/holiday-star.js', 'holidayStar',
    "The lit star at the south end of Front Royal, near the Front Royal Plaza. Per the Northern Virginia Daily (Dec 17, "
    "2018), a local steelworker built it in the 1960s from tubing scraps and lights after his crew finished "
    "building the Front Royal Plaza; it is lit every Christmas season. Built here as a tapered dark round wooden pole "
    "with a halyard down its back and a hanger bar a third of the way up the top point, and a flat wire-outline star hoisted on it: 60 bulbs "
    "on the outline (one on every tip and inner corner, 5 between), slim points, a centre circle through all five "
    "inner corners with 12 bulbs, a ring triangle and arm-to-foot wires, and 2 ground guy wires from the star's foot tips. Shape from the owner's "
    "description of a reference photo (photo not copied); sizes are estimates (star 2.75 m tall, centre 8.5 m up).",
    ['landmark', 'christmas', 'lights', 'front-royal'],
    {'model': {'type': 'string', 'enum': ['r0', 'r1'], 'default': 'r1',
               'description': "r0 = the first build as shown on 2026-12-26 (frozen holiday-star-r0.js, master 6824393: "
                              "wide points, small centre circle with rods out to the inner corners, a white star outline "
                              "in the glow); r1 = the star after Lewis's Dec 27 corrections, what the sim draws "
                              "(holiday-star.js). r0 ignores the params r1 added (inner, ringR, ringInset, hangerAt, hangerW) and "
                              "innerRods, so it always shows as first built."},
     'lod': {**LOD, 'enum': ['auto', 'near', 'far'], 'description': 'auto switches at 250 m; near / far pin one level.'},
     'lit': {'type': 'boolean', 'default': True, 'description': 'Bulbs and glow on (Christmas-season nights in the sim).'},
     'hoisted': {'type': 'boolean', 'default': True, 'description': 'Star hung on the pole (in season); off = bare pole, halyard and hanger bar.'},
     'centreH': {'type': 'number', 'minimum': 4, 'maximum': 16, 'default': 8.5, 'description': 'Star centre above ground, m (estimate).'},
     'starR': {'type': 'number', 'minimum': 0.8, 'maximum': 3, 'default': 1.52, 'description': 'Star outer radius, m (estimate; height = 1.81 x radius).'},
     'inner': {'type': 'number', 'minimum': 0.2, 'maximum': 0.55, 'default': 0.32, 'description': "Inner corners' radius / outer radius: lower = slimmer points (r1 0.32 after Lewis's \"the points have a thinner base\"; r0 and a regular star 0.4 / 0.38)."},
     'ringR': {'type': 'number', 'minimum': 0, 'maximum': 1, 'default': 0, 'description': 'Centre circle radius, m. 0 = auto: the circle runs through all five inner corners (0.49 m at the defaults; r0 used 0.25).'},
     'ringInset': {'type': 'number', 'minimum': 0, 'maximum': 0.3, 'default': 0.11, 'description': 'How far inside the circle rod its 12 bulbs sit, m (keeps them off the inner-corner bulbs).'},
     'guys': {'type': 'integer', 'minimum': 0, 'maximum': 2, 'default': 2, 'description': "Ground guy wires from the star's foot tips."},
     'perSide': {'type': 'integer', 'minimum': 2, 'maximum': 12, 'default': 7, 'description': 'Bulbs per outline side counting both corner bulbs (7 = 60 on the outline).'},
     'ring': {'type': 'integer', 'minimum': 0, 'maximum': 24, 'default': 12, 'description': 'Bulbs in the centre circle.'},
     'armWires': {'type': 'boolean', 'default': True, 'description': 'Wire from each side-arm tip to the foot tip below it (interpretation).'},
     'innerRods': {'type': 'boolean', 'default': False, 'description': 'Rods from the centre circle to the 5 inner corners (r0 reading; only draws when ringR is set smaller than the corners).'},
     'tipSpokes': {'type': 'boolean', 'default': False, 'description': 'Rods from the centre to the 5 tips (earlier reading).'},
     'ringTriangle': {'type': 'boolean', 'default': True, 'description': 'Rod triangle holding the centre circle (interpretation).'},
     'hanger': {'type': 'boolean', 'default': True, 'description': 'Crossbar fixed to the pole, the hang point (interpretation).'},
     'hangerAt': {'type': 'number', 'minimum': 0, 'maximum': 0.9, 'default': 0.3333, 'description': "How far up the top point the crossbar sits, from the point's base (0) to its tip (1). Lewis: \"a third up into the top point\". The pole ends just above it."},
     'hangerW': {'type': 'number', 'minimum': 0, 'maximum': 1.5, 'default': 0, 'description': 'Crossbar width, m. 0 = auto: as wide as the top point at that height (0.38 m at the defaults; r0 used 0.65 m).'},
     'halyard': {'type': 'boolean', 'default': True, 'description': 'Hoist line down the back of the pole to a cleat (owner\'s interpretation).'}}))



# Burns Night piper (events/burns-night.js): our own procedural model, MIT
objects.append(row(
    'county-piper', 'Highland piper (generic tartan)', 'web/js/models/piper.js', 'piper',
    "A standing Highland piper as the sim's Burns Night shows him outside the Virginia Beer Museum: kilt in a generic "
    "red tartan of our own (red ground, green and navy bands, thin white and yellow lines; not any clan's tartan and "
    "no claim to one), dark doublet, white sporran, cream hose with red flashes, black brogues and a glengarry; "
    "playing a set of Highland pipes: tartan-covered bag under the left arm, two tenor drones and a bass drone over "
    "the left shoulder with ivory-coloured mounts, blowpipe and chanter. Sways and taps in the sim. Our own "
    "procedural model; license MIT.",
    ['people', 'music', 'bagpipes', 'scottish', 'event', 'mit'],
    {'model': MODEL_V1,
     'playing': {'type': 'boolean', 'default': True, 'description': 'With the pipes (off = standing piper without the instrument).'},
     'sway': {'type': 'number', 'minimum': 0, 'maximum': 10, 'default': 0, 'description': 'Time in seconds for the still frame of the sway.'}}))



objects.append(row(
    'county-steamboat', 'Stern-wheel steamboat (from Kognabo Calliope Run)', 'web/js/boats/steamboat-model.js',
    'buildSteamboatModel',
    "The river steamboat in the Warren County sim: the stern-wheel packet from Kognabo's game Calliope Run "
    "(git.lewismoten.com/kognabo/calliope-run, MIT, Copyright (c) 2026 kognabo), built from three.js primitives: hull "
    "with boot-topping, cargo on the main deck, cabin and promenade, texas and pilot house, two stacks, open stern wheel, "
    "landing stage, calliope, flag and passengers. Vendored unchanged (web/vendor/calliope-boat); the sim merges its "
    "rigid parts per material and scales it to 2 m per game unit (about 29 m over the wheel and stage, 8.4 m beam). "
    "The name on the boards is made up.",
    ['vehicle', 'boat', 'river', 'steamboat', 'kognabo'],
    {'model': MODEL_V1,
     'name': {'type': 'string', 'maxLength': 40, 'default': 'Massanutten Lark', 'description': 'Name painted on the boards (made up by default).'},
     'stage': {'type': 'boolean', 'default': False, 'description': 'Landing stage swung down over the bow.'},
     'passengers': {'type': 'integer', 'minimum': 0, 'maximum': 26, 'default': 12, 'description': 'People at the rail.'},
     'smoke': {'type': 'boolean', 'default': True, 'description': 'Smoke from the stacks (a still plume).'},
     'calliope': {'type': 'boolean', 'default': False, 'description': 'Calliope playing: pipes glowing and steam over them.'}}))



# Oktoberfest beer-garden tent (events/oktoberfest.js): our own procedural model, MIT
objects.append(row(
    'county-beer-garden-tent', 'Beer-garden tent with tables and bunting', 'web/js/models/beer-garden-tent.js', 'beerGardenTent',
    "The Oktoberfest tent as the sim sets it up behind the Virginia Beer Museum: a white frame tent with a gable roof "
    "(eaves 2.4 m, ridge 3.6 m), open sides with a valance, beer-garden tables with two benches each, and pennant "
    "bunting along both eaves in a generic blue-and-white lozenge (Bavarian diamond) pattern. No logos, brewery or "
    "brand names, no lettering. Our own procedural model; license MIT.",
    ['event', 'tent', 'oktoberfest', 'furniture', 'mit'],
    {'model': MODEL_V1,
     'length': {'type': 'number', 'minimum': 4, 'maximum': 20, 'default': 10, 'description': 'Tent length, m.'},
     'width': {'type': 'number', 'minimum': 3, 'maximum': 10, 'default': 6, 'description': 'Tent width, m.'},
     'tables': {'type': 'integer', 'minimum': 0, 'maximum': 8, 'default': 4, 'description': 'Tables (with benches) inside.'},
     'bunting': {'type': 'boolean', 'default': True, 'description': 'Blue-and-white pennants along the eaves.'}}))



objects.append(row(
    'county-lone-pine', 'The Lone Pine (Front Royal landmark white pine)', 'web/js/models/lone-pine.js', 'lonePine',
    "The Lone Pine: the Eastern White Pine (Pinus strobus) that stands alone in a clearing on the ridge above Front "
    "Royal, beside Skyline Drive near mile 3.8 in Shenandoah National Park; Front Royal's Earth Day, Lone Pine Day, is "
    "named for it. Sized from USGS 3DEP lidar (2020): 26.5 m tall, crown 11 m, streaming south-east like a flag on the "
    "windy ridge; trunk 36 in at breast height (Town of Front Royal). Built with the sim's tree library (white pine "
    "colors, needle atlas, seasonal material): straight trunk with a clear lower third and dead stubs, nine tiers of "
    "long level limbs with upturned tips, layered needle pads, a broad flattened top. Levels: hero, mid, far and a "
    "camera-facing impostor card for town and air views.",
    ['tree', 'landmark', 'conifer', 'white-pine', 'front-royal'],
    {'model': MODEL_V1,
     'lod': {**LOD, 'enum': ['auto', 'hero', 'mid', 'far', 'impostor'],
             'description': 'auto switches by distance (hero to 150 m, mid to 700 m, far to 2.5 km, impostor beyond); the others pin one level.'},
     'season': {**SEASON, 'enum': ['spring', 'summer', 'fall', 'winter'], 'default': 'spring',
                'description': 'Phenology date: spring = late April (Lone Pine Day), summer, fall, winter.'},
     'snow': SNOW}))




objects.append(row(
    'county-school-bus', 'School bus (generic)', 'web/js/models/school-bus.js', 'schoolBus',
    "A generic full-size conventional school bus (hood in front of the windshield), about 11.6 m long, 2.44 m wide "
    "and 3.1 m to the roof, built in code: body lofted from rounded sections, skirt and fenders cut for the wheel "
    "arches, standard school-bus yellow with black rub rails, bumpers and window frames, split-sash side windows, "
    "two-leaf entrance door on the right, eight-way warning lamps, crossview mirrors, roof hatches, single front and "
    "dual rear wheels. 'SCHOOL BUS' on the front and rear header only: no district name, number or logo. Used by the "
    "Camping for Hunger event, ready for ordinary school buses. Sizes are typical published figures, not one maker's "
    "model. License: MIT (county-sim).",
    ['vehicle', 'bus', 'school-bus', 'road', 'mit'],
    {'model': MODEL_V1,
     'lod': {**LOD, 'description': 'auto switches by distance (near to 45 m, mid to 160 m, far beyond); near / mid / far pin one level.'},
     'length': {'type': 'number', 'minimum': 8, 'maximum': 12.8, 'default': 11.6, 'description': 'Bumper to bumper, m (8-9 m reads as a shorter route bus).'},
     'color': {'type': 'string', 'default': '#f5b400', 'description': 'Body color (hex); default school-bus yellow.'},
     'lettering': {'type': 'boolean', 'default': True, 'description': "'SCHOOL BUS' on the front and rear header panels."},
     'stopArm': {'type': 'string', 'enum': ['folded', 'out'], 'default': 'folded', 'description': 'Stop arm on the left side: folded flat or swung out.'},
     'flashers': {'type': 'string', 'enum': ['off', 'amber', 'red'], 'default': 'off', 'description': 'Eight-way warning lamps.'},
     'interior': {'type': 'number', 'minimum': 0, 'maximum': 1, 'default': 0, 'description': 'Warm cabin glow through the windows (night).'}}))



objects.append(row(
    'county-camping-for-hunger', 'Camping for Hunger setup', 'web/js/events/camping-for-hunger.js', 'CampingForHunger',
    "The November food drive at the Royal Plaza Shopping Center in Front Royal, where a local radio station "
    "broadcasts around the clock for a week from a school bus and collects food: the generic school bus with a "
    "broadcast mast on the roof and a side banner, a 3 m pop-up canopy, three folding tables with boxes, stacks of "
    "donation boxes, a pallet of canned-goods cases that grows over the week, a portable light tower and two donor "
    "cars, in the sim's layout (bus at the origin, nose -x). Banners say only 'CAMPING FOR HUNGER - FOOD DRIVE - "
    "DONATE HERE'; no station name or logos. License: MIT (county-sim).",
    ['event', 'composite', 'school-bus', 'front-royal', 'november', 'mit'],
    {'model': MODEL_V1,
     'day': {'type': 'integer', 'minimum': 0, 'maximum': 5, 'default': 3, 'description': 'Day of the drive, 0 = Monday .. 5 = Saturday (pallet height).'},
     'night': {'type': 'boolean', 'default': False, 'description': 'Night: bus windows, light tower and canopy lamp glow, lit pool on the ground.'},
     'cars': {'type': 'boolean', 'default': True, 'description': 'Include the two donor cars.'},
     'time': {'type': 'number', 'minimum': 0, 'maximum': 200, 'default': 12, 'description': 'Seconds into the donor-car loop (where the cars are).'}}))



species_enum = [s['key'] for s in SPECIES]
# bark words for the v2 descriptions (same table as web/js/models/tree-v2.js BARK_TYPE)
BARK_WORD = {}
for line in open(os.path.join(WEB, 'models', 'tree-v2.js')):
    line = line.strip()
    if line.startswith(('white_oak:', 'red_maple:', 'shagbark:', 'redbud:', 'blackgum:', 'virginia_pine:', 'crape_myrtle:')):
        for part in line.rstrip(',').split(','):
            if ':' in part:
                k, v = part.split(':')
                BARK_WORD[k.strip()] = v.strip().strip("'")
objects.append(row(
    'county-native-tree', 'Procedural tree (any species)', 'web/js/trees/generator.js', 'generateTree + buildGeometry',
    "The sim's procedural tree generator: seeded branching skeleton (pipe-model radii) with leaf cards, per-species "
    "crown form, bark color and seasonal colors from the FIA/NPN species table. Pick a species, variant seed, LOD "
    "and season. v2 adds bark texture with ridges, root flare, smoother taper, twig sprays and denser leaf clusters.",
    ['tree', 'plant', 'procedural', 'seeded'],
    {'model': MODEL, 'species': {'type': 'string', 'enum': species_enum, 'default': 'white_oak', 'description': 'Species key (species.json).'},
     'seed': SEED, 'lod': LOD, 'season': SEASON, 'snow': SNOW,
     'height': {'type': 'number', 'minimum': 2, 'maximum': 45, 'description': "Height in meters (default: the species' mean)."}}))
for s in SPECIES:
    origin = 'planted (non-native) yard tree' if s.get('planted') else 'native'
    objects.append(row(
        'county-tree-' + s['key'].replace('_', '-'), f"{s['common']} ({s['latin']})", 'web/js/trees/generator.js',
        'generateTree + buildGeometry',
        f"{s['common']} as the sim grows it: {s['form'].replace('_', ' ')} crown form, {s['card']} leaves, "
        f"{s['height_m'][0]}-{s['height_m'][1]} m tall, {origin}. {(s.get('note', '').capitalize() + '.') if s.get('note') else ''}".strip()
        + f" v2 adds {BARK_WORD.get(s['key'], 'textured')} bark with ridges in the trunk, a root flare, denser leaf clusters and LOD levels.",
        ['tree', 'plant', 'procedural', 'seeded', 'native' if s.get('native') else 'planted',
         'conifer' if s['kind'] != 'broad' else 'broadleaf'],
        {'model': MODEL, 'seed': SEED, 'lod': LOD, 'season': SEASON, 'snow': SNOW}))

objects.append(row(
    'county-silk-mill-water-tower', 'Old Silk Mill water tower (1922)', 'web/js/models/water-tower.js', 'waterTower',
    "The elevated steel water tank of the old silk mill on East 6th Street, Front Royal, built in 1922 by the Chicago "
    "Bridge and Iron Works for the silk mill (Virginia Department of Historic Resources, Town of Front Royal Historic "
    "Resources Survey Report, 1995). Sized from USGS 3DEP lidar (2020, tile 17spd425110): roof top 31.6 m, tank about "
    "5.6 m across with its eave at 29.6 m, balcony at 24.6 m, struts at about 8.2 and 16.4 m, four battered legs about "
    "5.5 m out at the ground. Procedural: lathed tank with an ellipsoidal bottom, conical roof and finial, legs on "
    "concrete piers, X rods in every panel, riser, balcony with railing, ladder and roof hatch, weathered rust-brown "
    "paint in vertex colours, no lettering. Bottom depth, riser, rods, railing, ladder and finial are estimates. "
    "Levels: hero, mid, far, impostor (4,184 / 1,404 / 526 / 134 triangles).",
    ['landmark', 'water-tower', 'historic', 'front-royal', 'procedural'],
    {'model': MODEL_V1,
     'lod': {'type': 'string', 'enum': ['auto', 'hero', 'mid', 'far', 'impostor'], 'default': 'auto',
             'description': 'auto switches at 150 m / 700 m / 3 km; the others pin one level.'},
     'legs': {'type': 'integer', 'minimum': 0, 'maximum': 8, 'default': 4, 'description': 'Leg count (lidar: 4; 0 = ground standpipe).'},
     'baseH': {'type': 'number', 'minimum': 4, 'maximum': 50, 'default': 24.6, 'description': 'Balcony / tank base height, m (lidar).'},
     'shellR': {'type': 'number', 'minimum': 1, 'maximum': 15, 'default': 2.8, 'description': 'Tank radius, m (lidar eave 2.78-2.91).'},
     'shellH': {'type': 'number', 'minimum': 1, 'maximum': 25, 'default': 5.0, 'description': 'Tank side height, m (lidar).'},
     'roofRise': {'type': 'number', 'minimum': 0.2, 'maximum': 8, 'default': 2.2, 'description': 'Eave to roof apex, m (lidar cone fit).'},
     'footR': {'type': 'number', 'minimum': 1, 'maximum': 20, 'default': 5.5, 'description': 'Leg foot distance from the axis, m (lidar 5.2-5.4 on two legs).'},
     'bottomD': {'type': 'number', 'minimum': 0, 'maximum': 10, 'default': 1.5, 'description': 'Suspended bottom depth, m (estimate).'},
     'paint': {'type': 'string', 'default': '#7b4f3a', 'description': 'Paint colour (weathered rust-brown, from the 2022 aerial).'}}))


objects.append(row(
    'county-gold-toilet', 'Traveling gold toilet (the golden throne)', 'web/js/models/gold-toilet.js', 'goldToilet',
    "A generic two-piece toilet spray-painted metallic gold, the kind a local charity fundraiser parks in front of a "
    "business and moves from place to place (the sim's weekly easter egg). Real size 0.44 x 0.71 x 0.79 m: waisted "
    "pedestal bowl with an elongated rim and inner bowl, seat ring, lid hinged at the back (down or up against the "
    "tank), soft-cornered tank and lid, flush lever, bolt caps, all smooth superellipse lofts; glossy gold paint, "
    "slightly uneven (patchy coat, thin paler spots). Optional sign stake, plain or 'Flush for a cause'. Generic: no "
    "organization name, logo or trademark. MIT (county-sim). Levels near / mid / far: 2,052 / 854 / 52 triangles.",
    ['landmark', 'easter-egg', 'generic', 'mit', 'front-royal', 'procedural'],
    {'model': {'type': 'string', 'enum': ['v1', 'v2', 'v3'], 'default': 'v1',
               'description': "v1 = the first gold toilet (2026-12-26: elongated bowl, seat and lid, bright gold; "
                              "frozen gold-toilet-r0.js, commit 50ff7b9); v2 = the golden throne after Lewis's "
                              "description of the real one, as first shipped (frozen gold-toilet-r1.js); v3 = the "
                              "sim's model since the polish after his first live look (gold-toilet.js)."},
     'lod': {'type': 'string', 'enum': ['auto', 'near', 'mid', 'far'], 'default': 'auto',
             'description': 'auto switches at 25 m / 120 m / 600 m (nothing beyond: the sim shows a glint); the others pin one level.'},
     'planting': {'type': 'string', 'enum': ['2021', '2022'], 'default': '2021',
                  'description': "v2: 2021 = white flowers with purple centres on green leaves in the bowl, weeds and red "
                                 "frilly flowers in the tank; 2022 = one big red-leafed plant taller than the tank, black "
                                 "trays of white-flowered starter plants over the tank. The sim uses 2021 in odd years, "
                                 "2022 in even years."},
     'tankLid': {'type': 'string', 'enum': ['leaned', 'none'], 'default': 'leaned',
                 'description': 'v2 only: the tank lid stood against the side of the tank, or gone (v3 has no lid).'},
     'seat': {'type': 'boolean', 'default': False, 'description': 'v2: an open seat ring (no lid) on the rim.'},
     'notice': {'type': 'string', 'enum': ['holder', 'stake', 'none'], 'default': 'holder',
                'description': "The laminated notice (\"GOLDEN THRONE\", \"You've been honored!\"): on a wire card holder "
                               "in the tank (dark rod, two rings 8 in apart, the empty one 16 in above the tank), on a "
                               "little stake, or none. v3: landscape 11 x 8.5 in, its bottom edge held by the top ring so "
                               "it stands above it and waves in the wind (the sim animates it), plain back. v2: portrait, "
                               "hanging from the top ring. The sim tapes it to the host's window instead about one week in "
                               "four when a wall is near."},
     'lid': {'type': 'string', 'enum': ['down', 'up'], 'default': 'down', 'description': 'v1 only: lid down on the seat, or up against the tank.'},
     'sign': {'type': 'string', 'enum': ['text', 'plain', 'none'], 'default': 'text',
              'description': "v1 / v2 only: sign stake beside it: 'Flush for a cause', a plain card, or none (v3 has none)."},
     'glint': {'type': 'boolean', 'default': False, 'description': 'The sun glint sprite near the tank top (the sim fades it by sun and distance).'},
     'seed': {'type': 'integer', 'minimum': 0, 'maximum': 99999, 'default': 7, 'description': 'Spray-paint unevenness and (v2) planting pattern.'}}))
objects[-1]['v2_description'] = (
    "v2 (the golden throne, after Lewis's description of the real one): a round-front bowl (0.66 m deep), darker "
    "antique gold paint, still uneven; no seat lid: dirt nearly to the rim, planted. 2021 planting: a dense mound of "
    "green leaves with almost-white five-petal flowers with purple centres, the open tank full of taller weedy leaves "
    "and red frilly flowers; 2022 planting: one big red-leafed plant taller than the tank and black seedling trays of "
    "white-flowered starter plants hanging over the tank. Tank lid leaned against the side; a simple blue and green "
    "house outline painted on the tank front (no logo, no lettering); the laminated notice (\"GOLDEN THRONE\", \"You've "
    "been honored!\") in a wire card holder above the tank. Levels near / mid / far, toilet + planter: 2,406 / 778 / 77 triangles (2021 planting), "
    "2,724 / 668 / 68 (2022); two draws per level. Version 1 (model v1) is the first build.")



doc = {'format': 'county-sim/catalog-v1', 'source_site': SRC, 'objects': objects}
out = os.path.join(WEB, 'models', 'county-catalog.json')
with open(out + '.tmp', 'w') as f:
    json.dump(doc, f, indent=1)
    f.write('\n')
os.replace(out + '.tmp', out)
print(f'{len(objects)} objects -> {out}')

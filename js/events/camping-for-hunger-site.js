// Camping for Hunger site at the Royal Plaza Shopping Center, Front Royal (docs/CAMPING-FOR-HUNGER.md).
// Lewis: "yellow bus is ono the opposite side of the center building. they hang out where most cars don't park."
// Then (Dec 27 2026): "camping for hunger bus needs to be moved north at the edge of the parking lot between the two
// double-rows of cars and facing east so that people can walk up to the door." And: "the front of the bus faces east.
// the door faces south."
// Local metres (ENU, geo.js; e east, n north) from the OSM extract (ODbL), the drawn building layer and the VGIN VBMP
// 2022 3-inch ortho:
//   way 551706836 landuse=retail "Royal Plaza" (the shopping center), way 215166824 South Street (primary).
//   The center building is the freestanding block in the middle of the plaza's parking (OSM ways 458530864 +
//   303827982; the drawn bld footprint reaches e 248.3-280.9, n -792.6..-729.2). The bus stays on its east side, in
//   the east lot (way 303827964).
//   The east lot's stall rows run 4.9 deg east of north: double row A (e ~295.5-307.5, hatched island at its
//   north-west end, north end n ~-767), the aisle between the two double rows (OSM parking_aisle way 441980066;
//   paint e ~307.5-315.7, centre ~311.6 at its north end), double row B (e ~315.7-328, painted island across its
//   north end, n ~-769), aisle way 441980082, then a single row along the east drive. North of the row ends the lot's
//   north drive (way 303827976, centre n ~-764.6 at e 313.5) runs along the grass edge (curb n ~-761 at e 304-316).
//   The bus stands at the north edge of the lot, in that north drive strip, across the mouth of the aisle between
//   the two double rows, nose east (4.9 deg south of east, square to the rows), so its door (front right) faces
//   south down the aisle, where people walk up. North side ~0.8 m off the curb; the nearest drawn building (the
//   center building) is ~23 m west.
// The layout is kept in the bus frame (f = metres toward the nose, r = metres toward the door side) and turned into
// e/n here, so a later move only changes BUS.
const BUS = { e: 309.6, n: -763.2, f: [0.9963, -0.0854] };   // centre; unit heading (east, north): east, square to the rows
const R = [BUS.f[1], -BUS.f[0]];                               // door side (the bus's right) = south
const r2 = (v) => +v.toFixed(2);
const at = (f, r) => [r2(BUS.e + f * BUS.f[0] + r * R[0]), r2(BUS.n + f * BUS.f[1] + r * R[1])];
const YAW = Math.atan2(-BUS.f[0], BUS.f[1]);                  // model forward -z -> the heading
// prop yaws are given as in the first layout (0 = facing the door side) and turned with the bus
const rel = (y) => +(y + YAW - Math.PI / 2).toFixed(4);
// the entrance door (school-bus.js: just behind the cowl, 3.46 m ahead of the centre) and the walk-up area in front
// of it that props and cars keep clear (bus frame ranges)
export const CFH_DOOR = { f: 3.46, r: 1.22 };
export const CFH_WALKUP = { f: [1.9, 5.0], r: [1.22, 5.5] };
// donor cars: nose-in angled stalls in double row B's west stalls (60 deg to the aisle like the paint), entered while
// driving north up the aisle, south of the walk-up area
const AISLE = [[307.8, -830.7], [313.5, -764.6]];              // way 441980066, south -> north (direction of travel)
const AL = Math.hypot(AISLE[1][0] - AISLE[0][0], AISLE[1][1] - AISLE[0][1]);
const AF = [(AISLE[1][0] - AISLE[0][0]) / AL, (AISLE[1][1] - AISLE[0][1]) / AL], AR = [AF[1], -AF[0]];   // north, east
const IN = [r2(AF[0] * 0.5 + AR[0] * 0.866), r2(AF[1] * 0.5 + AR[1] * 0.866)];   // heading into a stall
const aisleE = (n) => AISLE[0][0] + (n - AISLE[0][1]) / (AISLE[1][1] - AISLE[0][1]) * (AISLE[1][0] - AISLE[0][0]);
const stall = (n) => [r2(aisleE(n) + 7 * IN[0]), r2(n + 7 * IN[1]), +Math.atan2(-IN[0], IN[1]).toFixed(4)];

export const CFH_SITE = {
  name: 'Royal Plaza Shopping Center',
  lat: 38.910736, lon: -78.186921,                     // bus centre (fromEnu(309.6, -763.2))
  bus: { e: BUS.e, n: BUS.n, yaw: +YAW.toFixed(4) },   // yaw about +y: nose east (4.9 deg south of it), door side south
  frame: { f: BUS.f, r: R },
  door: en(at(CFH_DOOR.f, CFH_DOOR.r)),
  canopy: { ...en(at(-2.6, 4.0)), yaw: rel(0) },                                  // banner front faces south, down the aisle
  tables: [[-2.6, 4.6, 0], [0.3, 4.8, 0], [-5.4, 4.0, 0.15]].map(([f, r, y]) => [...at(f, r), rel(y)]),   // [e, n, yaw]
  boxes: [[-4.8, 2.3], [-6.0, 2.8], [-0.4, 2.5]].map(([f, r], i) => [...at(f, r), rel(i * 0.4)]),   // donation box stacks
  pallet: { ...en(at(7.6, 5.6)), yaw: rel(0.1) },                                 // canned goods, on row B's painted island
  tower: { ...en(at(-8.6, 5.6)), yaw: rel(1.62) },                                // light tower on row A's hatched island, aimed at the canopy
  pool: en(at(-0.5, 4.0)),                                                        // lit asphalt: canopy, tables, door side
  // donor cars: the aisle they pull up along, the heading into their stalls, the stalls, and the loop they drive:
  // in from South Street down the plaza's east drive (way 441980056, southbound lane), west along the south drive
  // (way 303827974) and north up the aisle; out (the aisle's north end is the setup's) by backing out to the north,
  // back south down the aisle, east along the south drive and up the east drive's northbound carriageway (way
  // 1580334730) to South Street. The OSM drive 441980056 runs along the drive's west curb (e ~342.7 at n -795 on
  // the ortho, yellow centre line at e ~349), so the southbound lane sits 2.5 m east of it.
  aisle: AISLE,
  stallIn: IN,
  stalls: [stall(-779), stall(-787)],
  leave: 'south',
  inPath: [[354.0, -731.5], [353.2, -741.2], [352.0, -748.6], [350.4, -755.7], [349.1, -767.4], [347.5, -782.1], [345.1, -808.6],
    [343.1, -831.9], [338.5, -836.0], [326.5, -834.8], [312.5, -833.6], [309.1, -829.5]],
  outPath: [[310.2, -815.0], [309.6, -826.0], [311.8, -837.2], [326.5, -838.0], [340.5, -838.6], [348.7, -831.4], [350.7, -808.5],
    [352.9, -783.3], [354.5, -769.1], [355.6, -757.3], [356.4, -750.3], [357.0, -741.2], [358.5, -731.5]],
  // free view framing: from the south-south-east over the lot, looking at the door side with the grass behind
  view: { dist: 70, yaw: -0.44, pitch: 0.42 },
};
function en([e, n]) { return { e, n }; }
// Tree clearing (trees/clearing.js rectangle in the bus frame), on while the setup is shown: the bus (11.6 x 2.44 m),
// canopy, tables, boxes, light tower and pallet, each with a generous half size, plus 8 m all round. The flora layer
// put a 28.75 m tree on row B's painted island (e 322.7, n -768.5) where the VBMP 2022 ortho shows bare asphalt; its
// crown covered the bus front and door from above.
export const CFH_CLEAR_MARGIN = 8;
const FOOT = [[0, 0, 5.8, 1.22], [-2.6, 4.0, 2.2, 2.2], [-2.6, 4.6, 1.0, 1.0], [0.3, 4.8, 1.0, 1.0], [-5.4, 4.0, 1.0, 1.0],
  [-4.8, 2.3, 0.5, 0.5], [-6.0, 2.8, 0.5, 0.5], [-0.4, 2.5, 0.5, 0.5], [7.6, 5.6, 0.9, 0.9], [-8.6, 5.6, 2.0, 2.0]];   // [f, r, half f, half r]
const fb = [Math.min(...FOOT.map((p) => p[0] - p[2])), Math.max(...FOOT.map((p) => p[0] + p[2]))];
const rb = [Math.min(...FOOT.map((p) => p[1] - p[3])), Math.max(...FOOT.map((p) => p[1] + p[3]))];
export const CFH_FOOTPRINT = { f: fb, r: rb };                 // bus-frame ranges of the setup itself (no margin)
export const CFH_CLEAR = { ...en(at((fb[0] + fb[1]) / 2, (rb[0] + rb[1]) / 2)), f: BUS.f,
  hl: r2((fb[1] - fb[0]) / 2 + CFH_CLEAR_MARGIN), hw: r2((rb[1] - rb[0]) / 2 + CFH_CLEAR_MARGIN), why: 'camping-for-hunger' };
// bus frame -> local metres, for the tour and tests
export const cfhAt = at;

// Published dimensions the models are built from. Every number cites its source in docs/ACCURACY.md (look up the
// key). Inches and feet are converted here once, so the builders work in meters.

export const IN = 0.0254;
export const FT = 0.3048;

/** Rail sections (AREMA "RE" and the older ASCE section): height, head width, base width, web thickness, head depth. */
export const RAIL_SECTIONS = {
  '136RE': { weight: '136 lb/yd', height: 7.3125 * IN, head: 2.9375 * IN, base: 6 * IN, web: 0.6875 * IN, headDepth: 1.6875 * IN },
  '115RE': { weight: '115 lb/yd', height: 6.625 * IN, head: 2.71875 * IN, base: 5.5 * IN, web: 0.625 * IN, headDepth: 1.6875 * IN },
  '90ASCE': { weight: '90 lb/yd', height: 5.625 * IN, head: 2.5625 * IN, base: 5.625 * IN, web: 0.5625 * IN, headDepth: 1.5 * IN },
};

/** Crossties: size and center-to-center spacing. */
export const TIE_TYPES = {
  wood: { length: 8.5 * FT, width: 9 * IN, height: 7 * IN, spacing: 19.5 * IN, plate: 0.75 * IN },
  concrete: { length: 8.5 * FT, width: 11 * IN, topWidth: 8.5 * IN, height: 9 * IN, spacing: 24 * IN, plate: 0.4 * IN },
  // open-deck bridge ties: longer and deeper, closer together (clear opening between ties about 6 in)
  bridge: { length: 10 * FT, width: 8 * IN, height: 10 * IN, spacing: 14 * IN, plate: 0.75 * IN },
};

const GAUGE = 4 * FT + 8.5 * IN;      // 1.4351 m

/** Track geometry. `railTop` is this library's convention: formation level (a path's y) to the top of rail. */
export const TRACK = {
  gauge: GAUGE,
  gaugeRounded: 1.435,
  railTop: 0.43,
  /** rail centerline offset from the track centerline for a rail section */
  railOffset: (section = '136RE') => GAUGE / 2 + (RAIL_SECTIONS[section] || RAIL_SECTIONS['136RE']).head / 2,
  jointedRailLength: 39 * FT,         // 11.89 m
  ballastShoulder: 12 * IN,           // beyond the tie ends
  ballastSlope: 2,                    // horizontal : vertical
  trackCenters: 14 * FT,              // 4.27 m between parallel main tracks
  /** gauge limits by FRA track class (49 CFR 213.53): [min, max] in meters */
  gaugeLimits: { 1: [56 * IN, 58 * IN], 2: [56 * IN, 57.75 * IN], 3: [56 * IN, 57.75 * IN], 4: [56 * IN, 57.5 * IN], 5: [56 * IN, 57.5 * IN] },
  /** minimum non-defective crossties per 39 ft of tangent track by FRA class (49 CFR 213.109) */
  minTiesPer39ft: { 1: 5, 2: 8, 3: 8, 4: 12, 5: 12 },
};

/** Turnouts by frog number. Frog angle = 2 atan(1 / 2N). Leads and switch points are approximate. */
export function frogAngle(number) { return 2 * Math.atan(1 / (2 * number)); }
export const TURNOUTS = {
  8: { number: 8, frogAngle: frogAngle(8), points: 16.5 * FT, lead: 68 * FT },
  10: { number: 10, frogAngle: frogAngle(10), points: 16.5 * FT, lead: 78.75 * FT },
  15: { number: 15, frogAngle: frogAngle(15), points: 26 * FT, lead: 97.67 * FT },
  20: { number: 20, frogAngle: frogAngle(20), points: 39 * FT, lead: 132.5 * FT },
};

/** AAR Plate C: the clearance most freight cars are built to. */
export const CLEARANCE = { plateC: { height: 15.5 * FT, width: 10 * FT + 8 * IN } };

/** Coupler (drawbar) center height above the top of rail, freight cars on standard gauge (49 CFR 231.31). */
export const COUPLER = { max: 34.5 * IN, min: 31.5 * IN, height: 33.5 * IN, gap: 1.0 };

/**
 * Rolling stock: length over the coupler faces, truck centers, height above the top of rail, width, wheel diameter,
 * truck wheelbase and axles per truck. Typical North American cars of each type; see docs/ACCURACY.md.
 */
export const ROLLING_STOCK = {
  'road-switcher': { len: 59.17 * FT, truckCenters: 34 * FT, height: 15.5 * FT, width: 10.29 * FT, wheel: 40 * IN, wheelbase: 9 * FT, axles: 2 },
  'road-6': { len: 23.3, truckCenters: 13.8, height: 4.6, width: 3.1, wheel: 40 * IN, wheelbase: 2.0, axles: 3 },
  boxcar: { len: 57 * FT, truckCenters: 40.83 * FT, height: 15.5 * FT, width: 10 * FT + 8 * IN, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
  hopper: { len: 53.08 * FT, truckCenters: 40.5 * FT, height: 12.67 * FT, width: 10.5 * FT, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
  'covered-hopper': { len: 59.83 * FT, truckCenters: 46.25 * FT, height: 15.42 * FT, width: 10 * FT + 8 * IN, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
  tank: { len: 59 * FT, truckCenters: 44 * FT, height: 15.1 * FT, width: 10.5 * FT, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
  flatcar: { len: 56 * FT, truckCenters: 41 * FT, height: 3.75 * FT, width: 10 * FT, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
  gondola: { len: 56 * FT, truckCenters: 42 * FT, height: 8.75 * FT, width: 10.5 * FT, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
  caboose: { len: 41 * FT, truckCenters: 24 * FT, height: 15 * FT, width: 10 * FT, wheel: 36 * IN, wheelbase: 66 * IN, axles: 2 },
  coach: { len: 85.33 * FT, truckCenters: 59.5 * FT, height: 12.7 * FT, width: 10.5 * FT, wheel: 36 * IN, wheelbase: 8.5 * FT, axles: 2 },
  centerbeam: { len: 22.0, truckCenters: 17.4, height: 4.9, width: 3.1, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
  intermodal: { len: 21.0, truckCenters: 16.4, height: 20.17 * FT, width: 3.1, wheel: 36 * IN, wheelbase: 70 * IN, axles: 2 },
};

/** Grade crossing devices (MUTCD 11th edition, Part 8). */
export const CROSSING = {
  crossbuck: { blade: [48 * IN, 9 * IN], angle: Math.PI / 2, minHeight: 7 * FT },
  flasher: { lens: 12 * IN, spacing: 30 * IN, height: 8.5 * FT, flashesPerMinute: 45 },   // 35-65 allowed, 8-9 ft
  gate: { height: 4 * FT, stripe: 16 * IN, sheeting: 4 * IN, lightDia: 4 * IN, delay: 3, downBefore: 5, riseTime: 12, lowerTime: 10 },
};

/** Horn for public crossings (49 CFR 222.21): long, long, short, long, 15-20 s ahead; whistle posts about 1/4 mile out. */
export const HORN = { pattern: ['long', 'long', 'short', 'long'], leadMin: 15, leadMax: 20, whistlePost: 1320 * FT };

/**
 * Quality knob (the same keys as @avioweave/surfaces): distances where track changes tier. near: instanced ties,
 * tie plates and rail profile (walking, riding); mid: one merged strip with the ties as a texture band (low flight);
 * far: a flat colored ribbon (altitude). `radius` is the default streaming radius.
 */
export const TRACK_QUALITY = {
  low: { tier: [250, 900], radius: 1800, tex: 128, weeds: 0.5, chunk: 96, builds: 6 },
  medium: { tier: [450, 1400], radius: 1800, tex: 256, weeds: 1, chunk: 96, builds: 10 },
  high: { tier: [700, 2200], radius: 2600, tex: 512, weeds: 1.4, chunk: 96, builds: 16 },
};
export function trackQuality(q = 'medium') {
  if (q && typeof q === 'object') return { ...TRACK_QUALITY.medium, ...q };
  return TRACK_QUALITY[q] || TRACK_QUALITY.medium;
}

/** Track usage (activity level) as avioweave/terrain writes it on graph edges. */
export const USAGE = {
  active: { rust: 0.05, weeds: 0, fouling: 0.05, missing: 0, sunk: 0, skew: 0.01, jointed: false, shine: 1 },
  light: { rust: 0.45, weeds: 0.25, fouling: 0.35, missing: 0.01, sunk: 0.15, skew: 0.025, jointed: true, shine: 0.5 },
  disused: { rust: 1, weeds: 1, fouling: 0.85, missing: 0.12, sunk: 0.45, skew: 0.07, jointed: true, shine: 0 },
};
export function usageOf(u) { return USAGE[u] ? u : 'active'; }

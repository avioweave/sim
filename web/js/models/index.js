// County-sim models for Blueprint Hold: id -> (params) => THREE.Object3D (or a Promise of one). county-catalog.json
// beside this file carries the same ids with names, descriptions and JSON-Schema params; Blueprint Hold reads both
// through one symlink (its tools/link-county-sim.sh -> <county-sim>/web/js), so nothing is copied.
//
// model 'v1' = the exact models the sim draws (the real constructors / builders, called with stub context: no scene,
// no terrain, nothing added anywhere). model 'v2' = the more detailed versions in ./*-v2.js, with LOD levels.
// Units are meters, +y up, model forward -z (the sim's vehicle frame).
import * as THREE from 'three';
import { Car, Train, Canoe, buildPlaneV1 } from '../vehicles.js';
import { redKettle } from '../events/red-kettles.js';
import { buildSleigh, buildReindeer } from '../santa.js';
import { N_PAIRS, PAIR_SPACING, PAIR_HALF, SLEIGH_BACK } from '../santachain.js';
import { generateTree, hash32 } from '../trees/generator.js';
import { buildGeometry, makeAtlas, makeTreeMaterial } from '../trees/render.js';
import { treeState } from '../trees/phenology.js';
import SPECIES from '../trees/species.json' with { type: 'json' };
import { santaV2, sleighV2, reindeerV2, teamV2 } from './santa-v2.js';
import { carV2 } from './car-v2.js';
import { planeV2 } from './plane-v2.js';
import { planeV2 as planeV2r0 } from './plane-v2-r0.js';
import { buildTrainer, seededTrainerLivery, poseTrainerControls } from './trainer-mac-r1.js';
import { locoV2, freightCarV2 } from './train-v2.js';
import { treeMeshV2 } from './tree-v2.js';
import { withLOD } from './kit.js';
import { holidayStar } from './holiday-star.js';
import { buildSteamboatModel, settleEffects, BOAT_NAME } from '../boats/steamboat-model.js';
import { lonePine } from './lone-pine.js';
import { schoolBus } from './school-bus.js';
import { CampingForHunger } from '../events/camping-for-hunger.js';
import { CFH_SITE } from '../events/camping-for-hunger-site.js';
import { SimDate } from '../simdate.js';

// ---------------------------------------------------------------- v1: the sim's own models
// The vehicle classes build their meshes in the constructor and touch ctx/route only when stepping, so a stub ctx
// (and a stub route with a name for the RouteRibbon) gives the same Object3D the player drives.
const STUB_CTX = {};
const stubRoute = (name) => ({ name, doc: {} });

function v1Car() { return new Car(STUB_CTX).obj; }
function v1Plane() { return buildPlaneV1().group; }   // the block plane the sim flew before plane-v2
function v1Canoe() { return new Canoe(STUB_CTX, stubRoute('blueprint-hold')).obj; }
// Train.cars[0] is the locomotive, cars[1..4] the four freight cars (colors cycle brown, green, gray)
function v1TrainPart(i) {
  const t = new Train(STUB_CTX, stubRoute('blueprint-hold'));
  const part = t.cars[i];
  part.removeFromParent();
  return part;
}
function v1Sleigh() { return buildSleigh().group; }
function v1Santa() {
  const s = buildSleigh().santa;   // seated Santa, the sleigh's child group; detach it
  s.removeFromParent();
  s.position.set(0, 0, 0);
  return s;
}
function v1Reindeer(lead) { return buildReindeer(!!lead).group; }

// the team standing on a straight trail: lead (red nose), N_PAIRS pairs behind him, the sleigh last (santachain.js)
function v1Team() {
  const g = new THREE.Group();
  g.add(buildReindeer(true).group);
  for (let k = 1; k <= N_PAIRS; k++) {
    for (const sx of [-1, 1]) {
      const d = buildReindeer(false).group;
      d.position.set(sx * PAIR_HALF, 0, k * PAIR_SPACING);
      g.add(d);
    }
  }
  const sl = buildSleigh().group;
  sl.position.z = SLEIGH_BACK;
  g.add(sl);
  return g;
}

// ---------------------------------------------------------------- trees (v1 = the flora layer's tree, one instance)
export const SPECIES_TABLE = SPECIES;
let _atlas = null;
const atlas = () => (_atlas ||= makeAtlas());

export const SEASON_DOY = { spring: 120, summer: 190, fall: 295, winter: 15, flowering: 105 };

// per-instance seasonal state, packed exactly like forest.js tileState (linear light, jitter 1)
export function treeInstanceAttrs(sp, table, doy, snow, height) {
  const s = treeState(sp, doy, 200, 0.5, table, { small: height < 12 });
  const L = (c) => Math.pow(c, 2.2);
  return {
    iLeaf: [L(s.leaf[0]), L(s.leaf[1]), L(s.leaf[2]), 1.0],
    iSummer: [L(s.summer[0]), L(s.summer[1]), L(s.summer[2]), s.progress],
    iFlower: [L(s.flowerColor[0]), L(s.flowerColor[1]), L(s.flowerColor[2])],
    iState: [s.grow, s.flower, s.drop, snow ? 1 : 0],
  };
}

export function seasonDoy(p) {
  if (Number.isFinite(p.doy)) return p.doy;
  return SEASON_DOY[p.season] ?? SEASON_DOY.summer;
}

export function speciesByKey(key) {
  return SPECIES.species.find((s) => s.key === key) || SPECIES.species[0];
}

function v1Tree(p) {
  const table = SPECIES;
  const sp = table.species.find((s) => s.key === (p.species || 'white_oak')) || table.species[0];
  const lod = lodIndex(p.lod) ?? 0;
  const seed = p.seed ?? 7;
  const H = p.height ?? (sp.height_m[0] + sp.height_m[1]) / 2;
  // same variant hash as forest.js geometry(): hash32(species id, lod, variant, 2027)
  const tree = generateTree(sp, hash32(sp.id, lod, seed, 2027), lod);
  const geo = buildGeometry(tree, sp, lod);
  const st = treeInstanceAttrs(sp, table, seasonDoy(p), !!p.snow, H);
  for (const [name, v] of Object.entries(st)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(v), v.length));
  const im = new THREE.InstancedMesh(geo, makeTreeMaterial(atlas()), 1);
  im.setMatrixAt(0, new THREE.Matrix4().makeScale(H, H, H));
  im.computeBoundingSphere();
  im.name = `tree:${sp.key}:${lod}`;
  const g = new THREE.Group();
  g.add(im);
  g.userData.tris = geo.userData.tris;
  return g;
}

// lod param: 'near' | 'mid' | 'far' | 0..2 -> 0..2; 'auto' / missing -> null (caller decides)
export function lodIndex(v) {
  if (v === 'near' || v === 0 || v === '0') return 0;
  if (v === 'mid' || v === 1 || v === '1') return 1;
  if (v === 'far' || v === 2 || v === '2') return 2;
  return null;
}

// v2 tree: THREE.LOD over near / mid / far (or one pinned level), same seasonal instance state as v1
function v2Tree(p) {
  const sp = speciesByKey(p.species || 'white_oak');
  const H = p.height ?? (sp.height_m[0] + sp.height_m[1]) / 2;
  const inst = treeInstanceAttrs(sp, SPECIES, seasonDoy(p), !!p.snow, H);
  const obj = withLOD((lod) => treeMeshV2(sp, p.seed ?? 7, lod, inst, H), p.lod, [0, H * 2.2, H * 7]);
  if (obj.isLOD) return obj;
  const g = new THREE.Group(); g.add(obj); return g;
}

// ---------------------------------------------------------------- dispatch
const V2 = {
  'county-native-tree': v2Tree,
  'county-car': carV2,
  'county-airplane': planeV2,
  'county-train-engine': locoV2,
  'county-train-car': freightCarV2,
  'county-santa': santaV2,
  'county-sleigh': sleighV2,
  'county-reindeer': reindeerV2,
  'county-sleigh-team': (p) => teamV2({ ...p, chain: { N_PAIRS, PAIR_SPACING, PAIR_HALF, SLEIGH_BACK } }),
};

// params.model: 'v1' | 'v2'. Catalog rows always carry it (seeded v1, bumped to v2 as version 2); a caller passing
// no model at all (Blueprint Hold's grid thumbnails pass {}) gets the newest model at mid detail, one level only:
// building all three LOD levels of 43 models for 160-pixel thumbnails cost ~7x the time.
function pick(id, v1) {
  return (p = {}) => {
    if (!p.model) p = { lod: 'mid', ...p, model: 'v2' };
    if (p.model === 'v2' && V2[id]) return V2[id](p);
    return v1(p);
  };
}

// every airplane version, for side-by-side comparison in Blueprint Hold (county-airplane param model):
//   v1          the block plane the sim flew from 2026-12-24 until 2026-12-26 (vehicles.js buildPlaneV1)
//   v2-original plane-v2 as first built for Blueprint Hold, 2026-12-25 (frozen copy plane-v2-r0.js, commit 923004b)
//   v2          the fixed plane-v2 the sim flies since 2026-12-26 (plane-v2.js)
//   mac-r1      the MacBook agent's round-1 trainer, 2026-12-26 (trainer-mac-r1.js = feature/trainer-mac bb6726e
//               web/js/aircraft/trainer.js, unchanged); seed 0 = its default livery, 1+ = seededTrainerLivery(seed)
export const AIRPLANE_MODELS = ['v1', 'v2-original', 'v2', 'mac-r1'];
function airplane(p = {}) {
  if (p.model === 'v2-original') return planeV2r0({ lod: p.lod });
  if (p.model === 'mac-r1') {
    const liv = p.seed ? seededTrainerLivery(p.seed) : {};
    const m = buildTrainer({ ...liv, doorOpen: (p.doorsOpen ?? 0) > 0.5 });
    poseTrainerControls(m, { flaps: p.flaps ?? 0 });
    return m.group;
  }
  return pick('county-airplane', v1Plane)(p);
}

export const BUILDERS = {
  'county-car': pick('county-car', v1Car),
  'county-airplane': airplane,
  'county-canoe': pick('county-canoe', v1Canoe),
  'county-train-engine': pick('county-train-engine', () => v1TrainPart(0)),
  'county-train-car': pick('county-train-car', (p) => v1TrainPart(1 + (((p.car ?? 0) % 4) + 4) % 4)),
  'county-santa': pick('county-santa', v1Santa),
  'county-sleigh': pick('county-sleigh', v1Sleigh),
  'county-reindeer': pick('county-reindeer', (p) => v1Reindeer(p.lead)),
  'county-sleigh-team': pick('county-sleigh-team', v1Team),
  'county-native-tree': pick('county-native-tree', v1Tree),
};

// one row per species too (same builder, species fixed): county-tree-<key with dashes>, listed in county-catalog.json
export const treeIdFor = (key) => `county-tree-${key.replace(/_/g, '-')}`;
for (const sp of SPECIES.species) {
  const id = treeIdFor(sp.key);
  BUILDERS[id] = pick(id, (p) => BUILDERS['county-native-tree']({ ...p, species: sp.key }));
}

// Kognabo's Calliope Run stern-wheel steamboat (MIT; web/vendor/calliope-boat), as the sim's river steamboat draws it
// (boats/steamboat-model.js: rigid parts merged per material, 2 m per game unit). Returns rig.group's parent, the
// Object3D itself. Params: name on the boards, landing stage down, passengers at the rail, stack smoke, calliope steam.
export function steamboat(p = {}) {
  const { obj, rig } = buildSteamboatModel(typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : BOAT_NAME);
  rig.setStage(p.stage ? 1 : 0);
  rig.setPassengers(Math.max(0, Math.min(26, Math.round(p.passengers ?? 12))), 0);
  const smoke = p.smoke ?? true, calliope = !!p.calliope;
  rig.setCalliope(calliope ? 1 : 0, calliope ? [3, 7, 10, 14] : []);
  settleEffects(rig, { seconds: 15, sounding: calliope ? [3, 7, 10, 14] : [], voice: calliope ? 1 : 0 });   // a still frame
  // still-frame tidy-up for a viewer that frames Box3.setFromObject (which counts hidden objects and every instance):
  // drop the wake (foam with no river under it reads as litter) and hidden point clouds, bound the passenger
  // instances to the ones at the rail (the rest are parked under the hull), and let the plume trail out of frame
  rig.wake.removeFromParent();
  if (!calliope) rig.calliopeSteam.removeFromParent();
  if (!smoke) rig.smoke.removeFromParent();
  tightBounds(obj, rig);
  return obj;
}
function tightBounds(obj, rig) {
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), hull = new THREE.Box3();
  obj.updateMatrixWorld(true);
  obj.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) hull.expandByObject(o); });
  const inv = new THREE.Matrix4();
  obj.traverse((o) => {
    if (!o.isInstancedMesh) return;
    o.geometry.computeBoundingBox();
    const b = new THREE.Box3();
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      if (p.y > -5) b.union(o.geometry.boundingBox.clone().applyMatrix4(m));   // parked instances sit far below
    }
    o.boundingBox = b.isEmpty() ? o.geometry.boundingBox.clone() : b;
  });
  if (rig.smoke.parent) {
    rig.smoke.geometry.computeBoundingSphere();                    // true extent, for frustum culling
    rig.smoke.geometry.boundingBox = hull.clone().applyMatrix4(inv.copy(rig.smoke.matrixWorld).invert());
  }
}
BUILDERS['county-steamboat'] = steamboat;
// Christmas parade set (models/parade-floats.js, models/marching-band.js; events/merry-market.js): loaded on demand
BUILDERS['county-parade-float'] = async (p = {}) => (await import('./parade-floats.js')).paradeFloat({ theme: p.theme || 'winter', seed: p.seed ?? 1 });
BUILDERS['county-fire-engine-parade'] = async (p = {}) => { const m = await import('./parade-floats.js'); const g = m.fireTruck({ ladder: p.ladder ?? true }); m.animateParadeUnit(g, p.flash ? 0 : 0.4); return g; };
BUILDERS['county-classic-car'] = async (p = {}) => { const m = await import('./parade-floats.js'); return m.classicCar({ color: m.CLASSIC_COLORS[Math.abs(p.color ?? 0) % m.CLASSIC_COLORS.length] }); };
BUILDERS['county-marching-band'] = async (p = {}) => { const m = await import('./marching-band.js'); const g = m.marchingBand(p); m.animateBand(g, p.step ?? 0.25); return g; };



// the Lone Pine (Front Royal's landmark Eastern White Pine above town, Skyline Drive near mile 3.8): a hero model
// with hero / mid / far / impostor levels (models/lone-pine.js); {} (grid thumbnails) builds the mid level only
BUILDERS['county-lone-pine'] = (p = {}) => lonePine(p.model ? p : { lod: 'mid', ...p });
// Highland piper for Burns Night (models/piper.js; events/burns-night.js): loaded on demand
BUILDERS['county-piper'] = async (p = {}) => { const m = await import('./piper.js'); const g = m.piper({ playing: p.playing ?? true }); m.animatePiper(g, p.sway ?? 0); return g; };



// the generic holiday red kettle stand (events/red-kettles.js): tripod, hanging kettle, hand bell, optional ringer
BUILDERS['county-red-kettle'] = (p = {}) => redKettle({ ringer: p.ringer ?? true, lod: p.lod === 'far' ? 'far' : 'near' });

export { V2 as V2_BUILDERS };

// Oktoberfest beer-garden tent with tables and lozenge bunting (models/beer-garden-tent.js; events/oktoberfest.js)
BUILDERS['county-beer-garden-tent'] = async (p = {}) => (await import('./beer-garden-tent.js')).beerGardenTent({ length: p.length ?? 10, width: p.width ?? 6, tables: p.tables ?? 4, buntingOn: p.bunting ?? true });


// the holiday star over Front Royal (models/holiday-star.js): guyed wooden pole and a wire-outline star of bulbs; near / far levels
// model r0 = the first build as Lewis saw it on 2026-12-26 (frozen holiday-star-r0.js, master 6824393); r1 = the
// star after his Dec 27 corrections (holiday-star.js, what the sim draws)
import { holidayStar as holidayStarR0 } from './holiday-star-r0.js';
// r0 ignores the params that r1 added or re-defaulted (the Hold sends every stored param to either model)
const STAR_R1_ONLY = ['inner', 'ringR', 'ringInset', 'innerRods', 'hangerAt', 'hangerW', 'poleTop'];
BUILDERS['county-holiday-star'] = (p = {}) => { const { model, ...rest } = p; if (model === 'r0') for (const k of STAR_R1_ONLY) delete rest[k]; return (model === 'r0' ? holidayStarR0 : holidayStar)({ lit: true, ...rest, lod: rest.lod === 'auto' ? undefined : rest.lod }); };



// the Old Silk Mill water tower, Front Royal (1922, Chicago Bridge and Iron Works; models/water-tower.js): lidar-sized
// elevated tank; hero / mid / far / impostor levels; {} (grid thumbnails) builds the mid level
import { waterTower } from './water-tower.js';
BUILDERS['county-silk-mill-water-tower'] = (p = {}) => { const { model, lod, ...rest } = p; return waterTower({ ...rest, lod: lod && lod !== 'auto' ? lod : (model ? undefined : 'mid') }); };



// the traveling gold toilet ("the golden throne"): model v2 (models/gold-toilet.js, the sim's model since 2026-12-26)
// = a round bowl in antique gold planted with flowers, open tank with red flowers, a painted house emblem; model v1 =
// the first build (frozen gold-toilet-r0.js: elongated bowl, seat and lid, bright gold); near / mid / far levels;
// {} (grid thumbnails) builds the newest (v3) near; model v2 = the first golden throne, frozen in gold-toilet-r1.js
import { goldToilet } from './gold-toilet.js';
import { goldToilet as goldToiletR0 } from './gold-toilet-r0.js';
import { goldToilet as goldToiletR1 } from './gold-toilet-r1.js';
BUILDERS['county-gold-toilet'] = (p = {}) => { const { model, lod, ...rest } = p; return ({ v1: goldToiletR0, v2: goldToiletR1 }[model] || goldToilet)({ ...rest, lod: lod && lod !== 'auto' ? lod : (model ? undefined : 'near') }); };



// a generic full-size school bus (models/school-bus.js), and the whole Camping for Hunger setup around it
// (events/camping-for-hunger.js built with a flat stub ground, centred on the bus; day 0-5 = Monday-Saturday of the
// drive for the pallet, night = lit, time = seconds into the donor-car loop)
BUILDERS['county-school-bus'] = (p = {}) => schoolBus({ ...p, lod: p.lod === 'auto' || !p.lod ? (Object.keys(p).length ? 'auto' : 'mid') : p.lod });
BUILDERS['county-camping-for-hunger'] = (p = {}) => {
  const day = Math.max(0, Math.min(5, Math.round(p.day ?? 3)));
  const scene = new THREE.Group();
  const app = { noLabel: true, terrain: { height: () => 0, drawnHeight: () => 0, dataZAt: () => 18 }, scene, settings: { tod: p.night ? 21 : 14, labels: false },
    simDate: new SimDate(`2026-11-${16 + day}`), frameNo: 1, clock: p.time ?? 12, night: !!p.night };
  const ev = new CampingForHunger(app);
  ev.update();
  const g = ev.group;
  scene.remove(g);
  if (p.cars === false) for (const c of ev.cars) g.remove(c.obj);
  g.position.set(-CFH_SITE.bus.e, 0, CFH_SITE.bus.n);
  const out = new THREE.Group(); out.name = 'camping-for-hunger-setup'; out.add(g);
  return out;
};

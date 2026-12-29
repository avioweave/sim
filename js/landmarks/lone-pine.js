// The Lone Pine: Front Royal's landmark Eastern White Pine on the ridge above town, beside Skyline Drive near mile 3.8
// in Shenandoah National Park (near Dickey Ridge Visitor Center). Facts from the Town of Front Royal's Lone Pine Day
// press release (2024); position, height and crown from USGS 3DEP lidar (VA_NorthernShenandoah_2020_D20, tile
// 17spd410065): the one tall crown standing alone in a clearing just below the drive on the town-facing slope.
// Evidence and the search: docs/LANDMARKS.md.
import { lonePine, setLonePineSeason } from '../models/lone-pine.js';

export const LONE_PINE = {
  id: 'lone-pine',
  name: 'Lone Pine',
  label: 'Lone Pine',
  lat: 38.87794, lon: -78.21351,      // lidar crown top (NAD83(2011) ~ WGS84 within a metre)
  ground: 520.4,                      // m NAVD88, lidar ground under the crown
  height: 26.5,                       // m, lidar first-return top above ground (the town estimates ~100 ft / 30 m)
  crownW: 11,                         // m, lidar crown width (contiguous canopy above 5 m)
  windFrom: 322,                      // crown streams to the south-east of the trunk (lidar crown offset): wind from NW
  viewFrom: 23,                       // compass bearing from the tree to the downtown gazebo (impostor faces town)
  clearR: 20,                         // m: the lidar clearing (nothing above 4 m from 12 to 20 m out)
  // drawn at true size from every distance (landmarks.js: no maxK, so k = 1); the label makes it findable
  desc: 'An Eastern White Pine (Pinus strobus) standing alone in a clearing high on the ridge above Front Royal, beside '
    + 'Skyline Drive near mile 3.8 in Shenandoah National Park, about 1 km north-west of Dickey Ridge Visitor Center. '
    + 'The town estimates it at about 100 ft tall and 36 in across at breast height, and 90 to 100 years old: a sapling '
    + 'when Skyline Drive was built in the 1930s. It looks out over the town, and some locals call it the Floating Tree. '
    + "Front Royal's Earth Day celebration, Lone Pine Day, is named for it. (Lidar, 2020: 26.5 m tall, crown 11 m.)",
  source: 'Town of Front Royal, Lone Pine Day press release (2024); USGS 3DEP lidar 2020 (public domain)',
  credit: { layer: 'Lone Pine (landmark)', source: 'Position, height and crown: USGS 3DEP lidar point cloud VA_NorthernShenandoah_2020_D20, tile 17spd410065. Facts: Town of Front Royal, Lone Pine Day press release (2024)',
    license: 'Public domain (USGS); facts from the town release, not its text', credit: 'U.S. Geological Survey; Town of Front Royal', link: 'https://www.frontroyalva.com/DocumentCenter/View/3408/Lone-Pine-Day-Press-Release-2024' },
  view: { dist: 70, yaw: 3.54, pitch: 0.12 },   // free view looking from the town side (yaw = compass bearing 203)
  build(app) {
    const doy = app.simDate ? app.simDate.doy() : 116;
    const obj = lonePine({ height: this.height, crownW: this.crownW, windFrom: this.windFrom, viewFrom: this.viewFrom, doy });
    obj.userData.season = `${doy}|0`;
    return obj;
  },
  update(it, app) {
    const doy = app.simDate ? app.simDate.doy() : 116;
    const snow = !!(globalThis.weather?.snowCover);
    const key = `${doy}|${snow ? 1 : 0}`;
    if (it.obj.userData.season !== key) { setLonePineSeason(it.obj, doy, snow); it.obj.userData.season = key; }
    // the impostor card is unlit: dim it at night like the lit forest around it
    const imp = it.obj.isLOD ? it.obj.levels[it.obj.levels.length - 1].object : null;
    if (imp?.material) imp.material.color.setScalar(app.night ? 0.28 : 1);
  },
};

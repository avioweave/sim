// Old Silk Mill water tower (1922): the elevated steel tank in the yard at the west end of the old silk mill on East
// 6th Street, Front Royal (today the Jackson Furniture plant). Built in 1922 by the Chicago Bridge and Iron Works for
// the silk mill (Virginia Department of Historic Resources, Town of Front Royal Historic Resources Survey Report,
// 1995). Not in OpenStreetMap; position and sizes from USGS 3DEP lidar (VA_NorthernShenandoah_2020_D20, tile
// 17spd425110): docs/SILK-MILL-WATER-TOWER.md. Generic weathered paint, no lettering.
import { waterTower, SILK_MILL_TOWER, towerHeight } from '../models/water-tower.js';

export const SILK_MILL_WATER_TOWER = {
  id: 'silk-mill-water-tower',
  name: 'Old Silk Mill water tower (1922)',
  label: 'Old Silk Mill water tower (1922)',
  lat: 38.925767, lon: -78.18863,     // lidar roof axis (NAD83(2011) ~ WGS84 within a metre)
  ground: 167.1,                      // m NAVD88, lidar ground under the tower
  height: towerHeight(SILK_MILL_TOWER),   // 32.3 m to the finial (lidar roof top 31.6 m)
  clearR: 7,
  sink: 0.2,
  desc: 'The old steel water tower of the silk mill on East 6th Street, Front Royal: four battered legs with struts and '
    + 'cross rods, a balcony, a round tank and a conical roof, about 32 m (105 ft) tall. It was built in 1922 by the '
    + 'Chicago Bridge and Iron Works for the silk mill (Virginia Department of Historic Resources, Town of Front Royal '
    + 'Historic Resources Survey Report, 1995). Size and position from USGS lidar (2020); the tank bottom, riser, rods '
    + 'and railing are typical details, estimated.',
  source: 'Virginia DHR, Town of Front Royal Historic Resources Survey Report (1995) (history); USGS 3DEP lidar 2020 (position, size)',
  credit: { layer: 'Old Silk Mill water tower (landmark)', source: 'History: Virginia Department of Historic Resources, Town of Front Royal Historic Resources Survey Report (1995, VDHR 112-0071). Position and size: USGS 3DEP lidar point cloud VA_NorthernShenandoah_2020_D20, tile 17spd425110; checked against VGIN VBMP 2022 orthoimagery',
    license: 'Facts from the DHR report (not reproduced); lidar public domain; imagery used for analysis only', credit: 'Virginia Department of Historic Resources; U.S. Geological Survey; VGIN', link: 'https://www.dhr.virginia.gov/wp-content/uploads/2022/12/WR-041_Town-of-Front_Royal_Historic_Resources_Survey_1993_PAV_report.pdf' },
  view: { dist: 85, yaw: 5.9, pitch: 0.14 },   // from the drive south of the tower, looking north-north-west
  build() { return waterTower(); },
};

// The Star: Front Royal's lit holiday star on a guyed wooden pole at the south end of town (near the Front
// Royal Plaza). Per the Northern Virginia Daily ("Star over Front Royal will continue shining", Josh Gully, Dec 17,
// 2018), a local steelworker built it in the 1960s from tubing scraps
// and lights after his crew finished building the Front Royal Plaza, and
// residents know the holidays have arrived when it lights up. The sim shows no house label and no address.
// Position: 38.89297 N, 78.18619 W, the top of the open hillside field
// (the owner's first hint was in woods with no view). It best fits his clues: seen on the hill ahead while driving south
// on Commerce Ave, and a view over all of downtown from just behind the star (line-of-sight search over the 2020 USGS
// 3DEP lidar, tools/landmarks/commerceview.py; scores in docs/THE-STAR.md). The lidar shows no pole there (a 0.25 m
// wooden pole is easy to miss), so the pole height is an estimate.
import { holidayStar, lit, hoisted } from '../models/holiday-star.js';
import { enu } from '../geo.js';

const GLOW_PX = 34;   // minimum glow size on a 540 px tall screen
const FACE = [38.917693, -78.18998];   // the star faces downtown (the gazebo), where locals look for it

export const THE_STAR = {
  id: 'the-star',
  name: 'The Star',
  label: 'The Star',
  lat: 38.89297, lon: -78.18619,
  ground: 341.9,          // m NAVD88, lidar ground at the spot
  // shape from the owner's description of reference photos (docs/THE-STAR.md): a dark round wooden pole with guy
  // wires and a wire-outline star of bulbs; star about 2.75 m tall, bare pole ~2.6 star-heights, top point ~10 m
  centreH: 8.5,           // m, estimate: star centre above ground
  starR: 1.52,            // m, estimate: outer radius (2.75 m tall, 2.9 m across)
  get height() { return this.centreH + this.starR; },
  clearR: 6,
  desc: 'A lit star of bulbs on a guyed wooden pole at the south end of Front Royal, near the Front Royal Plaza. A local '
    + 'steelworker built it in the 1960s from tubing scraps and lights after '
    + 'his crew finished building the Front Royal Plaza. It is lit every '
    + 'Christmas season, and residents know the holidays have arrived when it lights up. (Northern Virginia Daily, '
    + '"Star over Front Royal will continue shining", Dec 17, 2018.) Pole height and star size here are estimates.',
  source: 'Northern Virginia Daily, Dec 17, 2018 (story); position from line-of-sight analysis of the owner\'s clues over USGS 3DEP lidar 2020 (ground, trees, buildings)',
  credit: { layer: 'The Star (landmark)', source: 'Story: Northern Virginia Daily, "Star over Front Royal will continue shining" (Josh Gully, Dec 17, 2018). Ground: USGS 3DEP lidar 2020, tile 17spd440080',
    license: 'News article cited for facts (not reproduced); lidar public domain', credit: 'Northern Virginia Daily; U.S. Geological Survey', link: 'https://www.nvdaily.com/nvdaily/star-over-front-royal-will-continue-shining/article_d0b97a2e-41a0-58c9-a0c7-08f9b5bc84c7.html' },
  view: { dist: 120, yaw: 3.3, pitch: 0.18 },
  build() {
    const o = holidayStar({ centreH: this.centreH, starR: this.starR, lit: false });
    // turn the star's face toward downtown (the model's star faces +-z; scene z = -north)
    const [e0, n0] = enu(this.lat, this.lon), [e1, n1] = enu(FACE[0], FACE[1]);
    o.rotation.y = Math.atan2(e1 - e0, -(n1 - n0));
    return o;
  },
  // The star is hoisted for the season only (sim date Nov 25 - Jan 6) and in Santa mode, and lit at night then. The
  // rest of the year only the bare pole, halyard and hanger bar stand there: no label (a bare pole is not a
  // landmark). Landmarks are drawn at true size (landmarks.js, k = 1); the reset below just keeps that explicit.
  update(it, app) {
    const santa = app.vehicle?.kind === 'santa' && app.mode === 'drive';
    const season = santa || !!app.simDate?.christmasSeason();
    if (it.obj.userData.hoisted !== season) hoisted(it.obj, season);
    it.hideLabel = !season;
    if (!season) { it.k = 1; it.root.scale.setScalar(1); }
    const on = !!app.night && season;
    if (it.obj.userData.lit !== on) lit(it.obj, on);
    // the glow keeps at least GLOW_PX on screen (lit stars read from across town even when the tower is a speck)
    if (on) {
      const cam = app.camera, vh = app.renderer.domElement.clientHeight || 540;
      const pxPerM = vh / (2 * Math.tan((cam.fov * Math.PI) / 360) * Math.max(1, it.dist));
      const size = Math.max(this.starR * 2.6 * it.k, (GLOW_PX * vh / 540) / pxPerM);
      it.obj.userData.glow.scale.setScalar(size / it.k);
      it.labelLift = Math.max(0, size / 2 - this.starR * it.k);   // keep the label above the glow
    }
  },
};

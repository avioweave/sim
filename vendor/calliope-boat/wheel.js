// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/wheel.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The two moving parts: the sternwheel, and the stage that swings out over the
 * bow to put people ashore.
 */

import * as THREE from 'three';
import { BOAT_BEAM, BOAT_LENGTH } from './hull.js';
                                                  

/** How far the stage reaches past the bow when it is down. */
const STAGE_LENGTH = 5.4;
/** How wide. Narrow: two abreast at most, which is what one actually was. */
const STAGE_WIDTH = 1.15;
/**
 * How far up it swings when stowed, in radians.
 *
 * Positive. Negative swung it down into the river, where it trailed under way
 * and then *lifted* to let people board - exactly backwards. The plank points
 * forward along negative z, so a positive rotation about x raises the far end.
 *
 * Near vertical, and narrow, because at seven units by two it stood over the
 * bow like a barn door and was the first thing anyone saw of her.
 */
const STAGE_STOWED = 1.42;

                     
                                                           
                     
                                        
                                   
                          
  

export function buildWheel(
  workshop          ,
  group             ,
  paint       
)        {
  const keep = workshop.keep;

  const wheel = new THREE.Group();
  wheel.position.set(0, 0.9, BOAT_LENGTH * 0.5 + 1.1);

  const hub = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(0.3, 0.3, BOAT_BEAM + 0.6, 8)),
    paint.iron
  );
  hub.rotation.z = Math.PI / 2;
  wheel.add(hub);

  // Spokes and rims, so it reads as a wheel from the side rather than as a drum
  // with slats. This is the part of her a player looks at most: it is the only
  // thing on the boat that moves at a speed they chose.
  const rim = keep(new THREE.TorusGeometry(1.55, 0.05, 4, 14));
  for (const side of [-1, 1]) {
    const hoop = new THREE.Mesh(rim, paint.trim);
    hoop.rotation.y = Math.PI / 2;
    hoop.position.x = side * (BOAT_BEAM * 0.5 + 0.15);
    wheel.add(hoop);
  }

  const spoke = keep(new THREE.BoxGeometry(0.06, 3, 0.06));
  const paddle = keep(new THREE.BoxGeometry(BOAT_BEAM + 0.2, 0.12, 0.95));
  const BLADES = 8;
  for (let i = 0; i < BLADES; i += 1) {
    const angle = (i / BLADES) * Math.PI * 2;

    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(spoke, paint.timber);
      arm.position.x = side * (BOAT_BEAM * 0.5 + 0.15);
      arm.rotation.x = angle;
      wheel.add(arm);
    }

    const blade = new THREE.Mesh(paddle, paint.trim);
    blade.position.set(0, Math.sin(angle) * 1.5, Math.cos(angle) * 1.5);
    blade.rotation.x = -angle;
    wheel.add(blade);
  }
  group.add(wheel);

  /**
   * No paddlebox.
   *
   * A housing over the wheel is authentic and it was tried, and it turned her
   * stern into a white barrel with the one moving part on the boat hidden
   * inside it. Plenty of sternwheelers ran their wheels open, and the wheel is
   * the thing a player watches - it is the only part of her that moves at a
   * speed they chose.
   */

  /**
   * The stage: a gangplank on a hinge at the bow, swung up against the staff
   * under way and lowered onto the bank to land. Hinged rather than moved, so
   * lowering it reads as a plank being swung down rather than one sliding out
   * of the hull.
   */
  const stageGroup = new THREE.Group();
  stageGroup.position.set(0, 1.1, -BOAT_LENGTH * 0.5 - 0.4);

  const plank = new THREE.Mesh(
    keep(new THREE.BoxGeometry(STAGE_WIDTH, 0.16, STAGE_LENGTH)),
    paint.timber
  );
  plank.position.z = -STAGE_LENGTH * 0.5;
  stageGroup.add(plank);

  // A rope rail down one side, which is what people held on the way up.
  const rope = new THREE.Mesh(
    keep(new THREE.BoxGeometry(0.04, 0.04, STAGE_LENGTH * 0.9)),
    paint.deck
  );
  rope.position.set(STAGE_WIDTH * 0.5, 0.42, -STAGE_LENGTH * 0.5);
  stageGroup.add(rope);
  group.add(stageGroup);

  return {
    group: wheel,
    stageGroup,
    setStage: (down) => {
      stageGroup.rotation.x = STAGE_STOWED * (1 - down);
    },
  };
}

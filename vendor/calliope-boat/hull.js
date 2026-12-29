// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/hull.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The boat herself: hull, three decks, and everything screwed to them.
 *
 * A Mississippi packet was a flat-bottomed box with a wedding cake on it, and
 * almost all of her character is in the fiddly bits - the railings, the
 * scrollwork under the deck edges, the name boards, the bell. The box alone
 * reads as a crate.
 */

import * as THREE from 'three';
import {
  mixPaint,
  paintNameBoard,
             
                
} from './parts.js';
import { buildLeadmen } from './leadmen.js';
import { buildDeckhands } from './deckhands.js';

export const BOAT_LENGTH = 11;
export const BOAT_BEAM = 4.2;

/** Deck heights, named because six magic numbers in a row are unreadable. */
export const MAIN_DECK_Y = 1;
export const BOILER_DECK_Y = 3.1;
const TEXAS_DECK_Y = 4.5;

/**
 * The wheel recess.
 *
 * A sternwheeler's wheel is wider than her hull and turns level with the main
 * deck, so the hull cannot simply run out to a transom under it. The stern is
 * cut away instead: the hull and the deck stop forward of the wheel's sweep,
 * and two guards flare out past it and run aft to carry the shaft. Without the
 * cut, the blades pass through the deck and the hull on every turn.
 *
 * `STERN_WELL_FROM` is where they stop. It clears the forward-most point the
 * blades reach, which `stern-clearance.test.ts` measures off the built wheel
 * rather than trusting these numbers to stay in step by hand.
 */
export const STERN_WELL_FROM = 4.2;
/** Half the width of the cut, which the wheel turns inside. */
const STERN_WELL_HALF_WIDTH = 2.55;
/** Half the width over the guards, which run outboard of the wheel. */
const STERN_GUARD_HALF_WIDTH = 3.05;
/** How far aft the guards run - past the shaft, so they can carry it. */
const STERN_GUARD_TO = 7;
/** How far forward of the cut the guards start, so they land on the deck. */
const STERN_GUARD_OVERLAP = 0.6;

                    
                     
               
                                                                
                   
  

export function buildHull(workshop          , name        )       {
  const group = new THREE.Group();
  const paint = mixPaint(workshop);
  const keep = workshop.keep;

  // The hull: flat-bottomed, because she drew about four feet and had to work
  // in water a rowing boat would worry about.
  const hullLength = BOAT_LENGTH * 0.5 + STERN_WELL_FROM;
  const hullCenterZ = (STERN_WELL_FROM - BOAT_LENGTH * 0.5) * 0.5;
  const hull = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM, 1.5, hullLength)),
    paint.hull
  );
  hull.position.set(0, 0.15, hullCenterZ);
  group.add(hull);

  // A blunt wedge at the bow, so there is a pointed end to aim.
  const bow = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(0, BOAT_BEAM * 0.5, 2.6, 4, 1)),
    paint.hull
  );
  bow.rotation.set(Math.PI / 2, Math.PI / 4, 0);
  bow.position.set(0, 0.15, -BOAT_LENGTH * 0.5 - 0.9);
  bow.scale.set(1, 1, 0.62);
  group.add(bow);

  // A red boot-topping at the waterline. One stripe, and she stops looking
  // like a brown box.
  const boot = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM + 0.06, 0.22, hullLength + 0.06)),
    paint.trim
  );
  boot.position.set(0, 0.72, hullCenterZ);
  group.add(boot);

  const deckFrom = -BOAT_LENGTH * 0.5 - 0.3;
  const deckLength = STERN_WELL_FROM - deckFrom;
  const mainDeck = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM + 0.9, 0.22, deckLength)),
    paint.deck
  );
  mainDeck.position.set(0, MAIN_DECK_Y, deckFrom + deckLength * 0.5);
  group.add(mainDeck);

  buildSternGuards(workshop, group, paint);
  buildMainDeckCargo(workshop, group, paint);
  buildLeadmen(workshop, group, paint);
  buildDeckhands(workshop, group, paint);
  buildColonnade(workshop, group, paint);

  // The boiler deck: the passenger cabin, set in from the deck below so there
  // is a promenade round it.
  const cabin = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM - 0.5, 1.9, BOAT_LENGTH * 0.62)),
    paint.deck
  );
  cabin.position.set(0, 2.05, 0.4);
  group.add(cabin);

  buildCabinWindows(workshop, group, paint);

  const boilerDeck = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM + 0.5, 0.18, BOAT_LENGTH * 0.68)),
    paint.deck
  );
  boilerDeck.position.set(0, BOILER_DECK_Y, 0.4);
  group.add(boilerDeck);

  const texasDeck = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM - 1.9, 0.18, BOAT_LENGTH * 0.6)),
    paint.deck
  );
  texasDeck.position.set(0, TEXAS_DECK_Y, 0.4);
  group.add(texasDeck);

  // The texas cabin, where the officers slept, under the pilot house.
  const texas = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM - 2.1, 1.3, BOAT_LENGTH * 0.3)),
    paint.deck
  );
  texas.position.set(0, 4.02, 1.1);
  group.add(texas);

  buildPilotHouse(workshop, group, paint);
  buildStacks(workshop, group, paint);
  buildNameBoards(workshop, group, name);
  buildRailings(workshop, group, paint);
  buildGingerbread(workshop, group, paint);
  buildTrim(workshop, group, paint);
  const flag = buildBellAndStaff(workshop, group, paint);

  return { group, paint, flag };
}

/**
 * A few accent-coloured trim bands, so the boat's colour isn't only the
 * boot-topping and the pilot house roof.
 *
 * The same `paint.trim` as everywhere else - the point of this piece is that
 * there is no new colour, just more places the existing one shows up.
 */
function buildTrim(workshop          , group             , paint       ) {
  const keep = workshop.keep;

  // A fascia board along the boiler deck's outer edge.
  const fascia = keep(
    new THREE.BoxGeometry(BOAT_BEAM + 0.56, 0.05, BOAT_LENGTH * 0.68 + 0.06)
  );
  const fasciaMesh = new THREE.Mesh(fascia, paint.trim);
  fasciaMesh.position.set(0, BOILER_DECK_Y - 0.11, 0.4);
  group.add(fasciaMesh);

  // A trim band across the bow, under the jackstaff.
  const bowBand = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOAT_BEAM * 0.5 + 0.06, 0.16, 0.1)),
    paint.trim
  );
  bowBand.position.set(0, 1.4, -BOAT_LENGTH * 0.5 - 0.6);
  group.add(bowBand);
}

/**
 * The guards: the two walkways that flare out past the wheel and run aft
 * alongside it, and the cheek beams and bearing blocks under them that the
 * shaft turns in.
 *
 * This is what a sternwheeler had instead of a transom. The wheel is wider
 * than the hull, so the hull stops at `STERN_WELL_FROM` and these carry on
 * outboard of the sweep - which is both how she was built and the only way
 * the blades clear the deck.
 */
function buildSternGuards(
  workshop          ,
  group             ,
  paint       
) {
  const keep = workshop.keep;

  const width = STERN_GUARD_HALF_WIDTH - STERN_WELL_HALF_WIDTH;
  const centerX = (STERN_GUARD_HALF_WIDTH + STERN_WELL_HALF_WIDTH) * 0.5;
  const from = STERN_WELL_FROM - STERN_GUARD_OVERLAP;
  const length = STERN_GUARD_TO - from;
  const centerZ = from + length * 0.5;

  const walk = keep(new THREE.BoxGeometry(width, 0.22, length));
  // The cheek: the timber under the guard, on edge, that the shaft is hung
  // from. Deeper than the deck it carries, because it is carrying the wheel.
  const cheek = keep(new THREE.BoxGeometry(width * 0.55, 0.62, length));
  const bearing = keep(new THREE.BoxGeometry(width * 0.9, 0.5, 0.62));

  for (const side of [-1, 1]) {
    const deck = new THREE.Mesh(walk, paint.deck);
    deck.position.set(side * centerX, MAIN_DECK_Y, centerZ);
    group.add(deck);

    const beam = new THREE.Mesh(cheek, paint.timber);
    beam.position.set(side * centerX, MAIN_DECK_Y - 0.42, centerZ);
    group.add(beam);

    const block = new THREE.Mesh(bearing, paint.iron);
    block.position.set(side * centerX, 0.9, 6.6);
    group.add(block);
  }
}

/**
 * Freight on the main deck.
 *
 * A packet carried cargo as well as people and the foredeck was always stacked
 * with it. It is also the only thing that gives the lowest deck any silhouette
 * at all - without it she is a plank with a house on it.
 *
 * The main deck ran from the bow to the stern well. Forward of the cabin was
 * solid freight: cotton bales stacked three high, barrels of molasses and pork,
 * crates of dry goods, cordwood for the boilers, and lumber for the towns
 * upriver. A narrow gangway down the centre was all that was left for the
 * roustabouts, and it was not always left for them.
 */
function buildMainDeckCargo(
  workshop          ,
  group             ,
  paint       
) {
  const keep = workshop.keep;

  const barrel = keep(new THREE.CylinderGeometry(0.28, 0.28, 0.7, 8));
  const crate = keep(new THREE.BoxGeometry(0.62, 0.5, 0.62));
  const cottonBale = keep(new THREE.BoxGeometry(0.9, 0.55, 0.65));
  const cordwood = keep(new THREE.BoxGeometry(0.7, 0.4, 1.2));
  const lumber = keep(new THREE.BoxGeometry(0.5, 0.2, 1.8));

  const cotton = keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xede8d8),
      roughness: 0.95,
      metalness: 0,
      flatShading: true,
    })
  );
  const firewood = keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x6b5132),
      roughness: 0.95,
      metalness: 0,
      flatShading: true,
    })
  );

  // Port side forward: cotton bales stacked three tiers high against the rail.
  const cottonStack                             = [
    [-1.6, 0, -4.2],
    [-1.6, 0, -3.4],
    [-1.6, 0, -2.6],
    [-1.6, 0.55, -4.2],
    [-1.6, 0.55, -3.4],
    [-1.6, 1.1, -3.4],
  ];
  for (const [x, lift, z] of cottonStack) {
    const bale = new THREE.Mesh(cottonBale, cotton);
    bale.position.set(x, MAIN_DECK_Y + 0.39 + lift, z);
    bale.userData.cargo = true;
    group.add(bale);
  }

  // Starboard forward: barrels two deep against the rail.
  const barrels                             = [
    [1.5, 0, -4.4],
    [1.5, 0, -3.7],
    [1.5, 0, -3.0],
    [0.9, 0, -4.3],
    [0.9, 0, -3.6],
    [1.5, 0.7, -4.0],
    [1.5, 0.7, -3.3],
  ];
  for (const [x, lift, z] of barrels) {
    const mesh = new THREE.Mesh(barrel, paint.timber);
    mesh.position.set(x, MAIN_DECK_Y + 0.46 + lift, z);
    mesh.userData.cargo = true;
    group.add(mesh);
  }

  // Cordwood for the boilers, stacked amidships port side.
  const wood                             = [
    [-1.7, 0, -1.8],
    [-1.7, 0, -0.6],
    [-1.7, 0.4, -1.2],
  ];
  for (const [x, lift, z] of wood) {
    const mesh = new THREE.Mesh(cordwood, firewood);
    mesh.position.set(x, MAIN_DECK_Y + 0.31 + lift, z);
    mesh.userData.cargo = true;
    group.add(mesh);
  }

  // Lumber stacked starboard amidships, long pieces fore-and-aft.
  const lumberStack                             = [
    [1.6, 0, -1.6],
    [1.6, 0.2, -1.6],
    [1.6, 0, 0.2],
  ];
  for (const [x, lift, z] of lumberStack) {
    const mesh = new THREE.Mesh(lumber, paint.timber);
    mesh.position.set(x, MAIN_DECK_Y + 0.21 + lift, z);
    mesh.userData.cargo = true;
    group.add(mesh);
  }

  // Crates scattered in the gangway and at the stage area aft.
  const crates                                     = [
    [-0.5, 0, -3.9, 0.3],
    [0.3, 0, -4.5, -0.2],
    [-0.9, 0, -1.0, 0.5],
    [0.6, 0, 1.2, -0.4],
    [-0.4, 0, 1.8, 0.1],
    [1.1, 0, 2.4, 0.7],
  ];
  for (const [x, lift, z, yaw] of crates) {
    const mesh = new THREE.Mesh(crate, paint.hull);
    mesh.position.set(x, MAIN_DECK_Y + 0.36 + lift, z);
    mesh.rotation.y = yaw;
    mesh.userData.cargo = true;
    group.add(mesh);
  }

  // A few more barrels aft near the stage, waiting to be rolled ashore.
  for (const [x, z] of [
    [-1.3, 2.0],
    [1.4, 3.0],
    [-1.5, 3.2],
  ]         ) {
    const mesh = new THREE.Mesh(barrel, paint.timber);
    mesh.position.set(x, MAIN_DECK_Y + 0.46, z);
    mesh.userData.cargo = true;
    group.add(mesh);
  }
}

/**
 * The row of slim posts holding the boiler deck up over the main one.
 *
 * The single most recognisable thing about a packet's profile after the stacks,
 * and cheap: one geometry, fourteen instances of it.
 */
function buildColonnade(workshop          , group             , paint       ) {
  const post = workshop.keep(
    new THREE.CylinderGeometry(0.07, 0.07, BOILER_DECK_Y - MAIN_DECK_Y, 6)
  );

  for (let i = 0; i < 7; i += 1) {
    const z = -BOAT_LENGTH * 0.32 + (i / 6) * BOAT_LENGTH * 0.66;
    for (const side of [-1, 1]) {
      const mesh = new THREE.Mesh(post, paint.deck);
      mesh.position.set(side * (BOAT_BEAM * 0.5 + 0.2), 2.05, z);
      group.add(mesh);
    }
  }
}

/**
 * Windows: down both sides of the cabin, across the after end looking at the
 * wheel, and up on the texas.
 *
 * The after windows are the ones worth having. Sitting in the cabin watching
 * your own paddlewheel turn is the single most steamboat thing there is, and
 * the boat had a blank wall there.
 */
function buildCabinWindows(
  workshop          ,
  group             ,
  paint       
) {
  /**
   * How far a pane stands out from the wall it is in.
   *
   * They were set exactly flush, which puts two faces on the same plane and
   * leaves the depth buffer to pick one - so which of them won changed with the
   * camera angle and the whole second deck flickered as she turned. Standing
   * them proud costs nothing and there is nothing left to argue about.
   */
  const PROUD = 0.035;
  const side = workshop.keep(new THREE.BoxGeometry(0.04, 0.72, 0.42));
  for (let i = 0; i < 6; i += 1) {
    const z = -BOAT_LENGTH * 0.24 + (i / 5) * BOAT_LENGTH * 0.48;
    for (const at of [-1, 1]) {
      const mesh = new THREE.Mesh(side, paint.glass);
      mesh.position.set(at * (BOAT_BEAM * 0.5 - 0.24 + PROUD), 2.2, z);
      group.add(mesh);
    }
  }

  // Aft, looking straight at the wheel.
  const stern = workshop.keep(new THREE.BoxGeometry(0.52, 0.8, 0.04));
  for (const at of [-0.75, 0, 0.75]) {
    const mesh = new THREE.Mesh(stern, paint.glass);
    mesh.position.set(at, 2.2, BOAT_LENGTH * 0.31 + 0.42 + PROUD);
    group.add(mesh);
  }

  // And the texas above, where the officers had theirs.
  const upper = workshop.keep(new THREE.BoxGeometry(0.04, 0.5, 0.4));
  for (let i = 0; i < 3; i += 1) {
    const z = 0.3 + (i - 1) * 0.85;
    for (const at of [-1, 1]) {
      const mesh = new THREE.Mesh(upper, paint.glass);
      mesh.position.set(at * ((BOAT_BEAM - 2.1) * 0.5 + PROUD), 4.05, z);
      group.add(mesh);
    }
  }

  const upperStern = workshop.keep(new THREE.BoxGeometry(0.5, 0.5, 0.04));
  const aft = new THREE.Mesh(upperStern, paint.glass);
  aft.position.set(0, 4.05, 1.1 + BOAT_LENGTH * 0.15 + PROUD);
  group.add(aft);
}

/** The pilot house: where you are, with windows all round because it had to be. */
function buildPilotHouse(workshop          , group             , paint       ) {
  const keep = workshop.keep;

  const house = new THREE.Mesh(
    keep(new THREE.BoxGeometry(1.8, 1.3, 2)),
    paint.deck
  );
  house.position.set(0, 5.25, -1.9);
  group.add(house);

  // Glass on three sides. A pilot could see everything but straight astern,
  // which is why he needed the wheel where it is.
  const front = new THREE.Mesh(
    keep(new THREE.BoxGeometry(1.55, 0.72, 0.05)),
    paint.glass
  );
  front.position.set(0, 5.42, -2.92);
  group.add(front);

  const sidePane = keep(new THREE.BoxGeometry(0.05, 0.72, 1.7));
  for (const side of [-1, 1]) {
    const mesh = new THREE.Mesh(sidePane, paint.glass);
    mesh.position.set(side * 0.92, 5.42, -1.9);
    group.add(mesh);
  }

  const roof = new THREE.Mesh(
    keep(new THREE.BoxGeometry(2.2, 0.16, 2.4)),
    paint.trim
  );
  roof.position.set(0, 5.98, -1.9);
  group.add(roof);

  // A little finial on the roof, because they all had one.
  const finial = new THREE.Mesh(
    keep(new THREE.ConeGeometry(0.16, 0.5, 6)),
    paint.brass
  );
  finial.position.set(0, 6.3, -1.9);
  group.add(finial);
}

/** Two tall stacks with the crown they always had, and a tie-rod between them. */
function buildStacks(workshop          , group             , paint       ) {
  const keep = workshop.keep;
  const stack = keep(new THREE.CylinderGeometry(0.3, 0.34, 5.4, 10));
  const crown = keep(new THREE.CylinderGeometry(0.46, 0.3, 0.55, 10));
  // The fluted crown: a ring of short spikes round the top, which is the detail
  // that says "steamboat" faster than anything else on her.
  const flute = keep(new THREE.ConeGeometry(0.07, 0.42, 4));

  for (const side of [-1, 1]) {
    const pipe = new THREE.Mesh(stack, paint.iron);
    pipe.position.set(side * 1.05, 5.6, -2.6);
    group.add(pipe);

    const cap = new THREE.Mesh(crown, paint.iron);
    cap.position.set(side * 1.05, 8.52, -2.6);
    group.add(cap);

    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2;
      const spike = new THREE.Mesh(flute, paint.iron);
      spike.position.set(
        side * 1.05 + Math.cos(angle) * 0.42,
        8.92,
        -2.6 + Math.sin(angle) * 0.42
      );
      group.add(spike);
    }

    // Guy wires: thin steel cables from up the stack down to the boiler
    // deck, one fore, one aft, one outboard - what actually kept a stack
    // that tall standing in a wind, not just the crown on top of it.
    const anchor = { x: side * 1.05, y: 7.2, z: -2.6 };
    const feet                             = [
      [side * 1.05, BOILER_DECK_Y, -2.6 - 1.1], // fore
      [side * 1.05, BOILER_DECK_Y, -2.6 + 1.1], // aft
      [side * 1.9, BOILER_DECK_Y, -2.6], // outboard
    ];
    for (const [fx, fy, fz] of feet) {
      group.add(guyWire(workshop, paint, anchor, { x: fx, y: fy, z: fz }));
    }
  }

  const tie = new THREE.Mesh(
    keep(new THREE.BoxGeometry(2.1, 0.06, 0.06)),
    paint.iron
  );
  tie.position.set(0, 7.4, -2.6);
  group.add(tie);
}

/** A thin cylinder stretched and aimed between two points - one guy wire. */
function guyWire(
  workshop          ,
  paint       ,
  from                                     ,
  to                                     
)             {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);

  const wire = new THREE.Mesh(
    workshop.keep(new THREE.CylinderGeometry(0.012, 0.012, length, 4)),
    paint.iron
  );
  wire.position.set(from.x + dx * 0.5, from.y + dy * 0.5, from.z + dz * 0.5);
  // A cylinder's axis is y; point it from `from` to `to` by aiming the same
  // way `lookAt` would, then correcting the 90 degree offset.
  wire.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(dx, dy, dz).normalize()
  );
  return wire;
}

/** Her name, on a board between the stacks and on both sides of the cabin. */
function buildNameBoards(workshop          , group             , name        ) {
  const lettering = paintNameBoard(workshop, name);
  const board = workshop.keep(new THREE.PlaneGeometry(2.6, 0.65));

  // Between the stacks, facing forward - what a town saw coming.
  const forward = new THREE.Mesh(board, lettering);
  forward.position.set(0, 6.6, -2.94);
  group.add(forward);

  const aft = new THREE.Mesh(board, lettering);
  aft.position.set(0, 6.6, -2.26);
  aft.rotation.y = Math.PI;
  group.add(aft);

  // And along the cabin either side, which is what anyone on the bank read.
  const side = workshop.keep(new THREE.PlaneGeometry(3.4, 0.6));
  for (const at of [-1, 1]) {
    const mesh = new THREE.Mesh(side, lettering);
    mesh.position.set(at * (BOAT_BEAM * 0.5 - 0.23), 2.7, 0.4);
    mesh.rotation.y = at * (Math.PI / 2);
    group.add(mesh);
  }
}

/** Railings round every deck, which is most of what stops her reading as a box. */
function buildRailings(workshop          , group             , paint       ) {
  // The main deck, which had none - and it is the deck a player sees most of,
  // because it is the one at the waterline with the cargo and the crowd on it.
  railing(workshop, group, paint, {
    y: MAIN_DECK_Y + 0.11,
    halfWidth: (BOAT_BEAM + 0.9) * 0.5,
    from: -BOAT_LENGTH * 0.5 - 0.2,
    to: STERN_WELL_FROM,
  });

  // Round the wheel recess: a rail across the cut so the deck does not simply
  // open onto the blades, and one down the outboard edge of each guard.
  crossRailing(workshop, group, paint, {
    y: MAIN_DECK_Y + 0.11,
    halfWidth: STERN_WELL_HALF_WIDTH,
    z: STERN_WELL_FROM,
  });
  railing(workshop, group, paint, {
    y: MAIN_DECK_Y + 0.11,
    halfWidth: STERN_GUARD_HALF_WIDTH,
    from: STERN_WELL_FROM - STERN_GUARD_OVERLAP,
    to: STERN_GUARD_TO,
  });

  const boilerHalf = (BOAT_BEAM + 0.5) * 0.5;
  const boilerFrom = 0.4 - BOAT_LENGTH * 0.34;
  const boilerTo = 0.4 + BOAT_LENGTH * 0.34;
  railing(workshop, group, paint, {
    y: BOILER_DECK_Y + 0.09,
    halfWidth: boilerHalf,
    from: boilerFrom,
    to: boilerTo,
  });
  crossRailing(workshop, group, paint, {
    y: BOILER_DECK_Y + 0.09,
    halfWidth: boilerHalf,
    z: boilerFrom,
  });
  crossRailing(workshop, group, paint, {
    y: BOILER_DECK_Y + 0.09,
    halfWidth: boilerHalf,
    z: boilerTo,
  });

  const texasHalf = (BOAT_BEAM - 1.9) * 0.5;
  const texasFrom = 0.4 - BOAT_LENGTH * 0.3;
  const texasTo = 0.4 + BOAT_LENGTH * 0.3;
  railing(workshop, group, paint, {
    y: TEXAS_DECK_Y + 0.09,
    halfWidth: texasHalf,
    from: texasFrom,
    to: texasTo,
  });
  crossRailing(workshop, group, paint, {
    y: TEXAS_DECK_Y + 0.09,
    halfWidth: texasHalf,
    z: texasTo,
  });
}

function railing(
  workshop          ,
  group             ,
  paint       ,
  at                                                            
) {
  const length = at.to - at.from;
  const rail = workshop.keep(new THREE.BoxGeometry(0.05, 0.05, length));
  const stanchion = workshop.keep(
    new THREE.CylinderGeometry(0.025, 0.025, 0.42, 4)
  );

  for (const side of [-1, 1]) {
    for (const height of [0.42, 0.24]) {
      const bar = new THREE.Mesh(rail, paint.deck);
      bar.position.set(
        side * at.halfWidth,
        at.y + height,
        at.from + length / 2
      );
      group.add(bar);
    }

    const posts = Math.max(3, Math.round(length / 0.85));
    for (let i = 0; i <= posts; i += 1) {
      const post = new THREE.Mesh(stanchion, paint.deck);
      post.position.set(
        side * at.halfWidth,
        at.y + 0.21,
        at.from + (i / posts) * length
      );
      group.add(post);
    }
  }
}

/** A rail across the width of a deck at one end — fore or aft. */
function crossRailing(
  workshop          ,
  group             ,
  paint       ,
  at                                             
) {
  const width = at.halfWidth * 2;
  const rail = workshop.keep(new THREE.BoxGeometry(width, 0.05, 0.05));
  const stanchion = workshop.keep(
    new THREE.CylinderGeometry(0.025, 0.025, 0.42, 4)
  );

  for (const height of [0.42, 0.24]) {
    const bar = new THREE.Mesh(rail, paint.deck);
    bar.position.set(0, at.y + height, at.z);
    group.add(bar);
  }

  const posts = Math.max(3, Math.round(width / 0.85));
  for (let i = 0; i <= posts; i += 1) {
    const post = new THREE.Mesh(stanchion, paint.deck);
    post.position.set(-at.halfWidth + (i / posts) * width, at.y + 0.21, at.z);
    group.add(post);
  }
}

/**
 * The scrollwork under the deck edges.
 *
 * "Steamboat gothic" - fretted wooden lace hung off every overhang, and the
 * thing that made these boats look like floating cakes rather than barges. A
 * row of small triangles reads as it from any distance a player sees her from,
 * and costs one geometry.
 */
function buildGingerbread(
  workshop          ,
  group             ,
  paint       
) {
  const scallop = workshop.keep(new THREE.ConeGeometry(0.16, 0.3, 3));

  for (const [y, halfWidth, from, to] of [
    [BOILER_DECK_Y - 0.06, (BOAT_BEAM + 0.5) * 0.5, -3.3, 4.1],
    [TEXAS_DECK_Y - 0.06, (BOAT_BEAM - 1.9) * 0.5, -2.9, 3.7],
  ]         ) {
    const count = Math.round((to - from) / 0.42);
    for (let i = 0; i <= count; i += 1) {
      for (const side of [-1, 1]) {
        const lace = new THREE.Mesh(scallop, paint.deck);
        lace.rotation.x = Math.PI;
        lace.position.set(
          side * halfWidth,
          y,
          from + (i / count) * (to - from)
        );
        group.add(lace);
      }
    }
  }
}

/** The bell on the roof, and the jackstaff at the bow with a flag on it. */
function buildBellAndStaff(
  workshop          ,
  group             ,
  paint       
)             {
  const keep = workshop.keep;

  // The big bell, forward on the texas roof, where every packet carried one.
  const yoke = new THREE.Mesh(
    keep(new THREE.BoxGeometry(0.7, 0.06, 0.06)),
    paint.iron
  );
  yoke.position.set(0, 5.05, 1.9);
  group.add(yoke);

  const bell = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(0.16, 0.34, 0.42, 8)),
    paint.brass
  );
  bell.position.set(0, 4.82, 1.9);
  group.add(bell);

  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(
      keep(new THREE.BoxGeometry(0.05, 0.42, 0.05)),
      paint.iron
    );
    leg.position.set(side * 0.32, 4.83, 1.9);
    group.add(leg);
  }

  // The jackstaff: a pole at the stem that a pilot steered by, lining it up on
  // whatever he was aiming at.
  const staff = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(0.05, 0.06, 4.2, 6)),
    paint.deck
  );
  staff.position.set(0, 3.1, -BOAT_LENGTH * 0.5 - 0.9);
  group.add(staff);

  /**
   * Lanterns fore and aft.
   *
   * Emissive rather than lit, so they hold their colour in the haze at the far
   * end of the river - and because a light that goes grey with distance is not
   * a light. They are the only warm points on her, and at any range past a
   * hundred units they are the only thing left of her at all.
   */
  const lantern = keep(new THREE.SphereGeometry(0.13, 6, 5));
  const lamp = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffd98a),
      emissive: new THREE.Color(0xffb347),
      emissiveIntensity: 1.4,
      roughness: 0.4,
    })
  );
  for (const [x, y, z] of [
    [0, 2.4, -BOAT_LENGTH * 0.5 - 0.9],
    [-2.8, MAIN_DECK_Y + 0.5, 5.4],
    [2.8, MAIN_DECK_Y + 0.5, 5.4],
  ]         ) {
    const light = new THREE.Mesh(lantern, lamp);
    light.position.set(x, y, z);
    group.add(light);
  }

  // Shifted so its luff (left edge) sits at x=0 - the staff - and the mesh
  // pivots from there rather than from its own centre, which is what lets
  // the scene loop wave it by rotating the mesh about y.
  const flagGeometry = keep(new THREE.PlaneGeometry(0.9, 0.55));
  flagGeometry.translate(0.45, 0, 0);
  const flag = new THREE.Mesh(
    flagGeometry,
    workshop.keep(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xd8443a),
        roughness: 0.85,
        side: THREE.DoubleSide,
      })
    )
  );
  flag.position.set(0, 4.85, -BOAT_LENGTH * 0.5 - 0.9);
  group.add(flag);

  return flag;
}

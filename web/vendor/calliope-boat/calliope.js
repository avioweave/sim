// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/calliope.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The instrument itself: two ranks of brass whistles on the texas deck, abaft
 * the pilot house, which is where it went so the pilot could reach it.
 *
 * Two ranks rather than one because the steam is the point. Every pipe blows
 * when its own note is played, and the tune spans thirty-one of them - as one
 * row that is a rank wider than the boat, so the tall pipes go forward and a
 * short rank stands in front of them. Which happens to be what the real ones
 * looked like, and about the right number: the standard river calliope was a
 * set of thirty-two whistles.
 *
 * Everything here is sized off the texas deck rather than off the hull. That
 * deck is only `BOAT_BEAM - 1.9` across, and an instrument drawn to the beam
 * hangs over the railing on each side of it - which it did.
 *
 * It stands abaft the pilot house rather than out over the stern, which is
 * where they were put and where there is somewhere for the player to sit: the
 * cabinet backs onto the house, she sits behind it, and the whole after half of
 * the deck is left clear.
 */

import * as THREE from 'three';
import { CALLIOPE_PIPES } from './tune.js';
                                                  

/** The tall rank forward. The rest stand in front of it. */
const FORWARD_RANK = 17;

/** The deck she sits on, and the top of her cabinet, which pipes stand on. */
const DECK_Y = 4.59;
const CHEST_Y = 5.01;
/**
 * Where the cabinet stands, which is right up against the pilot house.
 *
 * The house is two units deep centred on z = -1.9, so its after face is at
 * -0.9 and the cabinet's forward face lands on it.
 */
const CHEST_Z = -0.35;

                           
     
                                                                            
    
                                                                            
                                                                               
                                                  
     
                                                                 
                                                                                 
                                                         
  

export function buildCalliope(
  workshop          ,
  group             ,
  paint       
)              {
  const keep = workshop.keep;

  /**
   * The windchest, in varnished timber rather than the boat's red trim.
   *
   * It was the trim colour and the full beam of her, which put a scarlet slab
   * across the whole deck with some pipes on top - the biggest thing on the
   * boat, for the smallest. A calliope sat on a cabinet, so this is a cabinet:
   * inside the width of the rank, low, and dark enough that the brass standing
   * on it is what the eye goes to.
   */
  const chest = new THREE.Mesh(
    keep(new THREE.BoxGeometry(1.76, 0.42, 1.02)),
    paint.timber
  );
  chest.position.set(0, CHEST_Y - 0.21, CHEST_Z);
  group.add(chest);

  // Cheeks at the ends, which is what a keyboard instrument has instead of a
  // cut edge, and what stops the cabinet reading as a crate.
  const cheekGeometry = keep(new THREE.BoxGeometry(0.11, 0.56, 1.12));
  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(cheekGeometry, paint.trim);
    cheek.position.set(side * 0.92, CHEST_Y - 0.18, CHEST_Z);
    group.add(cheek);
  }

  /**
   * Brass, lit by two lights and no environment map.
   *
   * A high metalness with nothing to reflect comes out nearly black, and the
   * rank looked like it had been cut from brown card. Most of the shine has to
   * come from the diffuse colour instead, with just enough metalness left for
   * the highlight and a standing glow so it reads as polished at any hour.
   */
  const brass = keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xe3bf68),
      emissive: new THREE.Color(0xc8a24a),
      emissiveIntensity: 0.14,
      roughness: 0.26,
      metalness: 0.32,
      flatShading: true,
    })
  );

  const pipeGeometry = keep(new THREE.CylinderGeometry(0.046, 0.046, 1, 6));
  pipeGeometry.translate(0, 0.5, 0);
  // The short rank is a smaller whistle as well as a shorter one, which is what
  // keeps it from reading as the tall rank with its feet in a hole.
  const smallGeometry = keep(new THREE.CylinderGeometry(0.034, 0.034, 1, 6));
  smallGeometry.translate(0, 0.5, 0);

  const mouths                                        = [];
  const seat = new THREE.Matrix4();

  /**
   * A rank of pipes, as one instanced draw rather than one mesh apiece.
   *
   * Thirty-one whistles is thirty-one draw calls on a boat that is redrawn
   * every frame, for geometry that never moves once it is built. They share the
   * material `setVoice` brightens, so a whole rank is one instance buffer
   * written at construction and then left alone.
   */
  const rank = (
    count        ,
    z        ,
    halfWidth        ,
    longest        ,
    shortest        ,
    geometry                        
  ) => {
    const pipes = new THREE.InstancedMesh(geometry, brass, count);
    pipes.frustumCulled = false;
    pipes.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    for (let i = 0; i < count; i += 1) {
      // Longest to the left, like a keyboard, so the rank has a shape.
      const along = count === 1 ? 0 : i / (count - 1);
      const long = longest - along * (longest - shortest);
      const x = -halfWidth + along * halfWidth * 2;

      seat.makeScale(1, long, 1);
      seat.setPosition(x, CHEST_Y, z);
      pipes.setMatrixAt(i, seat);
      // The top of this pipe, which is where its steam gets out.
      mouths.push({ x, y: CHEST_Y + long, z });
    }

    pipes.instanceMatrix.needsUpdate = true;
    group.add(pipes);
    workshop.keepInstanced(pipes);
  };

  /**
   * The tall rank forward, the short one behind it.
   *
   * Behind, because the camera rides astern of her. Put the short rank forward
   * and the tall pipes stand in front of it and hide the thing entirely; what
   * the player is meant to see is a small rank with a big one rising over it.
   * Index order is pitch order either way - see `tune.ts`.
   */
  rank(FORWARD_RANK, CHEST_Z - 0.31, 0.76, 1.55, 0.78, pipeGeometry);
  rank(
    CALLIOPE_PIPES - FORWARD_RANK,
    CHEST_Z + 0.34,
    0.62,
    0.66,
    0.27,
    smallGeometry
  );

  // The keyboard, on a shelf off the back of the cabinet where somebody can
  // actually reach it.
  const keys = new THREE.Mesh(
    keep(new THREE.BoxGeometry(1.36, 0.08, 0.26)),
    paint.deck
  );
  keys.position.set(0, CHEST_Y - 0.04, CHEST_Z + 0.61);
  group.add(keys);

  const sharps = new THREE.Mesh(
    keep(new THREE.BoxGeometry(1.26, 0.05, 0.1)),
    paint.iron
  );
  sharps.position.set(0, CHEST_Y + 0.02, CHEST_Z + 0.55);
  group.add(sharps);

  return { mouths, ...seatThePlayer(workshop, group, paint, brass, keys) };
}

/**
 * Somebody to play it.
 *
 * The instrument sounding with nobody at it was the last thing that gave the
 * game away - a keyboard pressing itself. She appears when the pipes come up
 * and goes below when they stop, and her hands move while there are notes
 * under them, which is the whole performance.
 */
function seatThePlayer(
  workshop          ,
  group             ,
  paint       ,
  brass                            ,
  keys            
) {
  const keep = workshop.keep;
  const player = new THREE.Group();
  player.visible = false;
  group.add(player);

  const stool = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(0.17, 0.17, 0.34, 8)),
    paint.timber
  );
  stool.position.set(0, DECK_Y + 0.17, CHEST_Z + 1.17);
  player.add(stool);

  const cloth = keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x35406b),
      roughness: 0.78,
      flatShading: true,
    })
  );

  const body = new THREE.Mesh(
    keep(new THREE.CapsuleGeometry(0.16, 0.32, 3, 6)),
    cloth
  );
  body.position.set(0, DECK_Y + 0.62, CHEST_Z + 1.15);
  player.add(body);

  const head = new THREE.Mesh(
    keep(new THREE.SphereGeometry(0.125, 8, 6)),
    keep(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xd7a982),
        roughness: 0.8,
        flatShading: true,
      })
    )
  );
  head.position.set(0, DECK_Y + 0.96, CHEST_Z + 1.13);
  player.add(head);

  // A straw hat, because a calliope player in the sun wore one and because it
  // is the one thing that reads at any distance. Its own straw rather than the
  // pipes' brass, which glows - a hat that lit up with the music was not the
  // detail anybody was after.
  const hat = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(0.23, 0.23, 0.05, 10)),
    keep(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xd9c48a),
        roughness: 0.92,
        flatShading: true,
      })
    )
  );
  hat.position.set(0, DECK_Y + 1.06, CHEST_Z + 1.13);
  player.add(hat);

  const arms               = [];
  const armGeometry = keep(new THREE.CapsuleGeometry(0.05, 0.3, 3, 5));
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeometry, cloth);
    // Reaching forward to the keys, so the elbow is aft and the hand is on the
    // keyboard rather than hanging at her side. Close in to the shoulder, or it
    // reads as a plank floating beside her.
    arm.rotation.x = Math.PI * 0.42;
    arm.position.set(side * 0.15, DECK_Y + 0.72, CHEST_Z + 0.91);
    player.add(arm);
    arms.push(arm);
  }

  const keysY = keys.position.y;

  return {
    setVoice: (voice        , sounding                   ) => {
      // Hot brass. The pipes are the only thing on the boat that glows, and
      // they only do it while there is steam in them.
      brass.emissiveIntensity = 0.14 + 0.45 * voice;

      player.visible = voice > 0.05;
      if (!player.visible) {
        keys.position.y = keysY;
        return;
      }

      // The keys go down under the fingers playing them, and the hands go down
      // with them. Driven by how many notes are sounding rather than by a
      // clock, so a chord is a bigger movement than a single note and a rest is
      // no movement at all.
      const pressed = Math.min(1, sounding.length / 3);
      keys.position.y = keysY - 0.045 * pressed * voice;
      for (let i = 0; i < arms.length; i += 1) {
        // The two hands take turns, which is what playing looks like from
        // behind and costs nothing.
        const own = i === 0 ? pressed : 1 - pressed;
        arms[i] .position.y = DECK_Y + 0.72 - 0.05 * own * voice;
      }
    },
  };
}

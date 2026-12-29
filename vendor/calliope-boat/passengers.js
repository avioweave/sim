// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/passengers.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The people you are carrying, standing at the rail where you can see them.
 *
 * The fare was a number on the glass and nothing else, which made the whole
 * point of the game invisible from inside it. A boat with twenty souls at the
 * rail looks different from an empty one, and that difference is the only
 * reward the game has to offer.
 *
 * Each person has a distinct look — height, clothing colour, and accessories —
 * hashed off their berth index so the same person looks the same every frame
 * and across reloads.
 */

import * as THREE from 'three';
import { BOAT_BEAM, BOAT_LENGTH, BOILER_DECK_Y, MAIN_DECK_Y } from './hull.js';
                                           

/** As many as she can show. Past this the rail is full and the rest are below. */
const DECK_CAPACITY = 26;

                                
                       
                       
                     
  

                          
                                
                                                                     
                                                                              
  

/** What a person looks like, derived once from their berth index. */
                   
                 
                      
                 
                   
  

const WARDROBE = [
  0x36405c, 0x6d3a34, 0x2f4a3c, 0x7a6a3e, 0x4a3350, 0x8a8577, 0x333a42,
  0x5c3a2a, 0x2a4a5c, 0x6a5a3a, 0x4a2a3a, 0x3a5a4a, 0x5a4a6a,
];

const HAT_COLOURS = [0x2a2320, 0x4a3a2c, 0x6a5a4a, 0x3a3a3a, 0x5c4a38];

function deriveAppearance(index        )             {
  const hash = ((index * 2654435761) >>> 0) % 1000;
  const isChild = hash % 5 === 0;
  return {
    colour: WARDROBE[index % WARDROBE.length] ?? 0x36405c,
    heightScale: isChild ? 0.72 + (hash % 7) * 0.01 : 0.95 + (hash % 11) * 0.01,
    hat: hash % 4 < 3 ? ((hash % 3)             ) : 0,
    parasol: !isChild && hash % 7 === 0,
  };
}

export function buildPassengers(
  workshop          ,
  group             
)             {
  const bodyGeometry = workshop.keep(
    new THREE.CapsuleGeometry(0.16, 0.42, 3, 5)
  );
  bodyGeometry.translate(0, 0.37, 0);

  const bodyMaterial = workshop.keep(
    new THREE.MeshStandardMaterial({
      vertexColors: false,
      color: new THREE.Color(0xffffff),
      roughness: 0.85,
      flatShading: true,
    })
  );

  const body = workshop.keepInstanced(
    new THREE.InstancedMesh(bodyGeometry, bodyMaterial, DECK_CAPACITY)
  );
  body.instanceColor = new THREE.InstancedBufferAttribute(
    new Float32Array(DECK_CAPACITY * 3),
    3
  );
  body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  body.frustumCulled = false;

  const topHatGeometry = workshop.keep(
    new THREE.CylinderGeometry(0.07, 0.08, 0.22, 6)
  );
  topHatGeometry.translate(0, 0.11, 0);
  const topHatBrimGeometry = workshop.keep(
    new THREE.CylinderGeometry(0.13, 0.13, 0.03, 6)
  );

  const wideHatGeometry = workshop.keep(
    new THREE.CylinderGeometry(0.06, 0.06, 0.1, 6)
  );
  wideHatGeometry.translate(0, 0.05, 0);
  const wideBrimGeometry = workshop.keep(
    new THREE.CylinderGeometry(0.18, 0.19, 0.025, 8)
  );

  const hatMaterial = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffffff),
      roughness: 0.8,
      flatShading: true,
    })
  );

  const topHatCrowns = workshop.keepInstanced(
    new THREE.InstancedMesh(topHatGeometry, hatMaterial, DECK_CAPACITY)
  );
  topHatCrowns.instanceColor = new THREE.InstancedBufferAttribute(
    new Float32Array(DECK_CAPACITY * 3),
    3
  );
  topHatCrowns.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  topHatCrowns.frustumCulled = false;

  const topHatBrims = workshop.keepInstanced(
    new THREE.InstancedMesh(topHatBrimGeometry, hatMaterial, DECK_CAPACITY)
  );
  topHatBrims.instanceColor = new THREE.InstancedBufferAttribute(
    new Float32Array(DECK_CAPACITY * 3),
    3
  );
  topHatBrims.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  topHatBrims.frustumCulled = false;

  const wideHatCrowns = workshop.keepInstanced(
    new THREE.InstancedMesh(wideHatGeometry, hatMaterial, DECK_CAPACITY)
  );
  wideHatCrowns.instanceColor = new THREE.InstancedBufferAttribute(
    new Float32Array(DECK_CAPACITY * 3),
    3
  );
  wideHatCrowns.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wideHatCrowns.frustumCulled = false;

  const wideBrims = workshop.keepInstanced(
    new THREE.InstancedMesh(wideBrimGeometry, hatMaterial, DECK_CAPACITY)
  );
  wideBrims.instanceColor = new THREE.InstancedBufferAttribute(
    new Float32Array(DECK_CAPACITY * 3),
    3
  );
  wideBrims.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wideBrims.frustumCulled = false;

  const parasolStickGeometry = workshop.keep(
    new THREE.CylinderGeometry(0.01, 0.01, 0.55, 4)
  );
  const parasolCanopyGeometry = workshop.keep(
    new THREE.ConeGeometry(0.22, 0.12, 8)
  );
  parasolCanopyGeometry.translate(0, 0.06, 0);
  const parasolMaterial = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xd4b896),
      roughness: 0.6,
      flatShading: true,
    })
  );

  const parasolSticks = workshop.keepInstanced(
    new THREE.InstancedMesh(
      parasolStickGeometry,
      parasolMaterial,
      DECK_CAPACITY
    )
  );
  parasolSticks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  parasolSticks.frustumCulled = false;

  const parasolCanopies = workshop.keepInstanced(
    new THREE.InstancedMesh(
      parasolCanopyGeometry,
      parasolMaterial,
      DECK_CAPACITY
    )
  );
  parasolCanopies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  parasolCanopies.frustumCulled = false;

  const meshes = [
    body,
    topHatCrowns,
    topHatBrims,
    wideHatCrowns,
    wideBrims,
    parasolSticks,
    parasolCanopies,
  ];
  for (const m of meshes) group.add(m);

  const appearances = Array.from({ length: DECK_CAPACITY }, (_, i) =>
    deriveAppearance(i)
  );

  const colour = new THREE.Color();
  for (let i = 0; i < DECK_CAPACITY; i += 1) {
    const a = appearances[i] ;
    colour.setHex(a.colour);
    body.setColorAt(i, colour);

    const hatColour = HAT_COLOURS[i % HAT_COLOURS.length] ?? 0x2a2320;
    colour.setHex(hatColour);
    topHatCrowns.setColorAt(i, colour);
    topHatBrims.setColorAt(i, colour);
    wideHatCrowns.setColorAt(i, colour);
    wideBrims.setColorAt(i, colour);
  }
  for (const m of [body, topHatCrowns, topHatBrims, wideHatCrowns, wideBrims]) {
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  const berths = layOutBerths();
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 1, 0);
  const scale = new THREE.Vector3(1, 1, 1);

  const hideMatrix = new THREE.Matrix4();
  hideMatrix.compose(
    new THREE.Vector3(0, -50, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(0, 0, 0)
  );

  const leanAxis = new THREE.Vector3(1, 0, 0);
  const leanQuat = new THREE.Quaternion();

  return {
    meshes,
    show: (aboard, elapsed, context) => {
      const showing = Math.min(DECK_CAPACITY, Math.max(0, Math.floor(aboard)));
      const excited =
        (context?.nearLanding ?? false) || (context?.nearTraffic ?? false);
      const docked = context?.alongside ?? false;

      for (let i = 0; i < DECK_CAPACITY; i += 1) {
        const berth = berths[i];
        const a = appearances[i] ;
        if (i >= showing || !berth) {
          for (const m of meshes) m.setMatrixAt(i, hideMatrix);
          continue;
        }

        const phase = ((i * 2654435761) >>> 0) % 1000;
        const isWaver = excited && phase % 3 === 0;
        const isLeaner = !isWaver && !docked && phase % 4 === 0;

        let sway        ;
        let bob = 0;
        let lean = 0;

        if (isWaver) {
          sway = Math.sin(elapsed * 2.4 + i * 1.3) * 0.12;
          bob = Math.abs(Math.sin(elapsed * 2.4 + i * 1.3)) * 0.04;
        } else if (isLeaner) {
          sway = Math.sin(elapsed * 0.6 + i * 2.1) * 0.03;
          lean = 0.12 + Math.sin(elapsed * 0.4 + i * 0.7) * 0.03;
        } else {
          sway = Math.sin(elapsed * 0.9 + i * 1.7) * 0.05;
        }

        const hs = a.heightScale;
        position.set(berth.x, berth.y + bob, berth.z);
        quaternion.setFromAxisAngle(axis, berth.facing + sway);
        if (lean > 0) {
          leanQuat.setFromAxisAngle(leanAxis, lean);
          quaternion.multiply(leanQuat);
        }
        scale.set(
          hs < 0.85 ? 0.85 : 1,
          hs + Math.sin(elapsed * 1.3 + i) * 0.015,
          hs < 0.85 ? 0.85 : 1
        );
        matrix.compose(position, quaternion, scale);
        body.setMatrixAt(i, matrix);

        const headY = berth.y + bob + 0.58 * hs;
        quaternion.setFromAxisAngle(axis, berth.facing + sway);
        if (lean > 0) {
          leanQuat.setFromAxisAngle(leanAxis, lean);
          quaternion.multiply(leanQuat);
        }
        if (a.hat === 1) {
          position.set(berth.x, headY, berth.z);
          scale.set(hs < 0.85 ? 0.85 : 1, 1, hs < 0.85 ? 0.85 : 1);
          matrix.compose(position, quaternion, scale);
          topHatCrowns.setMatrixAt(i, matrix);
          topHatBrims.setMatrixAt(i, matrix);
          wideHatCrowns.setMatrixAt(i, hideMatrix);
          wideBrims.setMatrixAt(i, hideMatrix);
        } else if (a.hat === 2) {
          position.set(berth.x, headY, berth.z);
          scale.set(hs < 0.85 ? 0.85 : 1, 1, hs < 0.85 ? 0.85 : 1);
          matrix.compose(position, quaternion, scale);
          wideHatCrowns.setMatrixAt(i, matrix);
          wideBrims.setMatrixAt(i, matrix);
          topHatCrowns.setMatrixAt(i, hideMatrix);
          topHatBrims.setMatrixAt(i, hideMatrix);
        } else {
          topHatCrowns.setMatrixAt(i, hideMatrix);
          topHatBrims.setMatrixAt(i, hideMatrix);
          wideHatCrowns.setMatrixAt(i, hideMatrix);
          wideBrims.setMatrixAt(i, hideMatrix);
        }

        if (a.parasol) {
          const sin = Math.sin(berth.facing + sway);
          const cos = Math.cos(berth.facing + sway);
          const stickX = berth.x + cos * 0.15;
          const stickZ = berth.z - sin * 0.15;
          position.set(stickX, headY + 0.15, stickZ);
          quaternion.setFromAxisAngle(axis, berth.facing + sway);
          scale.set(1, 1, 1);
          matrix.compose(position, quaternion, scale);
          parasolSticks.setMatrixAt(i, matrix);
          position.set(stickX, headY + 0.42, stickZ);
          matrix.compose(position, quaternion, scale);
          parasolCanopies.setMatrixAt(i, matrix);
        } else {
          parasolSticks.setMatrixAt(i, hideMatrix);
          parasolCanopies.setMatrixAt(i, hideMatrix);
        }
      }

      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
    },
  };
}

/**
 * Where everybody stands, filled from the front.
 *
 * The boiler deck rail first, because that is the view and it is the deck a
 * fare-paying passenger had; then the main deck forward, which is where deck
 * passengers travelled and where the crowd overflows to.
 */
function layOutBerths() {
  const berths                                                        = [];

  const boilerHalf = (BOAT_BEAM + 0.5) * 0.5 - 0.18;
  for (let i = 0; i < 7; i += 1) {
    const z = 0.4 - BOAT_LENGTH * 0.3 + (i / 6) * BOAT_LENGTH * 0.6;
    for (const side of [-1, 1]) {
      berths.push({
        x: side * boilerHalf,
        y: BOILER_DECK_Y + 0.09,
        z,
        facing: side * (Math.PI / 2),
      });
    }
  }

  const mainHalf = (BOAT_BEAM + 0.9) * 0.5 - 0.22;
  for (let i = 0; i < 6; i += 1) {
    const z = -BOAT_LENGTH * 0.36 + (i / 5) * BOAT_LENGTH * 0.42;
    for (const side of [-1, 1]) {
      berths.push({
        x: side * mainHalf,
        y: MAIN_DECK_Y + 0.11,
        z,
        facing: side * (Math.PI / 2),
      });
    }
  }

  return berths;
}

// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/leadmen.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The leadsmen at the bow: one reads the water while the other handles the
 * coil. They make the depth work visible without turning it into a new rule.
 */

import * as THREE from 'three';
import { BOAT_BEAM, MAIN_DECK_Y } from './hull.js';
                                                  

export function buildLeadmen(
  workshop          ,
  group             ,
  paint       
) {
  const crew = new THREE.Group();
  crew.name = 'leadsmen';
  group.add(crew);

  const coat = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x36405c),
      roughness: 0.9,
      flatShading: true,
    })
  );
  const skin = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x8a5c3c),
      roughness: 0.95,
      flatShading: true,
    })
  );
  const line = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x2e2418),
      roughness: 0.85,
      flatShading: true,
    })
  );
  const body = workshop.keep(new THREE.CylinderGeometry(0.18, 0.22, 0.8, 6));
  const head = workshop.keep(new THREE.SphereGeometry(0.17, 8, 6));
  const hat = workshop.keep(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 8));
  const cord = workshop.keep(new THREE.CylinderGeometry(0.018, 0.018, 3.1, 5));
  const lead = workshop.keep(new THREE.SphereGeometry(0.09, 6, 5));

  for (const side of [-1, 1]) {
    const person = new THREE.Group();
    person.name = 'leadsman';
    person.position.set(side * (BOAT_BEAM * 0.34), MAIN_DECK_Y + 0.5, -5.15);
    crew.add(person);

    person.add(new THREE.Mesh(body, coat));
    const face = new THREE.Mesh(head, skin);
    face.position.y = 0.58;
    person.add(face);
    const cap = new THREE.Mesh(hat, paint.iron);
    cap.position.y = 0.78;
    person.add(cap);

    // The sounding line runs forward and over the bow into the water.
    const sounding = new THREE.Mesh(cord, line);
    sounding.name = 'lead-line';
    sounding.position.set(side * 0.13, -0.75, -1.22);
    sounding.rotation.x = -0.92;
    person.add(sounding);

    const weight = new THREE.Mesh(lead, paint.brass);
    weight.name = 'lead-weight';
    weight.position.set(side * 0.24, -1.7, -2.16);
    person.add(weight);
  }
}

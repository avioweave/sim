// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/deckhands.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/** Deckhands at the rail, ready to throw mooring lines at a landing. */
import * as THREE from 'three';
import { BOAT_BEAM, MAIN_DECK_Y } from './hull.js';
                                                  

export function buildDeckhands(
  workshop          ,
  group             ,
  paint       
) {
  const crew = new THREE.Group();
  crew.name = 'deckhands';
  group.add(crew);
  const coat = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x5a4a34),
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
  const rope = workshop.keep(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x2e2418),
      roughness: 0.85,
      flatShading: true,
    })
  );
  const body = workshop.keep(new THREE.CylinderGeometry(0.18, 0.22, 0.8, 6));
  const head = workshop.keep(new THREE.SphereGeometry(0.17, 8, 6));
  const line = workshop.keep(new THREE.CylinderGeometry(0.018, 0.018, 2.7, 5));
  for (const side of [-1, 1]) {
    const person = new THREE.Group();
    person.name = 'deckhand';
    person.position.set(side * (BOAT_BEAM * 0.43), MAIN_DECK_Y + 0.5, 2.9);
    crew.add(person);
    person.add(new THREE.Mesh(body, coat));
    const face = new THREE.Mesh(head, skin);
    face.position.y = 0.58;
    person.add(face);
    const cap = new THREE.Mesh(
      workshop.keep(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 8)),
      paint.iron
    );
    cap.position.y = 0.78;
    person.add(cap);
    const mooring = new THREE.Mesh(line, rope);
    mooring.name = 'mooring-line';
    mooring.position.set(side * 0.9, -0.45, 0.7);
    mooring.rotation.z = side * 0.96;
    person.add(mooring);
  }
}

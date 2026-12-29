// The Calliope Run stern-wheel steamboat as the Warren County sim draws it (also Blueprint Hold's county-steamboat
// row). The boat is Kognabo's Calliope Run steamer (MIT, Copyright (c) 2026 kognabo), vendored unchanged in
// web/vendor/calliope-boat (see its VERSION.md); this file only merges its rigid parts per material, scales it from
// game units to metres and scales the point sprites to match. The vehicle (driving, LOD, calliope) is steamboat.js.
//
// The source is drawn in game units: a passenger is ~0.9 units tall, so SCALE = 2 m per unit gives 1.8 m people, a
// ~29 m boat over the wheel and the stage, 8.4 m beam and a ~1.2 m draft (the source notes "she drew about four feet").
// Forward is -z and the waterline is y = 0, the sim's vehicle frame.
//
// Loaded by Blueprint Hold through web/js/models/index.js (it links only web/js), so the vendor dir is reached through
// the tracked symlink boats/calliope-boat -> ../../vendor/calliope-boat: the same relative URL works in the sim
// (/js/boats/calliope-boat/) and in Blueprint Hold (/vendor/county-sim-js/boats/calliope-boat/). Import the boat only
// through that path, so effects.js (module state) loads once.
import * as THREE from 'three';
import { createBoatRig, driftSmoke, driftWake, driftCalliopeSteam } from './calliope-boat/index.js';

export const SCALE = 2;                       // metres per Calliope Run unit
export const BOAT_NAME = 'Massanutten Lark';  // made up (generic, not a real boat)
export const MODEL_CREDIT = { layer: 'Steamboat model', source: 'Stern-wheel steamboat from Calliope Run by kognabo (git.lewismoten.com/kognabo/calliope-run, commit 552d24d), vendored unchanged in web/vendor/calliope-boat', license: 'MIT', credit: 'Copyright (c) 2026 kognabo' };

// ---------------------------------------------------------------- merge static parts (draw calls)
// The source boat is ~390 meshes (one per plank, post and bale). Under SwiftShader frame time follows draw calls, so
// every rigid part is merged per material into its moving parent (the hull, the wheel, the stage, the flag, the
// calliope's hands). What moves is found by asking the rig: snapshot every node, call each setter, see what changed.
function snapshot(root) {
  const m = new Map();
  root.traverse((o) => m.set(o, [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray(), o.visible ? 1 : 0].join(',')));
  return m;
}
function findMoving(rig) {
  const rest = () => { rig.setStage(0); rig.setCalliope(0, []); rig.setPassengers(0, 0); rig.setElapsed(0); };
  rest();
  const base = snapshot(rig.group);
  const moving = new Set();
  const poses = [
    () => { rig.setStage(1); rig.setCalliope(1, Array.from({ length: 31 }, (_, i) => i)); rig.setPassengers(26, 5.3, { nearLanding: true, nearTraffic: true, alongside: true }); rig.setElapsed(1.234); },
    () => { rig.setStage(0.5); rig.setCalliope(0.6, [3]); rig.setPassengers(9, 11.7, { nearLanding: false, nearTraffic: false, alongside: false }); rig.setElapsed(3.3); },
  ];
  for (const p of poses) { p(); for (const [o, s] of snapshot(rig.group)) if (base.get(o) !== s) moving.add(o); }
  rest();
  // The stern wheel has no setter (the game turns rig.wheel itself every frame), so the poses above never move it.
  // Without this line its spokes and paddles were merged into the hull and the empty wheel group spun alone.
  moving.add(rig.wheel);
  return moving;
}
function mergeable(o, moving) {
  return o.isMesh && !o.isInstancedMesh && !moving.has(o) && o.children.length === 0 && !Array.isArray(o.material) &&
    !o.material.map && !o.material.transparent && o.geometry.attributes.position;
}
function mergeInto(root, moving, owned) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const byMat = new Map(), sub = [];
  const walk = (o) => {
    for (const c of [...o.children]) {
      if (moving.has(c)) { sub.push(c); continue; }        // its own rigid frame: merged separately
      if (mergeable(c, moving)) {
        const g = (c.geometry.index ? c.geometry.toNonIndexed() : c.geometry.clone());
        for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
        if (!g.attributes.normal) g.computeVertexNormals();
        const m = new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld);
        g.applyMatrix4(m);
        if (m.determinant() < 0) {                         // mirrored part: keep the winding facing out
          for (const k of ['position', 'normal']) {
            const a = g.attributes[k].array;
            for (let i = 0; i < a.length; i += 9) for (let j = 0; j < 3; j++) { const t = a[i + 3 + j]; a[i + 3 + j] = a[i + 6 + j]; a[i + 6 + j] = t; }
          }
        }
        if (!byMat.has(c.material)) byMat.set(c.material, []);
        byMat.get(c.material).push(g);
        c.removeFromParent();
      } else walk(c);
    }
  };
  walk(root);
  for (const [mat, gs] of byMat) {
    let n = 0;
    for (const g of gs) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
    let o = 0;
    for (const g of gs) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; g.dispose(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.computeBoundingSphere();
    owned.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'merged';
    root.add(mesh);
  }
  for (const c of sub) mergeInto(c, moving, owned);
}

// The boat as the sim draws it: the Calliope Run rig, merged, scaled to metres, point sprites scaled to match.
// Returns { obj (the THREE.Object3D to add), rig, owned geometries }. Pure: no scene, no DOM beyond the rig's own
// canvas textures (name board, puff sprite).
export function buildSteamboatModel(name = BOAT_NAME) {
  const rig = createBoatRig(name);
  const owned = [];
  mergeInto(rig.group, findMoving(rig), owned);
  for (const p of [rig.smoke, rig.wake, rig.calliopeSteam]) p.material.size *= SCALE;
  rig.group.scale.setScalar(SCALE);
  const obj = new THREE.Group();
  obj.name = 'steamboat';
  obj.add(rig.group);
  return { obj, rig, owned };
}

// counts for reports and tests: draw calls ~ visible meshes + points
export function modelStats(obj) {
  let meshes = 0, tris = 0, points = 0;
  obj.traverse((o) => {
    if (o.isMesh) {
      meshes++;
      const g = o.geometry;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
    } else if (o.isPoints) points++;
  });
  return { meshes, points, tris: Math.round(tris) };
}


// run the point clouds forward so a still frame shows a plume rather than the seeded line (Blueprint Hold, tests)
export function settleEffects(rig, { seconds = 15, speed = 1.5, voice = 0, sounding = [] } = {}) {
  for (let t = 0; t < seconds; t += 0.1) {
    driftSmoke(rig.smoke, 0.1, speed);
    driftWake(rig.wake, 0.1, speed);
    driftCalliopeSteam(rig.calliopeSteam, 0.1, voice, rig.mouthsFor(sounding));
  }
}

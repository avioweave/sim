// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/effects.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The three things on the boat that are made of moving points: stack smoke, the
 * wake off the wheel, and the calliope's steam.
 *
 * All three are fixed-size rings recycled forever. Every puff is respawned when
 * it has drifted far enough, so the count never changes and nothing is
 * allocated after construction. A particle system that grows is a leak with a
 * nice name.
 */

import * as THREE from 'three';
import { BOAT_LENGTH } from './hull.js';
                                           

/**
 * The sprite every puff is drawn with.
 *
 * Without one, `PointsMaterial` draws a hard-edged opaque square - which is
 * exactly what they looked like: a march of grey blocks over the hillside
 * astern, and no way to tell what they were meant to be. A radial falloff makes
 * them puffs. Built once for the page and shared by all three fields, because
 * it is the same soft blob every time.
 */
function softPuff(workshop          ) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const paint = canvas.getContext('2d');
  if (paint) {
    const half = size / 2;
    const glow = paint.createRadialGradient(half, half, 0, half, half, half);
    // Soft all the way out, and nothing at the rim, so there is no edge at all.
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.45, 'rgba(255,255,255,0.55)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    paint.fillStyle = glow;
    paint.fillRect(0, 0, size, size);
  }

  const texture = workshop.keep(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const SMOKE_PUFFS = 90;
const WAKE_SPECKS = 90;
const CALLIOPE_PUFFS = 40;

/** How far astern the wake reaches before a speck is recycled to the wheel. */
const WAKE_LENGTH = 34;
/**
 * How high a calliope puff climbs before it goes back to the pipes.
 *
 * Short, because that is what a whistle does: a note is a chuff of steam that
 * stands over the pipe for a second and is gone. Run to nine units it was a
 * standing white column over the whole texas deck, which is a boiler venting,
 * not an instrument being played.
 */
const CALLIOPE_RISE = 2.6;

                       
                      
                     
                              
  

export function buildEffects(workshop          , group             )          {
  const sprite = softPuff(workshop);

  // Bigger than they were, because a soft puff has to be bigger than a hard
  // square to carry the same weight - most of its area is nearly transparent.
  const smoke = buildPoints(
    workshop,
    sprite,
    SMOKE_PUFFS,
    0x6b6259,
    1.9,
    0.55,
    (a, i) => resetSmoke(a, i, (i / SMOKE_PUFFS) * 28)
  );
  const wake = buildPoints(
    workshop,
    sprite,
    WAKE_SPECKS,
    0xd8d6c4,
    1.5,
    0.75,
    (a, i) => resetSpeck(a, i, (i / WAKE_SPECKS) * WAKE_LENGTH)
  );
  const calliopeSteam = buildPoints(
    workshop,
    sprite,
    CALLIOPE_PUFFS,
    0xf2f0e6,
    0.62,
    0.9,
    (a, i) => resetPuff(a, i, (i / CALLIOPE_PUFFS) * CALLIOPE_RISE)
  );
  calliopeSteam.visible = false;

  group.add(smoke);
  group.add(wake);
  group.add(calliopeSteam);

  return { smoke, wake, calliopeSteam };
}

function buildPoints(
  workshop          ,
  sprite               ,
  count        ,
  color        ,
  size        ,
  opacity        ,
  seed                                              
) {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    seed(positions, i);
  }

  const geometry = workshop.keep(new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  /**
   * A colour per puff, with an alpha on the end of it.
   *
   * Four components rather than three, which is what makes three.js compile the
   * points shader with per-vertex alpha - and per-vertex alpha is the whole
   * reason for it. On one material opacity the entire field came and went
   * together, so a puff was full strength right up to the frame it was recycled
   * and then blinked back to the stack. Now each one thins out as it goes.
   */
  const tints = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    tints[i * 4] = 1;
    tints[i * 4 + 1] = 1;
    tints[i * 4 + 2] = 1;
    tints[i * 4 + 3] = 1;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(tints, 4));

  return new THREE.Points(
    geometry,
    workshop.keep(
      new THREE.PointsMaterial({
        color: new THREE.Color(color),
        map: sprite,
        size,
        sizeAttenuation: true,
        transparent: true,
        vertexColors: true,
        opacity,
        depthWrite: false,
      })
    )
  );
}

/** The alpha channel of a Points, or null if it is not the shape expected. */
function alphaOf(points              ) {
  const attribute = points.geometry.getAttribute('color');
  if (!(attribute instanceof THREE.BufferAttribute)) {
    return null;
  }
  const array = attribute.array;
  return array instanceof Float32Array ? { attribute, array } : null;
}

/**
 * How strongly a puff shows, given how far through its life it is.
 *
 * Quick to full and slow away, which is how anything made of steam behaves: it
 * leaves the pipe at once and takes its time about disappearing.
 */
function puffAlpha(through        ) {
  return Math.max(0, Math.min(1, through * 9, (1 - through) * 1.6));
}

/** The positions array of a Points, or null if it is not the shape expected. */
function pointsOf(points              ) {
  const attribute = points.geometry.getAttribute('position');
  if (!(attribute instanceof THREE.BufferAttribute)) {
    return null;
  }
  const array = attribute.array;
  return array instanceof Float32Array ? { attribute, array } : null;
}

/**
 * A steady number between 0 and 1 for a given puff and axis.
 *
 * Steady is the point: a puff has to wander the same way every frame of its
 * life or it jitters instead of drifting. Cheaper than storing a vector per
 * puff, and it reads the same.
 */
function wander(index        , axis        ) {
  return (((index * 37 + axis * 101) % 97) / 97) * 2 - 1;
}

function resetSmoke(positions              , index        , astern        ) {
  const offset = index * 3;
  // Two stacks, so the plume leaves in two columns and merges as it goes.
  positions[offset] = (index % 2 === 0 ? -1 : 1) * 1.05;
  positions[offset + 1] = 8.6 + astern * 0.25;
  positions[offset + 2] = -2.6 + astern;
}

/**
 * Moves the smoke on by one frame, in the boat's own frame so it drifts up and
 * astern whatever she is doing. `speed` lays the trail back along the river: a
 * boat working hard does not put her smoke straight up.
 */
export function driftSmoke(smoke              , dt        , speed        ) {
  const found = pointsOf(smoke);
  if (!found) {
    return;
  }

  const astern = (3.5 + speed * 1.1) * dt;
  const tint = alphaOf(smoke);

  for (let i = 0; i < SMOKE_PUFFS; i += 1) {
    const offset = i * 3;
    const back = (found.array[offset + 2] ?? 0) + astern;

    if (back > 26) {
      resetSmoke(found.array, i, 0);
      if (tint) {
        tint.array[i * 4 + 3] = 0;
      }
      continue;
    }

    /**
     * Billowing rather than filing astern in a queue.
     *
     * Ninety puffs on one straight line, evenly spaced and all the same size,
     * came out as a string of beads laid over the hillside - which is not what
     * anybody has ever seen a funnel do. They spread as they age, each one its
     * own way, and the column climbs quickly at first and then levels off as
     * the heat goes out of it.
     */
    const through = (back + 2.6) / 28.6;
    const spread = through * 3.4;
    found.array[offset] = (i % 2 === 0 ? -1 : 1) * 1.05 + wander(i, 0) * spread;
    // Buoyant while it is hot, and laid back by her own wind after that.
    found.array[offset + 1] =
      8.6 + Math.sqrt(through) * 7.5 + wander(i, 1) * spread * 0.7;
    found.array[offset + 2] = back + wander(i, 2) * spread * 0.5;

    if (tint) {
      // Thinning out as it goes astern, which is what stopped it looking like a
      // string of blocks laid out over the hillside.
      tint.array[i * 4 + 3] = puffAlpha(through);
    }
  }

  found.attribute.needsUpdate = true;
  if (tint) {
    tint.attribute.needsUpdate = true;
  }
}

function resetSpeck(positions              , index        , astern        ) {
  const offset = index * 3;
  // A V: the further astern, the wider apart, which is what a wake looks like
  // and what gives the eye something to measure speed against.
  const spread = (astern / WAKE_LENGTH) * 5.5;
  positions[offset] =
    (index % 2 === 0 ? -1 : 1) * (1.6 + spread) + ((index % 7) - 3) * 0.14;
  positions[offset + 1] = 0.12;
  positions[offset + 2] = BOAT_LENGTH * 0.5 + 1.6 + astern;
}

/**
 * Astern at the speed the boat is making, so a boat barely under way barely
 * leaves one - which is the tell that you are slow enough to come alongside.
 */
export function driftWake(wake              , dt        , speed        ) {
  const found = pointsOf(wake);
  if (!found) {
    return;
  }

  const astern = (3 + speed * 1.15) * dt;
  const from = BOAT_LENGTH * 0.5 + 1.6;
  const tint = alphaOf(wake);

  for (let i = 0; i < WAKE_SPECKS; i += 1) {
    const next = (found.array[i * 3 + 2] ?? 0) + astern;
    // Recomputed rather than nudged, so the V stays a V however long a speck
    // has been alive.
    const along = next > from + WAKE_LENGTH ? 0 : next - from;
    resetSpeck(found.array, i, along);
    if (tint) {
      // Foam settles: the far end of the V is nearly gone by the time it is a
      // boat's length astern.
      tint.array[i * 4 + 3] = puffAlpha(along / WAKE_LENGTH);
    }
  }

  found.attribute.needsUpdate = true;
  if (tint) {
    tint.attribute.needsUpdate = true;
  }
}

function resetPuff(positions              , index        , risen        ) {
  const offset = index * 3;
  // Spread across the rank, and wider the higher it has got.
  const spread = 0.5 + (risen / CALLIOPE_RISE) * 0.6;
  positions[offset] = (((index * 37) % 100) / 100 - 0.5) * 2 * spread;
  positions[offset + 1] = 4.9 + risen;
  positions[offset + 2] = 2.4 + (((index * 53) % 100) / 100 - 0.5) * 0.9;
}

/**
 * The calliope's plume, shown only while it is playing.
 *
 * A steam calliope was visible before it was audible - a white column standing
 * over the top deck was how a town knew a boat was coming. `voice` is how far
 * the pipes have come up, so it thickens with the instrument rather than
 * switching on with the key. Hidden entirely when silent, because a rank of
 * pipes venting steam while nobody plays is a boiler fault.
 */
export function driftCalliopeSteam(
  steam              ,
  dt        ,
  voice        ,
  /** Where the pipes that are sounding have their mouths, in the boat's frame. */
  mouths                                                
) {
  steam.visible = voice > 0.02 && mouths.length > 0;
  if (!steam.visible) {
    return;
  }

  const material = steam.material;
  if (material instanceof THREE.PointsMaterial) {
    material.opacity = 0.85 * voice;
  }

  const found = pointsOf(steam);
  if (!found) {
    return;
  }
  const tint = alphaOf(steam);

  for (let i = 0; i < CALLIOPE_PUFFS; i += 1) {
    const offset = i * 3;
    const risen = (found.array[offset + 1] ?? 0) - born[i] .y + 2.1 * dt;

    if (risen > CALLIOPE_RISE || risen < 0) {
      // Reborn at whichever pipe is sounding now, so the plume moves with the
      // melody instead of standing over the whole rank.
      const mouth = mouths[i % mouths.length] ;
      born[i] = mouth;
      found.array[offset] = mouth.x + (((i * 37) % 100) / 100 - 0.5) * 0.4;
      found.array[offset + 1] = mouth.y;
      found.array[offset + 2] = mouth.z + (((i * 53) % 100) / 100 - 0.5) * 0.5;
      if (tint) {
        tint.array[i * 4 + 3] = 0;
      }
      continue;
    }

    // Rising and spreading from wherever it left its pipe.
    const spread = (risen / CALLIOPE_RISE) * 0.55;
    found.array[offset] =
      born[i] .x + (((i * 37) % 100) / 100 - 0.5) * (0.4 + spread);
    found.array[offset + 1] = born[i] .y + risen;
    found.array[offset + 2] =
      born[i] .z + (((i * 53) % 100) / 100 - 0.5) * (0.5 + spread);
    if (tint) {
      tint.array[i * 4 + 3] = puffAlpha(risen / CALLIOPE_RISE);
    }
  }

  found.attribute.needsUpdate = true;
  if (tint) {
    tint.attribute.needsUpdate = true;
  }
}

/**
 * Which pipe each puff came out of.
 *
 * Held apart from the positions because a puff has to keep rising from where it
 * was born even after the note that made it has stopped - a plume that jumped
 * sideways every time the melody moved would look like wind, not steam.
 */
const born                                        = Array.from(
  { length: CALLIOPE_PUFFS },
  () => ({ x: 0, y: 4.9, z: 2.4 })
);

// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/parts.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The workshop the boat is built in: a disposal register, the paint, and the
 * one trick used to get her name onto her.
 *
 * Everything the boat owns is registered here as it is made, so teardown is one
 * loop rather than a list somebody has to remember to extend. Forgetting a
 * geometry is a leak that nothing reports.
 */

import * as THREE from 'three';

/** Anything with a `dispose` worth calling. */
                                          

                        
                                                                                  
                                                                          
           
         
     
                                     
    
                                                                                
                                                                       
     
                                                               
                      
  

export function createWorkshop()           {
  const owned               = [];

  return {
    keep: (item) => {
      owned.push(item);
      return item;
    },
    keepInstanced: (item) => {
      owned.push(item);
      return item;
    },
    dispose: () => {
      for (const item of owned) {
        item.dispose();
      }
      owned.length = 0;
    },
  };
}

/**
 * The boat's paint.
 *
 * A packet was white above the waterline with a dark hull and a lot of red
 * trim, and the whole point of her was that she looked like a wedding cake
 * somebody had floated. Held as one object so a part cannot invent a shade
 * nothing else uses.
 */
                     
                                   
                                   
                                   
                                   
                                    
                                    
                                     
  

export function mixPaint(workshop          )        {
  const solid = (
    color        ,
    roughness        ,
    metalness = 0.02,
    extra                                                = {}
  ) =>
    workshop.keep(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness,
        metalness,
        flatShading: true,
        ...extra,
      })
    );

  return {
    hull: solid(0x4b3524, 0.9),
    deck: solid(0xf2ead6, 0.72),
    trim: solid(0xb02f24, 0.6),
    iron: solid(0x2a2320, 0.5, 0.3),
    brass: solid(0xc8a24a, 0.32, 0.78),
    // Lit from inside at dusk one day; for now, dark and a little shiny.
    glass: solid(0x2c3a46, 0.18, 0.5),
    timber: solid(0x8a6f47, 0.92),
  };
}

/**
 * Her name, drawn to a canvas so it can be hung on a board.
 *
 * The only texture in the game, and it exists because a boat without her name
 * on her is a shape. Steamboat crews painted it on the paddlebox and on boards
 * between the stacks, in the most ornate face they could manage - the lettering
 * was the advertising.
 *
 * Drawn once at mount and never again, so the cost is a single canvas the size
 * of a postage stamp.
 */
export function paintNameBoard(
  workshop          ,
  name        
)                             {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext('2d');

  if (context) {
    context.fillStyle = '#f2ead6';
    context.fillRect(0, 0, canvas.width, canvas.height);

    // A rule top and bottom, which is what a real board had instead of a
    // border - and it stops the letters floating in a white rectangle.
    context.fillStyle = '#b02f24';
    context.fillRect(0, 10, canvas.width, 5);
    context.fillRect(0, canvas.height - 15, canvas.width, 5);

    context.fillStyle = '#3a2410';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    // Shrink to fit rather than clip: "Whippoorwill Fortune" is a real name
    // this generator produces and it will not fit at the size "Rose" wants.
    let size = 62;
    context.font = `700 ${String(size)}px Georgia, "Times New Roman", serif`;
    while (context.measureText(name).width > canvas.width - 48 && size > 20) {
      size -= 2;
      context.font = `700 ${String(size)}px Georgia, "Times New Roman", serif`;
    }
    context.fillText(name, canvas.width / 2, canvas.height / 2 + 2);
  }

  const texture = workshop.keep(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  return workshop.keep(
    new THREE.MeshStandardMaterial({ map: texture, roughness: 0.7 })
  );
}

// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/scene/boat/index.ts (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.
/**
 * The boat, assembled.
 *
 * She is built from primitives - there are no model files anywhere in this
 * repo - which is why she is a directory rather than a file: hull and fittings,
 * the two moving parts, the instrument, the people at the rail, and the three
 * clouds of points that come off her.
 *
 * She faces down the negative z axis, which is downstream, because that is the
 * way the camera looks and the way the river is laid out.
 */

import * as THREE from 'three';
import { buildCalliope,                  } from './calliope.js';
import { buildEffects,              } from './effects.js';
import { buildHull } from './hull.js';
import {
  buildPassengers,
                        
                  
} from './passengers.js';
import { createWorkshop } from './parts.js';
import { buildWheel,            } from './wheel.js';

export { driftCalliopeSteam, driftSmoke, driftWake } from './effects.js';

                       
                     
                                                           
                     
                      
                     
                              
                                                                  
                                   
     
                                                                               
                                                    
     
                                                                    
                                                                          
                                               
              
              
              
      
                                                  
                  
                   
                    
                              
            
                                          
                                  
                      
  

export function createBoatRig(name        )          {
  const workshop = createWorkshop();
  const hull = buildHull(workshop, name);

  const wheel        = buildWheel(workshop, hull.group, hull.paint);
  const calliope              = buildCalliope(workshop, hull.group, hull.paint);
  const passengers             = buildPassengers(workshop, hull.group);
  const effects          = buildEffects(workshop, hull.group);

  return {
    group: hull.group,
    wheel: wheel.group,
    smoke: effects.smoke,
    wake: effects.wake,
    calliopeSteam: effects.calliopeSteam,
    setStage: wheel.setStage,
    setCalliope: calliope.setVoice,
    mouthsFor: (sounding) =>
      sounding.map(
        (pipe) =>
          calliope.mouths[pipe] ?? calliope.mouths[0] ?? { x: 0, y: 5, z: 2.4 }
      ),
    setPassengers: passengers.show,
    setElapsed: (t) => {
      // A gentle compound wave, two frequencies out of phase so it doesn't
      // read as a metronome.
      hull.flag.rotation.y =
        Math.sin(t * 2.3) * 0.15 + Math.sin(t * 3.7) * 0.07;
    },
    dispose: workshop.dispose,
  };
}

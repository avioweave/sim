// The steamboat's boiler, first pass: steam pressure, the water in the gauge glass and the wood on the guards, with a
// fireman who keeps the fire to hold working pressure. Numbers are rounded, game-friendly guesses for a small
// wood-burning packet (low-pressure western river boilers ran ~100-160 psi), not data from a particular boat.
// Pure logic; steamboat.js steps it and the gauges (steamboat-gauges.js) draw it.

export const WORKING_PSI = 150, SAFETY_PSI = 165, MAX_PSI = 200;
export const CORDS = 4;                       // wood aboard at the start (cords)
const MAKE = 3.0;                             // psi/s the fire makes at full firing
const USE = 2.6;                              // psi/s the engine takes at full power
const WHISTLE = 1.2, CALLIOPE = 0.5;          // psi/s while blowing
const LOSS = 0.15;                            // psi/s lost standing (radiation, condensation)
const BURN = 1 / 1200;                        // cords/s at full firing: a cord every 20 minutes
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Boiler {
  constructor() { this.reset(); }

  reset() {
    this.psi = WORKING_PSI; this.water = 0.62; this.wood = CORDS; this.firing = 0.3; this.valve = false; this.t = 0;
  }

  // engine power share the steam can give (1 at working pressure, falls away under ~130 psi)
  get factor() { return clamp((this.psi - 40) / 90, 0, 1); }
  get pressureFrac() { return clamp(this.psi / WORKING_PSI, 0, 1.2); }

  // power: engine -1..1 (as answered), whistle / calliope: blowing now
  step(dt, { power = 0, whistle = false, calliope = 0 } = {}) {
    this.t += dt;
    const a = Math.abs(power);
    // the fireman: more fire for more steam, less when the gauge climbs past working pressure
    const want = this.wood > 0 ? clamp(0.35 + 0.65 * a + (WORKING_PSI - this.psi) / 40, 0, 1) : 0;
    this.firing += (want - this.firing) * (1 - Math.exp(-dt / 6));            // a fire takes a while to come up
    this.wood = Math.max(0, this.wood - this.firing * BURN * dt);
    const use = a * USE + (whistle ? WHISTLE : 0) + calliope * CALLIOPE + LOSS;
    this.psi += (this.firing * MAKE - use) * dt;
    // safety valve: lifts at 165, reseats at 160
    if (this.psi >= SAFETY_PSI) this.valve = true;
    if (this.valve) { this.psi -= 2.5 * dt; if (this.psi <= SAFETY_PSI - 5) this.valve = false; }
    this.psi = clamp(this.psi, 0, MAX_PSI);
    // gauge glass: the pump keeps it near two-thirds; hard steaming draws it down a little; it boils and bobs
    const target = 0.62 - 0.1 * a;
    this.water += (target - this.water) * (1 - Math.exp(-dt / 20));
    this.bob = Math.sin(this.t * 3.1) * 0.006 * (0.3 + this.firing) + Math.sin(this.t * 7.3) * 0.003 * this.firing;
    return this.factor;
  }
}

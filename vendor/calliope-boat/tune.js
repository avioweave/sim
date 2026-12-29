// Vendored from kognabo/calliope-run 552d24d: dev/src/calliope-run/sim/tune.ts (MIT, see VERSION.md).
// Only CALLIOPE_PIPES (how many pipes the calliope rank has) and the constants it is computed from, copied
// verbatim; the seeded tune itself is not vendored. Regenerate with tools/regen-calliope-boat.mjs.
const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];
const LOWEST_DEGREE = -7;
const HIGHEST_DEGREE = MAJOR.length - 1 + 7 + 7;
const SPAN = HIGHEST_DEGREE - LOWEST_DEGREE + 1;
export const CALLIOPE_PIPES = SPAN;

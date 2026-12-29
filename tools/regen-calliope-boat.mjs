#!/usr/bin/env node
// Regenerates web/vendor/calliope-boat/ from Kognabo's Calliope Run (MIT, Copyright (c) 2026 kognabo):
// the stern-wheel steamboat in dev/src/calliope-run/scene/boat/*.ts, as plain ES modules for a no-build page.
//
//   node tools/regen-calliope-boat.mjs [path/to/calliope-run checkout]   (default ../calliope-run)
//
// The transform is mechanical and nothing else:
//   1. node:module stripTypeScriptTypes (mode 'strip'): type annotations, `import type` and inline `type` specifiers
//      are blanked with whitespace, so every comment, line and column of the source stays where it was (one header line is added on top);
//   2. import specifiers './x.ts' -> './x.js', and '../../sim/tune.ts' -> './tune.js';
//   3. tune.js is written here with ONLY the CALLIOPE_PIPES constant (and the three constants it is computed from),
//      copied from dev/src/calliope-run/sim/tune.ts - the rest of that module (the seeded tune) is not needed.
// 'three' stays a bare specifier: the sim's import map points it at web/vendor/three (r187; the source pins
// three ^0.185.1). Tests (*.test.ts) are not copied. The source's commit is written into VERSION.md's header line.
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SRC = process.argv[2] || join(homedir(), 'dev/kognabo/calliope-run');
const BOAT = join(SRC, 'dev/src/calliope-run/scene/boat');
const TUNE = join(SRC, 'dev/src/calliope-run/sim/tune.ts');
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'web/vendor/calliope-boat');
const commit = execFileSync('git', ['-C', SRC, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();

mkdirSync(OUT, { recursive: true });
const files = readdirSync(BOAT).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).sort();
for (const f of files) {
  let js = stripTypeScriptTypes(readFileSync(join(BOAT, f), 'utf8'), { mode: 'strip' });
  js = js.replace(/(from\s+['"])\.\.\/\.\.\/sim\/tune\.ts(['"])/g, '$1./tune.js$2')
         .replace(/(from\s+['"]\.\/[\w-]+)\.ts(['"])/g, '$1.js$2');
  if (/from\s+['"][^'"]+\.ts['"]/.test(js)) throw new Error(`${f}: an import still ends in .ts`);
  writeFileSync(join(OUT, f.replace(/\.ts$/, '.js')), `// Vendored from kognabo/calliope-run ${commit}: dev/src/calliope-run/scene/boat/${f} (MIT, see VERSION.md). Types stripped; do not edit, regenerate with tools/regen-calliope-boat.mjs.\n` + js);
}

// CALLIOPE_PIPES: copy the constant and the lines it is computed from, verbatim, and check nothing else is needed
const tune = readFileSync(TUNE, 'utf8');
const grab = (re) => { const m = tune.match(re); if (!m) throw new Error(`tune.ts: ${re} not found`); return m[0]; };
const lines = [
  grab(/^const MAJOR = .*$/m),
  grab(/^const LOWEST_DEGREE = .*$/m),
  grab(/^const HIGHEST_DEGREE = .*$/m),
  grab(/^const SPAN = .*$/m),
  grab(/^export const CALLIOPE_PIPES = .*$/m),
];
writeFileSync(join(OUT, 'tune.js'),
  `// Vendored from kognabo/calliope-run ${commit}: dev/src/calliope-run/sim/tune.ts (MIT, see VERSION.md).\n` +
  '// Only CALLIOPE_PIPES (how many pipes the calliope rank has) and the constants it is computed from, copied\n' +
  '// verbatim; the seeded tune itself is not vendored. Regenerate with tools/regen-calliope-boat.mjs.\n' +
  lines.join('\n') + '\n');

// VERSION.md: keep the hand-written body, refresh the commit line
const vpath = join(OUT, 'VERSION.md');
let v = '';
try { v = readFileSync(vpath, 'utf8'); } catch { /* first run */ }
if (v) writeFileSync(vpath, v.replace(/^- Commit: .*$/m, `- Commit: ${commit}`));
console.log(`calliope-boat: ${files.length} modules + tune.js from ${SRC} @ ${commit} -> ${OUT}`);

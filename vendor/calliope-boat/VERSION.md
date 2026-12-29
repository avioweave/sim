# calliope-boat (vendored)

The stern-wheel steamboat from **Calliope Run** by kognabo: "Drive a stern-wheel steamboat down the Mississippi River."

- Source: https://git.lewismoten.com/kognabo/calliope-run (branch `develop`; not public yet, the MIT license text is reproduced below and in LICENSE)
- Path: `dev/src/calliope-run/scene/boat/*.ts` (tests excluded) and the constant `CALLIOPE_PIPES` from
  `dev/src/calliope-run/sim/tune.ts`
- Commit: 552d24d
- Source three.js: `^0.185.1`; served here with the sim's vendored three.js r187 (bare `three` import, page import
  map). APIs used (BoxGeometry, CylinderGeometry, ConeGeometry, CapsuleGeometry, TorusGeometry, InstancedMesh,
  Points + PointsMaterial with 4-component vertex colors, CanvasTexture, MeshStandardMaterial) are unchanged between
  r185 and r187; `tests/js/steamboat-model.test.mjs` builds the whole rig against r187.

## What was changed

Nothing in the logic. The modules are the source files with TypeScript types removed mechanically, import specifiers
`./x.ts` rewritten to `./x.js` (and `../../sim/tune.ts` to `./tune.js`), and one header line naming the source file.
`tune.js` holds only `CALLIOPE_PIPES` and the three constants it is computed from, copied verbatim (the seeded tune
is not vendored). The sim's own code (merging static parts, scaling to metres, driving, LOD) lives in
`web/js/boats/` and never edits these files.

## Regenerate

```sh
node --no-warnings tools/regen-calliope-boat.mjs ../calliope-run
```

(Node 22.13+ for `module.stripTypeScriptTypes`; writes this directory and refreshes the Commit line above.) Then run
`node --test tests/js/` and check `git diff web/vendor/calliope-boat`.

## License

MIT License

Copyright (c) 2026 kognabo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

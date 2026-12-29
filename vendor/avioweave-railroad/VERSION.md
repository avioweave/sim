# AvioWeave Railroad (vendored)

Unchanged copy of `src/` from https://github.com/avioweave/railroad at tag v0.1.0
(commit 1202aa0e0f0e19f0549b9c9f6e9aed8841a29b01), MIT (LICENSE).

The sim's rail network uses it for the 3D track (ballast, ties, rails, wear by activity), open-deck rail bridges,
switch points and stands, bumping posts (web/js/rail/railnet.js RailLayer), the rolling stock
(web/js/rail/rolling.js) and the train lamps (LightRig in web/js/rail/train.js).

To update: copy the new `src/` over this one, update this file, run `node --test tests/js/` and
`tests/browser/railroad-compare.js` (before / after screenshots).

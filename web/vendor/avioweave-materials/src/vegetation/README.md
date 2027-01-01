# vegetation (TODO, not in v0.1.0)

Planned home for generic foliage shader modules once they stop moving:

- two-sided leaf lighting (light both faces from the crown-outward normal, `normal *= faceDirection`)
- back-lit translucency with crown-depth occlusion
- wind sway shared by near meshes and impostors (Beaufort 0-12, Saffir-Simpson 1-5 presets)
- seasonal tint / leaf drop by per-instance attributes

They live in [AvioWeave Trees](https://github.com/avioweave/trees) today (`src/render.js`, `src/impostor.js`,
`src/simple.js`), and the trees helper is restructuring them right now, keeping the shader chunks standalone so they
can move here later. Copying them now would freeze code that is still changing, so this folder holds only this note.

Already generic and in v0.1.0 (in `core/`): the dithered LOD cross-fade (`ditherFade`, `DITHER_GLSL`'s
`awDitherKeep`) and the hashed alpha test (`awHashedAlpha`) that the trees use for far bare branches.

# Road ribbons on the terrain (`web/js/roads.js`)

Road ribbons near the camera are draped on the **drawn** terrain surface: `terrain.drawnHeight(e, n)` reads the
tile whose mesh is on screen at its current level of detail and interpolates its 65 x 65 grid with the same
triangle split and exaggeration as the mesh, so a ribbon vertex lands exactly on the visible ground. Every vertex is
sampled at its own position (left edge, centre line, right edge; every 5 m along the road), so edges no longer
float above or sink into side slopes (before, the whole cross-section took the centre-line height of the finest
loaded data, which differs from a coarser drawn tile). Ribbons sit 0.12 m above the ground plus a polygon offset.
Each piece remembers the terrain meshes it was draped on; when the terrain swaps a tile for another level of detail
(`terrain.drawVersion` changes) the affected pieces are re-draped, up to 12 per update.

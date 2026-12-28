---
type: concept
title: "Tube STL shell"
tags: [fabrication, code]
sources: [round-end-rings-session-2026-12-23, kresling-studio-architecture]
created: 2026-12-23
updated: 2026-12-25
---

# Tube STL shell

How `js/export/stl.js` turns the tube surface into a closed solid with a wall ([[round-end-rings-session-2026-12-23]], [[kresling-studio-architecture]]).

## Folding part

Each inner vertex is a least-squares fit that puts every neighbouring face about one wall behind the outer surface. The offset is capped, among other limits, at half the shortest edge at the vertex. At the two end planes it stays in the plane.

## End rings

The [[round-end-rings]] do not use the fit. Their inner surface is exact: a cylinder one wall inside, a plane one wall behind the lip, and a band joining the body's inner edge.

**Lesson:** a cap based on edge length breaks down on finely divided curves. The short segments of a 96-point circle would limit the offset to less than the wall. Build known shapes directly and keep the fit for irregular vertices.

## Edge cases

- A ring no taller than the wall becomes a solid plate with a polygon-shaped opening; its thickness is the ring height.
- Printed upright, the lip under the top ring is a flat overhang.

## Status

Tests confirm watertight meshes for every preset. No file has been checked in a slicer or printed.

## Thin walls on low floors

On low floors the folds are too close together for a full wall: diameter 100 mm, floors 5 mm high, wall 0.8 mm gives 0.28 mm at the thinnest place. `tubeNotes` says so on export and in the pack README when the thinnest place is below 0.75 × the wall. Every preset keeps 0.89 × or more.

The deployed STL has the twist of the paper pattern. The relaxed twist of the energy model can differ from it when creases are stiff (13° for a 1 mm sheet with 0.2 mm hinges), so `foldStates` fades that difference in between the two ends of the fold.

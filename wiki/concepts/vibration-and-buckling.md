---
type: concept
title: "Vibration modes and column buckling"
tags: [mechanics]
sources: [kresling-studio-readme, kresling-studio-architecture]
created: 2026-12-23
updated: 2026-12-25
---

# Vibration modes and column buckling

Two checks in [[kresling-studio]] built on the stiffness from [[snap-energy-model]].

## Vibration

One floor, bottom ring clamped, rigid top ring with 6 degrees of freedom, in the style of Kidambi & Wang (2020). The top ring carries the payload as a thin disc of radius R plus half of one floor's sheet mass as a thin ring. Stiffness and mass are converted to SI before the eigenproblem; the code uses N, mm and g elsewhere ([[kresling-studio-architecture]]).

## Buckling

A Timoshenko column is fitted to the lateral–rocking flexibility of one floor at the deployed well of the energy path, giving EI and GA. Then Pe = π²EI/(KL)² and Pcr = Pe/(1 + Pe/GA), with K = 2 (fixed-free), 1 (pinned), 0.7 (fixed-pinned) or 0.5 (fixed-fixed). Safety is Pcr divided by the snap force.

Interior rings are treated as rigid plates, so the buckling load is an upper bound ([[kresling-studio-readme]]).

Neither source describes the [[round-end-rings]] as part of these models.

## Lesson: keep the chiral coupling

A Kresling floor is twisted, so pushing its top ring sideways along x also tilts it about x. Until 2026-12-25 the fit used only the pairs (ux, ry) and (uy, rx) and dropped that coupling. The buckling load of the default tube came out as 90.5 N instead of 34.6 N, and a 20-floor tube showed a safety of 2.7 where it is 1.0. The fit now inverts the whole 4×4 block (ux, uy, rx, ry).

The stress cap of [[snap-energy-model]] later lowered the default load to 21.6 N, and the 20-floor safety to 0.8.

Check: a column of separate elastic floors, solved as an eigenvalue problem in `test/physics.test.mjs`, gives 22.1 N for the default tube. Over the presets the one-beam formula is 0 to 14 % below that column.

---
type: concept
title: "Snap energy model"
tags: [mechanics]
sources: [kresling-studio-readme, kresling-studio-architecture]
created: 2026-12-23
updated: 2026-12-25
---

# Snap energy model

How [[kresling-studio]] computes the energy, snap force and panel strain of one floor between its two rigid states ([[rigid-fold-geometry]]).

## Model

- Panels: constant-strain triangles, plane-stress St Venant–Kirchhoff, strain taken exactly from the three side lengths.
- Thin panels (default): compression beyond the plate-buckling strain kπ²t²/(12(1−ν²)w²) is carried at constant stress. The "stiff" option leaves buckling out and gives an upper bound.
- Creases: torsion springs, k = E·t³/(12(1−ν²)·w) per unit length, attributed to Filipov et al. (2015). The rest angle is adjustable between deployed and folded (`restPct`).
- The twist relaxes at every height, with the ends free to rotate.

## Outputs

`energyAnalysis(design)` samples 241 heights from 0 to 1.15 × the deployed height ([[kresling-studio-architecture]]). F = dE/dH, so the load that holds a height is P = −F. The snap force is the compressive peak between the deployed well and the barrier; the release force is the tensile counterpart. Results are per floor.

## Limits

Deformation is symmetric and forces are idealised: real creases vary with how sharply they are scored. The snap force feeds the check in [[vibration-and-buckling]].

## Lesson: creases folded by exactly 180°

When a floor folds completely flat (H1 = 0), rounding used to pick +180° or −180° for a crease, which gave the wrong rest angle and jumps in the results (preset "Flat-folding hexagon": snap force 8.27 N instead of 3.23 N). `foldAnglesSym` now never evaluates below H = 10⁻⁶·R, so the sign is the one the crease has on its way down.

## Lesson: search the whole twist

- At each height the twist used to be searched only within ±0.6 rad of the two rigid twists. Far from the rigid heights the best twist can lie outside: a stiff-panel tube (flat strip 30 mm, crease angle 100°) showed 94,670 mJ when pressed flat instead of 264 mJ, and was called monostable. The whole half turn is scanned now.
- A thin sheet is much stiffer in stretch than in bending, so an energy valley can be narrower than a scan step. `relaxTwist` therefore searches the three lowest valleys of the scan, plus the twists where a crease keeps its length. Searching only the lowest one missed 28 of 91,600 random heights by more than 1 %; now it is 4.
- `findEquilibrium` used to stop at twice its starting height and report that as an equilibrium. The limit is now 1.2 × the strip height, which no floor can reach.

## Lesson: cap the stress, not the strain

- Until 2026-12-25 the thin-panel cap limited each principal strain. A panel pulled one way narrows by ν × the stretch without any compression, but the model charged that narrowing at the buckling stress. In pure tension it stored 1/(1 − ν²) = 1.10 × the right energy.
- The cap now limits each principal stress to E·ε_cr. The stored energy in pure tension is exactly ½Eε² per volume.
- Every thin design became softer. Snap force before and after: default tube 3.09 → 2.50 N, `tower8` 0.555 → 0.206 N, `kapton` 0.478 → 0.449 N, 250 µm card 12.2 → 6.7 N. Stiff panels did not change.
- Buckling loads and frequencies fell as well (default 34.6 → 21.6 N, 232 → 187 Hz). The crease springs wrinkle the panels in the resting deployed state already, to about 12 × the buckling strain, so the resting stiffness is that of wrinkled panels.
- These are model results. No measured tube has been compared with either version.

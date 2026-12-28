// Does the tube bow sideways before it snaps?
//
// One floor at its deployed equilibrium, bottom ring clamped and top ring
// rigid, gives the 6x6 stiffness K of the top ring (modal.js). Its lateral-
// rocking flexibility is matched to a Timoshenko cantilever of length H:
//   C = K_block^-1,  C = [[H^3/(3 EI) + H/GA, H^2/(2 EI)], [H^2/(2 EI), H/EI]]
//   EI = H / C_rr,   GA = H / (C_uu - H^3/(3 EI))
// with C_uu and C_rr averaged over x and y. K_block is the whole 4x4 block (ux, uy,
// rx, ry): a floor is chiral, so pushing it along x also tilts it about x (ux-rx).
// Leaving that coupling out makes the column look 2 to 3 times too stiff. The whole stack is a column of length L = N x H with effective
// length factor K (fixed-free 2, pinned 1, fixed-pinned 0.7, fixed-fixed 0.5):
//   Pe = pi^2 EI / (K L)^2,   Pcr = Pe / (1 + Pe / GA)   (Engesser shear correction)
// compared with the snap-through push from the energy path. Interior rings are
// folds, not rigid plates, so a real stack is softer: Pcr is an upper bound.
//
//   bucklingCheck(design) -> { ok, EI, GA, length, K, Pe, Pcr, snapP, safety,
//       required, pass, endCond, H, coupling, notes[] }                  memoised
//   bucklingFrom(design, energy) -> the same for an EnergyResult in hand
//   K_FACTORS -> { endCond: K }

import { energyAnalysis, floorModel, invalidResult, memoByParams } from './analysis.js';
import { findEquilibrium, poseStiffness } from './modal.js';
import { jacobiEigen } from './mechanics.js';

export const K_FACTORS = { 'fixed-free': 2, pinned: 1, 'fixed-pinned': 0.7, 'fixed-fixed': 0.5 };

const END_NOTE = {
  'fixed-free': 'Bottom clamped, top free to sway: the weakest support.',
  pinned: 'Both ends held on the axis but free to tilt.',
  'fixed-pinned': 'Bottom clamped, top held on the axis.',
  'fixed-fixed': 'Both ends clamped square: the stiffest support.',
};

/** Flexibility of the top ring in (ux, uy, rx, ry); null when some direction has no stiffness. */
function lateralFlexibility(K, H) {
  const at = [0, 1, 3, 4], unit = [1, 1, H, H];         // rotations x H: all entries in N/mm
  const { values, vectors } = jacobiEigen(at.map((i, p) => at.map((j, q) => (K[i][j] + K[j][i]) / (2 * unit[p] * unit[q]))));
  if (!values.every((v) => v > 0)) return null;
  return at.map((_, p) => at.map((__, q) => values.reduce((s, v, k) => s + (vectors[k][p] * vectors[k][q]) / v, 0) / (unit[p] * unit[q])));
}

/** Timoshenko beam with the same end flexibility as one floor. */
function beamFit(K, H) {
  const C = lateralFlexibility(K, H);
  if (!C) return null;
  // the y-z plane pairs uy with -rx (rx turns z toward -y)
  const cuu = (C[0][0] + C[1][1]) / 2, crr = (C[2][2] + C[3][3]) / 2, cur = (C[0][3] - C[1][2]) / 2;
  const EI = H / crr;
  const bendOnly = (H * H * H) / (3 * EI);
  const shear = cuu - bendOnly;
  const GA = shear > 1e-9 * cuu ? H / shear : Infinity;
  // how far the truss coupling is from a beam's H^2/(2 EI): 0 = beam-like
  const coupling = Math.abs(cur - (H * H) / (2 * EI)) / ((H * H) / (2 * EI));
  return { EI, GA, coupling };
}

export function bucklingFrom(design, energy) {
  const bad = invalidResult(design);
  if (bad) return bad;
  try {
    const p = design.params;
    const model = floorModel(design);
    // the deployed well of the energy curve, as in modalAnalysis: from the rigid shape
    // the search can slide into the other well when the creases rest folded
    const well = energy && energy.ok ? energy.deployed : null;
    const dep = design.states.deployed;
    const eq = well
      ? findEquilibrium(model, energy.H[well.index], energy.phi[well.index], { step: energy.H[1] - energy.H[0] })
      : findEquilibrium(model, dep.H, dep.phi);
    if (eq.contact || !(eq.H > 0)) return { ok: false, reason: 'The deployed floor has no free equilibrium height.' };
    const K = poseStiffness(model, eq.H, eq.phi);
    const fit = beamFit(K, eq.H);
    if (!fit) return { ok: false, reason: 'The floor has no lateral stiffness here.' };
    const { EI, GA, coupling } = fit;

    const Kf = K_FACTORS[p.endCond] ?? 2;
    const length = design.totalFloors * eq.H;
    const Pe = (Math.PI * Math.PI * EI) / ((Kf * length) ** 2);
    const Pcr = Number.isFinite(GA) ? Pe / (1 + Pe / GA) : Pe;
    const snapP = energy && energy.ok && energy.bistable && energy.snapForce ? energy.snapForce.P : null;
    const safety = snapP && snapP > 0 ? Pcr / snapP : null;
    const notes = [END_NOTE[p.endCond] || ''];
    if (Number.isFinite(GA) && Pe / GA > 0.25) notes.push('Shear in the folded wall cuts the buckling load noticeably.');
    if (coupling > 0.25) notes.push('One floor bends unlike a slender beam here, so treat the column result as rough.');
    notes.push('Interior rings are folds rather than rigid plates, so a real stack is softer than this: read Pcr as an upper bound.');
    if (snapP === null) notes.push('There is no snap-through to compare against: the design has a single stable state.');
    return {
      ok: true, EI, GA, length, K: Kf, Pe, Pcr, snapP, safety,
      required: p.safety, pass: safety === null ? null : safety >= p.safety,
      endCond: p.endCond, H: eq.H, coupling, notes: notes.filter(Boolean),
    };
  } catch (e) {
    return { ok: false, reason: `The buckling check failed for this design (${e && e.message ? e.message : e}).` };
  }
}

export const bucklingCheck = memoByParams((design) => {
  const bad = invalidResult(design);
  return bad || bucklingFrom(design, energyAnalysis(design));
});

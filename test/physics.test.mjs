// Physics: energy analysis, vibration modes, buckling, sweeps, explorer evaluation.
import { computeDesign } from '../js/core/design.js';
import { DEFAULTS, PRESETS, normalizeParams } from '../js/core/params.js';
import { energyAnalysis, energyAnalysisWith, phiAtHeightFn, strainCheck, QUICK } from '../js/physics/analysis.js';
import { modalAnalysis, modalSweep, poseStiffness, findEquilibrium } from '../js/physics/modal.js';
import { bucklingCheck, K_FACTORS } from '../js/physics/buckling.js';
import { thicknessSweep } from '../js/physics/sweeps.js';
import { evaluateDesign, EXPLORE_AXES } from '../js/physics/explore.js';
import { floorModel } from '../js/physics/analysis.js';
import { floorEnergy, jacobiEigen, relaxTwist } from '../js/physics/mechanics.js';
import { test, near, ok, eq, run } from './harness.mjs';

// a design that names its deployed height is given by the two floor heights
const D = (o = {}) => computeDesign(normalizeParams({ ...DEFAULTS, ...('H0' in o ? { designBy: 'heights' } : {}), ...o }));

test('without hinges the wells sit on the two rigid states, at zero energy', () => {
  const d = D();
  const r = energyAnalysisWith(d, { hinges: false });
  ok(r.ok && r.bistable, 'bistable');
  const step = r.H[1] - r.H[0];
  near(r.deployed.H, d.states.deployed.H, step, 'deployed well');
  near(r.folded.H, d.states.folded.H, step, 'folded well');
  ok(r.E.every((e) => e >= -1e-12), 'energy never negative');
  // grid samples straddle the exact rigid heights, so allow the quadratic rise over half a sample
  ok(r.deployed.E < 0.01 * r.barrier.E && r.folded.E < 0.01 * r.barrier.E, 'wells near zero');
});

test('force is the derivative of the energy along the path', () => {
  const r = energyAnalysis(D());
  let checked = 0;
  for (let k = 5; k < r.H.length - 5; k += 7) {
    const fd = (r.E[k + 1] - r.E[k - 1]) / (r.H[k + 1] - r.H[k - 1]);
    // skip high-curvature stretches (around the barrier) where a central difference cannot follow F
    const smooth = Math.abs(r.F[k + 1] - r.F[k - 1]) < 0.1 * Math.abs(r.F[k]);
    if (!smooth || Math.abs(fd) < 0.05) continue;
    near(r.F[k], fd, 0.02 * Math.abs(fd) + 1e-3, `F at H=${r.H[k].toFixed(2)}`);
    checked++;
  }
  ok(checked > 10, `checked ${checked} samples`);
});

test('default paper design snaps with a realistic force and passes the strain check', () => {
  const d = D();
  const r = energyAnalysis(d);
  ok(r.bistable, 'bistable');
  ok(r.snapForce.P > 0.5 && r.snapForce.P < 30, `snap ${r.snapForce.P} N`);
  ok(r.barrierFromDeployed > 0 && r.barrierFromFolded > 0, 'barrier above both wells');
  const sc = strainCheck(d);
  ok(sc.ok && sc.peak > 0 && sc.peak < 0.05, `peak strain ${sc.peak}`);
  const phi = phiAtHeightFn(d);
  near(phi(r.deployed.H), r.phi[r.deployed.index], 1e-9);
});

test('stiffness is symmetric positive definite and lateral modes pair up', () => {
  const d = D();
  const m = floorModel(d);
  const eq0 = findEquilibrium(m, d.states.deployed.H, d.states.deployed.phi);
  const K = poseStiffness(m, eq0.H, eq0.phi);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) near(K[i][j], K[j][i], 1e-6 * Math.max(Math.abs(K[i][i]), Math.abs(K[j][j])));
  ok(jacobiEigen(K).values.every((v) => v > 0), 'positive definite');
  const mo = modalAnalysis(d);
  ok(mo.ok, mo.reason);
  for (const st of mo.states) {
    const lat = st.modes.filter((x) => !['axial', 'torsional', 'axial-torsional'].includes(x.kind)).map((x) => x.f).sort((a, b) => a - b);
    eq(lat.length, 4, `${st.key}: four off-axis modes`);
    near(lat[0], lat[1], 0.01 * lat[1], 'first pair degenerate');
    near(lat[2], lat[3], 0.01 * lat[3], 'second pair degenerate');
  }
});

test('frequencies scale as 1/sqrt(mass) when only the payload changes', () => {
  const a = modalAnalysis(D({ payload: 100 }));
  const b = modalAnalysis(D({ payload: 400 }));
  // sheet mass (~1.5 g) is small next to 100 g: ratio close to 2
  const fa = a.states[0].modes[0].f, fb = b.states[0].modes[0].f;
  near(fa / fb, 2, 0.03);
});

test('Euler load follows pi^2 EI/(KL)^2 and quarters when the stack doubles', () => {
  const b1 = bucklingCheck(D({ floors: 4 }));
  const b2 = bucklingCheck(D({ floors: 8 }));
  ok(b1.ok && b2.ok);
  near(b1.Pe, (Math.PI ** 2 * b1.EI) / (K_FACTORS[b1.endCond] * b1.length) ** 2, 1e-9 * b1.Pe);
  near(b2.EI, b1.EI, 1e-6 * b1.EI);
  near(b2.Pe / b1.Pe, 0.25, 1e-6);
  ok(b1.Pcr <= b1.Pe, 'shear only lowers the load');
  const pinned = bucklingCheck(D({ floors: 4, endCond: 'pinned' }));
  near(pinned.Pe / b1.Pe, 4, 1e-6);
});

// ── a column of separate floors, to check the one-beam buckling formula ──

/** Solve A X = B for square A and matrix B (partial pivoting). */
function solveAll(A, B) {
  const n = A.length, M = A.map((row, i) => [...row, ...B[i]]), w = M[0].length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
    [M[i], M[p]] = [M[p], M[i]];
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const f = M[j][i] / M[i][i];
      if (f) for (let k = i; k < w; k++) M[j][k] -= f * M[i][k];
    }
  }
  return M.map((row, i) => row.slice(n).map((v) => v / row[i]));
}

/**
 * Load that buckles N floors stacked on a clamped base with a free top, each floor an
 * elastic joint with the 4x4 lateral stiffness of poseStiffness. Unknowns: (ux, uy, rx, ry)
 * of every ring; each floor balances the wrench of a vertical force P on the top ring.
 */
function chainLoad(K6, H, N, alternate) {
  const ix = [0, 1, 3, 4], mirror = [1, -1, -1, 1], m = 4 * N;
  const zeros = () => Array.from({ length: m }, () => new Array(m).fill(0));
  const A = zeros(), B = zeros();
  const at = (ring, c) => 4 * (ring - 1) + c;                  // ring 0 is clamped
  for (let k = 0; k < N; k++) {
    const s = alternate && k % 2 ? mirror : [1, 1, 1, 1];      // every other floor is a mirror image
    // deformation of the floor in terms of ring poses: [row, ring, component, factor]
    const def = [[0, k + 1, 0, 1], [0, k, 0, -1], [0, k, 3, -H], [1, k + 1, 1, 1], [1, k, 1, -1], [1, k, 2, H],
      [2, k + 1, 2, 1], [2, k, 2, -1], [3, k + 1, 3, 1], [3, k, 3, -1]];
    for (let r = 0; r < 4; r++) {
      for (const [q, ring, c, f] of def) if (ring > 0) A[4 * k + r][at(ring, c)] += K6[ix[r]][ix[q]] * s[r] * s[q] * f;
    }
    // wrench per unit P: the force seen in the tilted lower ring, its moment about the upper ring
    const wrench = [[0, k, 3, 1], [1, k, 2, -1], [2, N, 1, -1], [2, k + 1, 1, 1], [3, N, 0, 1], [3, k + 1, 0, -1]];
    for (const [r, ring, c, f] of wrench) if (ring > 0) B[4 * k + r][at(ring, c)] += f;
  }
  const G = solveAll(A, B);                                    // G x = x / P
  let x = Array.from({ length: m }, (_, k) => Math.sin(k + 1)), inv = 0;
  for (let it = 0; it < 400; it++) {
    const y = G.map((row) => row.reduce((sum, v, k) => sum + v * x[k], 0));
    inv = y.reduce((sum, v, k) => sum + v * x[k], 0) / x.reduce((sum, v) => sum + v * v, 0);
    const len = Math.hypot(...y);
    x = y.map((v) => v / len);
  }
  return 1 / inv;
}

test('buckling load matches a column built floor by floor', () => {
  const cases = { default: {}, '20 floors': { floors: 20 }, 'same-hand floors': { stacking: 'helical' }, tower8: PRESETS.tower8.params, compact5: PRESETS.compact5.params, kapton: PRESETS.kapton.params };
  for (const [name, o] of Object.entries(cases)) {
    const d = D(o), b = bucklingCheck(d), m = floorModel(d);
    const eq0 = findEquilibrium(m, d.states.deployed.H, d.states.deployed.phi);
    const chain = chainLoad(poseStiffness(m, eq0.H, eq0.phi), eq0.H, d.totalFloors, d.stacking === 'alternate');
    near(b.Pcr / chain, 1, 0.1, `${name}: ${b.Pcr.toFixed(2)} N against ${chain.toFixed(2)} N, ratio`);
  }
});

test('buckling is checked at the deployed height the energy curve shows', () => {
  // from the rigid deployed shape this floor slides into the other well, 3 mm lower
  const d = D({ n: 5, dia: 100, H0: 30, H1: 22.8, thick: 100, restPct: 50, panel: 'stiff', stacking: 'helical' });
  const e = energyAnalysis(d), b = bucklingCheck(d);
  near(b.H, e.deployed.H, e.H[1] - e.H[0], 'floor height');
});

// lowest energy over the whole turn at height H, by a fine scan
function lowestEnergy(m, H) {
  let E = Infinity;
  for (let k = 1; k < 100000; k++) E = Math.min(E, floorEnergy(m, H, (Math.PI * k) / 100000).total);
  return E;
}

test('the twist relaxes freely, also far from the two rigid twists', () => {
  const d = D({ designBy: 'flat', hFlat: 30, angle: 100, panel: 'stiff' });
  const e = energyAnalysis(d), m = floorModel(d);
  for (const k of [0, 20, 40, 80, 120]) {
    const E = lowestEnergy(m, e.H[k]);
    ok(e.E[k] <= 1.01 * E, `at H = ${e.H[k].toFixed(1)} mm: ${e.E[k].toFixed(1)} mJ, but a free twist reaches ${E.toFixed(1)} mJ`);
  }
});

test('narrow energy valleys at the rigid twists are found', () => {
  // thin sheets are far stiffer in stretch than in bending: a valley can be narrower than the scan step
  for (const [H, o] of [
    [2.529, { n: 5, dia: 100, H0: 80, H1: 2.4, thick: 25, restPct: 100, stacking: 'helical' }],
    [7.578, { n: 3, dia: 100, H0: 40, H1: 8.5, thick: 6, restPct: 100 }],
    [33.475, { n: 4, dia: 150, H0: 80, H1: 33.6, thick: 6, restPct: 100, stacking: 'helical' }],
    [10.82, { n: 9, dia: 150, H0: 80, H1: 10.6, thick: 6, restPct: 75 }],
    // two valleys far apart: the lower one is the narrower, so the scan rates it second
    [0.086, { n: 3, dia: 60, H0: 30, H1: 6, thick: 25, restPct: 50, stacking: 'helical' }],
    [0.058, { n: 3, dia: 40, H0: 20, H1: 4.5, thick: 12, restPct: 50, stacking: 'helical' }],
  ]) {
    const m = floorModel(D(o)), E = lowestEnergy(m, H);
    for (const scan of [undefined, QUICK.scan]) {
      const r = relaxTwist(m, H, scan);
      ok(r.E <= 1.05 * E, `n ${o.n} at H = ${H} mm: ${r.E.toExponential(2)} mJ, but ${E.toExponential(2)} mJ is possible`);
    }
  }
});

test('an equilibrium is a place where the energy stops falling, however low the search starts', () => {
  for (const o of [
    { n: 9, dia: 100, H0: 40, H1: 3.3, thick: 50, restPct: 25, stacking: 'helical' },
    { n: 8, dia: 60, H0: 20, H1: 2.2, thick: 100, restPct: 50 },
    { n: 4, dia: 150, H0: 40, H1: 10, thick: 400, restPct: 50 },
  ]) {
    const d = D(o), m = floorModel(d), f = d.states.folded;
    const e = findEquilibrium(m, f.H, f.phi);
    ok(!e.contact, 'free');
    for (const h of [0.99, 1.01]) {
      ok(lowestNear(m, h * e.H, e.phi) >= e.E * (1 - 1e-9), `n ${o.n}: stopped at H = ${e.H.toFixed(2)} mm, but the energy still falls towards ${(h * e.H).toFixed(2)} mm`);
    }
  }
});

function lowestNear(m, H, phi) {
  let E = Infinity;
  for (let k = -500; k <= 500; k++) E = Math.min(E, floorEnergy(m, H, phi + k * 1e-4).total);
  return E;
}

test('thickness sweep: kappa scales with t^3 and the current thickness is inside', () => {
  const s = thicknessSweep(D());
  ok(s.ok);
  near(s.kappa[s.t.length - 1] / s.kappa[0], (s.t[s.t.length - 1] / s.t[0]) ** 3, 1e-6);
  ok(s.t[0] <= s.current && s.current <= s.t[s.t.length - 1]);
  ok(s.kAxial.every((k) => k === null || k > 0));
});

test('modal sweep returns the four series over a twist range containing the design', () => {
  const s = modalSweep(D(), { samples: 15 });
  ok(s.ok, s.reason);
  eq(s.series.length, 4);
  ok(s.x[0] <= s.current && s.current <= s.x[s.x.length - 1], 'current inside the range');
  ok(s.series.every((ser) => ser.y.length === s.x.length));
});

test('a tube that folds flat behaves like one that folds almost flat, at every crease angle', () => {
  for (const angle of [95, 100, 105.4, 108.3, 110, 115, 118]) {
    const flat = energyAnalysis(D({ angle, H1: 0 })), near0 = energyAnalysis(D({ angle, H1: 0.01 }));
    eq(flat.bistable, near0.bistable, `${angle} deg bistable: `);
    if (flat.bistable) near(flat.snapForce.P / near0.snapForce.P, 1, 0.02, `${angle} deg snap force ratio`);
  }
});

test('explorer evaluation: default meets everything, fast enough, invalid handled', () => {
  const req = { bistable: true, buckling: true, fits: true, strain: true, safety: 1.5 };
  const p = normalizeParams(DEFAULTS);
  const r = evaluateDesign(p, req);
  ok(r.valid && r.bistable && r.fits, JSON.stringify(r));
  eq(r.total, 4);
  for (let i = 0; i < 3; i++) evaluateDesign({ ...p, H1: 6 + i }, req);   // warm up
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) evaluateDesign({ ...p, H1: 5 + i * 0.3 }, req);
  const ms = (performance.now() - t0) / 20;
  ok(ms < 25, `${ms.toFixed(1)} ms per evaluation`);
  const bad = evaluateDesign({ ...p, designBy: 'heights', H0: 10, H1: 12 }, req);
  ok(!bad.valid && bad.score === 0);
  ok(EXPLORE_AXES.some((a) => a.key === 'angle' && a.modes.includes('flat')));
});

test('explorer: designing by angle can scan the angle and folded height, not the values that follow', () => {
  const keys = EXPLORE_AXES.filter((a) => a.modes.includes('angle')).map((a) => a.key);
  for (const k of ['n', 'dia', 'angle', 'H1', 'floors', 'thick', 'hingeW', 'restPct']) ok(keys.includes(k), `lacks ${k}`);
  for (const k of ['H0', 'hFlat']) ok(!keys.includes(k), `${k} has no effect in this mode`);
});

test('every preset runs through every analysis without throwing', () => {
  for (const [key, pr] of Object.entries(PRESETS)) {
    for (const panel of ['thin', 'stiff']) {
      const d = D({ ...pr.params, panel });
      const e = energyAnalysis(d);
      ok(e.ok, `${key} energy: ${e.reason}`);
      ok(modalAnalysis(d).ok !== undefined, `${key} modal`);
      ok(bucklingCheck(d).ok !== undefined, `${key} buckling`);
      ok(strainCheck(d).ok !== undefined, `${key} strain`);
    }
  }
  const inv = D({ H0: 10, H1: 12 });
  for (const fn of [energyAnalysis, modalAnalysis, bucklingCheck, strainCheck, thicknessSweep]) {
    const r = fn(inv);
    ok(r.ok === false && typeof r.reason === 'string', 'invalid design gives a reason');
  }
});

test('timing: main energy analysis under 80 ms', () => {
  const t0 = performance.now();
  energyAnalysisWith(D({ n: 9, dia: 55 }));
  const ms = performance.now() - t0;
  ok(ms < 80, `${ms.toFixed(0)} ms`);
});

await run();

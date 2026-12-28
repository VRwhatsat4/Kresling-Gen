// Checks of the exact rigid-panel geometry in js/core/kresling.js.
import {
  chord, creaseLengths, stripFromState, stripFromHeights, stripFromFlat, flatAngle,
  rigidStates, ringVertex, foldAngle, TAU, stripFromAngle, angleWindow, flatAngleWindow, foldedHeightLimit,
} from '../js/core/kresling.js';
import { test, near, ok, run } from './harness.mjs';

const deg = (x) => x * Math.PI / 180;

test('chord is 2R sin(pi/n)', () => {
  near(chord(6, 10), 10, 1e-12);          // hexagon side = R
  near(chord(4, 1), Math.SQRT2, 1e-12);
});

test('state -> strip -> states round trip recovers the deployed state', () => {
  for (const n of [3, 4, 5, 6, 8, 12]) {
    const R = 20, H = 18, phi = TAU / n + deg(25);
    const st = stripFromState(n, R, H, phi);
    const rs = rigidStates(n, R, st.s, st.h);
    ok(rs.states.length === 2, 'two solutions');
    near(rs.states[0].H, H, 1e-9, `n=${n} deployed H`);
    near(rs.states[0].phi, phi, 1e-9, `n=${n} deployed phi`);
    near(rs.states[0].phi + rs.states[1].phi, Math.PI + TAU / n, 1e-9, 'twists add to pi + 2pi/n');
    // both states really have the strip's crease lengths
    for (const s of rs.states.filter((x) => x.ok)) {
      const L = creaseLengths(n, R, s.H, s.phi);
      near(L.b, st.b, 1e-9); near(L.c, st.c, 1e-9);
    }
  }
});

test('design by two heights gives those two heights back', () => {
  const n = 6, R = 25;
  for (const [H0, H1] of [[30, 0], [30, 10], [22, 15], [40, 5]]) {
    const st = stripFromHeights(n, R, H0, H1);
    ok(st, `strip exists for ${H0}/${H1}`);
    const rs = rigidStates(n, R, st.s, st.h);
    near(rs.states[0].H, H0, 1e-8, 'H0');
    near(rs.states[1].H, H1, 1e-6, 'H1');
    ok(rs.states[0].ok && rs.states[1].ok, 'both reachable');
  }
});

test('flat angle round trip', () => {
  const n = 7, R = 12, h = 9;
  for (const g of [95, 105, 118, 130]) {
    const st = stripFromFlat(n, R, h, deg(g));
    near(flatAngle(st.a, st.s, st.h) * 180 / Math.PI, g, 1e-9);
  }
  // 90 deg means a vertical short diagonal: s == a
  const v = stripFromFlat(n, R, h, deg(90));
  near(v.s, v.a, 1e-9);
});

test('fold signs in the classic regime: rings and short diagonals mountain, long diagonals valley', () => {
  const n = 6, R = 10;
  const st = stripFromHeights(n, R, 14, 4);
  const { phi0 } = st;
  const H = 14;
  // three rings, same-handed floors: ring k at height kH, angle k*phi
  const P = (i) => ringVertex(R, n, i, 0, 0);
  const Q = (i) => ringVertex(R, n, i, H, phi0);
  const S = (i) => ringVertex(R, n, i, 2 * H, 2 * phi0);
  // Triangles of floor P->Q, CCW from outside: (P_i, P_{i+1}, Q_i) and (P_i, Q_i, Q_{i-1})
  const fb = foldAngle(P(0), Q(0), Q(-1), P(1));      // long diagonal P0-Q0
  const fc = foldAngle(P(0), Q(-1), P(-1), Q(0));     // short diagonal P0-Q_{-1}
  // ring edge Q0-Q1: lower triangle (P1, Q1, Q0) and upper triangle (Q0, Q1, S0)
  const fr = foldAngle(Q(0), Q(1), S(0), P(1));
  ok(fc > 0, `short diagonal mountain (${fc})`);
  ok(fb < 0, `long diagonal valley (${fb})`);
  ok(fr > 0, `ring edge mountain (${fr})`);
});

test('design by crease angle gives back that angle and that folded height', () => {
  for (const n of [3, 4, 6, 9, 20]) {
    for (const R of [5, 20, 125]) {
      for (const H1 of [0, 0.3 * R, 2 * R]) {
        const w = angleWindow(n, R, H1);
        for (const u of [0.001, 0.2, 0.5, 0.8, 0.999]) {
          const g = w.lo + (w.hi - w.lo) * u, tag = `n=${n} R=${R} H1=${H1} u=${u}`;
          const st = stripFromAngle(n, R, g, H1);
          ok(st, `${tag}: strip exists`);
          near(flatAngle(st.a, st.s, st.h), g, 1e-9, `${tag}: angle`);
          const [dep, fol] = rigidStates(n, R, st.s, st.h).states;
          ok(dep.ok && fol.ok, `${tag}: both states reachable`);
          near(fol.H, H1, 1e-5 * R, `${tag}: folded height`);
          near(dep.H, st.H0, 1e-6 * R, `${tag}: deployed height`);
          ok(dep.H > fol.H, `${tag}: the two states differ`);
        }
      }
    }
  }
});

test('a larger crease angle always means a lower deployed floor', () => {
  let last = Infinity;
  for (let g = 90.5; g < 117.5; g += 0.5) {
    const { H0 } = stripFromAngle(6, 20, deg(g), 8);
    ok(H0 < last, `${g} deg: ${H0} is not below ${last}`);
    last = H0;
  }
});

test('the crease angle window: 90 deg up to 135 - 90/n for a tube that folds flat, nothing outside', () => {
  for (const n of [3, 6, 8, 20]) {
    const w = angleWindow(n, 20, 0);
    near(w.lo, deg(90), 1e-12); near(w.hi, deg(135 - 90 / n), 1e-12, `n=${n}`);
    for (const g of [w.lo - 1e-6, w.lo, w.hi, w.hi + 1e-6]) ok(stripFromAngle(n, 20, g, 0) === null, `n=${n}: ${g} is outside`);
  }
  ok(angleWindow(6, 20, 8).hi < angleWindow(6, 20, 0).hi, 'a taller folded floor narrows it');
});

test('the largest folded height at a crease angle is where that angle leaves the window', () => {
  for (const g of [95, 108.3, 119]) {
    const max = foldedHeightLimit(6, 20, deg(g));
    near(angleWindow(6, 20, max).hi, deg(g), 1e-9, `${g} deg`);
  }
  ok(foldedHeightLimit(6, 20, deg(121)) === null, 'no folded height works past the window');
});

test('the flat-sheet window is exact: both states exist just inside it and not just outside', () => {
  const both = (n, R, h, g) => {
    const st = stripFromFlat(n, R, h, g);
    const rs = rigidStates(n, R, st.s, h).states;
    return rs.length === 2 && rs.every((x) => x.ok);
  };
  for (const [n, R, h] of [[6, 20, 26], [6, 20, 30], [8, 22, 25.5], [12, 45, 44.64], [3, 30, 40], [20, 10, 25]]) {
    const w = flatAngleWindow(n, R, h), tag = `n=${n} R=${R} h=${h}`;
    ok(w && w.hi > w.lo && w.lo >= deg(90), `${tag}: window above 90 deg`);
    const d = (w.hi - w.lo) * 1e-3;
    ok(both(n, R, h, w.lo + d) && both(n, R, h, w.hi - d), `${tag}: inside`);
    ok(!both(n, R, h, w.lo - d) && !both(n, R, h, w.hi + d), `${tag}: outside`);
  }
  ok(flatAngleWindow(6, 20, 17) === null, 'a strip shorter than the apothem never has two states');
});

await run();

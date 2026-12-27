// Dimensions of the tube in both stable states, under the 3-D view.
//
//   stateRows(design)   -> [{ key, label, title, deployed, folded }]   text, or null
//   designFacts(design) -> [{ key, label, title, value }]
//   mountStates(container, app) -> { update(change), resize(), setActive() }

import { el, fmt, fmtSI } from '../app/util.js';

const NONE = '–';
const zero = (x) => (Math.abs(x) < 0.05 ? 0 : x);                   // no "-0.0"
const known = (x) => x !== null && x !== undefined;
const mm = (x) => (known(x) ? `${fmt(zero(x), 1)} mm` : null);
const deg = (x) => (known(x) ? `${fmt(zero(x), 1)}°` : null);

/** Rows of the table; `folded` is null without a second stable state, both are for an invalid design. */
export function stateRows(design) {
  const v = Boolean(design && design.valid);
  const L = v ? design.lengths : {}, T = v ? design.twist : {}, I = v ? design.inner : {};
  const rings = v ? design.params.ringBottom + design.params.ringTop : 0;
  const longer = (x) => (known(x) ? mm(x + rings) : null);
  return [
    { key: 'length', label: 'Length', title: 'Folding part of the whole tube, without the end rings', deployed: mm(L.deployed), folded: mm(L.folded) },
    ...(rings > 0 ? [{ key: 'total', label: 'With end rings', title: 'Length of the whole tube with both end rings',
      deployed: longer(L.deployed), folded: longer(L.folded) }] : []),
    { key: 'opening', label: 'Clear opening', title: 'Diameter of the free passage along the axis', deployed: mm(I.deployed), folded: mm(I.folded) },
    { key: 'rotation', label: 'End rotation', title: 'Turn of the top end against the bottom end',
      deployed: deg(T.endRotationDeployedDeg), folded: deg(T.endRotationFoldedDeg) },
  ];
}

/** Numbers that do not depend on the state. */
export function designFacts(design) {
  const v = Boolean(design && design.valid);
  return [
    { key: 'angle', label: 'Crease angle', title: 'Angle between a polygon fold and the short diagonal, as printed',
      value: v ? `${fmt(design.strip.angleDeg, 2)}°` : NONE },
    { key: 'tolerance', label: 'If the angle is 1° off', title: 'How far the folded height of one floor moves when the crease angle is one degree off',
      value: v && design.tolerance ? `${fmt(design.tolerance.foldedPerDeg, 1)} mm per floor` : NONE },
    { key: 'mass', label: 'Sheet mass', title: 'Folding part only, without seam strips and end rings',
      value: v && design.sheet ? fmtSI(design.sheet.mass, 'g', 3) : NONE },
  ];
}

export function mountStates(container, app) {
  const { store } = app;
  const body = el('tbody', {});
  container.replaceChildren(el('table', { class: 'st-table' },
    el('caption', { class: 'visually-hidden', text: 'Dimensions of the tube, deployed and folded' }),
    el('thead', {}, el('tr', {}, el('td', {}), el('th', { scope: 'col', text: 'Deployed' }), el('th', { scope: 'col', text: 'Folded' }))),
    body));

  function sync() {
    const d = store.design();
    body.replaceChildren(
      ...stateRows(d).map((r) => el('tr', { title: r.title }, el('th', { scope: 'row', text: r.label }),
        el('td', { text: r.deployed ?? NONE }), el('td', { text: r.folded ?? NONE }))),
      ...designFacts(d).map((f) => el('tr', { title: f.title }, el('th', { scope: 'row', text: f.label }),
        el('td', { colspan: 2, class: 'st-fact', text: f.value }))));
  }
  sync();
  return { update(change) { if (!change || change.kind === 'params') sync(); }, resize() {}, setActive() {} };
}

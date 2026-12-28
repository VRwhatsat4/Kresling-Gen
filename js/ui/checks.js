// Checks bar: does the tube snap, does the sheet survive it, does it stay straight,
// and does the pattern fit the paper. Each check opens the view with its details.
//
//   checkList({ design, layout, energy, strain, buckling }) -> [{
//       key, kind ('ok' | 'warn' | 'bad'), label, value, title, tab, sub? }]
//     leaves out what is not known yet; an invalid design gives one check with its reason
//   mountChecks(container, app) -> { update(change), resize(), setActive() }

import { el, fmt, debounce } from '../app/util.js';
import { pageLine } from '../render/flat.js';
import { energyAnalysis, strainCheck } from '../physics/analysis.js';
import { bucklingCheck } from '../physics/buckling.js';

const force = (n) => `${fmt(n, n < 10 ? 2 : 1)} N`;
const share = (x, digits) => `${fmt(100 * x, digits)}%`;

export function checkList({ design, layout, energy, strain, buckling }) {
  if (!design || !design.valid) {
    return [{ key: 'invalid', kind: 'bad', label: 'This tube cannot be folded', value: (design && design.errors[0]) || '',
      title: 'Change the shape until both folded states exist.', tab: 'pattern' }];
  }
  const out = [];
  if (energy && energy.ok) {
    const base = { key: 'snap', tab: 'analysis', sub: 'energy' };
    if (energy.bistable) {
      out.push({ ...base, kind: 'ok', label: 'Snaps between two states', value: energy.snapForce ? `${force(energy.snapForce.P)} to fold` : '',
        title: 'The tube stays deployed or folded on its own. The force is the peak push that folds one floor.' });
    } else if (design.bistable) {
      out.push({ ...base, kind: 'warn', label: 'Springs back open', value: 'the creases pull it open',
        title: 'Both shapes are free of strain, but the creases open the folded one: use a wider crease hinge, a crease rest position nearer to folded, or a deeper fold.' });
    } else {
      out.push({ ...base, kind: 'warn', label: 'Has one stable state', value: 'springs back open',
        title: 'Only the deployed shape is stable: the tube opens again after you press it together.' });
    }
  }
  if (strain && strain.ok) {
    out.push({ key: 'strain', kind: strain.pass ? 'ok' : 'warn', tab: 'analysis', sub: 'energy',
      label: strain.pass ? `Sheet survives the ${energy && energy.bistable ? 'snap' : 'fold'}` : `${energy && energy.bistable ? 'Snap' : 'Folding'} overstretches the sheet`,
      value: `${share(strain.peak, 2)} of ${share(strain.limit, 1)} strain`,
      title: strain.pass ? 'The largest panel strain on the way stays below the strain limit of the sheet.'
        : 'The panels stretch past the strain limit of the sheet on the way: expect permanent creases or tears.' });
  }
  if (energy && energy.ok && energy.bistable && buckling && buckling.ok && buckling.safety !== null) {
    const times = `${fmt(buckling.safety, buckling.safety < 10 ? 1 : 0)}×`;
    out.push({ key: 'buckling', kind: buckling.pass ? 'ok' : 'bad', tab: 'analysis', sub: 'buckling',
      label: buckling.pass ? 'Stays straight' : 'Bows before it snaps',
      value: `buckles at ${times} the push`,
      title: `Load that bends the whole column, compared with the push that snaps it. Required: ${buckling.required}×.` });
  }
  if (layout) {
    const n = layout.tiles.length;
    out.push({ key: 'page', kind: layout.fits ? 'ok' : 'warn', tab: 'pattern',
      label: layout.fits ? 'Prints on one page' : `Prints on ${n} pages`, value: pageLine(layout).replace(/, [^,]+$/, ''),
      title: layout.fits ? 'The whole pattern fits one sheet of paper at this scale.' : 'The pattern is larger than the paper: glue the pages together, or fit it to one page.' });
  }
  return out;
}

const ICONS = {
  ok: '<path d="m3.5 8.5 3 3 6-7"/>',
  warn: '<path d="M8 2.6 14 13H2z"/><path d="M8 6.6v3M8 11.4v.1"/>',
  bad: '<path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/>',
};
const WORDS = { ok: 'Passed', warn: 'Check', bad: 'Problem' };
const icon = (kind) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[kind]}</svg>`;

export function mountChecks(container, app) {
  const { store } = app;
  const list = el('ul', { class: 'checks', role: 'list' });
  container.replaceChildren(list);
  let shown = '';

  function render() {
    const design = store.design();
    const facts = { design, layout: store.layout() };
    if (design.valid) Object.assign(facts, { energy: energyAnalysis(design), strain: strainCheck(design), buckling: bucklingCheck(design) });
    const items = checkList(facts), sig = JSON.stringify(items);
    if (sig === shown) return;
    shown = sig;
    list.replaceChildren(...items.map((c) => {
      const b = el('button', { type: 'button', class: `check ${c.kind}${c.key === 'invalid' ? ' check-tall' : ''}`, title: c.title,
        onclick: () => store.setView({ screen: 'center', centerTab: c.tab, ...(c.sub ? { rightTab: c.sub } : {}) }) });
      b.innerHTML = icon(c.kind);
      b.append(el('span', { class: 'visually-hidden', text: `${WORDS[c.kind]}: ` }),
        el('span', { class: 'check-label', text: c.label }), ' ', el('span', { class: 'check-value', text: c.value }));
      return el('li', {}, b);
    }));
  }
  const later = debounce(render, 110);          // the analysis takes a while: not on every slider step
  render();

  return {
    update(change) {
      if (!change || change.kind !== 'params') return;
      if (store.design().valid) later(); else { later.cancel(); render(); }
    },
    resize() {}, setActive() {},
  };
}

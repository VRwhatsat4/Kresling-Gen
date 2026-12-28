// Export menu in the top bar: one button, one line per file with what it is for.
//
//   EXPORTS -> [{ format, label, note }]       format: see makeExporter in js/ui/actions.js
//   mountExportMenu(app) -> { node, sync() }   the button with its menu, for the top bar

import { el } from '../app/util.js';
import { popover } from './popover.js';

export const EXPORTS = [
  { format: 'pdf', label: 'PDF', note: 'To print, at true size' },
  { format: 'svg', label: 'SVG', note: 'To edit or cut, one layer per fold type' },
  { format: 'dxf', label: 'DXF', note: 'For cutting machines and CAD, in mm' },
  { format: 'png', label: 'PNG', note: 'Picture of the sheet, 300 dpi' },
  { format: 'stl-tube', label: 'Tube STL', note: 'The open tube as a 3-D print' },
  { format: 'stl-molds', label: 'Press mold STL', note: 'Two plates that emboss the creases' },
  { format: 'pack', label: 'Everything', note: 'All files with folding instructions, in one zip' },
];
const GROUPS = [['Pattern', ['pdf', 'svg', 'dxf', 'png']], ['3-D print', ['stl-tube', 'stl-molds']], ['', ['pack']]];
const CHEVRON = '<svg class="chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';

export function mountExportMenu(app) {
  const { store } = app;
  const button = el('button', { type: 'button', class: 'btn btn-primary' }, 'Export');
  button.insertAdjacentHTML('beforeend', CHEVRON);
  const menu = el('div', { class: 'popover exp-menu', role: 'menu', 'aria-label': 'Export' });
  const why = el('p', { class: 'exp-why', role: 'none', hidden: true });
  menu.append(why);
  const items = [];
  for (const [title, formats] of GROUPS) {
    if (title) menu.append(el('div', { class: 'pop-title', role: 'none', text: title }));
    else menu.append(el('div', { class: 'pop-divider', role: 'separator' }));
    for (const f of formats) {
      const e = EXPORTS.find((x) => x.format === f);
      const b = el('button', { type: 'button', class: 'pop-item exp-item', role: 'menuitem' },
        el('span', { class: 'exp-label', text: e.label }), el('span', { class: 'exp-note', text: e.note }));
      b.addEventListener('click', async () => {
        if (button.getAttribute('aria-busy') === 'true') return;
        pop.close({ focus: true });
        button.setAttribute('aria-busy', 'true');
        try { await app.exportAs(e.format); } finally { button.removeAttribute('aria-busy'); }
      });
      items.push(b);
      menu.append(b);
    }
  }
  const node = el('div', { class: 'pop-host pop-end' }, button, menu);
  const pop = popover(node, button, menu, { items: '.pop-item:not(:disabled)' });

  function sync() {
    const d = store.design(), ok = d.valid && Boolean(store.layout());
    for (const b of items) b.disabled = !ok;
    why.hidden = ok;
    why.textContent = ok ? '' : `Nothing to export yet. ${d.errors[0] || ''}`;
  }
  sync();
  return { node, sync };
}

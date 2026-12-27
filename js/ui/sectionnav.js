// View switcher at the bottom of phone screens: the tube with its controls, or one of the
// centre views. css/app.css shows it below 760 px, where the centre tabs are hidden.
//
//   mountSectionNav(container, app) -> { update(change), resize(), setActive() }

import { el } from '../app/util.js';

const VIEWS = [['', 'Design'], ['pattern', 'Pattern'], ['mold', 'Molds'], ['analysis', 'Analysis'], ['explorer', 'Explorer']];

export function mountSectionNav(container, app) {
  const { store } = app;
  const buttons = VIEWS.map(([tab, label]) => el('button', { type: 'button', text: label,
    onclick: () => store.setView(tab ? { screen: 'center', centerTab: tab } : { screen: 'design' }) }));
  container.replaceChildren(...buttons);

  function sync() {
    const { screen, centerTab } = store.view;
    document.getElementById('app').dataset.screen = screen === 'center' ? 'center' : 'design';
    VIEWS.forEach(([tab], i) => {
      const on = screen === 'center' ? tab === centerTab : !tab;
      if (on) buttons[i].setAttribute('aria-current', 'true'); else buttons[i].removeAttribute('aria-current');
    });
  }
  sync();
  return { update(change) { if (!change || change.kind === 'view') sync(); }, resize() {}, setActive() {} };
}

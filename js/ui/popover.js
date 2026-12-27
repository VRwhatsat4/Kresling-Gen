// A menu that opens under its button.
//
//   popover(host, button, menu, { items, onOpen }) -> { open(), close({ focus }), isOpen() }
//     host   element holding both (position: relative); a press outside it closes the menu
//     items  selector of the entries the arrow keys go through (the first is focused on opening)
//     onOpen called before the menu shows, to fill it
//
// Escape closes it and gives the focus back to the button.

export function popover(host, button, menu, { items = 'button', onOpen = null } = {}) {
  menu.hidden = true;
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  const list = () => [...menu.querySelectorAll(items)];
  function open() {
    if (onOpen) onOpen();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const first = list()[0];
    if (first) first.focus();
  }
  function close({ focus = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  }
  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !host.contains(e.target)) close(); });
  // on the page, not the menu: an entry that removes itself takes the focus with it
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) close({ focus: true }); });
  menu.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    if (!step && e.target.matches('input')) return;              // Home and End move the caret there
    const all = list();
    if (!all.length) return;
    const i = all.indexOf(document.activeElement);
    const next = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : all[(i + step + all.length) % all.length];
    next.focus();
    e.preventDefault();
  });
  // leaving with Tab closes the menu too
  host.addEventListener('focusout', (e) => { if (!menu.hidden && e.relatedTarget && !host.contains(e.relatedTarget)) close(); });
  return { open, close, isOpen: () => !menu.hidden };
}

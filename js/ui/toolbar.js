// Top bar: name, the Designs menu (examples, designs saved in this browser, design
// files and links), undo and redo, theme, help, and the Export menu.
//
//   mountToolbar(container, app, { onHelp }) -> { update(change), resize(), setActive() }
//   copyShareLink(app)  -> Promise<boolean>   copies a link that opens the current design
//   cycleTheme(app?)    -> the new preference ('auto' | 'light' | 'dark')

import { el } from '../app/util.js';
import { APP_NAME, PRESETS, normalizeParams, migrateParams, DEFAULTS } from '../core/params.js';
import { shareUrl } from '../app/share.js';
import { isHosted } from '../export/save.js';
import { mountExportMenu } from './exportmenu.js';
import { popover } from './popover.js';
import { openDesignFile } from './openfile.js';
import { themePref, setThemePref, nextThemePref } from './theme.js';

const ICONS = {
  chevron: '<svg class="chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>',
  undo: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 2.5 7 6 10.5"/><path d="M3 7h6.5a3.5 3.5 0 0 1 0 7H8"/></svg>',
  redo: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5 13.5 7 10 10.5"/><path d="M13 7H6.5a3.5 3.5 0 0 0 0 7H8"/></svg>',
  help: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M6.3 6.2a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.3"/><circle cx="8" cy="11.6" r=".4" fill="currentColor"/></svg>',
  auto: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none"/></svg>',
  light: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/></svg>',
  dark: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z"/></svg>',
  trash: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>',
};

const THEME_WORDS = {
  auto: 'Theme: follows the system',
  light: 'Theme: light',
  dark: 'Theme: dark',
};

// Clipboard API first; the hidden-textarea copy for pages where it is blocked.
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  const ta = el('textarea', { readonly: true, 'aria-hidden': 'true', style: { position: 'fixed', top: '-1000px', opacity: '0' } });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/** Copy a link that opens the current design (see js/app/share.js). */
export async function copyShareLink(app) {
  if (!app.store.design().valid) app.toast('This design has no valid fold yet; the link opens it as it is.', 'warn');
  const hosted = await isHosted();
  const url = shareUrl(app.store.params, hosted ? null : window.location);
  if (await copyText(url)) {
    const where = window.location.protocol === 'file:' || hosted ? ' It opens in the online app.' : '';
    app.toast(`Link copied: it opens this design.${where}`, 'ok');
    return true;
  }
  app.toast(`Copy this link to share the design: ${url}`, 'info', { timeout: 0 });
  return false;
}

/** Switch auto -> light -> dark and say which one is on. */
export function cycleTheme(app) {
  const pref = setThemePref(nextThemePref(themePref()));
  if (app) app.toast(`${THEME_WORDS[pref]}.`, 'info');
  return pref;
}

function iconButton(icon, label, extra = {}) {
  const b = el('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, ...extra });
  b.innerHTML = icon;
  return b;
}

/** True when params match a preset's params (defaults filled in). */
function matches(params, presetParams) {
  const pp = migrateParams(presetParams);            // presets saved under older key names
  const want = normalizeParams({ ...DEFAULTS, ...pp });
  return Object.keys(pp).every((k) => String(want[k]) === String(params[k]));
}

export function mountToolbar(container, app, { onHelp } = {}) {
  const { store } = app;

  // ── Designs menu ──
  const designsBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, 'Designs');
  designsBtn.insertAdjacentHTML('beforeend', ICONS.chevron);
  const menu = el('div', { class: 'popover', role: 'group', 'aria-label': 'Designs' });
  const designs = el('div', { class: 'pop-host' }, designsBtn, menu);
  const pop = popover(designs, designsBtn, menu, { items: '.pop-item, .pop-del, .pop-form input, .pop-form button', onOpen: renderMenu });

  const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    openDesignFile(app, file);
  });

  function item(label, onPick, { current = false, title } = {}) {
    return el('button', { type: 'button', class: 'pop-item', title, 'aria-current': current ? 'true' : undefined,
      onclick: () => { pop.close({ focus: true }); onPick(); } }, el('span', { class: 'pop-text', text: label }));
  }
  function designItem(label, params) {
    return item(label, () => {
      const changed = store.load(params);
      app.toast(changed ? `Opened "${label}". Undo goes back.` : `"${label}" is already open.`, 'ok');
    }, { current: matches(store.params, params) });
  }

  function savedRow(name, params) {
    const del = iconButton(ICONS.trash, `Delete "${name}"`, { class: 'icon-btn pop-del' });
    del.addEventListener('click', () => {
      if (del.getAttribute('data-armed') === 'true') {
        store.deleteUserPreset(name);
        app.toast(`Deleted "${name}".`, 'info');
        renderMenu();
        menu.querySelector('.pop-form input').focus();
        return;
      }
      del.setAttribute('data-armed', 'true');
      del.textContent = 'Delete?';
      setTimeout(() => { if (del.isConnected) { del.removeAttribute('data-armed'); del.innerHTML = ICONS.trash; } }, 3000);
    });
    return el('div', { class: 'pop-row' }, designItem(name, params), del);
  }

  function saveForm() {
    const name = el('input', { type: 'text', 'aria-label': 'Name for this design', placeholder: 'Name this design', maxlength: '60' });
    const form = el('form', { class: 'pop-form' }, name, el('button', { type: 'submit', class: 'btn', text: 'Save' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = name.value.trim();
      if (!text) { name.focus(); app.toast('Type a name first.', 'warn'); return; }
      if (!store.saveUserPreset(text)) { app.toast('This browser blocked saving. Save the design as a file instead.', 'warn'); return; }
      app.toast(`Saved "${text}" in this browser.`, 'ok');
      renderMenu();
      menu.querySelector('.pop-form input').focus();
    });
    return form;
  }

  function renderMenu() {
    const saved = store.userPresets();
    const names = Object.keys(saved).sort((a, b) => a.localeCompare(b));
    menu.replaceChildren(
      el('div', { class: 'pop-title', text: 'Examples' }),
      ...Object.values(PRESETS).map((pr) => designItem(pr.label, { ...DEFAULTS, ...pr.params })),
      el('div', { class: 'pop-divider', role: 'separator' }),
      el('div', { class: 'pop-title', text: 'Saved in this browser' }),
      ...names.map((name) => savedRow(name, saved[name])),
      saveForm(),
      el('div', { class: 'pop-divider', role: 'separator' }),
      item('Open a design file', () => fileInput.click(), { title: 'You can also drop the file on the page.' }),
      item('Save as a design file', () => app.exportAs('json')),
      item('Copy a link to this design', () => copyShareLink(app)),
    );
  }

  // ── history, theme, help ──
  const undo = iconButton(ICONS.undo, 'Undo (Ctrl+Z)', { onclick: () => store.undo() });
  const redo = iconButton(ICONS.redo, 'Redo (Ctrl+Shift+Z)', { onclick: () => store.redo() });
  const themeBtn = iconButton(ICONS.auto, THEME_WORDS.auto, { onclick: () => { cycleTheme(); syncTheme(); } });
  const help = iconButton(ICONS.help, 'Help, shortcuts and sources (?)', { onclick: () => onHelp && onHelp() });
  function syncTheme() {
    const pref = themePref();
    const label = `${THEME_WORDS[pref]}. Click to switch (T).`;
    themeBtn.innerHTML = ICONS[pref];
    themeBtn.setAttribute('aria-label', label);
    themeBtn.title = label;
  }
  const exporter = mountExportMenu(app);

  container.replaceChildren(
    el('h1', { text: APP_NAME }), designs, undo, redo,
    el('span', { class: 'tb-space' }), themeBtn, help, exporter.node, fileInput,
  );

  function sync() {
    undo.disabled = !store.canUndo();
    redo.disabled = !store.canRedo();
    exporter.sync();
  }
  syncTheme();
  sync();

  return {
    update(change) {
      if (!change || change.kind === 'params') sync();
      if (change && change.kind === 'theme') syncTheme();
    },
    resize() {},
    setActive() {},
  };
}

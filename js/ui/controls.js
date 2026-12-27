// Sidebar: what is wrong with the design or worth knowing (errors, warnings, notes),
// then one collapsible group of controls per GROUPS entry, generated from SCHEMA.
//
//   mountControls(container, app) -> { update(change), resize(), setActive(active) }
//
// Range controls are a slider (sets params while dragging) plus a text field
// (commits on Enter, blur or change; Arrow keys step, Shift x10, Esc reverts).
// Controls are built once and patched in place, so focus and caret survive
// store updates; a field being typed into is never overwritten.
//
// Pure helpers (tested in Node): formatParam(value, step), parseNumber(text),
// stepDecimals(step), messagesOf(design), tidyWindow(window), modeSwitchNote(before, after).

import { el, fmt, storage, clamp } from '../app/util.js';
import { STORAGE_KEY } from '../app/store.js';
import { SCHEMA, GROUPS } from '../core/params.js';
import { foldedHeightWindow, bistableAngleWindow } from '../core/design.js';
import { angleWindow, foldedHeightLimit } from '../core/kresling.js';

const DEG = 180 / Math.PI;
const GROUPS_KEY = `${STORAGE_KEY}:groups`;
const DEFAULT_OPEN = { tube: true, fold: true, sheet: false, material: false, analysis: false, fab: false };

// ── pure helpers ───────────────────────────────────────────────────────────

/** Number of decimals implied by a step, e.g. 0.05 -> 2, 1 -> 0. */
export function stepDecimals(step) {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const s = String(step);
  if (s.includes('e-')) return Number(s.split('e-')[1]);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

/** Text for a parameter value: the step's decimals, or more if the value needs them (23.47 at step 0.1). */
export function formatParam(value, step = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const d = stepDecimals(step);
  const fixed = value.toFixed(d);
  if (Math.abs(Number(fixed) - value) < 1e-9) return fixed;
  return String(Number(value.toFixed(Math.min(6, d + 3))));
}

/** Parse what a user typed: accepts a decimal comma, a unicode minus and a trailing unit. NaN if not a number. */
export function parseNumber(text) {
  if (typeof text === 'number') return text;
  let t = String(text ?? '').trim().replace(/\s+/g, '').replace(/[−–]/g, '-');
  t = t.replace(/[a-zA-Zµ°%²³/]+$/u, '');
  if (t.includes(',') && !t.includes('.')) t = t.replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
  return Number(t);
}

/** Errors, warnings and notes as one list: [{ kind: 'bad'|'warn'|'note', label, text }]. */
export function messagesOf(design) {
  if (!design) return [];
  return [
    ...(design.errors || []).map((text) => ({ kind: 'bad', label: 'Error', text })),
    ...(design.warnings || []).map((text) => ({ kind: 'warn', label: 'Warning', text })),
    ...(design.notes || []).map((text) => ({ kind: 'note', label: 'Note', text })),
  ];
}

/**
 * Limits of an open range as text shows them: rounded inwards to as few decimals
 * as leave room for a value between them. { lo, hi, mid, digits } or null.
 */
export function tidyWindow(w) {
  if (!w) return null;
  for (let digits = 1; digits <= 6; digits++) {
    const k = 10 ** digits;
    const lo = Math.ceil((w.lo + 1e-9) * k) / k, hi = Math.floor((w.hi - 1e-9) * k) / k;
    if (hi - lo > 1.5 / k) return { lo, hi, mid: Math.round(((lo + hi) / 2) * k) / k, digits };
  }
  return null;
}

/** What to tell the user when another design mode could not keep the tube; null when it did. */
export function modeSwitchNote(before, after) {
  if (!before.valid) return null;
  const close = (key) => Math.abs(before.states[key].H - after.states[key].H) < 0.05;
  if (after.valid && before.bistable === after.bistable && close('deployed') && (!before.bistable || close('folded'))) return null;
  const why = before.bistable ? 'its shape is outside the limits of this mode' : 'it had one stable state, and this mode describes tubes with two';
  return `The tube changed: ${why}. Undo brings it back.`;
}

// ── mount ──────────────────────────────────────────────────────────────────

export function mountControls(container, app) {
  const { store } = app;
  const controls = [];              // { s, type, root, ... }
  const byKey = new Map();
  const editing = new Set();        // keys whose text field holds uncommitted typing
  let msgSig = null;

  const msgs = el('ul', { class: 'msgs', role: 'list', 'aria-label': 'Design messages', hidden: true });

  // ── groups ──
  const openState = { ...DEFAULT_OPEN, ...(storage.get(GROUPS_KEY, null) || {}) };
  const groupEls = [];
  for (const [gk, glabel] of GROUPS) {
    const body = el('div', { class: 'group-body' });
    for (const s of SCHEMA.filter((x) => x.group === gk)) {
      const c = s.type === 'range' ? buildRange(s) : s.type === 'select' ? buildSelect(s) : buildCheck(s);
      controls.push(c);
      byKey.set(s.key, c);
      body.append(c.root);
    }
    const det = el('details', { class: 'group', 'data-group': gk, open: openState[gk] ? true : undefined },
      el('summary', { text: glabel }), body);
    det.addEventListener('toggle', () => {
      if (openState[gk] === det.open) return;
      openState[gk] = det.open;
      storage.set(GROUPS_KEY, openState);
    });
    groupEls.push(det);
  }

  // ── design-window hints ──
  const hintH1 = el('p', { class: 'hint', id: 'hint-H1' });
  const angleText = el('span', { id: 'hint-angle' });
  const centreBtn = el('button', { type: 'button', class: 'btn', text: 'Use the middle of the range' });
  const hintAngle = el('div', { class: 'hint' }, angleText, centreBtn);
  let winH1 = null, winH1Key = null, winAngle = null, winAngleKey = null;     // winAngle: see tidyWindow
  if (byKey.has('H1')) {
    const c = byKey.get('H1');
    c.root.append(hintH1);
    addDescribedBy(c.box, 'hint-H1');
  }
  if (byKey.has('angle')) {
    const c = byKey.get('angle');
    c.root.append(hintAngle);
    addDescribedBy(c.box, 'hint-angle');
  }
  centreBtn.addEventListener('click', () => {
    if (!winAngle) return;
    store.setParams({ angle: winAngle.mid });
  });

  container.replaceChildren(msgs, ...groupEls);
  sync(true);

  // ── builders ──
  function head(s, forId) {
    const labelId = `ctl-${s.key}-label`;
    const label = el('label', { for: forId, id: labelId, text: s.label });
    if (!s.help) return el('div', { class: 'ctl-head' }, label);
    const helpId = `ctl-${s.key}-help`;
    const btn = el('button', { type: 'button', class: 'help-btn', 'aria-label': `About ${s.label}`, 'aria-expanded': 'false', 'aria-describedby': helpId, text: 'i' });
    const tip = el('div', { class: 'tip', id: helpId, role: 'tooltip', text: s.help });
    btn.addEventListener('click', () => btn.setAttribute('aria-expanded', String(btn.getAttribute('aria-expanded') !== 'true')));
    btn.addEventListener('blur', () => btn.setAttribute('aria-expanded', 'false'));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') {
        e.preventDefault(); e.stopPropagation();
        btn.setAttribute('aria-expanded', 'false');
      }
    });
    return el('div', { class: 'ctl-head' }, label, btn, tip);
  }

  function buildRange(s) {
    const id = `ctl-${s.key}`;
    const helpId = s.help ? `${id}-help` : null;
    const unitId = s.unit ? `${id}-unit` : null;
    const slider = el('input', {
      type: 'range', id: `${id}-slider`, min: s.min, max: s.max, step: s.step,
      'aria-labelledby': `${id}-label`, 'aria-describedby': helpId || undefined,
    });
    const box = el('input', {
      type: 'text', id, inputmode: s.step >= 1 ? 'numeric' : 'decimal', autocomplete: 'off', spellcheck: 'false',
      enterkeyhint: 'done', role: 'spinbutton', 'aria-valuemin': s.min, 'aria-valuemax': s.max,
      'aria-describedby': [unitId, helpId].filter(Boolean).join(' ') || undefined,
    });
    const numBox = el('span', { class: 'num-box' }, box, s.unit ? el('span', { class: 'unit', id: unitId, text: s.unit }) : null);
    const c = { s, type: 'range', slider, box, numBox, min: s.min, max: s.max };     // min, max: see setBounds
    c.root = el('div', { class: 'ctl ctl-range', 'data-key': s.key },
      el('div', { class: 'ctl-row' }, head(s, id), numBox), slider);

    slider.addEventListener('input', () => {
      const v = Number(slider.value);
      setPct(c, v);
      store.setParams({ [s.key]: v });
    });
    box.addEventListener('input', () => editing.add(s.key));
    box.addEventListener('change', () => commit(c));
    box.addEventListener('blur', () => { if (editing.has(s.key)) commit(c); });
    box.addEventListener('focus', () => { if (!editing.has(s.key)) box.select(); });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(c); }
      else if (e.key === 'Escape' && editing.has(s.key)) {
        e.preventDefault(); e.stopPropagation();
        editing.delete(s.key);
        syncRange(c, store.params[s.key], true);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        nudge(c, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey ? 10 : 1);
      } else if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault();
        nudge(c, e.key === 'PageUp' ? 1 : -1, 10);
      }
    });
    return c;
  }

  function buildSelect(s) {
    const id = `ctl-${s.key}`;
    const sel = el('select', { id, 'aria-describedby': s.help ? `${id}-help` : undefined },
      ...s.options.map(([value, label]) => el('option', { value: String(value), text: label })));
    sel.addEventListener('change', () => {
      const before = store.design();
      store.setParams({ [s.key]: sel.value });
      const note = s.key === 'designBy' ? modeSwitchNote(before, store.design()) : null;
      if (note) app.toast(note, 'warn');
    });
    const c = { s, type: 'select', sel };
    const wide = s.options.some(([, label]) => label.length > 16);     // too long to sit beside its label
    c.root = el('div', { class: `ctl ctl-select ${wide ? 'ctl-wide' : 'ctl-inline'}`, 'data-key': s.key }, head(s, id), sel);
    return c;
  }

  function buildCheck(s) {
    const id = `ctl-${s.key}`;
    const box = el('input', { type: 'checkbox', id, 'aria-describedby': s.help ? `${id}-help` : undefined });
    box.addEventListener('change', () => store.setParams({ [s.key]: box.checked }));
    const c = { s, type: 'check', box };
    c.root = el('div', { class: 'ctl ctl-inline ctl-check', 'data-key': s.key }, box, head(s, id));
    return c;
  }

  function addDescribedBy(node, id) {
    const cur = (node.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
    if (!cur.includes(id)) node.setAttribute('aria-describedby', [...cur, id].join(' '));
  }

  // ── editing ──
  function commit(c) {
    const { s, box } = c;
    editing.delete(s.key);
    const typed = box.value.trim();
    const raw = parseNumber(typed);
    if (!Number.isFinite(raw)) {
      if (typed) app.toast(`${s.label}: “${typed}” is not a number.`, 'warn');
      syncRange(c, store.params[s.key], true);
      return;
    }
    if (raw < c.min || raw > c.max) {
      const unit = s.unit ? (s.unit === '°' ? '°' : ` ${s.unit}`) : '';
      app.toast(`${s.label} is limited to ${formatParam(c.min, s.step)}–${formatParam(c.max, s.step)}${unit}.`, 'warn');
    }
    store.setParams({ [s.key]: clamp(raw, c.min, c.max) });
    syncRange(c, store.params[s.key], true);
  }

  function nudge(c, dir, mult) {
    const { s, box } = c;
    const typed = editing.has(s.key) ? parseNumber(box.value) : NaN;
    const base = Number.isFinite(typed) ? typed : store.params[s.key];
    const d = stepDecimals(s.step);
    let v = Math.round((base + dir * s.step * mult) / s.step) * s.step;
    v = clamp(Number(v.toFixed(d)), c.min, c.max);
    editing.delete(s.key);
    store.setParams({ [s.key]: v });
    syncRange(c, store.params[s.key], true);
  }

  // ── sync from the store ──
  /** Narrow a range control to the values that work with the rest of the design. */
  function setBounds(c, min, max) {
    if (c.min === min && c.max === max) return;
    c.min = min; c.max = max;
    c.slider.min = min; c.slider.max = max;
    c.box.setAttribute('aria-valuemin', min);
    c.box.setAttribute('aria-valuemax', max);
  }

  function setPct(c, v) {
    const { min, max } = c;
    const pct = max > min ? clamp(((v - min) / (max - min)) * 100, 0, 100) : 0;
    c.slider.style.setProperty('--pct', `${pct.toFixed(2)}%`);
  }

  function syncRange(c, v, force = false) {
    const sv = String(v);
    if (c.slider.value !== sv) c.slider.value = sv;
    setPct(c, v);
    const typing = editing.has(c.s.key) && document.activeElement === c.box;
    if (force || !typing) {
      if (!typing) editing.delete(c.s.key);
      const txt = formatParam(v, c.s.step);
      if (c.box.value !== txt) c.box.value = txt;
    }
    c.box.setAttribute('aria-valuenow', sv);
    c.box.setAttribute('aria-valuetext', `${formatParam(v, c.s.step)}${c.s.unit ? ` ${c.s.unit}` : ''}`);
  }

  function syncControl(c, p) {
    const visible = !c.s.when || Boolean(c.s.when(p));
    if (c.root.hidden === visible) c.root.hidden = !visible;
    const v = p[c.s.key];
    if (c.type === 'range') syncRange(c, v);
    else if (c.type === 'select') { if (c.sel.value !== String(v)) c.sel.value = String(v); }
    else if (c.box.checked !== Boolean(v)) c.box.checked = Boolean(v);
  }

  /** Crease angles that give two stable states with the rest of the design; by angle, the slider covers just those. */
  function syncAngleWindow(p) {
    if (p.designBy === 'heights') return;
    const byAngle = p.designBy === 'angle', R = p.dia / 2;
    const key = `${p.designBy}|${p.n}|${p.dia}|${byAngle ? p.H1 : p.hFlat}`;
    if (key === winAngleKey) return;
    winAngleKey = key;
    const w = byAngle ? angleWindow(p.n, R, p.H1) : null;
    winAngle = tidyWindow(w ? { lo: w.lo * DEG, hi: w.hi * DEG } : bistableAngleWindow(p.n, R, p.hFlat));
    const c = byKey.get('angle');
    if (byAngle) setBounds(c, winAngle.lo, winAngle.hi);
    else setBounds(c, c.s.min, c.s.max);
  }

  function syncHints(p) {
    const R = p.dia / 2, d = store.design();
    const range = () => el('span', { class: 'num', text: `${fmt(winAngle.lo, winAngle.digits)}° to ${fmt(winAngle.hi, winAngle.digits)}°` });
    if (p.designBy === 'angle') {
      const top = foldedHeightLimit(p.n, R, p.angle / DEG), max = byKey.get('H1').s.max;
      const ok = top !== null && p.H1 < top;
      hintH1.className = ok ? 'hint' : 'hint bad';
      hintH1.textContent = top === null ? 'No folded height works at this crease angle.'
        : top > max ? '' : `${ok ? 'Up to' : 'Too high: keep it below'} ${fmt(top, 2)} mm at this angle.`;
      hintAngle.className = d.valid ? 'hint' : 'hint bad';
      angleText.replaceChildren(d.valid ? `Deployed floor height ${fmt(d.states.deployed.H, 2)} mm. Two stable states from ` : 'Two stable states only from ', range(), '.');
      centreBtn.hidden = d.valid;
      centreBtn.disabled = false;
    } else if (p.designBy === 'heights') {
      const key = `${p.n}|${p.dia}|${p.H0}`;
      if (key !== winH1Key) { winH1Key = key; winH1 = foldedHeightWindow(p.n, R, p.H0); }
      const lo = winH1.min < 1e-3 ? 0 : winH1.min;
      const ok = p.H1 + 2e-6 >= winH1.min && p.H1 < p.H0;
      hintH1.className = ok ? 'hint' : 'hint bad';
      hintH1.textContent = `${ok ? 'Two stable states from' : 'Two stable states only from'} ${lo === 0 ? '0' : fmt(lo, 2)} to just below ${fmt(p.H0, 2)} mm.`;
    } else {
      centreBtn.hidden = false;
      if (winAngle) {
        hintAngle.className = d.bistable ? 'hint' : 'hint bad';
        angleText.replaceChildren(d.bistable ? 'Two stable states from ' : 'Two stable states only from ', range(), '.');
        centreBtn.disabled = Math.abs(p.angle - winAngle.mid) < 1e-9;
      } else {
        hintAngle.className = 'hint bad';
        angleText.textContent = 'No crease angle gives two stable states at this strip height and diameter.';
        centreBtn.disabled = true;
      }
    }
  }

  function syncMessages() {
    const list = messagesOf(store.design());
    const sig = list.map((m) => `${m.kind}:${m.text}`).join('\n');
    if (sig === msgSig) return;
    msgSig = sig;
    msgs.replaceChildren(...list.map((m) => el('li', { class: `msg ${m.kind}` },
      m.kind === 'note' ? null : el('strong', { text: `${m.label}: ` }), m.text)));
    msgs.hidden = list.length === 0;
  }

  function sync() {
    const p = store.params;
    syncAngleWindow(p);                 // before the values: it sets the angle slider's ends
    for (const c of controls) syncControl(c, p);
    syncHints(p);
    syncMessages();
  }

  return {
    update(change) { if (change && change.kind === 'params') sync(); },
    resize() {},
    setActive() {},
  };
}

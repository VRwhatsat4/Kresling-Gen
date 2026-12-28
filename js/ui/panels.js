// Analysis view (#pane-analysis): Snap, Thickness, Vibration and Buckling (store.view.rightTab).
//
//   mountAnalysis(container, app) -> { update(change), resize(), setActive(active) }
//
// Charts that share an x axis stand together, one measure each, with one line of values
// under them that follows the pointer. In the Snap charts that line and the upright line
// show the fold of the 3-D view; clicking or dragging there folds the tube.
// Analyses are debounced and only run for the tab on screen.

import { el, fmt, fmtSI, debounce, fitCanvas, rafThrottle, clamp } from '../app/util.js';
import { cssVar } from './theme.js';
import { drawChart, autoRange } from '../render/chart.js';
import { energyAnalysis, strainCheck } from '../physics/analysis.js';
import { modalAnalysis, modalSweep } from '../physics/modal.js';
import { bucklingCheck } from '../physics/buckling.js';
import { thicknessSweep } from '../physics/sweeps.js';

const TABS = [['energy', 'Snap'], ['stiffness', 'Thickness'], ['modal', 'Vibration'], ['buckling', 'Buckling']];
const DEG = 180 / Math.PI;
const PLOT_LEFT = 56;                 // px for the numbers, so charts one above the other line up
const MODE_WORDS = {
  axial: 'up and down', torsional: 'twisting', 'axial-torsional': 'up and down with twist',
  lateral: 'sideways', rocking: 'rocking', 'lateral-rocking': 'sideways with rocking',
};
const SUPPORTS = { 'fixed-free': 'Fixed and free', pinned: 'Both pinned', 'fixed-pinned': 'Fixed and pinned', 'fixed-fixed': 'Both fixed' };

/** Floor height H shown in the 3-D view for a fold progress c (matches foldStates), and back. */
function foldRange(design) {
  const H0 = design.states.deployed.H;
  return [H0, design.states.folded.ok ? design.states.folded.H : 0.4 * H0];
}
function heightOfCompress(design, c) {
  const [H0, H1] = foldRange(design);
  return H0 + (H1 - H0) * c;
}
function compressOfHeight(design, H) {
  const [H0, H1] = foldRange(design);
  return clamp((H0 - H) / (H0 - H1), 0, 1);
}

function rows(list) {
  return el('dl', { class: 'kv' }, ...list.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]));
}

/**
 * Charts over one x axis with a line of values under them.
 *   titles: one heading per chart; make() -> null or { specs: [one per chart], xs, now, say(i) }
 *     (xs: x of each sample; now: x of the current design; say(i): the values at sample i)
 *   pick(x): called while the pointer is down on a chart
 */
function chartGroup(titles, make, pick = null) {
  const plots = titles.map((title) => ({ canvas: el('canvas', { role: 'img', 'aria-label': title }), geo: null }));
  const line = el('p', { class: 'an-values' });
  const node = el('div', { class: `an-group${pick ? ' an-pick' : ''}` },
    plots.map((p, k) => el('figure', {}, el('h3', { text: titles[k] }), p.canvas)), line);
  let data = null, hover = null, down = false;

  const nearest = (x) => data.xs.reduce((best, v, i) => (Math.abs(v - x) < Math.abs(data.xs[best] - x) ? i : best), 0);
  function draw() {
    data = make();
    plots.forEach((p, k) => {
      const { ctx, w, h } = fitCanvas(p.canvas);
      ctx.clearRect(0, 0, w, h);
      p.geo = data ? drawChart(ctx, w, h, { left: PLOT_LEFT, ...data.specs[k], hoverX: hover === null ? null : data.xs[hover] }) : null;
    });
    line.textContent = data ? data.say(hover ?? nearest(data.now)) : '';
  }
  for (const p of plots) {
    const at = (e) => p.geo.invertX(e.clientX - p.canvas.getBoundingClientRect().left);
    const move = rafThrottle((e) => {
      if (!p.geo) return;
      hover = nearest(at(e));
      if (down) pick(at(e));
      draw();
    });
    p.canvas.addEventListener('pointermove', move);
    p.canvas.addEventListener('pointerleave', () => { if (!down) { move.cancel(); hover = null; draw(); } });
    if (!pick) continue;
    const up = () => { down = false; };
    p.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !p.geo) return;
      down = true;
      p.canvas.setPointerCapture(e.pointerId);
      pick(at(e));
    });
    p.canvas.addEventListener('pointerup', up);
    p.canvas.addEventListener('pointercancel', up);
  }
  return { node, draw };
}

export function mountAnalysis(container, app) {
  const { store } = app;
  let active = true;
  let design = store.design();
  const dirty = Object.fromEntries(TABS.map(([key]) => [key, true]));

  const tabBtns = {}, panes = {};
  const tabBar = el('div', { class: 'tabs an-tabs', role: 'tablist', 'aria-label': 'Analysis' });
  for (const [key, label] of TABS) {
    const b = el('button', { type: 'button', class: 'tab', role: 'tab', id: `an-tab-${key}`, 'aria-controls': `an-pane-${key}`, text: label,
      onclick: () => store.setView({ rightTab: key }) });
    b.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const i = TABS.findIndex((t) => t[0] === key), next = TABS[(i + step + TABS.length) % TABS.length][0];
      store.setView({ rightTab: next });
      tabBtns[next].focus();
    });
    tabBtns[key] = b;
    tabBar.append(b);
    panes[key] = el('section', { class: 'an-pane', role: 'tabpanel', id: `an-pane-${key}`, 'aria-labelledby': `an-tab-${key}` });
  }
  container.replaceChildren(el('div', { class: 'an' }, tabBar, el('div', { class: 'an-body scroll' }, ...Object.values(panes))));

  // ── Snap ──
  const snapCharts = chartGroup(['Energy of one floor (mJ)', 'Push on the tube (N)'], () => {
    const en = design.valid ? energyAnalysis(design) : null;
    if (!en || !en.ok) return null;
    // Stretching a floor past its deployed height costs orders of magnitude more than the
    // snap, so the axes fit [0, deployed well] and that wall runs off the top.
    const open = en.deployed ? en.deployed.H : design.states.deployed.H;
    const last = (limit) => { let k = en.H.length - 1; while (k > 1 && en.H[k] > limit) k--; return k; };
    const kEnd = last(Math.min(en.Hmax, open * 1.08)), kFit = last(open * 1.005);
    const push = en.F.map((f) => -f), range = (y, opts) => autoRange([{ y: y.slice(0, kFit + 1) }], { pad: 0.15, ...opts });
    const [y0, y1] = range(en.E, { includeZero: true }), [p0, p1] = range(push, { includeZero: true });
    const xs = en.H.slice(0, kEnd + 1), now = heightOfCompress(design, store.view.compress);
    const x = { min: 0, max: en.H[kEnd] }, vlines = [{ x: now, label: 'fold on screen' }];
    const at = (p, label, place) => (p ? [{ x: p.H, y: p.E ?? p.P, label, place, color: cssVar('--chart-1') }] : []);
    return {
      xs, now,
      specs: [
        { x, y: { min: y0, max: y1 }, vlines,
          series: [{ x: xs, y: en.E, color: cssVar('--chart-1'), fill: true }],
          markers: [...at(en.deployed, 'Deployed', 'below'), ...at(en.folded, 'Folded', 'below'), ...at(en.barrier, 'Barrier')] },
        { x: { ...x, label: 'Floor height (mm)' }, y: { min: p0, max: p1 }, vlines: [{ x: now }],
          series: [{ x: xs, y: push, color: cssVar('--chart-1') }], markers: at(en.snapForce, 'Snap') },
      ],
      say: (i) => `At ${fmt(en.H[i], 1)} mm: energy ${fmt(en.E[i], 2)} mJ (panels ${fmt(en.membrane[i], 2)}, creases ${fmt(en.hinge[i], 2)}), `
        + `push ${fmt(-en.F[i], 2)} N, twist ${fmt(en.phi[i] * DEG, 1)}°, strain ${fmt(100 * en.strain[i], 2)}%`,
    };
  }, (H) => store.setView({ compress: Math.round(compressOfHeight(design, H) * 1000) / 1000, animating: false }));
  const snapText = el('div', {});
  panes.energy.append(snapText, snapCharts.node);

  function renderSnap() {
    const en = energyAnalysis(design), sc = strainCheck(design);
    if (!en.ok) { snapText.replaceChildren(el('p', { text: en.reason })); return; }
    snapText.replaceChildren(rows([
      ...(en.bistable ? [
        ['Push to fold', fmt(en.snapForce.P, 2, 'N')],
        ...(en.releaseForce ? [['Pull to open', fmt(en.releaseForce.P, 2, 'N')]] : []),
        ['Energy to fold one floor', fmt(en.barrierFromDeployed, 2, 'mJ')],
        ['Energy to open one floor', fmt(en.barrierFromFolded, 2, 'mJ')],
        ['Stable floor heights', `${fmt(en.deployed.H, 1)} and ${fmt(en.folded.H, 1)} mm`],
      ] : [['Stable floor height', en.deployed ? fmt(en.deployed.H, 1, 'mm') : 'none']]),
      ...(sc.ok ? [['Largest panel strain', `${fmt(100 * sc.peak, 2)}% of ${fmt(100 * sc.limit, 1)}% allowed`]] : []),
      ['Crease stiffness', fmtSI(design.material.kappa, 'N/rad')],
    ]), el('p', { class: 'muted', text: `Floors snap one at a time: the push stays the same for all ${en.floors}, the energies add up.${
      en.model.panel === 'thin' ? '' : ' Stiff panels only stretch, which overstates the forces of paper and film many times over.'}` }));
  }

  // ── Thickness ──
  let sweep = null;
  const sweepCharts = chartGroup(['Push to fold (N)', 'Energy to fold one floor (mJ)', 'Crease stiffness (N/rad)', 'Tube stiffness, pressed lengthwise (N/mm)'], () => {
    if (!sweep || !sweep.ok) return null;
    const t = sweep.t, x = { min: t[0], max: t[t.length - 1], log: true };
    const bands = t.flatMap((v, i) => (sweep.bistable[i] ? [{ color: cssVar('--accent-soft'),
      x0: i > 0 ? Math.sqrt(t[i - 1] * v) : v, x1: i < t.length - 1 ? Math.sqrt(v * t[i + 1]) : v }] : []));
    const spec = (y, label, k) => {
      const [min, max] = autoRange([{ y }], { log: true });
      return { x: k > 1 ? { ...x, label: 'Sheet thickness (µm)' } : x, y: { min, max, log: true }, bands,
        series: [{ x: t, y, color: cssVar('--chart-1') }], vlines: [{ x: sweep.current, label }] };
    };
    const known = (v, digits, unit) => (v > 0 ? fmt(v, digits, unit) : 'none');
    return {
      xs: t, now: sweep.current,
      specs: [spec(sweep.snap, 'now', 0), spec(sweep.barrier, 'now', 1), spec(sweep.kappa, 'now', 2), spec(sweep.kAxial, 'now', 3)],
      say: (i) => `At ${fmt(t[i], 0)} µm: push ${known(sweep.snap[i], 2, 'N')}, energy ${known(sweep.barrier[i], 2, 'mJ')}, `
        + `creases ${fmtSI(sweep.kappa[i], 'N/rad')}, tube ${known(sweep.kAxial[i], 2, 'N/mm')}`,
    };
  });
  const sweepText = el('p', { class: 'muted' });
  panes.stiffness.append(sweepText, sweepCharts.node);
  sweepCharts.node.classList.add('an-grid');

  function renderSweep() {
    sweep = thicknessSweep(design);
    sweepText.textContent = sweep.ok ? 'Shaded: thicknesses at which this tube snaps between two states.' : sweep.reason;
  }

  // ── Vibration ──
  let msweep = null;
  const LINES = {
    'deployed-axial': ['Deployed, up and down', '--chart-1', []], 'deployed-offaxis': ['Deployed, sideways', '--chart-1', [6, 4]],
    'folded-axial': ['Folded, up and down', '--chart-2', []], 'folded-offaxis': ['Folded, sideways', '--chart-2', [6, 4]],
  };
  const modeCharts = chartGroup(['Lowest frequencies (Hz)'], () => {
    if (!msweep || !msweep.ok) return null;
    const series = msweep.series.filter((s) => LINES[s.key]).map((s) => ({ x: msweep.x, y: s.y, label: LINES[s.key][0], color: cssVar(LINES[s.key][1]), dash: LINES[s.key][2] }));
    const [min, max] = autoRange(series, { log: true });
    return {
      xs: msweep.x, now: msweep.current,
      specs: [{ x: { label: msweep.xLabel, min: msweep.x[0], max: msweep.x[msweep.x.length - 1] }, y: { min, max, log: true }, series, vlines: [{ x: msweep.current, label: 'now' }] }],
      say: (i) => `At ${fmt(msweep.x[i], 1)}°: ${series.map((s) => `${s.label.toLowerCase()} ${s.y[i] > 0 ? fmt(s.y[i], s.y[i] < 100 ? 1 : 0, 'Hz') : 'none'}`).join('; ')}`,
    };
  });
  const modeText = el('div', {});
  panes.modal.append(modeText, modeCharts.node);

  function renderModes() {
    const mo = modalAnalysis(design);
    msweep = modalSweep(design);
    if (!mo.ok) { modeText.replaceChildren(el('p', { text: mo.reason })); return; }
    const cell = (m) => (m ? [fmt(m.f, m.f < 100 ? 1 : 0, 'Hz'), ' ', el('span', { class: 'muted', text: MODE_WORDS[m.kind] || m.kind })] : ['none']);
    modeText.replaceChildren(
      el('table', { class: 'an-table' },
        el('caption', { class: 'visually-hidden', text: 'Natural frequencies of one floor' }),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: 'Mode' }), mo.states.map((s) => el('th', { scope: 'col', text: s.key === 'deployed' ? 'Deployed' : 'Folded' })))),
        el('tbody', {}, Array.from({ length: 6 }, (_, i) => el('tr', {}, el('th', { scope: 'row', text: i + 1 }), mo.states.map((s) => el('td', {}, cell(s.modes[i]))))))),
      el('p', { class: 'muted', text: `One floor on a fixed base, carrying the top mass of ${fmt(design.params.payload, 1)} g and half its own sheet. ${(mo.notes || []).join(' ')}` }));
  }

  // ── Buckling ──
  function renderBuckling() {
    const bk = bucklingCheck(design), box = panes.buckling;
    if (!bk.ok) { box.replaceChildren(el('p', { text: bk.reason })); return; }
    const list = [
      ['Load that bends the tube', fmtSI(bk.Pcr, 'N')],
      ['Push to fold', bk.snapP ? fmtSI(bk.snapP, 'N') : 'none, it does not snap'],
      ...(bk.safety === null ? [] : [['Safety factor', `${fmt(bk.safety, bk.safety < 10 ? 1 : 0)}, needs ${bk.required}`]]),
      ['End supports', `${SUPPORTS[bk.endCond]} (K = ${bk.K})`],
      ['Column length', fmt(bk.length, 1, 'mm')],
      ['Bending stiffness EI', fmtSI(bk.EI / 1e6, 'N·m²')],
      ['Shear stiffness GA', Number.isFinite(bk.GA) ? fmtSI(bk.GA, 'N') : 'rigid'],
      ['Load without shear (Euler)', fmtSI(bk.Pe, 'N')],
    ];
    const said = bk.safety === null ? 'This tube has one stable state, so there is no snap to compare with.'
      : bk.pass ? 'The tube folds before it can bow sideways.' : 'The tube bows sideways before it folds: make it shorter or wider, or hold both ends.';
    box.replaceChildren(el('p', { text: said }), rows(list), ...bk.notes.map((n) => el('p', { class: 'muted', text: n })));
  }

  // ── what is on screen ──
  const RENDER = { energy: renderSnap, stiffness: renderSweep, modal: renderModes, buckling: renderBuckling };
  const DRAW = { energy: snapCharts.draw, stiffness: sweepCharts.draw, modal: modeCharts.draw, buckling: () => {} };
  const broken = el('p', { class: 'an-broken', role: 'status' });
  container.querySelector('.an-body').prepend(broken);
  const current = () => (store.view.rightTab in RENDER ? store.view.rightTab : 'energy');

  function refresh() {
    if (!active) return;
    const cur = current();
    for (const [key] of TABS) {
      tabBtns[key].setAttribute('aria-selected', String(key === cur));
      tabBtns[key].tabIndex = key === cur ? 0 : -1;
      panes[key].hidden = key !== cur || !design.valid;
    }
    broken.hidden = design.valid;
    broken.textContent = design.valid ? '' : design.errors[0];
    if (!design.valid) return;
    if (dirty[cur]) { dirty[cur] = false; RENDER[cur](); }
    DRAW[cur]();
  }
  const refreshSoon = debounce(refresh, 90), refreshSlow = debounce(refresh, 260);
  refresh();

  return {
    update(change) {
      if (!change) return;
      if (change.kind === 'params') {
        design = store.design();
        for (const [key] of TABS) dirty[key] = true;
        (['stiffness', 'modal'].includes(current()) ? refreshSlow : refreshSoon)();
      } else if (change.kind === 'theme' || (change.keys || []).includes('rightTab')) refresh();
      else if (change.keys.includes('compress') && current() === 'energy') refresh();
    },
    resize() { refresh(); },
    setActive(on) { active = on; if (on) { design = store.design(); refresh(); } },
  };
}

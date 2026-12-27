// 3-D view of the folded tube (mounted into #pane-3d): the tube, one slider that folds it,
// a play button and a small menu for the rest.
//
//   mountView3d(container, app) -> { update(change), resize(), setActive(active) }
//   tubeViewMesh(design, compress, mode, phiOfH) -> flat-array mesh of one pose:
//     { n, N, nV, nF, nE, pos (Float64Array xyz), faces (Uint32Array, CCW from outside),
//       normals (unit, outward), edges (Uint32Array pairs), edgeKind (0 mountain,
//       1 valley, 2 cut edge: the open ends, or the rims of the end rings, 3 round corner
//       of an end ring, 4 upright between two flats of its round wall),
//       faceEdges, edgeFaces, edgeNeed (faces per edge), faceRing (0 body, 1 bottom
//       ring, 2 top ring),
//       height (mm, folding part: ring N above ring 0), endRings { bottom, top } (mm), zMin, zMax,
//       endRotation (rad, top ring vs bottom ring, sense of design.twist), Hs, phis }
//   The end rings of the printed sheet (params.ringBottom, ringTop) are round, on the circle
//   through the polygon corners (see buildTube); the ground sits under the bottom ring.
//
// Rendering (canvas 2-D): faces are painter-sorted far to near (end rings by their
// end planes, see paintOrder; their many small flats overlap by a hairline so no seams
// show, and only the uprights on their silhouette are drawn) and flat-shaded
// with Lambert ambient + key light (the light is fixed to the camera, so
// orbiting reads like a turntable). The tube is the printed sheet: white paper with
// the print colours in both themes, darker where it is seen from inside. Each crease
// is stroked right after the nearer of its faces is filled, so paper in front hides
// it; its alpha fades with depth. Meshes are rebuilt only when the design, compress,
// fold mode or twist path change; projections only when the camera, viewport or mesh
// change.
//
// In-between poses use the relaxed twist phiAtHeightFn(design) from
// js/physics/analysis.js, computed 120 ms after the design settles; until then,
// or when it is unavailable, the twist is interpolated linearly (foldStates).

import { el, fmt, clamp, debounce, fitCanvas } from '../app/util.js';
import { PRINT } from '../ui/theme.js';
import { popover } from '../ui/popover.js';
import { buildTube, foldStates, ringHeights, ringStarts } from '../core/tube.js';
import * as analysis from '../physics/analysis.js';
import { OrbitCamera, bindOrbitControls, keyLight, parseColor, rgbCss, DEG } from './camera.js';

const HALF_CYCLE_MS = 3000;          // fold animation: 0 -> 1 in 3 s, back in 3 s
const SPIN_RATE = 18 * DEG;          // auto-rotate, rad/s
const SPIN_STEP = 30 * DEG;          // reduced motion: auto-rotate in steps ...
const SPIN_STEP_MS = 2500;           // ... one every 2.5 s
const PHI_DELAY_MS = 120;
const SHADES = 64;                   // quantised Lambert levels (cached fill strings)
const ALPHA_LEVELS = 12;             // quantised crease alpha levels
const AMBIENT = 0.58;
const INSIDE = 0.64;                 // inside paper, relative to outside
const VALLEY_DASH = [5, 3.5];        // px
const NO_DASH = [];
const LINE_WIDTH = [1.25, 1.25, 1.6, 1.1, 1.1];   // px, by edgeKind
const EDGE_KIND = { mountain: 0, valley: 1, cut: 2, lip: 3, facet: 4 };
const HIDDEN = 0xffff;               // edgeStyle of a line that is not drawn

const svg = (body) => `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">${body}</svg>`;
const ICON_PLAY = svg('<path d="M5 3v10l8-5z" fill="currentColor"/>');
const ICON_PAUSE = svg('<path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor"/>');
const ICON_MORE = svg('<g fill="currentColor"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></g>');

/** Flat-array mesh of the tube at fold progress `compress` (0 deployed .. 1 folded). */
export function tubeViewMesh(design, compress = 0, mode = 'uniform', phiOfH = null) {
  const plain = foldStates(design, compress, mode, null);
  const Hs = plain.Hs;
  let phis = plain.phis;
  if (typeof phiOfH === 'function') {
    try {
      const relaxed = foldStates(design, compress, mode, phiOfH);
      phis = relaxed.phis.map((x, k) => (Number.isFinite(x) ? x : plain.phis[k]));
    } catch { /* keep the linear twist */ }
  }
  const tube = buildTube(design, Hs, phis, { endRings: endRingsOf(design) });
  const { n, N } = tube;
  const starts = ringStarts(tube);
  const pos = Float64Array.from(tube.rings.flat(2));
  const nV = pos.length / 3;
  const vid = (v) => starts[v[0]] + v[1];

  const nF = tube.faces.length;
  const faces = new Uint32Array(3 * nF);
  const normals = new Float64Array(3 * nF);
  for (let f = 0; f < nF; f++) {
    const [A, B, C] = tube.faces[f].v.map(vid);
    faces[3 * f] = A; faces[3 * f + 1] = B; faces[3 * f + 2] = C;
    const a = 3 * A, b = 3 * B, c = 3 * C;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l > 1e-12) { normals[3 * f] = nx / l; normals[3 * f + 1] = ny / l; normals[3 * f + 2] = nz / l; }
  }
  // which end ring a face belongs to (0 body, 1 bottom, 2 top)
  const faceRing = new Uint8Array(nF);
  for (let f = 0; f < nF; f++) {
    const { floor } = tube.faces[f];
    faceRing[f] = floor === -1 ? 1 : floor === N ? 2 : 0;
  }

  const nE = tube.edges.length;
  const edges = new Uint32Array(2 * nE);
  const edgeKind = new Uint8Array(nE);
  const byPair = new Map();
  for (let e = 0; e < nE; e++) {
    const E = tube.edges[e];
    const a = vid(E.a), b = vid(E.b);
    edges[2 * e] = a; edges[2 * e + 1] = b;
    edgeKind[e] = EDGE_KIND[E.kind];
    byPair.set(a < b ? a * nV + b : b * nV + a, e);
  }
  const faceEdges = new Int32Array(3 * nF).fill(-1);
  const edgeFaces = new Int32Array(2 * nE).fill(-1);
  const edgeNeed = new Uint8Array(nE);
  for (let f = 0; f < nF; f++) {
    for (let j = 0; j < 3; j++) {
      const a = faces[3 * f + j], b = faces[3 * f + (j + 1) % 3];
      const e = byPair.get(a < b ? a * nV + b : b * nV + a);
      if (e === undefined) continue;
      faceEdges[3 * f + j] = e;
      if (edgeNeed[e] < 2) edgeFaces[2 * e + edgeNeed[e]] = f;
      edgeNeed[e]++;
    }
  }

  const alt = design.stacking !== 'helical';
  let endRotation = 0;
  for (let k = 0; k < N; k++) endRotation += (alt && k % 2 === 1 ? -1 : 1) * phis[k];
  return {
    n, N, nV, nF, nE, pos, faces, normals, edges, edgeKind, faceEdges, edgeFaces, edgeNeed, faceRing,
    height: tube.height, endRings: tube.endRings, zMin: tube.zMin, zMax: tube.zMax, endRotation, Hs, phis,
  };
}

/**
 * Painter order: far to near by centroid depth, except that the end planes
 * z = 0 and z = height separate the end rings from the body. A ring on the far
 * side of its plane (seen from the eye) is drawn before the body, one on the
 * near side after it; inside a ring (a convex open drum: round wall and lip) the
 * faces seen from inside go first.
 *   depth: per-face sum of projected depths (larger = farther); front: 1 when the
 *   outside of the face is toward the eye; eyeZ: eye height. Returns face indices.
 */
export function paintOrder(mesh, depth, front, eyeZ) {
  const nF = mesh.nF;
  const pass = new Uint8Array(nF);
  for (let f = 0; f < nF; f++) {
    const ring = mesh.faceRing ? mesh.faceRing[f] : 0;
    if (!ring) { pass[f] = 2; continue; }
    const far = ring === 1 ? eyeZ > 0 : eyeZ < mesh.height;
    pass[f] = (far ? 0 : 3) + (front[f] ? 1 : 0);
  }
  return Array.from({ length: nF }, (_, i) => i).sort((p, q) => pass[p] - pass[q] || depth[q] - depth[p]);
}

/** Heights { bottom, top } (mm) of the end rings on the printed sheet, drawn on the tube too; 0 = none. */
function endRingsOf(design) {
  const p = design && design.params ? design.params : {};
  return ringHeights({ bottom: p.ringBottom, top: p.ringTop });
}

/** Relaxed-twist function for in-between poses, or null (missing, invalid or failing). */
function relaxedTwist(design) {
  const make = analysis.phiAtHeightFn;
  if (typeof make !== 'function' || !design.valid) return null;
  try {
    const fn = make(design);
    if (typeof fn !== 'function') return null;
    const H0 = design.states.deployed.H;
    const fol = design.states.folded;
    const H1 = fol && fol.ok ? fol.H : 0.4 * H0;
    for (const H of [H0, (H0 + H1) / 2, H1]) if (!Number.isFinite(fn(H))) return null;
    return fn;
  } catch {
    return null;
  }
}

function reducedMotion() {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Fill of a face by its shade, outside and inside, and of a crease by its kind and depth. */
function paperColors() {
  const paper = parseColor(PRINT.paper), outside = [], inside = [], edgeCss = [];
  for (let i = 0; i < SHADES; i++) {
    const k = AMBIENT + (1 - AMBIENT) * (i / (SHADES - 1));
    outside.push(rgbCss(paper, k));
    inside.push(rgbCss(paper, INSIDE * k));
  }
  for (const css of [PRINT.mountain, PRINT.valley, PRINT.cut, PRINT.cut]) {
    for (let l = 1; l <= ALPHA_LEVELS; l++) edgeCss.push(rgbCss(parseColor(css), 1, l / ALPHA_LEVELS));
  }
  return { outside, inside, edgeCss };
}

export function mountView3d(container, app) {
  const store = app.store;

  // ── DOM ──
  const canvas = el('canvas', {
    class: 'v3d-canvas', tabindex: 0, role: 'img',
    'aria-label': 'Folded tube in 3-D. Drag or use the arrow keys to turn it, scroll or press + and - to zoom, double-click or press 0 to reset.',
  });
  const floors = el('input', { type: 'checkbox', onchange: () => store.setView({ foldMode: floors.checked ? 'sequential' : 'uniform' }) });
  const turn = el('input', { type: 'checkbox', onchange: () => store.setView({ autoRotate: turn.checked }) });
  const reset = el('button', { type: 'button', class: 'pop-item', text: 'Reset view', onclick: () => { cam.reset(); more.close({ focus: true }); schedule(); } });
  const moreBtn = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'View options', title: 'View options', html: ICON_MORE });
  const moreMenu = el('div', { class: 'popover', role: 'group', 'aria-label': 'View options' },
    el('label', { class: 'pop-check' }, floors, 'Fold one floor at a time'),
    el('label', { class: 'pop-check' }, turn, 'Turn slowly'),
    reset);
  const moreHost = el('div', { class: 'pop-host pop-end v3d-more' }, moreBtn, moreMenu);
  const more = popover(moreHost, moreBtn, moreMenu, { items: 'input, button' });
  const emptyText = el('p', {});
  const empty = el('div', { class: 'empty-state v3d-empty', role: 'status', hidden: true }, el('strong', {}, 'No tube to show'), emptyText);

  const slider = el('input', { type: 'range', min: 0, max: 100, step: 1, value: 0, 'aria-label': 'Fold the tube' });
  const playBtn = el('button', { type: 'button', class: 'icon-btn v3d-play' });
  const openEnd = el('span', {}), foldedEnd = el('span', {});
  const fold = el('div', { class: 'v3d-fold' }, playBtn,
    el('div', { class: 'v3d-slider' }, slider, el('div', { class: 'v3d-ends' }, openEnd, foldedEnd)));
  container.append(el('div', { class: 'v3d on-mat' }, el('div', { class: 'v3d-stage' }, canvas, moreHost, empty), fold));

  // ── state ──
  const cam = new OrbitCamera({ yaw: -58 * DEG, pitch: 16 * DEG, fov: 28 * DEG, minPitch: -45 * DEG, maxPitch: 88 * DEG });
  let active = true;
  let raf = 0;
  let design = null;        // design the DOM and mesh belong to
  let mesh = null;
  let proj = null;
  let lastAnimShown = null;
  const colors = paperColors();
  const phi = { design: null, fn: null, asked: null };
  const anim = { on: false, t0: null, u0: 0 };
  const spin = { on: false, last: null, timer: 0 };

  const controls = bindOrbitControls(canvas, cam, { onChange: schedule });

  function schedule() {
    if (!raf && active) raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (!active) return;
    let more = false;
    if (anim.on) { stepAnimation(now); more = anim.on; }
    if (spin.on) {
      if (spin.last !== null && !controls.dragging()) cam.orbit(-SPIN_RATE * Math.min(0.1, (now - spin.last) / 1000), 0);
      spin.last = now;
      more = true;
    }
    render();
    if (more) schedule();
  }

  // ── fold animation (view.animating) and auto-rotate (view.autoRotate) ──
  function stepAnimation(now) {
    if (anim.t0 === null) {
      const c = currentCompress();
      anim.u0 = c >= 0.999 ? 1 : Math.acos(1 - 2 * c) / Math.PI;   // start where the slider is
      anim.t0 = now;
    }
    const u = (anim.u0 + (now - anim.t0) / HALF_CYCLE_MS) % 2;
    const c = (1 - Math.cos(Math.PI * (u <= 1 ? u : 2 - u))) / 2;
    store.setView({ compress: Math.round(c * 1e4) / 1e4 });
  }

  function syncAnimation() {
    const v = store.view;
    if (v.animating && (!active || !store.design().valid)) {
      anim.on = false;
      store.setView({ animating: false });
    } else if (v.animating && reducedMotion()) {
      anim.on = false;
      store.setView({ animating: false, compress: currentCompress() < 0.5 ? 1 : 0 });
    } else if (v.animating) {
      if (!anim.on) { anim.on = true; anim.t0 = null; schedule(); }
    } else {
      anim.on = false;
    }
  }

  function syncSpin() {
    const want = !!store.view.autoRotate && active && store.design().valid;
    const reduced = reducedMotion();
    if (!want || !reduced) { clearTimeout(spin.timer); spin.timer = 0; }
    if (!want || reduced) spin.on = false;
    if (!want) return;
    if (reduced) {
      if (!spin.timer) spin.timer = setTimeout(stepSpinReduced, SPIN_STEP_MS);
    } else if (!spin.on) {
      spin.on = true; spin.last = null; schedule();
    }
  }

  function stepSpinReduced() {
    spin.timer = 0;
    if (!store.view.autoRotate || !active) return;
    if (!controls.dragging()) { cam.orbit(-SPIN_STEP, 0); schedule(); }
    spin.timer = setTimeout(stepSpinReduced, SPIN_STEP_MS);
  }

  const currentCompress = () => clamp(Number(store.view.compress) || 0, 0, 1);

  // ── controls ──
  slider.addEventListener('input', () => store.setView({ compress: Number(slider.value) / 100, animating: false }));
  playBtn.addEventListener('click', () => {
    const v = store.view;
    if (!store.design().valid) return;
    if (v.animating) store.setView({ animating: false });
    else if (reducedMotion()) store.setView({ compress: currentCompress() < 0.5 ? 1 : 0 });
    else store.setView({ animating: true });
  });

  function syncControls() {
    const v = store.view, d = store.design();
    const pct = Math.round(currentCompress() * 100);
    if (slider.value !== String(pct)) slider.value = String(pct);
    slider.style.setProperty('--pct', `${pct}%`);            // filled track (css/app.css)
    slider.setAttribute('aria-valuetext', `${pct}% folded`);
    floors.checked = v.foldMode === 'sequential';
    turn.checked = !!v.autoRotate;
    const on = !!v.animating;
    if (on !== lastAnimShown) {
      lastAnimShown = on;
      playBtn.innerHTML = on ? ICON_PAUSE : ICON_PLAY;
      playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play the folding');
      playBtn.title = on ? 'Pause' : 'Play the folding';
    }
    fold.hidden = moreHost.hidden = !d.valid;
  }

  // ── design-dependent DOM ──
  function syncDesign() {
    const d = store.design();
    if (d === design) return;
    design = d;
    mesh = null;
    proj = null;
    empty.hidden = d.valid;
    if (!d.valid) {
      emptyText.textContent = d.errors[0] || 'This design has no tube shape.';
      if (store.view.animating) store.setView({ animating: false });
      return;
    }
    const L = d.lengths, e = endRingsOf(d);
    // frame the whole tube with its rings: z from -bottom to deployed + top
    cam.fit([0, 0, (L.deployed + e.top - e.bottom) / 2], Math.hypot(d.R, (L.deployed + e.bottom + e.top) / 2), d.R);
    openEnd.textContent = `Deployed ${fmt(L.deployed, 1, 'mm')}`;
    foldedEnd.textContent = L.folded === null ? 'Pressed together' : `Folded ${fmt(L.folded, 1, 'mm')}`;
  }

  // ── relaxed twist path (debounced; heavy the first time for a design) ──
  const computePhi = debounce(() => {
    const d = store.design();
    if (d !== design || !active) { phi.asked = null; return; }   // asked again at the next render
    phi.fn = relaxedTwist(d);
    phi.design = d;
    schedule();
  }, PHI_DELAY_MS);

  function ensureMesh() {
    const c = currentCompress();
    const mode = store.view.foldMode === 'sequential' ? 'sequential' : 'uniform';
    if (phi.design !== design && phi.asked !== design) { phi.asked = design; computePhi(); }
    const fn = phi.design === design ? phi.fn : null;
    if (mesh && mesh.c === c && mesh.mode === mode && mesh.fn === fn) return;
    mesh = tubeViewMesh(design, c, mode, fn);
    mesh.c = c; mesh.mode = mode; mesh.fn = fn;
    proj = null;
  }

  // ── projection cache (per camera version, viewport and mesh) ──
  function ensureProjection() {
    if (proj && proj.mesh === mesh && proj.cam === cam.version) return;
    const m = mesh, C = colors;
    const F = cam.frame();
    const P = proj && proj.P.length === m.pos.length ? proj.P : new Float64Array(m.pos.length);
    cam.projectAll(m.pos, P);
    let dmin = Infinity, dmax = -Infinity;
    for (let i = 2; i < P.length; i += 3) { if (P[i] < dmin) dmin = P[i]; if (P[i] > dmax) dmax = P[i]; }
    const span = Math.max(1e-9, dmax - dmin);
    const L = keyLight(F);
    const E = F.eye;

    const depth = new Float64Array(m.nF);
    const front = new Uint8Array(m.nF);
    const fill = new Array(m.nF);
    for (let f = 0; f < m.nF; f++) {
      const a = 3 * m.faces[3 * f], b = 3 * m.faces[3 * f + 1], c = 3 * m.faces[3 * f + 2];
      depth[f] = P[a + 2] + P[b + 2] + P[c + 2];
      const nx = m.normals[3 * f], ny = m.normals[3 * f + 1], nz = m.normals[3 * f + 2];
      const out = nx * (E[0] - m.pos[a]) + ny * (E[1] - m.pos[a + 1]) + nz * (E[2] - m.pos[a + 2]) >= 0;
      const lam = Math.max(0, (out ? 1 : -1) * (nx * L[0] + ny * L[1] + nz * L[2]));
      const level = Math.round(lam * (SHADES - 1));
      front[f] = out ? 1 : 0;
      fill[f] = out ? C.outside[level] : C.inside[level];
    }
    const order = paintOrder(m, depth, front, E[2]);

    const edgeStyle = new Uint16Array(m.nE);
    for (let e = 0; e < m.nE; e++) {
      const a = 3 * m.edges[2 * e], b = 3 * m.edges[2 * e + 1];
      const t = clamp(((P[a + 2] + P[b + 2]) / 2 - dmin) / span, 0, 1);
      let al = 1 - 0.55 * t;
      const f0 = m.edgeFaces[2 * e], f1 = m.edgeFaces[2 * e + 1];
      if (!((f0 >= 0 && front[f0]) || (f1 >= 0 && front[f1]))) al *= 0.6;   // seen only from inside
      const level = clamp(Math.round(al * ALPHA_LEVELS) - 1, 0, ALPHA_LEVELS - 1);
      // the round wall has no creases: its uprights show only where it turns away from the eye
      if (m.edgeKind[e] === EDGE_KIND.facet && front[f0] === front[f1]) edgeStyle[e] = HIDDEN;
      else edgeStyle[e] = Math.min(m.edgeKind[e], EDGE_KIND.lip) * ALPHA_LEVELS + level;
    }

    proj = {
      mesh: m, cam: cam.version, P, order, front, fill, edgeStyle,
      cnt: proj && proj.cnt && proj.cnt.length === m.nE ? proj.cnt : new Uint8Array(m.nE),
    };
  }

  function render() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;          // hidden or collapsed
    const { ctx, w, h } = fitCanvas(canvas);
    cam.setViewport(w, h);
    syncDesign();
    ctx.clearRect(0, 0, w, h);
    if (!design.valid) return;
    ensureMesh();
    ensureProjection();
    draw(ctx);
  }

  function draw(ctx) {
    const m = mesh, C = colors, { P, order, front, fill, edgeStyle, cnt } = proj;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    cnt.fill(0);
    let kind = -1, style = -1;
    const stroke = (e) => {
      const s = edgeStyle[e], k = m.edgeKind[e];
      if (s === HIDDEN) return;
      if (k !== kind) {
        kind = k;
        ctx.lineWidth = LINE_WIDTH[k];
        ctx.setLineDash(k === 1 ? VALLEY_DASH : NO_DASH);
      }
      if (s !== style) { style = s; ctx.strokeStyle = C.edgeCss[s]; }
      const a = 3 * m.edges[2 * e], b = 3 * m.edges[2 * e + 1];
      // the many short pieces of a round ring get flat ends: round ones overlap and look dotted
      ctx.lineCap = k >= EDGE_KIND.cut && m.faceRing[m.edgeFaces[2 * e]] ? 'butt' : 'round';
      ctx.beginPath();
      ctx.moveTo(P[a], P[a + 1]);
      ctx.lineTo(P[b], P[b + 1]);
      ctx.stroke();
    };
    // Faces far to near, each crease as soon as all its faces are drawn. The faces of an end
    // ring that are seen from the same side never hide one another, so its lines wait until
    // that group is done; otherwise the hairline overlap of the next flat would nick them.
    const waiting = [];
    const flush = () => { for (const e of waiting) stroke(e); waiting.length = 0; };
    let group = 0;
    for (const f of order) {
      const ring = m.faceRing[f], g = ring ? 2 * ring + front[f] : 0;
      if (g !== group) { flush(); group = g; }
      const a = 3 * m.faces[3 * f], b = 3 * m.faces[3 * f + 1], c = 3 * m.faces[3 * f + 2];
      ctx.beginPath();
      ctx.moveTo(P[a], P[a + 1]);
      ctx.lineTo(P[b], P[b + 1]);
      ctx.lineTo(P[c], P[c + 1]);
      ctx.closePath();
      ctx.fillStyle = fill[f];
      ctx.fill();
      if (ring) {                            // cover the seams between its small flats
        if (kind !== -1) { ctx.setLineDash(NO_DASH); kind = -1; }
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = fill[f];
        style = -1;
        ctx.stroke();
      }
      for (let j = 0; j < 3; j++) {
        const e = m.faceEdges[3 * f + j];
        if (e < 0 || ++cnt[e] !== m.edgeNeed[e]) continue;
        if (ring) waiting.push(e); else stroke(e);
      }
    }
    flush();
    for (let e = 0; e < m.nE; e++) if (m.edgeNeed[e] === 0) stroke(e);
    ctx.setLineDash(NO_DASH);
  }

  // ── wiring ──
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => schedule()).observe(canvas);
  try {
    const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (mq && mq.addEventListener) mq.addEventListener('change', () => { syncAnimation(); syncSpin(); lastAnimShown = null; syncControls(); });
  } catch { /* no media queries */ }

  syncControls();
  syncSpin();
  schedule();

  return {
    update(change = {}) {
      const keys = Array.isArray(change.keys) ? change.keys : ['*'];
      const has = (k) => keys.includes('*') || keys.includes(k);
      if (change.kind === 'params') { syncAnimation(); syncSpin(); }
      if (change.kind === 'view') {
        if (has('animating')) syncAnimation();
        if (has('autoRotate')) syncSpin();
      }
      syncControls();
      schedule();
    },
    resize() { schedule(); },
    setActive(on) {
      const was = active;
      active = !!on;
      if (!active) {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        anim.on = false;
        spin.on = false;
        clearTimeout(spin.timer);
        spin.timer = 0;
        computePhi.cancel();
        if (phi.design !== design) phi.asked = null;
        if (store.view.animating) store.setView({ animating: false });
        return;
      }
      if (!was) { syncAnimation(); syncSpin(); }
      syncControls();
      schedule();
    },
  };
}

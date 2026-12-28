// Checks of the interface logic that runs without a browser: the four checks
// (js/ui/checks.js), the dimensions table (js/ui/states.js), the export list
// (js/ui/exportmenu.js), the page line under the pattern (js/render/flat.js) and how the
// 3-D camera frames a tube (js/render/camera.js).
import { energyAnalysis, strainCheck } from '../js/physics/analysis.js';
import { bucklingCheck } from '../js/physics/buckling.js';
import { checkList } from '../js/ui/checks.js';
import { stateRows } from '../js/ui/states.js';
import { EXPORTS } from '../js/ui/exportmenu.js';
import { pageLine } from '../js/render/flat.js';
import { OrbitCamera } from '../js/render/camera.js';
import { computeDesign } from '../js/core/design.js';
import { buildPattern } from '../js/core/pattern.js';
import { layoutPattern } from '../js/core/layout.js';
import { DEFAULTS, PRESETS } from '../js/core/params.js';
import { test, ok, near, eq, run } from './harness.mjs';

const designOf = (params = {}) => computeDesign({ ...DEFAULTS, ...params });
const layoutOf = (design) => layoutPattern(buildPattern(design), design.params);
const factsOf = (design) => ({
  design, layout: design.valid ? layoutOf(design) : null,
  energy: energyAnalysis(design), strain: strainCheck(design), buckling: bucklingCheck(design),
});
const TWO = PRESETS.classic6.params;                                       // two stable states
const ONE = PRESETS.antiprism.params;                                      // one stable state
const BROKEN = { designBy: 'heights', H0: 80, H1: 70, dia: 20 };           // cannot be folded

// ── checks ──

test('checks: a good design passes all four', () => {
  const facts = factsOf(designOf(TWO)), list = checkList(facts);
  eq(list.map((c) => c.key).join(), 'snap,strain,buckling,page');
  ok(list.every((c) => c.kind === 'ok'), JSON.stringify(list.map((c) => [c.key, c.kind])));
  ok(list[0].value.startsWith(`${facts.energy.snapForce.P.toFixed(2)} N`), list[0].value);
  ok(/A4/.test(list[3].value), list[3].value);
});

test('checks: each one opens the view with its details', () => {
  for (const c of checkList(factsOf(designOf(TWO)))) {
    ok(['pattern', 'analysis'].includes(c.tab), c.tab);
    if (c.tab === 'analysis') ok(['energy', 'buckling'].includes(c.sub), c.sub);
  }
});

test('checks: a tube with one stable state is a warning and has nothing to buckle against', () => {
  const list = checkList(factsOf(designOf(ONE)));
  eq(list[0].kind, 'warn');
  ok(!list.some((c) => c.key === 'buckling'));
});

test('checks: several pages are a warning with their number', () => {
  const page = checkList(factsOf(designOf({ ...TWO, floors: 12 }))).find((c) => c.key === 'page');
  eq(page.kind, 'warn');
  ok(/\d+ pages/.test(page.label), page.label);
});

test('checks: a design that cannot be folded shows its reason and nothing else', () => {
  const d = designOf(BROKEN);
  ok(!d.valid);
  const list = checkList(factsOf(d));
  eq(list.length, 1); eq(list[0].kind, 'bad'); eq(list[0].value, d.errors[0]);
});

// ── dimensions ──

test('dimensions: both states side by side, without a minus zero', () => {
  const d = designOf(TWO), rows = stateRows(d);
  eq(rows[0].deployed, `${d.lengths.deployed.toFixed(1)} mm`);
  eq(rows[0].folded, `${d.lengths.folded.toFixed(1)} mm`);
  ok(!rows.some((r) => /-0\.0/.test(`${r.deployed} ${r.folded}`)), 'minus zero');
});

test('dimensions: the length with end rings is there only when there are rings', () => {
  const d = designOf({ ...TWO, ringBottom: 10, ringTop: 5 }), row = stateRows(d).find((r) => r.key === 'total');
  eq(row.deployed, `${(d.lengths.deployed + 15).toFixed(1)} mm`);
  eq(row.folded, `${(d.lengths.folded + 15).toFixed(1)} mm`);
  ok(!stateRows(designOf({ ...TWO, ringBottom: 0, ringTop: 0 })).some((r) => r.key === 'total'));
});

test('dimensions: no folded values without a folded state, none at all for a broken design', () => {
  ok(stateRows(designOf(ONE)).every((r) => r.folded === null && r.deployed));
  ok(stateRows(designOf(BROKEN)).every((r) => r.folded === null && r.deployed === null));
});

// ── export menu and page line ──

test('export menu: every file the app can write, each with its purpose', () => {
  eq(EXPORTS.map((e) => e.format).sort().join(), 'dxf,pack,pdf,png,stl-molds,stl-tube,svg');
  for (const e of EXPORTS) ok(e.label && e.note && !/[·—→]/.test(e.label + e.note), e.format);
});

test('page line: paper, scale and number of pages in words', () => {
  eq(pageLine(layoutOf(designOf(TWO))), 'A4 portrait at 100%, one page');
  const long = pageLine(layoutOf(designOf({ ...TWO, floors: 12 })));
  ok(/^A4 at 100%, \d+ pages$/.test(long), long);
  eq(pageLine(null), 'No pattern');
});

// ── camera ──

test('camera: a tall tube fills the height of a narrow view', () => {
  const cam = new OrbitCamera({ yaw: 0, pitch: 0, fov: 28 * Math.PI / 180 });
  cam.setViewport(300, 600);
  cam.fit([0, 0, 80], 84, 25);                       // 160 mm tall, 50 mm wide
  const top = cam.project([0, 0, 160]), foot = cam.project([0, 0, 0]);
  ok(foot[1] - top[1] > 0.88 * 600 && foot[1] - top[1] < 600, `height ${foot[1] - top[1]}`);
});

test('camera: a wide tube stays inside the width', () => {
  const cam = new OrbitCamera({ yaw: 0, pitch: 0, fov: 28 * Math.PI / 180 });
  cam.setViewport(300, 600);
  cam.fit([0, 0, 0], 60, 60);
  const left = cam.project([0, -60, 0])[0], right = cam.project([0, 60, 0])[0];
  ok(left > 0 && right < 300 && right - left > 0.85 * 300, `${left} to ${right}`);
});

await run();

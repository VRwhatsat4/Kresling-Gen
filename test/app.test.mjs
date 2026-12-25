// Checks of the app-level helpers that run without a browser: share links
// (js/app/share.js), keyboard shortcuts (js/ui/shortcuts.js) and file names
// (fileStem in js/app/util.js).
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { shareHash, shareUrl, readShareHash, LINK_BASE, LIVE_URL } from '../js/app/share.js';
import { keyAction, SHORTCUTS } from '../js/ui/shortcuts.js';
import { tidyWindow, modeSwitchNote } from '../js/ui/controls.js';
import { scanCell, scanStale, cellLoad, boxNumber } from '../js/ui/explorer.js';
import { themePref, setThemePref, nextThemePref } from '../js/ui/theme.js';
import { createStore, STORAGE_KEY } from '../js/app/store.js';
import { computeDesign } from '../js/core/design.js';
import { fileStem, rafThrottle } from '../js/app/util.js';
import { DEFAULTS, PRESETS, SCHEMA, MATERIALS, normalizeParams } from '../js/core/params.js';
import { test, ok, eq, run } from './harness.mjs';

const json = (x) => JSON.stringify(x);

test('LINK_BASE covers every parameter and equals the defaults it was frozen from', () => {
  for (const s of SCHEMA) ok(s.key in LINK_BASE, `LINK_BASE lacks ${s.key}`);
  for (const k of Object.keys(LINK_BASE)) ok(SCHEMA.some((s) => s.key === k), `LINK_BASE has unknown key ${k}`);
  // When a default changes on purpose, LINK_BASE must stay as it is (old links keep
  // their meaning); update this test then, not LINK_BASE.
  // Moved since: designs are given by their crease angle.
  eq(json(normalizeParams({ ...LINK_BASE, designBy: 'angle' })), json(DEFAULTS), 'defaults moved away from link version 1: ');
});

test('the default design makes the shortest link, and it opens the defaults', () => {
  eq(shareHash(DEFAULTS), '#v=1&designBy=angle');
  const back = readShareHash(shareHash(DEFAULTS));
  ok(back && back.ok, 'opens');
  eq(json(back.params), json(DEFAULTS));
});

test('a link from before the crease angle became the default still opens its two heights', () => {
  const old = readShareHash('#v=1&H0=30');
  eq(old.params.designBy, 'heights'); eq(old.params.H0, 30); eq(old.params.H1, 8);
});

test('every preset survives a round trip through a link', () => {
  for (const [key, pr] of Object.entries(PRESETS)) {
    const params = normalizeParams({ ...DEFAULTS, ...pr.params });
    const back = readShareHash(shareHash(params));
    ok(back && back.ok, `${key} opens`);
    eq(json(back.params), json(params), `${key}: `);
  }
});

test('odd values survive too: left-handed, booleans, decimals, other materials', () => {
  const params = normalizeParams({
    ...DEFAULTS, chir: -1, seamAuto: false, dia: 37.5, angle: 101.7, material: 'custom',
    E: 2.25, page: 'Letter', orient: 'landscape', panel: 'stiff', wall: 0.01,
  });
  const hash = shareHash(params);
  ok(hash.includes('chir=-1') && hash.includes('seamAuto=0'), hash);
  eq(json(readShareHash(hash).params), json(params));
});

test('links are readable key=value pairs in schema order', () => {
  const hash = shareHash({ ...DEFAULTS, n: 8, dia: 60, floors: 4 });
  eq(hash, '#v=1&designBy=angle&n=8&dia=60&floors=4');
});

test('a hand-made link that names a material gets that material\'s values', () => {
  const mat = Object.keys(MATERIALS).find((k) => k !== 'custom' && k !== DEFAULTS.material);
  const back = readShareHash(`#v=1&material=${mat}`);
  ok(back.ok);
  eq(back.params.material, mat);
  eq(back.params.E, MATERIALS[mat].E, 'E');
  eq(back.params.strainMax, MATERIALS[mat].strainMax, 'strain limit');
});

test('hashes that are not links are ignored; bad links say why', () => {
  for (const h of [undefined, '', '#', '#src-keys', '#n=8']) eq(readShareHash(h), null, `${h}: `);
  const newer = readShareHash('#v=2&n=8');
  ok(newer && !newer.ok && /newer version/.test(newer.error), 'newer link version');
  const extra = readShareHash('#v=1&n=8&colour=red');
  ok(extra.ok);
  eq(json(extra.ignored), json(['colour']));
  eq(extra.params.n, 8);
  const clamped = readShareHash('#v=1&n=99&dia=abc');
  eq(clamped.params.n, 20, 'clamped to the slider range');
  eq(clamped.params.dia, LINK_BASE.dia, 'unreadable value falls back');
});

test('share URLs point at this page over http(s), at the online app otherwise', () => {
  const params = { ...DEFAULTS, n: 7 };
  eq(shareUrl(params, { protocol: 'https:', origin: 'https://example.org', pathname: '/kresling/', search: '' }),
    'https://example.org/kresling/#v=1&designBy=angle&n=7');
  eq(shareUrl(params, { protocol: 'file:', origin: 'null', pathname: '/C:/dist/kresling.html', search: '' }), `${LIVE_URL}#v=1&designBy=angle&n=7`);
  eq(shareUrl(params, null), `${LIVE_URL}#v=1&designBy=angle&n=7`);
});

test('keyboard: new shortcuts map to actions and are listed in the help', () => {
  const k = (key, extra = {}) => keyAction({ key, ...extra });
  eq(json(k('l')), json({ type: 'share' }));
  eq(json(k('L', { shiftKey: true })), json({ type: 'share' }));
  eq(json(k('t')), json({ type: 'theme' }));
  eq(json(k('?', { shiftKey: true })), json({ type: 'help' }));
  eq(k('l', { ctrlKey: true }), null, 'Ctrl+L stays with the browser');
  eq(k('t', { altKey: true }), null);
  eq(json(k('z', { ctrlKey: true })), json({ type: 'undo' }));
  eq(json(k('6')), json({ type: 'sides', arg: 6 }));
  const listed = SHORTCUTS.flatMap((s) => s.keys);
  for (const key of ['L', 'T', '?']) ok(listed.includes(key), `help lists ${key}`);
});

test('file names say what differs between prints of one design', () => {
  eq(fileStem(DEFAULTS), 'kresling_n6_d40_f6');
  eq(fileStem({ ...DEFAULTS, dia: 40.5, stack: 2 }), 'kresling_n6_d40p5_f6x2');
  eq(fileStem({ ...DEFAULTS, chir: -1 }), 'kresling_n6_d40_f6_left');
  eq(fileStem({ ...DEFAULTS, scale: 80 }), 'kresling_n6_d40_f6', 'design-size files ignore the print scale');
  eq(fileStem({ ...DEFAULTS, scale: 80 }, { scaled: true }), 'kresling_n6_d40_f6_80pct');
  eq(fileStem({ ...DEFAULTS, scale: 100 }, { scaled: true }), 'kresling_n6_d40_f6');
  eq(fileStem({ ...DEFAULTS, chir: -1, scale: 125 }, { scaled: true }), 'kresling_n6_d40_f6_left_125pct');
  for (const name of [fileStem({ ...DEFAULTS, dia: 12.5, chir: -1, scale: 55 }, { scaled: true })]) {
    ok(/^[a-z0-9_]+$/.test(name), `safe file name: ${name}`);
  }
});

test('angle limits are rounded inwards, finely enough to leave room', () => {
  eq(json(tidyWindow({ lo: 90, hi: 117.764 })), json({ lo: 90.1, hi: 117.7, mid: 103.9, digits: 1 }));
  const thin = { lo: 126.7413, hi: 126.7829 }, t = tidyWindow(thin);
  ok(t.lo > thin.lo && t.hi < thin.hi && t.mid > t.lo && t.mid < t.hi, json(t));
  eq(tidyWindow(null), null);
});

test('switching the design mode says so when the new mode cannot describe the tube', () => {
  const flat = computeDesign({ ...DEFAULTS, ...PRESETS.antiprism.params });
  const angle = computeDesign(DEFAULTS), heights = computeDesign({ ...DEFAULTS, designBy: 'heights' });
  eq(modeSwitchNote(angle, computeDesign({ ...DEFAULTS, angle: DEFAULTS.angle + 1e-6 })), null, 'same tube: ');
  ok(/one stable state/.test(modeSwitchNote(flat, angle)), modeSwitchNote(flat, angle));
  ok(/Undo/.test(modeSwitchNote(heights, computeDesign({ ...DEFAULTS, angle: 100 }))));
});

test('a link with the old end-ring key opens with both rings at that length', () => {
  const r = readShareHash('#v=1&ext=20');
  ok(r.ok); eq(r.params.ringBottom, 20); eq(r.params.ringTop, 20);
  eq(readShareHash('#v=1&ext=20&ringTop=5').params.ringTop, 5, 'a new key wins');
});

test('a link keeps material values that were edited to match the paper defaults', () => {
  const paper = { thick: 100, E: 3.5, nu: 0.3, rho: 0.8, strainMax: 1.5 };
  const p = normalizeParams({ ...DEFAULTS, material: 'kapton', ...paper });
  eq(p.material, 'kapton', 'the material exists');
  const back = readShareHash(shareHash(p)).params;
  for (const [k, v] of Object.entries(paper)) eq(back[k], v, k);
});

test('dev server: only files of this project, only for this computer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kresling-serve-'));
  let child = null;
  try {
    mkdirSync(join(dir, 'app', 'tools'), { recursive: true });
    mkdirSync(join(dir, 'app-private'));
    writeFileSync(join(dir, 'app', 'index.html'), 'the app');
    writeFileSync(join(dir, 'app-private', 'note.txt'), 'private');
    copyFileSync(new URL('../tools/serve.mjs', import.meta.url), join(dir, 'app', 'tools', 'serve.mjs'));
    child = spawn(process.execPath, [join(dir, 'app', 'tools', 'serve.mjs'), '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const line = await new Promise((done, fail) => { child.stdout.once('data', (b) => done(String(b))); child.once('exit', () => fail(new Error('the server stopped'))); });
    const port = Number((line.match(/localhost:(\d+)/) || [])[1]);
    ok(port > 0, `prints the port it uses: ${line}`);
    const ask = (path) => new Promise((done, fail) => {
      get({ host: '127.0.0.1', port, path }, (res) => { let text = ''; res.on('data', (b) => { text += b; }); res.on('end', () => done({ status: res.statusCode, text })); }).on('error', fail);
    });
    eq((await ask('/')).text, 'the app');
    const outside = join(dir, 'app-private', 'note.txt').replace(/\\/g, '/');
    for (const path of [`/${outside}`, '/..%2fapp-private/note.txt', '/%2e%2e/app-private/note.txt']) {
      const r = await ask(path);
      ok(r.status >= 400 && !r.text.includes('private'), `${path}: ${r.status} ${r.text}`);
    }
    const others = Object.values(networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal);
    for (const { address } of others.slice(0, 1)) {
      const open = await new Promise((done) => { const s = connect({ host: address, port, timeout: 1000 }, () => { s.destroy(); done(true); }); s.on('error', () => done(false)); s.on('timeout', () => { s.destroy(); done(false); }); });
      ok(!open, `other computers can reach it on ${address}`);
    }
  } finally {
    if (child) { const gone = new Promise((done) => child.once('exit', done)); child.kill(); await gone; }
    rmSync(dir, { recursive: true, force: true });
  }
});

// a browser's localStorage, or one that refuses everything (private mode)
function fakeStorage(blocked = false) {
  const kept = new Map();
  const no = () => { throw new Error('blocked'); };
  return blocked ? { getItem: no, setItem: no, removeItem: no, kept }
    : { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, v); }, removeItem: (k) => { kept.delete(k); }, kept };
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

test('the design is saved while the fold animation runs', async () => {
  const had = globalThis.localStorage;
  const box = fakeStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: box, configurable: true, writable: true });
  try {
    const store = createStore();
    store.setView({ animating: true });
    store.setParams({ dia: 57 });
    for (let k = 1; k <= 40; k++) { store.setView({ compress: k / 100 }); await pause(16); }   // about 0.6 s of frames
    ok(box.kept.has(`${STORAGE_KEY}:params`), 'nothing saved yet');
    eq(JSON.parse(box.kept.get(`${STORAGE_KEY}:params`)).dia, 57);
    store.setView({ animating: false });
    await pause(320);
    eq(JSON.parse(box.kept.get(`${STORAGE_KEY}:view`)).compress, 0.4, 'the fold position is saved when it stops');
  } finally { Object.defineProperty(globalThis, 'localStorage', { value: had, configurable: true, writable: true }); }
});

test('the theme button goes round all three choices when the browser blocks storage', () => {
  const had = globalThis.localStorage, doc = globalThis.document;
  Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage(true), configurable: true, writable: true });
  globalThis.document = { documentElement: { setAttribute() {}, removeAttribute() {} } };
  try {
    const seen = [];
    for (let k = 0; k < 4; k++) { setThemePref(nextThemePref()); seen.push(themePref()); }
    eq(seen.join(' '), 'light dark auto light');
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { value: had, configurable: true, writable: true });
    if (doc === undefined) delete globalThis.document; else globalThis.document = doc;
  }
});

test('a pointer move waiting for its frame can be dropped, so a tooltip stays closed after the pointer left', () => {
  const had = globalThis.requestAnimationFrame, frames = [];
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  try {
    const seen = [], move = rafThrottle((x) => seen.push(x));
    move(1); move.cancel(); frames.shift()();
    eq(seen.length, 0, 'dropped');
    move(2); move(3); frames.shift()();
    eq(seen.join(), '3', 'later moves still work');
  } finally { globalThis.requestAnimationFrame = had; }
});

const SCAN = { xs: [5, 6, 7], ys: [4, 8], xKey: 'n', yKey: 'H1', base: { ...DEFAULTS }, req: { bistable: true, safety: 1.5 } };

test('explorer: a cell is computed from the axes its scan started with', () => {
  const p = scanCell(SCAN, 2);                          // first row, third column
  eq(p.n, 7); eq(p.H1, 4); eq(p.dia, DEFAULTS.dia);
});

test('explorer: a scan is out of date only while something it did not scan differs', () => {
  const req = { ...SCAN.req };
  ok(!scanStale(SCAN, { ...DEFAULTS, n: 9, H1: 3 }, req), 'the scanned values may change');
  ok(scanStale(SCAN, { ...DEFAULTS, dia: 41 }, req), 'another diameter');
  ok(!scanStale(SCAN, { ...DEFAULTS }, req), 'and back again, as undo does');
  ok(scanStale(SCAN, { ...DEFAULTS }, { ...req, safety: 2 }), 'other requirements');
});

test('explorer: loading a cell gives the scanned design, also after "Design by" was switched', () => {
  eq(json(cellLoad(SCAN, { ...DEFAULTS, payload: 9 }, 7, 4)), json({ replace: false, params: { n: 7, H1: 4 } }), 'same mode: only the two scanned values');
  const other = cellLoad(SCAN, { ...DEFAULTS, designBy: 'flat', hFlat: 30 }, 7, 4);
  ok(other.replace); eq(other.params.designBy, DEFAULTS.designBy); eq(other.params.n, 7); eq(other.params.H1, 4);
});

test('an emptied number box means "not set", not zero', () => {
  eq(boxNumber(''), null); eq(boxNumber('  '), null); eq(boxNumber('abc'), null);
  eq(boxNumber('0'), 0); eq(boxNumber('2.5'), 2.5);
});

run();

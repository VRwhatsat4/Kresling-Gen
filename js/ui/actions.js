// The export pipeline behind the Export menu (js/ui/exportmenu.js).
//
//   makeExporter(app) -> exportAs(format) -> Promise<result | null>
//       format: 'svg' | 'pdf' | 'png' | 'dxf' | 'stl-tube' | 'stl-molds' | 'json' | 'pack'
//       Builds the files for the current design and saves them through app.save
//       (several files go into one .zip).
//   fitToPage(app) -> sets params.scale so the pattern fits one page
//   assemblyNotes(design, pattern, layout) -> README text for the fabrication pack

import { fileStem, fmt } from '../app/util.js';
import { autoFitPercent, layoutPattern } from '../core/layout.js';
import { moldLayout, moldNotes } from '../core/mold.js';
import { scaleBar } from '../core/info.js';
import { APP_NAME, APP_VERSION } from '../core/params.js';
import { patternSVG, sceneSVG, infoScene, needsInfoPage } from '../export/svg.js';
import { patternPDF } from '../export/pdf.js';
import { patternPNG, scenePNG } from '../export/png.js';
import { patternDXF } from '../export/dxf.js';
import { designFile } from '../export/json.js';
import { tubeMesh, tubeNotes, binarySTL, moldSTL } from '../export/stl.js';
import { zipFiles } from '../export/zip.js';
import { energyAnalysis } from '../physics/analysis.js';

const f1 = (x) => fmt(x, 1);
const f2 = (x) => fmt(x, 2);

/**
 * File names of the SVG export: one sheet, or one per page when it is tiled, plus
 * the legend page whenever no pattern page has room for it.
 */
export function svgNames(layout, base) {
  const pages = layout.fits ? [`${base}.svg`] : layout.tiles.map((_, i) => `${base}_page${i + 1}.svg`);
  return needsInfoPage(layout) ? [...pages, `${base}_legend.svg`] : pages;
}

// One FILES row of the pack README: names in a 40-character column, then the text
// (names that do not fit go on a line of their own).
function fileRow(names, text) {
  return names.length < 40 ? [`  ${names.padEnd(40)}${text}`] : [`  ${names}`, `  ${''.padEnd(40)}${text}`];
}

// "10.0 mm end rings", "end rings (bottom 10.0 mm, top 20.0 mm)", "10.0 mm bottom ring", "20.0 mm top ring"
function ringWords(rb, rt) {
  if (rb > 0 && rt > 0) return rb === rt ? `${f1(rb)} mm end rings` : `end rings (bottom ${f1(rb)} mm, top ${f1(rt)} mm)`;
  if (rb > 0) return `${f1(rb)} mm bottom ring`;
  return rt > 0 ? `${f1(rt)} mm top ring` : '';
}

// Numbered folding steps for the sheet as drawn (seam strips and end rings optional).
function foldSteps(design, pattern) {
  const L = design.lengths;
  const steps = [
    ['Score every crease with a dull point (an empty ballpoint) against a ruler.'],
    ['Cut along the solid black outline.'],
    ['Printed side up: fold the red solid lines as mountains (ridge toward you) and the',
      'blue dashed lines as valleys. Folding each line both ways once makes the final fold easier.'],
  ];
  const { bottom: rb, top: rt } = pattern.rings;
  if (rb > 0 && rt > 0) {
    steps.push([`Fold the red dash-dot lines, where the ${ringWords(rb, rt)} meet the body, as ${pattern.endKind}s.`]);
  } else if (rb > 0 || rt > 0) {
    steps.push([`Fold the red dash-dot line, where the ${ringWords(rb, rt)} meets the body, as a ${pattern.endKind}.`]);
  }
  const strips = pattern.seams ? pattern.seams.length : 0;
  steps.push(strips
    ? [`Roll the sheet into a tube with the print outside. Glue the shaded seam strip${strips > 1 ? 's' : ''} over the other end`,
      'of the sheet, crease on crease, so the creases run on unbroken across the seam.']
    : ['Roll the sheet into a tube with the print outside and tape its two straight edges together.']);
  if (rb > 0 && rt > 0) {
    steps.push(['The plain bands at the top and bottom now close into rings. Use them to glue on end caps,',
      'mount the tube, or join it to another tube.']);
  } else if (rb > 0 || rt > 0) {
    steps.push([`The plain band at the ${rb > 0 ? 'bottom' : 'top'} now closes into a ring. Use it to glue on an end cap,`,
      'mount the tube, or join it to another tube.']);
  }
  steps.push(design.bistable
    ? [`Push the ends together with a twist: each floor turns ${f1(Math.abs(design.twist.foldedDeg - design.twist.deployedDeg))}° and drops from ${f1(L.floorDeployed)} mm to ${f1(L.floorFolded)} mm.`]
    : ['Push the ends together with a twist: each floor turns and shortens; this design has one stable state and springs back.']);
  return steps.flatMap((s, i) => s.map((line, j) => (j === 0 ? `  ${i + 1}. ${line}` : `     ${line}`)));
}

// The pack's SVG files for the README (page files as a range).
function svgList(layout) {
  const names = svgNames(layout, 'pattern');
  if (layout.fits) return names.join(', ');
  const n = layout.tiles.length;
  return [`pattern_page1.svg ... pattern_page${n}.svg`, ...names.slice(n)].join(', ');
}

export function assemblyNotes(design, pattern, layout) {
  const p = design.params;
  const L = design.lengths;
  const hand = design.chir > 0 ? 'right-handed' : 'left-handed';
  const en = energyAnalysis(design);
  const scaled = Math.abs(layout.scale - 1) > 1e-9;
  const pct = `${f1(layout.scale * 100)}%`;
  const floors = p.stack > 1 ? `${p.floors * p.stack} floors (${p.stack} x ${p.floors}) on one sheet` : `${p.floors} floors`;
  const legendPage = needsInfoPage(layout);
  const ml = moldLayout(pattern, p);
  const tube = tubeMesh(design);
  const lines = [
    `Kresling tube: n = ${design.n}, diameter ${f1(design.D)} mm, ${floors}, ${hand}`,
    `Made with ${APP_NAME} ${APP_VERSION}`,
    '',
    'FILES',
    ...fileRow(`pattern.pdf, ${svgList(layout)}`, `crease pattern${scaled ? ` at ${pct}` : ''}, the whole tube on one sheet`),
    `  pattern.dxf                             the same sheet for cutters and CAD, in mm${scaled ? ` at ${pct}` : ''}`,
    '  tube.stl                                the tube in its deployed state, wall ' + String(+tube.wall.toFixed(2)) + ' mm'
      + (p.ringBottom > 0 || p.ringTop > 0 ? `, with its ${ringWords(p.ringBottom, p.ringTop)}` : '') + (scaled ? ' (design size, not scaled)' : ''),
    `  mold-mountain.stl, mold-valley.stl      embossing plates for pre-creasing${scaled ? `, made for the sheet at ${pct}` : ''}`,
    '  design.json                             open in Kresling Studio to keep editing',
    '',
    'PRINT',
    `  Print at 100% (actual size), no "fit to page"${scaled ? `: the files are already drawn at ${pct}` : ''}. The scale bar must measure ${f1(scaleBar(layout).len)} mm.`,
    layout.fits ? `  One ${layout.page.name} page, ${layout.page.orient}.`
      : `  ${layout.tiles.length} ${layout.page.name} pages: trim the overlap strips and tape the pages so the alignment crosses meet.`,
    legendPage ? '  The last page of the PDF has the legend and the scale bar.' : '',
    ...(design.notes || []).map((n) => `  Note: ${n}`),
    ...tubeNotes(tube).map((n) => `  Tube: ${n}`),
    ...moldNotes(ml).filter((n) => !/^Sized for/.test(n)).map((n) => `  Molds: ${n}`),
    '',
    'FOLD',
    ...foldSteps(design, pattern),
    '',
    'NUMBERS',
    `  Deployed length ${f1(L.deployed)} mm` + (L.folded === null ? '' : `, folded ${f1(L.folded)} mm, stroke ${f1(L.stroke)} mm`),
    `  Crease lengths: polygon ${f2(design.a)} mm, long diagonal ${f2(design.strip.b)} mm, short diagonal ${f2(design.strip.c)} mm`,
    `  Crease angle ${f2(design.strip.angleDeg)}°` + (design.tolerance ? `; 1° of error moves the folded floor height by about ${f1(design.tolerance.foldedPerDeg)} mm` : ''),
    `  Sheet: ${design.material.label}, ${p.thick} µm` + (en.ok && en.snapForce ? `; predicted snap force about ${f1(en.snapForce.P)} N` : ''),
    '  Forces come from an idealised model; sharp, well-scored creases snap more easily.',
  ];
  return lines.filter((l) => l !== '').join('\n').replace(/\n(FILES|PRINT|FOLD|NUMBERS)/g, '\n\n$1') + '\n';
}

export function makeExporter(app) {
  const { store } = app;

  function current() {
    const design = store.design();
    if (!design.valid) {
      app.toast(design.errors[0] || 'Fix the design before exporting.', 'warn');
      return null;
    }
    return { design, pattern: store.pattern(), layout: store.layout(), params: store.params };
  }

  // The files svgNames() names: the sheet or its pages, then the legend page when needed.
  function svgFiles(c, base) {
    const names = svgNames(c.layout, base);
    const files = c.layout.fits
      ? [{ name: names[0], data: patternSVG(c.design, c.pattern, c.layout) }]
      : c.layout.tiles.map((t, i) => ({ name: names[i], data: patternSVG(c.design, c.pattern, c.layout, { tile: t }) }));
    if (needsInfoPage(c.layout)) files.push({ name: names[names.length - 1], data: sceneSVG(infoScene(c.design, c.pattern, c.layout)) });
    return files;
  }

  // The PNG is one sheet (a tiled pattern is drawn whole, its legend underneath); a
  // sheet that fills its page gets the legend page as a second PNG.
  async function pngFiles(c, stem) {
    const files = [{ name: `${stem}.png`, data: await patternPNG(c.design, c.pattern, c.layout, { dpi: 300 }) }];
    if (c.layout.fits && needsInfoPage(c.layout)) {
      files.push({ name: `${stem}_legend.png`, data: await scenePNG(infoScene(c.design, c.pattern, c.layout), { dpi: 300 }) });
    }
    return files;
  }

  function tube(c, name) {
    const mesh = tubeMesh(c.design);
    const notes = tubeNotes(mesh);
    if (notes.length) app.toast(`Tube STL: ${notes.join(' ')}`, 'warn');
    return { name, data: binarySTL(mesh, mesh.header) };
  }

  function molds(c, prefix) {
    const ml = moldLayout(c.pattern, c.params);
    const notes = moldNotes(ml);
    if (notes.length) app.toast(`Mold plates: ${notes.join(' ')}`, ml.ridgeClamped ? 'warn' : 'info');
    return [
      { name: `${prefix}mold-mountain.stl`, data: moldSTL(ml, 'mountain') },
      { name: `${prefix}mold-valley.stl`, data: moldSTL(ml, 'valley') },
    ];
  }

  async function build(format, c, stem) {
    switch (format) {
      case 'svg': return svgFiles(c, stem);
      case 'pdf': return [{ name: `${stem}.pdf`, data: patternPDF(c.design, c.pattern, c.layout) }];
      case 'png': return pngFiles(c, stem);
      case 'dxf': return [{ name: `${stem}.dxf`, data: patternDXF(c.design, c.pattern, { scale: c.layout.scale }) }];
      case 'json': return [{ name: `${stem}.json`, data: designFile(c.params) }];
      case 'stl-tube': return [tube(c, `${stem}_tube.stl`)];
      case 'stl-molds': return molds(c, `${stem}_`);
      case 'pack': return [
        ...svgFiles(c, 'pattern'),
        { name: 'pattern.pdf', data: patternPDF(c.design, c.pattern, c.layout) },
        { name: 'pattern.dxf', data: patternDXF(c.design, c.pattern, { scale: c.layout.scale }) },
        tube(c, 'tube.stl'),
        ...molds(c, ''),
        { name: 'design.json', data: designFile(c.params) },
        { name: 'README.txt', data: assemblyNotes(c.design, c.pattern, c.layout) },
      ];
      default: throw new Error(`Unknown export format "${format}".`);
    }
  }

  const ZIP_NAME = { svg: '_svg-pages', png: '_png', 'stl-molds': '_molds', pack: '_fabrication-pack' };
  // the tube STL and the design file are at design size; everything else follows the print scale
  const DESIGN_SIZE = new Set(['json', 'stl-tube']);

  return async function exportAs(format) {
    const c = current();
    if (!c) return null;
    const stem = fileStem(c.params, { scaled: !DESIGN_SIZE.has(format) });
    let files;
    try {
      files = await build(format, c, stem);
    } catch (e) {
      app.toast(`Could not build the ${format.toUpperCase()} file: ${e && e.message ? e.message : e}`, 'error');
      return null;
    }
    if (files.length === 1) return app.save(files[0].name, files[0].data);
    const entries = [];
    for (const f of files) {
      const data = typeof Blob !== 'undefined' && f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : f.data;
      entries.push({ name: f.name, data });
    }
    return app.save(`${stem}${ZIP_NAME[format] || ''}.zip`, zipFiles(entries), 'application/zip');
  };
}

export function fitToPage(app) {
  const { store } = app;
  const pattern = store.pattern();
  if (!pattern) { app.toast('Fix the design first: there is no pattern to fit.', 'warn'); return; }
  const p = store.params;
  const pct = autoFitPercent(pattern, p);                  // whole percent, in the chosen orientation
  const atFit = layoutPattern(pattern, { ...p, scale: pct });
  if (!atFit.fits) {
    const fixed = p.orient === 'portrait' || p.orient === 'landscape';
    app.toast(`Even at ${pct}% the pattern does not fit one ${atFit.page.name} page. Choose ${fixed ? 'Auto orientation, ' : ''}a larger paper size or fewer floors.`, 'warn');
    return;
  }
  if (pct === p.scale) { app.toast(`Already at the largest scale that fits: ${pct}%.`, 'info'); return; }
  store.setParams({ scale: pct });
  // the paper tube changes size with the sheet: say so in both directions
  const size = pct === 100 ? 'The tube has its design size.' : `The folded tube is ${pct < 100 ? 'smaller' : 'larger'} than the design by the same factor.`;
  app.toast(`Scaled to ${pct}% to ${pct > p.scale ? 'fill' : 'fit'} one page. ${size}`, pct === 100 ? 'ok' : 'warn');
}

// Small canvas line chart: one x axis and one y axis (linear or log, 1-2-5 ticks), shaded
// bands, a dashed reference line, labelled points, a legend for two or more lines, crosshair.
// Two measures get two charts, one under the other; `left` lines their plots up.
//
//   drawChart(ctx, w, h, spec) -> { plot: { x, y, w, h }, sx, sy, invertX(px) }
//   spec = {
//     x: { label, min, max, log },  y: { min, max, log }    what y is belongs in the heading
//     series:  [{ x[], y[], color, width, dash, fill, label }]           null = gap
//     bands:   [{ x0, x1, color }]
//     vlines:  [{ x, label }]
//     markers: [{ x, y, color, label, place: 'above' | 'below' }]
//     hoverX:  number | null      draws a crosshair at this x
//     left:    px kept free for the y numbers (at least)
//   }
//   axisTicks(min, max, log, target), tickFormat(v, log), autoRange(series, options)
// Colours come from the theme tokens (cssVar); text is always ink, never a line's colour.
// Coordinates are CSS pixels (use fitCanvas first).

import { cssVar } from '../ui/theme.js';

const FONT_SIZE = 12;
const ROW = 18;                                    // px per legend row

function niceStep(span, target) {
  const raw = span / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Tick values for an axis. */
export function axisTicks(min, max, log, target = 5) {
  if (!(max > min)) return [min];
  if (log) {
    const lo = Math.floor(Math.log10(min)), hi = Math.ceil(Math.log10(max));
    const decades = hi - lo;
    const mult = decades <= 1 ? [1, 2, 5] : decades <= 3 ? [1, 3] : [1];
    const out = [];
    for (let e = lo; e <= hi; e++) for (const m of mult) {
      const v = m * Math.pow(10, e);
      if (v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9)) out.push(v);
    }
    return out.length >= 2 ? out : [min, max];
  }
  const step = niceStep(max - min, target);
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** Default number format for tick labels. */
export function tickFormat(v, log) {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (log || a >= 1e4 || a < 1e-3) {
    if (a >= 1e4 || a < 1e-3) {
      const e = Math.floor(Math.log10(a));
      const m = v / Math.pow(10, e);
      return Math.abs(m - 1) < 1e-9 ? `1e${e}` : `${Number(m.toPrecision(2))}e${e}`;
    }
  }
  return String(Number(v.toPrecision(4)));
}

/** Range of the finite values of all series, padded. */
export function autoRange(series, { log = false, includeZero = false, pad = 0.06 } = {}) {
  let lo = Infinity, hi = -Infinity;
  for (const s of series) {
    for (const v of s.y) {
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      if (log && v <= 0) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo)) return log ? [1, 10] : [0, 1];
  if (includeZero && !log) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (log) {
    if (hi / lo < 1.5) { lo /= 1.5; hi *= 1.5; }
    return [lo / Math.pow(hi / lo, pad), hi * Math.pow(hi / lo, pad)];
  }
  if (hi === lo) { const d = Math.abs(hi) || 1; return [lo - d * 0.5, hi + d * 0.5]; }
  const d = (hi - lo) * pad;
  return [lo === 0 && includeZero ? 0 : lo - d, hi + d];
}

function scaleOf(ax, a, b) {
  const { min, max, log } = ax;
  if (log) {
    const l0 = Math.log10(min), l1 = Math.log10(max);
    const f = (v) => a + ((Math.log10(Math.max(v, 1e-300)) - l0) / (l1 - l0)) * (b - a);
    f.invert = (p) => Math.pow(10, l0 + ((p - a) / (b - a)) * (l1 - l0));
    return f;
  }
  const f = (v) => a + ((v - min) / (max - min)) * (b - a);
  f.invert = (p) => min + ((p - a) / (b - a)) * (max - min);
  return f;
}

const measure = (ctx, text) => ctx.measureText(text).width;
const usable = (v, ax) => v !== null && v !== undefined && Number.isFinite(v) && !(ax.log && v <= 0);

export function drawChart(ctx, w, h, spec) {
  const ink = cssVar('--ink'), ink2 = cssVar('--ink-2');
  const line = cssVar('--line'), axis = cssVar('--line-strong'), surface = cssVar('--surface');
  const X = spec.x, Y = spec.y;
  ctx.save();
  ctx.font = `${FONT_SIZE}px ${cssVar('--font-ui') || 'sans-serif'}`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  // ── room: numbers on the left, legend on top, x numbers and label below ──
  const yTicks = axisTicks(Y.min, Y.max, Y.log, Math.max(2, Math.round(h / 60)));
  const yText = yTicks.map((v) => tickFormat(v, Y.log));
  const left = Math.max(spec.left || 0, 10 + Math.max(...yText.map((t) => measure(ctx, t)), 10));
  const named = spec.series.filter((s) => s.label);
  const legend = [];
  if (named.length > 1) {
    let row = [], x = 0;
    for (const s of named) {
      const need = 26 + measure(ctx, s.label) + 16;
      if (row.length && x + need > w - left) { legend.push(row); row = []; x = 0; }
      row.push(s); x += need;
    }
    legend.push(row);
  }
  const top = 8 + legend.length * ROW, bottom = X.label ? 40 : 22;
  const plot = { x: left, y: top, w: Math.max(10, w - left - 12), h: Math.max(10, h - top - bottom) };
  const right = plot.x + plot.w, foot = plot.y + plot.h;
  const sx = scaleOf(X, plot.x, right), sy = scaleOf(Y, foot, plot.y);

  for (const b of spec.bands || []) {
    const x0 = Math.max(plot.x, Math.min(sx(b.x0), sx(b.x1))), x1 = Math.min(right, Math.max(sx(b.x0), sx(b.x1)));
    if (x1 > x0) { ctx.fillStyle = b.color; ctx.fillRect(x0, plot.y, x1 - x0, plot.h); }
  }

  // ── grid and numbers ──
  const hair = (y, color) => {
    const p = Math.round(y) + 0.5;
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(plot.x, p); ctx.lineTo(right, p); ctx.stroke();
  };
  for (const v of yTicks) hair(sy(v), line);
  hair(!Y.log && Y.min < 0 && Y.max > 0 ? sy(0) : foot, axis);
  ctx.fillStyle = ink2;
  ctx.textAlign = 'right';
  yTicks.forEach((v, i) => ctx.fillText(yText[i], plot.x - 8, sy(v)));
  ctx.textAlign = 'center';
  let used = -Infinity;
  for (const v of axisTicks(X.min, X.max, X.log, Math.max(3, Math.round(plot.w / 80)))) {
    const t = tickFormat(v, X.log), tw = measure(ctx, t), p = clampTo(sx(v), tw, 0, w);
    if (p - tw / 2 < used + 8) continue;
    ctx.fillText(t, p, foot + 12);
    used = p + tw / 2;
  }
  if (X.label) ctx.fillText(X.label, plot.x + plot.w / 2, foot + 30);

  // ── lines ──
  ctx.save();
  ctx.beginPath(); ctx.rect(plot.x, plot.y, plot.w, plot.h); ctx.clip();
  for (const s of spec.series) {
    const runs = [[]];
    for (let i = 0; i < s.x.length; i++) {
      if (usable(s.y[i], Y) && usable(s.x[i], X)) runs[runs.length - 1].push([sx(s.x[i]), sy(s.y[i])]);
      else if (runs[runs.length - 1].length) runs.push([]);
    }
    const base = sy(Y.log ? Y.min : Math.max(Y.min, Math.min(Y.max, 0)));
    for (const run of runs) {
      if (!run.length) continue;
      ctx.beginPath();
      run.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.strokeStyle = s.color || ink;
      ctx.lineWidth = s.width || 2;
      ctx.setLineDash(s.dash || []);
      ctx.stroke();
      if (!s.fill) continue;
      ctx.lineTo(run[run.length - 1][0], base); ctx.lineTo(run[0][0], base); ctx.closePath();
      ctx.fillStyle = s.color || ink; ctx.globalAlpha = 0.1; ctx.fill(); ctx.globalAlpha = 1;
    }
    ctx.setLineDash([]);
  }
  ctx.restore();

  // ── reference lines, then points with their names clear of one another ──
  const taken = [];                                // { x, y, w } of the labels so far
  const upright = (x, color, dash) => {
    const p = Math.round(x) + 0.5;
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(p, plot.y); ctx.lineTo(p, foot); ctx.stroke();
    ctx.setLineDash([]);
  };
  for (const v of spec.vlines || []) {
    if (!(v.x >= Math.min(X.min, X.max) && v.x <= Math.max(X.min, X.max))) continue;
    const p = sx(v.x);
    upright(p, ink2, [4, 4]);
    if (!v.label) continue;
    const tw = measure(ctx, v.label), x = p + tw + 10 > right ? p - 6 - tw / 2 : p + 6 + tw / 2;
    ctx.fillStyle = ink2;
    ctx.fillText(v.label, x, plot.y + 8);
    taken.push({ x, y: plot.y + 8, w: tw });
  }
  for (const m of spec.markers || []) {
    if (!usable(m.x, X) || !usable(m.y, Y)) continue;
    const px = sx(m.x), py = sy(m.y);
    if (px < plot.x - 1 || px > right + 1 || py < plot.y - 1 || py > foot + 1) continue;
    ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fillStyle = m.color || ink; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = surface; ctx.stroke();
    if (!m.label) continue;
    const tw = measure(ctx, m.label), dir = m.place === 'below' ? 1 : -1;
    const x = clampTo(px, tw, plot.x, right);
    let y = py + 16 * dir;
    for (let k = 0; k < 4 && taken.some((r) => Math.abs(r.x - x) < (r.w + tw) / 2 + 6 && Math.abs(r.y - y) < 14); k++) y += 14 * dir;
    y = Math.min(foot - 8, Math.max(plot.y + 8, y));
    taken.push({ x, y, w: tw });
    ctx.fillStyle = surface; ctx.globalAlpha = 0.85;
    ctx.fillRect(x - tw / 2 - 3, y - 8, tw + 6, 16);
    ctx.globalAlpha = 1; ctx.fillStyle = ink;
    ctx.fillText(m.label, x, y);
  }
  if (Number.isFinite(spec.hoverX)) {
    const p = sx(spec.hoverX);
    if (p >= plot.x && p <= right) upright(p, axis, []);
  }

  ctx.textAlign = 'left';
  legend.forEach((row, r) => {
    let x = plot.x;
    const y = 8 + r * ROW;
    for (const s of row) {
      ctx.strokeStyle = s.color || ink; ctx.lineWidth = s.width || 2; ctx.setLineDash(s.dash || []);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 20, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = ink2; ctx.fillText(s.label, x + 26, y);
      x += 26 + measure(ctx, s.label) + 16;
    }
  });
  ctx.restore();
  return { plot, sx, sy, invertX: (px) => sx.invert(px) };
}

/** Centre of a label `width` px wide near x that stays between lo and hi. */
function clampTo(x, width, lo, hi) {
  return Math.min(hi - width / 2, Math.max(lo + width / 2, x));
}

import type { AxisPaint } from "../core/ext";
import type { HoverInfo, NormalizedCategory, Rect } from "../core/types";
import { catValue, GAP_RATIO, MAX_BAR_W, topRoundedPath } from "./bar";
import type { RenderContext } from "./registry";
import { axisBase, visibleSeries } from "./registry";

/** fraction of the plot width reserved for bars/line — the rest is the % axis strip */
const PLOT_FRAC = 0.85;

interface ParetoGeom {
  order: number[];
  totals: Float64Array;
  grand: number;
}

/** categories sorted by descending total across visible series */
function paretoGeom(r: RenderContext, d: NormalizedCategory): ParetoGeom {
  const cats = d.categories.length;
  const totals = new Float64Array(cats);
  const vis = visibleSeries(d.series.length, r.hidden);
  for (const si of vis) {
    const s = d.series[si];
    if (!s) continue;
    for (let ci = 0; ci < cats; ci++) {
      const v = catValue(s, ci, r.t);
      if (Number.isFinite(v)) totals[ci] = (totals[ci] as number) + v;
    }
  }
  const order = [...Array(cats).keys()];
  order.sort((a, b) => (totals[b] as number) - (totals[a] as number) || a - b);
  let grand = 0;
  for (let i = 0; i < cats; i++) grand += totals[i] as number;
  return { order, totals, grand };
}

/** bar rect for sorted slot `k` (category `order[k]`) */
function paretoBarRect(
  r: RenderContext,
  g: ParetoGeom,
  k: number,
): { rect: Rect; ci: number; v: number } | null {
  const d = r.data;
  if (d.kind !== "category") return null;
  const cats = d.categories.length;
  if (k < 0 || k >= cats) return null;
  const pw = r.plot.w * PLOT_FRAC;
  const slot = pw / cats;
  const w = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W);
  const x = r.plot.x + slot * k + (slot - w) / 2;
  const ci = g.order[k] as number;
  const v = g.totals[ci] as number;
  const base = axisBase(r);
  const yv = r.yScale(v);
  if (!Number.isFinite(yv)) return null;
  const y = Math.min(base, yv);
  return { rect: { x, y, w, h: Math.abs(base - yv) }, ci, v };
}

export function renderPareto(r: RenderContext): void {
  if (r.data.kind !== "category") return;
  const d = r.data;
  const cats = d.categories.length;
  if (cats === 0) return;
  const ctx = r.ctx;
  const g = paretoGeom(r, d);
  const plot = r.plot;
  const pw = plot.w * PLOT_FRAC;
  const slot = pw / cats;
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.x, plot.y, plot.w, plot.h + 1);
  ctx.clip();
  // bars — batched rounded tops like the bar renderer
  const w = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W);
  const barColor = r.theme.series[0] ?? r.theme.text;
  const rounded = w >= 4;
  let path: Path2D | null = null;
  const linePts: [number, number][] = [];
  let cum = 0;
  for (let k = 0; k < cats; k++) {
    const hit = paretoBarRect(r, g, k);
    if (!hit) continue;
    const { rect, v } = hit;
    if (rect.h > 0) {
      if (rounded) {
        if (!path) path = new Path2D();
        topRoundedPath(path, rect, 3, v >= 0);
      } else {
        ctx.fillStyle = barColor;
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      }
    }
    cum += v;
    const pct = g.grand > 0 ? (cum / g.grand) * 100 : 0;
    linePts.push([
      plot.x + slot * (k + 0.5),
      plot.y + plot.h * (1 - pct / 100),
    ]);
  }
  if (path) {
    ctx.fillStyle = barColor;
    ctx.fill(path);
  }
  // cumulative-% line + dots
  if (linePts.length > 1) {
    const lineColor = r.theme.series[1] ?? r.theme.text;
    ctx.strokeStyle = lineColor;
    ctx.fillStyle = lineColor;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    linePts.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    for (const [x, y] of linePts) {
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** right-edge cumulative-% axis labels (0–100%) */
export function paretoAxes(a: AxisPaint): void {
  const pw = a.plot.w * PLOT_FRAC;
  a.ctx.font = `11px ${a.theme.fontFamily}`;
  a.ctx.fillStyle = a.theme.textMuted;
  a.ctx.textAlign = "left";
  a.ctx.textBaseline = "middle";
  for (const p of [0, 25, 50, 75, 100]) {
    const y = a.plot.y + a.plot.h * (1 - p / 100);
    a.ctx.fillText(`${p}%`, a.plot.x + pw + 6, y);
  }
}

export function hitPareto(
  r: RenderContext,
  px: number,
  py: number,
): HoverInfo | null {
  if (r.data.kind !== "category") return null;
  const d = r.data;
  const cats = d.categories.length;
  const pw = r.plot.w * PLOT_FRAC;
  if (cats === 0 || px < r.plot.x || px > r.plot.x + pw) return null;
  const g = paretoGeom(r, d);
  const slot = pw / cats;
  const k = Math.min(cats - 1, Math.max(0, Math.floor((px - r.plot.x) / slot)));
  const hit = paretoBarRect(r, g, k);
  if (!hit) return null;
  const { rect, ci, v } = hit;
  return {
    kind: "bar",
    category: d.categories[ci] ?? "",
    seriesIndex: -1,
    label: "Total",
    color: r.theme.series[0] ?? r.theme.text,
    value: v,
    px: rect.x + rect.w / 2,
    py: py >= rect.y && py <= rect.y + rect.h ? py : rect.y,
    rect,
  };
}

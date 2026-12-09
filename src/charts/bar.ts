import type { HoverInfo, NormalizedCategory, Rect } from "../core/types";
import type { RenderContext } from "./registry";
import { axisBase, visibleSeries } from "./registry";

export const MAX_BAR_W = 40;
export const GAP_RATIO = 0.2;
export const RADIUS = 3;

export function barGeometry(
  r: RenderContext,
  d: NormalizedCategory,
  catIdx: number,
  ordinal: number,
  count: number,
  value: number,
): Rect | null {
  const cats = d.categories.length;
  if (cats === 0 || count === 0) return null;
  const slot = r.plot.w / cats;
  const groupW = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W * count);
  const barW = groupW / count;
  const slotX = r.plot.x + slot * catIdx + (slot - groupW) / 2;
  const x = slotX + barW * ordinal;
  const base = axisBase(r);
  const yv = r.yScale(value);
  if (!Number.isFinite(yv)) return null;
  const y = Math.min(base, yv);
  const h = Math.abs(base - yv);
  return { x, y, w: barW, h };
}

/** append a rounded-top rect subpath — shared by topRounded and batched fills */
export function topRoundedPath(
  ctx: CanvasRenderingContext2D | Path2D,
  rect: Rect,
  rad: number,
  up: boolean,
): void {
  const { x, y, w, h } = rect;
  if (h <= 0 || w <= 0) return;
  const r = Math.min(rad, h / 2, w / 2);
  if (up) {
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h);
  } else {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function topRounded(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  rad: number,
  up: boolean,
): void {
  if (rect.h <= 0 || rect.w <= 0) return;
  ctx.beginPath();
  topRoundedPath(ctx, rect, rad, up);
  ctx.fill();
}

function stackedGeometry(
  r: RenderContext,
  d: NormalizedCategory,
  catIdx: number,
  v0: number,
  v1: number,
): Rect | null {
  const cats = d.categories.length;
  if (cats === 0) return null;
  const slot = r.plot.w / cats;
  const w = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W);
  const x = r.plot.x + slot * catIdx + (slot - w) / 2;
  const yTop = r.yScale(Math.max(v0, v1));
  const yBot = r.yScale(Math.min(v0, v1));
  if (!Number.isFinite(yTop) || !Number.isFinite(yBot)) return null;
  return { x, y: yTop, w, h: Math.abs(yBot - yTop) };
}

/** value-axis base pixel for horizontal bars (x position of zero) */
function xBase(r: RenderContext): number {
  return r.xScale(r.opts.yScale === "log" ? r.xScale.domain[0] : 0);
}

/** append a rounded value-end rect subpath — horizontal bars */
export function endRoundedPath(
  ctx: CanvasRenderingContext2D | Path2D,
  rect: Rect,
  rad: number,
  positive: boolean,
): void {
  const { x, y, w, h } = rect;
  if (h <= 0 || w <= 0) return;
  const r = Math.min(rad, w / 2, h / 2);
  if (positive) {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x, y + h);
  } else {
    ctx.moveTo(x + w, y);
    ctx.lineTo(x + r, y);
    ctx.arcTo(x, y, x, y + r, r);
    ctx.lineTo(x, y + h - r);
    ctx.arcTo(x, y + h, x + r, y + h, r);
    ctx.lineTo(x + w, y + h);
  }
  ctx.closePath();
}

export function barGeometryH(
  r: RenderContext,
  d: NormalizedCategory,
  catIdx: number,
  ordinal: number,
  count: number,
  value: number,
): Rect | null {
  const cats = d.categories.length;
  if (cats === 0 || count === 0) return null;
  const slot = r.plot.h / cats;
  const groupH = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W * count);
  const barH = groupH / count;
  const slotY = r.plot.y + slot * catIdx + (slot - groupH) / 2;
  const y = slotY + barH * ordinal;
  const base = xBase(r);
  const xv = r.xScale(value);
  if (!Number.isFinite(xv)) return null;
  const x = Math.min(base, xv);
  return { x, y, w: Math.abs(base - xv), h: barH };
}

function stackedGeometryH(
  r: RenderContext,
  d: NormalizedCategory,
  catIdx: number,
  v0: number,
  v1: number,
): Rect | null {
  const cats = d.categories.length;
  if (cats === 0) return null;
  const slot = r.plot.h / cats;
  const h = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W);
  const y = r.plot.y + slot * catIdx + (slot - h) / 2;
  const x0 = r.xScale(Math.min(v0, v1));
  const x1 = r.xScale(Math.max(v0, v1));
  if (!Number.isFinite(x0) || !Number.isFinite(x1)) return null;
  return { x: Math.min(x0, x1), y, w: Math.abs(x1 - x0), h };
}

/** value-end x for hover anchoring — negative bars end on the left */
function vendX(rect: Rect, v: number): number {
  return Number.isFinite(v) && v < 0 ? rect.x : rect.x + rect.w;
}

/** animated category value; NaN = missing datum */
export function catValue(
  s: { values: Float64Array; prevValues: Float64Array | null },
  ci: number,
  t: number,
): number {
  const cur = s.values[ci] as number;
  if (!Number.isFinite(cur)) return NaN;
  if (t >= 1) return cur;
  const pv = s.prevValues?.[ci] as number;
  const prev = Number.isFinite(pv) ? pv : 0;
  return prev + (cur - prev) * t;
}

/** transposed {@link renderBar} — `horizontal: true` */
function renderBarH(r: RenderContext): void {
  if (r.data.kind !== "category") return;
  const d = r.data;
  const ctx = r.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.plot.x, r.plot.y, r.plot.w, r.plot.h + 1);
  ctx.clip();
  const cats = d.categories.length;
  const slot = r.plot.h / Math.max(1, cats);
  const vis = visibleSeries(d.series.length, r.hidden);
  if (r.opts.stacked) {
    const h = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W);
    for (let ci = 0; ci < cats; ci++) {
      const y = r.plot.y + slot * ci + (slot - h) / 2;
      let pos = 0;
      let neg = 0;
      for (const si of vis) {
        const s = d.series[si];
        if (!s) continue;
        const v = catValue(s, ci, r.t);
        if (!Number.isFinite(v)) continue;
        const v0 = v >= 0 ? pos : neg + v;
        const v1 = v >= 0 ? pos + v : neg;
        if (v >= 0) pos = v1;
        else neg = v0;
        const x0 = r.xScale(Math.min(v0, v1));
        const w = Math.abs(r.xScale(Math.max(v0, v1)) - x0);
        if (w <= 0 || !Number.isFinite(w)) continue;
        ctx.fillStyle = s.color;
        ctx.fillRect(x0, y, w, h);
      }
    }
  } else {
    const groupH = Math.min(
      slot * (1 - GAP_RATIO),
      MAX_BAR_W * Math.max(1, vis.length),
    );
    const barH = groupH / Math.max(1, vis.length);
    const base = xBase(r);
    const rounded = barH >= 4;
    let path: Path2D | null = null;
    for (let oi = 0; oi < vis.length; oi++) {
      const s = d.series[vis[oi] as number];
      if (!s) continue;
      ctx.fillStyle = s.color;
      if (!rounded) {
        for (let ci = 0; ci < cats; ci++) {
          const v = catValue(s, ci, r.t);
          if (!Number.isFinite(v)) continue;
          const y = r.plot.y + slot * ci + (slot - groupH) / 2 + barH * oi;
          const xv = r.xScale(v);
          if (!Number.isFinite(xv)) continue;
          const x = Math.min(base, xv);
          const w = Math.abs(base - xv);
          if (w <= 0) continue;
          ctx.fillRect(x, y, w, barH);
        }
        continue;
      }
      for (let ci = 0; ci < cats; ci++) {
        const v = catValue(s, ci, r.t);
        if (!Number.isFinite(v)) continue;
        const y = r.plot.y + slot * ci + (slot - groupH) / 2 + barH * oi;
        const xv = r.xScale(v);
        if (!Number.isFinite(xv)) continue;
        const x = Math.min(base, xv);
        const w = Math.abs(base - xv);
        if (w <= 0) continue;
        if (!path) path = new Path2D();
        endRoundedPath(path, { x, y, w, h: barH }, RADIUS, v >= 0);
      }
      if (path) {
        ctx.fill(path);
        path = null;
      }
    }
  }
  ctx.restore();
}

export function renderBar(r: RenderContext): void {
  if (r.data.kind !== "category") return;
  if (r.opts.horizontal === true) {
    renderBarH(r);
    return;
  }
  const d = r.data;
  const ctx = r.ctx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.plot.x, r.plot.y, r.plot.w, r.plot.h + 1);
  ctx.clip();
  const cats = d.categories.length;
  const slot = r.plot.w / Math.max(1, cats);
  const vis = visibleSeries(d.series.length, r.hidden);
  if (r.opts.stacked) {
    const w = Math.min(slot * (1 - GAP_RATIO), MAX_BAR_W);
    for (let ci = 0; ci < cats; ci++) {
      const x = r.plot.x + slot * ci + (slot - w) / 2;
      let pos = 0;
      let neg = 0;
      for (const si of vis) {
        const s = d.series[si];
        if (!s) continue;
        const v = catValue(s, ci, r.t);
        if (!Number.isFinite(v)) continue;
        const v0 = v >= 0 ? pos : neg + v;
        const v1 = v >= 0 ? pos + v : neg;
        if (v >= 0) pos = v1;
        else neg = v0;
        const yTop = r.yScale(Math.max(v0, v1));
        const h = Math.abs(r.yScale(Math.min(v0, v1)) - yTop);
        if (h <= 0 || !Number.isFinite(h)) continue;
        ctx.fillStyle = s.color;
        ctx.fillRect(x, yTop, w, h);
      }
    }
  } else {
    const groupW = Math.min(
      slot * (1 - GAP_RATIO),
      MAX_BAR_W * Math.max(1, vis.length),
    );
    const barW = groupW / Math.max(1, vis.length);
    const base = axisBase(r);
    const rounded = barW >= 4;
    let path: Path2D | null = null;
    for (let oi = 0; oi < vis.length; oi++) {
      const s = d.series[vis[oi] as number];
      if (!s) continue;
      ctx.fillStyle = s.color;
      if (!rounded) {
        for (let ci = 0; ci < cats; ci++) {
          const v = catValue(s, ci, r.t);
          if (!Number.isFinite(v)) continue;
          const x = r.plot.x + slot * ci + (slot - groupW) / 2 + barW * oi;
          const yv = r.yScale(v);
          if (!Number.isFinite(yv)) continue;
          const y = Math.min(base, yv);
          const h = Math.abs(base - yv);
          if (h <= 0) continue;
          ctx.fillRect(x, y, barW, h);
        }
        continue;
      }
      for (let ci = 0; ci < cats; ci++) {
        const v = catValue(s, ci, r.t);
        if (!Number.isFinite(v)) continue;
        const x = r.plot.x + slot * ci + (slot - groupW) / 2 + barW * oi;
        const yv = r.yScale(v);
        if (!Number.isFinite(yv)) continue;
        const y = Math.min(base, yv);
        const h = Math.abs(base - yv);
        if (h <= 0) continue;
        if (!path) path = new Path2D();
        topRoundedPath(path, { x, y, w: barW, h }, RADIUS, v >= 0);
      }
      if (path) {
        ctx.fill(path);
        path = null;
      }
    }
  }
  ctx.restore();
}

/** transposed {@link hitBar} — `horizontal: true` */
function hitBarH(r: RenderContext, px: number, py: number): HoverInfo | null {
  if (r.data.kind !== "category") return null;
  const d = r.data;
  const cats = d.categories.length;
  if (cats === 0 || py < r.plot.y || py > r.plot.y + r.plot.h) return null;
  const cat = Math.min(
    cats - 1,
    Math.max(0, Math.floor(((py - r.plot.y) / r.plot.h) * cats)),
  );
  const vis = visibleSeries(d.series.length, r.hidden);
  const barHit = (
    s: { label: string; color: string; values: Float64Array },
    si: number,
    rect: Rect,
    v: number,
  ): HoverInfo => ({
    kind: "bar",
    category: d.categories[cat] ?? "",
    seriesIndex: si,
    label: s.label,
    color: s.color,
    value: Number.isFinite(v) ? v : 0,
    px: px >= rect.x && px <= rect.x + rect.w ? px : vendX(rect, v),
    py: rect.y + rect.h / 2,
    rect,
  });
  if (r.opts.stacked) {
    let pos = 0;
    let neg = 0;
    for (const si of vis) {
      const s = d.series[si];
      if (!s) continue;
      const v = s.values[cat] as number;
      if (!Number.isFinite(v)) continue;
      const v0 = v >= 0 ? pos : neg + v;
      const v1 = v >= 0 ? pos + v : neg;
      if (v >= 0) pos = v1;
      else neg = v0;
      const rect = stackedGeometryH(r, d, cat, v0, v1);
      if (
        rect &&
        py >= rect.y &&
        py <= rect.y + rect.h &&
        px >= rect.x &&
        px <= rect.x + rect.w
      ) {
        return barHit(s, si, rect, v);
      }
    }
    // hover in slot but not on a segment: report nearest top segment
    const last = vis[vis.length - 1];
    const s0 = last != null ? d.series[last] : null;
    if (!s0 || last == null) return null;
    const rect = stackedGeometryH(r, d, cat, 0, pos);
    if (!rect) return null;
    const v = s0.values[cat] as number;
    return barHit(s0, last, rect, v);
  }
  for (let oi = 0; oi < vis.length; oi++) {
    const si = vis[oi] as number;
    const s = d.series[si];
    if (!s) continue;
    const rect = barGeometryH(r, d, cat, oi, vis.length, s.values[cat] ?? NaN);
    if (rect && py >= rect.y && py <= rect.y + rect.h) {
      const inside = px >= rect.x && px <= rect.x + rect.w;
      const v = s.values[cat] as number;
      return {
        kind: "bar",
        category: d.categories[cat] ?? "",
        seriesIndex: si,
        label: s.label,
        color: s.color,
        value: Number.isFinite(v) ? v : 0,
        px: inside ? px : vendX(rect, v),
        py: rect.y + rect.h / 2,
        rect,
      };
    }
  }
  const first = vis[0];
  const s = first != null ? d.series[first] : null;
  const rect =
    s && first != null
      ? barGeometryH(r, d, cat, 0, vis.length, s.values[cat] ?? NaN)
      : null;
  if (!s || !rect || first == null) return null;
  const v = s.values[cat] as number;
  return {
    kind: "bar",
    category: d.categories[cat] ?? "",
    seriesIndex: first,
    label: s.label,
    color: s.color,
    value: Number.isFinite(v) ? v : 0,
    px: vendX(rect, v),
    py: r.plot.y + (r.plot.h / cats) * (cat + 0.5),
    rect,
  };
}

export function hitBar(
  r: RenderContext,
  px: number,
  py: number,
): HoverInfo | null {
  if (r.data.kind !== "category") return null;
  if (r.opts.horizontal === true) return hitBarH(r, px, py);
  const d = r.data;
  const cats = d.categories.length;
  if (cats === 0 || px < r.plot.x || px > r.plot.x + r.plot.w) return null;
  const cat = Math.min(
    cats - 1,
    Math.max(0, Math.floor(((px - r.plot.x) / r.plot.w) * cats)),
  );
  const vis = visibleSeries(d.series.length, r.hidden);
  if (r.opts.stacked) {
    let pos = 0;
    let neg = 0;
    for (const si of vis) {
      const s = d.series[si];
      if (!s) continue;
      const v = s.values[cat] as number;
      if (!Number.isFinite(v)) continue;
      const v0 = v >= 0 ? pos : neg + v;
      const v1 = v >= 0 ? pos + v : neg;
      if (v >= 0) pos = v1;
      else neg = v0;
      const rect = stackedGeometry(r, d, cat, v0, v1);
      if (
        rect &&
        px >= rect.x &&
        px <= rect.x + rect.w &&
        py >= rect.y &&
        py <= rect.y + rect.h
      ) {
        return {
          kind: "bar",
          category: d.categories[cat] ?? "",
          seriesIndex: si,
          label: s.label,
          color: s.color,
          value: v,
          px: rect.x + rect.w / 2,
          py,
          rect,
        };
      }
    }
    // hover in slot but not on a segment: report nearest top segment
    const last = vis[vis.length - 1];
    const s0 = last != null ? d.series[last] : null;
    if (!s0) return null;
    const rect = stackedGeometry(r, d, cat, 0, pos);
    if (!rect) return null;
    const v = s0.values[cat] as number;
    return {
      kind: "bar",
      category: d.categories[cat] ?? "",
      seriesIndex: last as number,
      label: s0.label,
      color: s0.color,
      value: Number.isFinite(v) ? v : 0,
      px: rect.x + rect.w / 2,
      py: rect.y,
      rect,
    };
  }
  for (let oi = 0; oi < vis.length; oi++) {
    const si = vis[oi] as number;
    const s = d.series[si];
    if (!s) continue;
    const rect = barGeometry(r, d, cat, oi, vis.length, s.values[cat] ?? NaN);
    if (rect && px >= rect.x && px <= rect.x + rect.w) {
      const inside = py >= rect.y && py <= rect.y + rect.h;
      const v = s.values[cat] as number;
      return {
        kind: "bar",
        category: d.categories[cat] ?? "",
        seriesIndex: si,
        label: s.label,
        color: s.color,
        value: Number.isFinite(v) ? v : 0,
        px: rect.x + rect.w / 2,
        py: inside ? py : rect.y,
        rect,
      };
    }
  }
  const first = vis[0];
  const s = first != null ? d.series[first] : null;
  const rect =
    s && first != null
      ? barGeometry(r, d, cat, 0, vis.length, s.values[cat] ?? NaN)
      : null;
  if (!s || !rect || first == null) return null;
  const v = s.values[cat] as number;
  return {
    kind: "bar",
    category: d.categories[cat] ?? "",
    seriesIndex: first,
    label: s.label,
    color: s.color,
    value: Number.isFinite(v) ? v : 0,
    px: r.plot.x + (r.plot.w / cats) * (cat + 0.5),
    py: rect.y,
    rect,
  };
}

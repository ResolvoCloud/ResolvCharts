import { withAlpha } from "../core/color";
import { hitXY } from "./line";
import type { RenderContext } from "./registry";
import { isXY } from "./registry";

/** pooled pixel-x map shared across series — consumed within the call */
let pxScratch = new Float32Array(0);

/**
 * Dense-mode column buckets: when visible points exceed ~4 per pixel
 * column, individual arcs are invisible anyway — keep the min-y and max-y
 * point per column (plus the largest-radius point for bubble) and draw at
 * most a few markers per column. Sparse data renders every point exactly.
 */
const DENSE_PER_COL = 4;
let colIdx = new Int32Array(0);
let colIdx2 = new Int32Array(0);
let colY = new Float32Array(0);
let colY2 = new Float32Array(0);

function ensureCols(cols: number): void {
  if (colIdx.length < cols) {
    colIdx = new Int32Array(cols);
    colIdx2 = new Int32Array(cols);
    colY = new Float32Array(cols);
    colY2 = new Float32Array(cols);
  }
}

/** first index i with xs[i] >= v (xs sorted ascending) */
function lowerBound(xs: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((xs[mid] as number) < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface Affine {
  kx: number;
  bx: number;
  ky: number;
  by: number;
  fallback: number;
}

function scatterAffine(r: RenderContext): Affine {
  const lb = r.opts.logBase ?? 10;
  const invL = 1 / Math.log(lb);
  const logX = r.opts.xScale === "log";
  const logY = r.opts.yScale === "log";
  const xd = r.xScale.domain;
  const xr = r.xScale.range;
  const xd0 = logX ? Math.log(xd[0]) * invL : xd[0];
  const xd1 = logX ? Math.log(xd[1]) * invL : xd[1];
  const yd = r.yScale.domain;
  const yr = r.yScale.range;
  const yd0 = logY ? Math.log(yd[0]) * invL : yd[0];
  const yd1 = logY ? Math.log(yd[1]) * invL : yd[1];
  const kx = (xr[1] - xr[0]) / (xd1 - xd0 || 1);
  const ky = (yr[1] - yr[0]) / (yd1 - yd0 || 1);
  return {
    kx,
    bx: xr[0] - xd0 * kx,
    ky,
    by: yr[0] - yd0 * ky,
    fallback: logY ? Math.log(r.yScale.domain[0]) * invL : r.yScale.domain[0],
  };
}

/**
 * Scatter renderer hot loop: shared pooled x map, visible-domain window via
 * binary search, inlined affine scale math (log axes run on the cached
 * display-space arrays), and pixel-column bucketing when points are dense
 * enough that per-point arcs are sub-pixel anyway.
 */
export function renderScatter(r: RenderContext): void {
  if (!isXY(r.data)) return;
  const d = r.data;
  const n = d.n;
  if (n === 0) return;
  const ctx = r.ctx;
  const t = r.t;
  const lerp = t < 1;
  const logX = r.opts.xScale === "log";
  const logY = r.opts.yScale === "log";
  // x map input: raw sortedX, or its log_b display-space twin under log-x
  const xsMap = (logX && d.sortedXLog ? d.sortedXLog : d.sortedX).subarray(
    0,
    n,
  );
  const xsRaw = d.sortedX.subarray(0, n);
  const af = scatterAffine(r);
  // visible index window on raw x (same ordering as the log-space map)
  const xd = r.xScale.domain;
  const span = Math.abs(xd[1] - xd[0]) || 1;
  const i0 = lowerBound(xsRaw, xd[0] - 1e-9 * span);
  const i1 = lowerBound(xsRaw, xd[1] + 1e-9 * span);
  const w = i1 - i0;
  if (pxScratch.length < w) pxScratch = new Float32Array(Math.max(1, w));
  const pxs = pxScratch;
  for (let i = 0; i < w; i++) {
    pxs[i] = af.bx + (xsMap[i0 + i] as number) * af.kx;
  }
  const cols = Math.max(1, Math.ceil(r.plot.w));
  const dense = w > cols * DENSE_PER_COL;
  if (dense) ensureCols(cols);
  // markers fully outside the clip rect can't contribute pixels
  const yPad = r.plot.y - 3;
  const yMax = r.plot.y + r.plot.h + 3;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.plot.x, r.plot.y, r.plot.w, r.plot.h);
  ctx.clip();
  for (let si = 0; si < d.series.length; si++) {
    if (r.hidden.has(si)) continue;
    const s = d.series[si];
    if (!s) continue;
    const ys = logY && s.yLog ? s.yLog : s.y;
    const prev = ys === s.y ? s.prevY : (s.prevYLog ?? null);
    ctx.fillStyle = withAlpha(s.color, 0.65);
    ctx.beginPath();
    if (dense) {
      colIdx.fill(-1, 0, cols);
      colIdx2.fill(-1, 0, cols);
      for (let i = 0; i < w; i++) {
        const x = pxs[i] as number;
        if (!Number.isFinite(x)) continue;
        const col = Math.floor(x - r.plot.x);
        if (col < 0 || col >= cols) continue;
        let yv = ys[i0 + i] as number;
        if (!Number.isFinite(yv)) continue;
        if (lerp) {
          const pv = prev ? (prev[i0 + i] as number) : NaN;
          const p = Number.isFinite(pv) ? pv : af.fallback;
          yv = p + (yv - p) * t;
        }
        const yp = af.by + yv * af.ky;
        if (!Number.isFinite(yp) || yp < yPad || yp > yMax) continue;
        if ((colIdx[col] as number) < 0 || yp < (colY[col] as number)) {
          colIdx[col] = i;
          colY[col] = yp;
        }
        if ((colIdx2[col] as number) < 0 || yp > (colY2[col] as number)) {
          colIdx2[col] = i;
          colY2[col] = yp;
        }
      }
      for (let c = 0; c < cols; c++) {
        const a = colIdx[c] as number;
        if (a >= 0) {
          const x = pxs[a] as number;
          const yp = colY[c] as number;
          ctx.moveTo(x + 2.5, yp);
          ctx.arc(x, yp, 2.5, 0, Math.PI * 2);
        }
        const b = colIdx2[c] as number;
        if (b >= 0 && b !== a) {
          const x = pxs[b] as number;
          const yp = colY2[c] as number;
          ctx.moveTo(x + 2.5, yp);
          ctx.arc(x, yp, 2.5, 0, Math.PI * 2);
        }
      }
    } else {
      for (let i = 0; i < w; i++) {
        const x = pxs[i] as number;
        if (!Number.isFinite(x)) continue;
        let yv = ys[i0 + i] as number;
        if (!Number.isFinite(yv)) continue;
        if (lerp) {
          const pv = prev ? (prev[i0 + i] as number) : NaN;
          const p = Number.isFinite(pv) ? pv : af.fallback;
          yv = p + (yv - p) * t;
        }
        const yp = af.by + yv * af.ky;
        if (!Number.isFinite(yp) || yp < yPad || yp > yMax) continue;
        ctx.moveTo(x + 2.5, yp);
        ctx.arc(x, yp, 2.5, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }
  ctx.restore();
}

export { hitXY as hitScatter };

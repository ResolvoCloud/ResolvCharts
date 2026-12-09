import { withAlpha } from "../core/color";
import { hitXY } from "./line";
import type { RenderContext } from "./registry";
import { isXY } from "./registry";

/** pooled pixel-x map shared across series — consumed within the call */
let pxScratch = new Float32Array(0);

/**
 * Dense-mode column buckets (same policy as renderScatter): above ~4
 * visible points per pixel column keep the min-y, max-y and largest-radius
 * point per column — at most 3 markers per column regardless of n.
 */
const DENSE_PER_COL = 4;
let colIdx = new Int32Array(0);
let colIdx2 = new Int32Array(0);
let colIdx3 = new Int32Array(0);
let colY = new Float32Array(0);
let colY2 = new Float32Array(0);
let colR = new Float32Array(0);

function ensureCols(cols: number): void {
  if (colIdx.length < cols) {
    colIdx = new Int32Array(cols);
    colIdx2 = new Int32Array(cols);
    colIdx3 = new Int32Array(cols);
    colY = new Float32Array(cols);
    colY2 = new Float32Array(cols);
    colR = new Float32Array(cols);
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

const MIN_R = 3;
const MAX_R = 16;

/**
 * Bubble chart: scatter points sized by each series' `r` channel, mapped
 * linearly to [MIN_R, MAX_R] px across the dataset's radius extent.
 * Same hot-loop structure as renderScatter: pooled shared x map, visible
 * window via binary search, inlined affine scale math, column bucketing
 * when dense.
 */
export function renderBubble(r: RenderContext): void {
  if (!isXY(r.data)) return;
  const d = r.data;
  const n = d.n;
  if (n === 0) return;
  const ctx = r.ctx;
  const t = r.t;
  const lerp = t < 1;
  const lb = r.opts.logBase ?? 10;
  const invL = 1 / Math.log(lb);
  const logX = r.opts.xScale === "log";
  const logY = r.opts.yScale === "log";
  let lo = Infinity;
  let hi = -Infinity;
  for (let si = 0; si < d.series.length; si++) {
    if (r.hidden.has(si)) continue;
    const rr = d.series[si]?.r;
    if (!rr) continue;
    for (let i = 0; i < n; i++) {
      const v = rr[i] as number;
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (lo === Infinity) {
    lo = 0;
    hi = 1;
  }
  const span = hi - lo || 1;
  const grow = lerp ? t : 1;
  const rad = (v: number) =>
    (MIN_R + ((v - lo) / span) * (MAX_R - MIN_R)) * grow;
  // x map input: raw sortedX, or its log_b display-space twin under log-x
  const xsMap = (logX && d.sortedXLog ? d.sortedXLog : d.sortedX).subarray(
    0,
    n,
  );
  const xsRaw = d.sortedX.subarray(0, n);
  const xd = r.xScale.domain;
  const xr = r.xScale.range;
  const xd0 = logX ? Math.log(xd[0]) * invL : xd[0];
  const xd1 = logX ? Math.log(xd[1]) * invL : xd[1];
  const kx = (xr[1] - xr[0]) / (xd1 - xd0 || 1);
  const bx = xr[0] - xd0 * kx;
  const yd = r.yScale.domain;
  const yr = r.yScale.range;
  const yd0 = logY ? Math.log(yd[0]) * invL : yd[0];
  const yd1 = logY ? Math.log(yd[1]) * invL : yd[1];
  const ky = (yr[1] - yr[0]) / (yd1 - yd0 || 1);
  const by = yr[0] - yd0 * ky;
  const fallback = logY
    ? Math.log(r.yScale.domain[0]) * invL
    : r.yScale.domain[0];
  const xSpan = Math.abs(xd[1] - xd[0]) || 1;
  const i0 = lowerBound(xsRaw, xd[0] - 1e-9 * xSpan);
  const i1 = lowerBound(xsRaw, xd[1] + 1e-9 * xSpan);
  const w = i1 - i0;
  if (pxScratch.length < w) pxScratch = new Float32Array(Math.max(1, w));
  const pxs = pxScratch;
  for (let i = 0; i < w; i++) {
    pxs[i] = bx + (xsMap[i0 + i] as number) * kx;
  }
  const cols = Math.max(1, Math.ceil(r.plot.w));
  const dense = w > cols * DENSE_PER_COL;
  if (dense) ensureCols(cols);
  const yPad = r.plot.y - MAX_R - 1;
  const yMax = r.plot.y + r.plot.h + MAX_R + 1;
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
    const rr = s.r;
    ctx.fillStyle = withAlpha(s.color, 0.45);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (dense) {
      colIdx.fill(-1, 0, cols);
      colIdx2.fill(-1, 0, cols);
      colIdx3.fill(-1, 0, cols);
      for (let i = 0; i < w; i++) {
        const x = pxs[i] as number;
        if (!Number.isFinite(x)) continue;
        const col = Math.floor(x - r.plot.x);
        if (col < 0 || col >= cols) continue;
        let yv = ys[i0 + i] as number;
        if (!Number.isFinite(yv)) continue;
        if (lerp) {
          const pv = prev ? (prev[i0 + i] as number) : NaN;
          const p = Number.isFinite(pv) ? pv : fallback;
          yv = p + (yv - p) * t;
        }
        const yp = by + yv * ky;
        if (!Number.isFinite(yp) || yp < yPad || yp > yMax) continue;
        if ((colIdx[col] as number) < 0 || yp < (colY[col] as number)) {
          colIdx[col] = i;
          colY[col] = yp;
        }
        if ((colIdx2[col] as number) < 0 || yp > (colY2[col] as number)) {
          colIdx2[col] = i;
          colY2[col] = yp;
        }
        const rv = rr ? (rr[i0 + i] as number) : lo + span / 2;
        const pr = rad(rv);
        if (
          pr > 0 &&
          ((colIdx3[col] as number) < 0 || pr > (colR[col] as number))
        ) {
          colIdx3[col] = i;
          colR[col] = pr;
        }
      }
      const draw = (idx: number, yp?: number) => {
        if (idx < 0) return;
        const x = pxs[idx] as number;
        let py = yp;
        if (py == null) {
          let yv = ys[i0 + idx] as number;
          if (lerp) {
            const pv = prev ? (prev[i0 + idx] as number) : NaN;
            const p = Number.isFinite(pv) ? pv : fallback;
            yv = p + (yv - p) * t;
          }
          py = by + yv * ky;
        }
        const rv = rr ? (rr[i0 + idx] as number) : lo + span / 2;
        const pr = rad(rv);
        if (!Number.isFinite(py) || !(pr > 0)) return;
        ctx.moveTo(x + pr, py);
        ctx.arc(x, py, pr, 0, Math.PI * 2);
      };
      for (let c = 0; c < cols; c++) {
        const a = colIdx[c] as number;
        const b = colIdx2[c] as number;
        const e = colIdx3[c] as number;
        draw(a, colY[c]);
        if (b !== a) draw(b, colY2[c]);
        if (e !== a && e !== b) draw(e);
      }
    } else {
      for (let i = 0; i < w; i++) {
        const x = pxs[i] as number;
        if (!Number.isFinite(x)) continue;
        let yv = ys[i0 + i] as number;
        if (!Number.isFinite(yv)) continue;
        if (lerp) {
          const pv = prev ? (prev[i0 + i] as number) : NaN;
          const p = Number.isFinite(pv) ? pv : fallback;
          yv = p + (yv - p) * t;
        }
        const yp = by + yv * ky;
        const pr = rad(rr ? (rr[i0 + i] as number) : lo + span / 2);
        if (!Number.isFinite(yp) || !(pr > 0) || yp < yPad || yp > yMax)
          continue;
        ctx.moveTo(x + pr, yp);
        ctx.arc(x, yp, pr, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export { hitXY as hitBubble };

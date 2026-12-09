import { withAlpha } from "../core/color";
import { decimateSeriesPx, mapSeriesPx } from "../core/decimate";
import { nearestIndex } from "../core/hit";
import type { HoverInfo } from "../core/types";
import type { RenderContext } from "./registry";
import { eachRun, isXY, segView, traceCurve } from "./registry";

/** fraction of the tween the trailing edge lags behind the leading point */
export const FLOW_RIPPLE = 0.35;

export interface BuiltPath {
  path: Path2D;
  /** pixel x of the first drawn point (area fill edge) */
  firstX: number;
  /** pixel x of the last drawn point */
  lastX: number;
  /** pixel y of the last drawn point */
  lastY: number;
}

/**
 * Materialize one series as interleaved [x, y] pixel pairs: scales to pixel
 * space, lerps y while animating, and M4-decimates when points exceed ~1.5x
 * the plot width. Shared by the Canvas2D path builder and the WebGPU backend.
 * NaN y values mark data gaps — {@link traceCurve}/{@link eachRun} split on
 * them.
 */
export function seriesPoints(
  r: RenderContext,
  s: {
    y: Float64Array;
    prevY: Float64Array | null;
    hasGaps?: boolean | undefined;
    gapIdx?: number[] | undefined;
    yLog?: Float64Array | undefined;
    prevYLog?: Float64Array | null;
  },
  yFallback?: number,
): Float32Array {
  const d = r.data;
  if (!isXY(d)) throw new Error("unreachable");
  const n = d.n;
  if (n === 0) return new Float32Array(0);
  let fb = yFallback ?? r.yScale.domain[0];
  const flow = r.opts.flow ? FLOW_RIPPLE : 0;
  const lb = r.opts.logBase ?? 10;
  const logX = r.opts.xScale === "log";
  const logY = r.opts.yScale === "log";
  const logs =
    logX || logY
      ? { x: logX ? lb : undefined, y: logY ? lb : undefined }
      : undefined;
  // cached display-space arrays — the decimator runs pure affine on them.
  // Channels may be over-allocated (capacity ≥ n) — subarray views bound the
  // decimator's min-length scan to the logical point count.
  const xsRaw = logX && d.sortedXLog ? d.sortedXLog : d.sortedX;
  const ysRaw = logY && s.yLog ? s.yLog : s.y;
  const prevRaw = ysRaw === s.y ? s.prevY : (s.prevYLog ?? null);
  const pre = logs ? { x: xsRaw !== d.sortedX, y: ysRaw !== s.y } : undefined;
  if (pre?.y && fb > 0) fb = Math.log(fb) / Math.log(lb);
  const gaps = s.hasGaps === true;
  const xs = xsRaw.subarray(0, n);
  const ys = ysRaw.subarray(0, n);
  const prev = prevRaw ? prevRaw.subarray(0, n) : null;
  return n > r.plot.w * 1.5
    ? decimateSeriesPx(
        xs,
        ys,
        prev,
        r.t,
        fb,
        r.xScale,
        r.yScale,
        r.plot.w,
        flow,
        logs,
        gaps,
        s.gapIdx,
        pre,
      )
    : mapSeriesPx(
        xs,
        ys,
        prev,
        r.t,
        fb,
        r.xScale,
        r.yScale,
        flow,
        logs,
        gaps,
        pre,
      );
}

export function buildPath(
  r: RenderContext,
  s: { y: Float64Array; prevY: Float64Array | null },
  yFallback?: number,
): BuiltPath {
  const path = new Path2D();
  const pts = seriesPoints(r, s, yFallback);
  const dn = pts.length / 2;
  if (dn === 0) return { path, firstX: 0, lastX: 0, lastY: 0 };
  traceCurve(path, pts, dn, r.opts.curve ?? "linear", false, r.opts.tension);
  let firstX = 0;
  let lastX = 0;
  let lastY = 0;
  let seen = false;
  eachRun(pts, dn, (start, count) => {
    if (!seen) {
      firstX = pts[2 * start] as number;
      seen = true;
    }
    lastX = pts[2 * (start + count) - 2] as number;
    lastY = pts[2 * (start + count) - 1] as number;
  });
  return { path, firstX, lastX, lastY };
}

/** Fill the area under a points array down to `base` — one closed subpath per finite run. */
export function fillRuns(
  r: RenderContext,
  path: Path2D,
  pts: Float32Array,
  base: number,
): void {
  const n = pts.length / 2;
  const curve = r.opts.curve ?? "linear";
  if (curve === "linear") {
    // fused single pass — moveTo a run, lineTo through it, close at its end
    let started = false;
    let firstX = 0;
    let lastX = 0;
    for (let i = 0; i < n; i++) {
      const y = pts[2 * i + 1] as number;
      const x = pts[2 * i] as number;
      if (!Number.isFinite(y)) {
        if (started) {
          path.lineTo(lastX, base);
          path.lineTo(firstX, base);
          path.closePath();
          started = false;
        }
        continue;
      }
      if (!started) {
        path.moveTo(x, y);
        firstX = x;
        started = true;
      } else {
        path.lineTo(x, y);
      }
      lastX = x;
    }
    if (started) {
      path.lineTo(lastX, base);
      path.lineTo(firstX, base);
      path.closePath();
    }
    return;
  }
  eachRun(pts, n, (start, count) => {
    traceCurve(
      path,
      segView(pts, start, count),
      count,
      curve,
      false,
      r.opts.tension,
    );
    path.lineTo(pts[2 * (start + count) - 2] as number, base);
    path.lineTo(pts[2 * start] as number, base);
    path.closePath();
  });
}

/**
 * Pooled scratch for {@link renderStackedArea}: six Float64 channels
 * (pos/neg cumulative stacks for current + previous frames, plus the two
 * lerped band edges) and six Float32 channels (top/bottom pixel pairs and
 * the reversed bottom edge). Grow-only; single-threaded use.
 */
let saF64 = new Float64Array(0);
let saF32 = new Float32Array(0);

function saScratch(n: number): {
  pos: Float64Array;
  neg: Float64Array;
  pPos: Float64Array;
  pNeg: Float64Array;
  eIn: Float64Array;
  eOut: Float64Array;
  top: Float32Array;
  bot: Float32Array;
  rev: Float32Array;
} {
  if (saF64.length < 6 * n) saF64 = new Float64Array(6 * n);
  if (saF32.length < 6 * n) saF32 = new Float32Array(6 * n);
  const h = n;
  return {
    pos: saF64.subarray(0, h),
    neg: saF64.subarray(h, 2 * h),
    pPos: saF64.subarray(2 * h, 3 * h),
    pNeg: saF64.subarray(3 * h, 4 * h),
    eIn: saF64.subarray(4 * h, 5 * h),
    eOut: saF64.subarray(5 * h, 6 * h),
    top: saF32.subarray(0, 2 * h),
    bot: saF32.subarray(2 * h, 4 * h),
    rev: saF32.subarray(4 * h, 6 * h),
  };
}

/**
 * Stacked area (`type: "area"`, `stacked: true`): each visible series is
 * banded between its own cumulative edge and the running stack below it.
 * Positive and negative values accumulate into separate stacks. Edges are
 * lerped per point (honoring `flow`) so setData morphs and append ripples
 * animate like unstacked areas. Log y is unsupported — the module falls
 * back to {@link renderLine}. Unlike unstacked series this path is not
 * decimated: both band edges must share point indices.
 */
export function renderStackedArea(r: RenderContext): void {
  if (!isXY(r.data)) return;
  const d = r.data;
  const n = d.n;
  if (n === 0) return;
  const ctx = r.ctx;
  const S = saScratch(n);
  S.pos.fill(0);
  S.neg.fill(0);
  S.pPos.fill(0);
  S.pNeg.fill(0);
  const t = r.t;
  const flow = r.opts.flow ? FLOW_RIPPLE : 0;
  const inv = n > 1 ? flow / (n - 1) : 0;
  const f1 = 1 + flow;
  const logX = r.opts.xScale === "log";
  const lb = r.opts.logBase ?? 10;
  const xsRaw = logX && d.sortedXLog ? d.sortedXLog : d.sortedX;
  const xs = xsRaw.subarray(0, n);
  const logs = logX ? { x: lb } : undefined;
  const pre = logX && xsRaw !== d.sortedX ? { x: true } : undefined;
  const fb = r.yScale.domain[0];
  const curve = r.opts.curve ?? "linear";
  const tension = r.opts.tension;
  const plot = r.plot;
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.x, plot.y, plot.w, plot.h + 1);
  ctx.clip();
  const py0 = plot.y;
  const py1 = plot.y + plot.h;
  for (let si = 0; si < d.series.length; si++) {
    if (r.hidden.has(si)) continue;
    const s = d.series[si];
    if (!s) continue;
    const y = s.y;
    const prev = s.prevY;
    // pass 1: lerped band edges in value space + running cumulative stacks
    for (let i = 0; i < n; i++) {
      const v = y[i] as number;
      const pv = prev ? (prev[i] as number) : v;
      const pOk = Number.isFinite(pv);
      if (!Number.isFinite(v)) {
        S.eIn[i] = NaN;
        S.eOut[i] = NaN;
        if (pOk) {
          if (pv >= 0) S.pPos[i] = (S.pPos[i] as number) + pv;
          else S.pNeg[i] = (S.pNeg[i] as number) + pv;
        }
        continue;
      }
      const pos = v >= 0;
      const aC = (pos ? S.pos[i] : S.neg[i]) as number;
      const aP = (pos ? S.pPos[i] : S.pNeg[i]) as number;
      const oC = aC + v;
      const pvv = pOk ? pv : v;
      const oP = aP + pvv;
      let ti = t;
      if (flow > 0) {
        ti = t * f1 - flow + i * inv;
        if (ti < 0) ti = 0;
        else if (ti > 1) ti = 1;
      }
      const anim = t < 1 && pOk;
      S.eIn[i] = anim ? aP + (aC - aP) * ti : aC;
      S.eOut[i] = anim ? oP + (oC - oP) * ti : oC;
      if (pos) {
        S.pos[i] = oC;
        S.pPos[i] = oP;
      } else {
        S.neg[i] = oC;
        S.pNeg[i] = oP;
      }
    }
    // pass 2: edges → pixels (un-decimated so both edges stay index-aligned)
    const topPx = mapSeriesPx(
      xs,
      S.eOut,
      null,
      1,
      fb,
      r.xScale,
      r.yScale,
      0,
      logs,
      false,
      pre,
    );
    S.top.set(topPx);
    const botPx = mapSeriesPx(
      xs,
      S.eIn,
      null,
      1,
      fb,
      r.xScale,
      r.yScale,
      0,
      logs,
      false,
      pre,
    );
    S.bot.set(botPx);
    const rev = S.rev;
    const bot = S.bot;
    for (let k = 0; k < n; k++) {
      rev[2 * k] = bot[2 * (n - 1 - k)] as number;
      rev[2 * k + 1] = bot[2 * (n - 1 - k) + 1] as number;
    }
    // pass 3: closed band per contiguous finite run — top edge forward,
    // bottom edge traced backwards so curves stay smooth on both sides
    const path = new Path2D();
    const top = S.top;
    let i = 0;
    while (i < n) {
      if (
        !Number.isFinite(top[2 * i + 1] as number) ||
        !Number.isFinite(bot[2 * i + 1] as number)
      ) {
        i++;
        continue;
      }
      let j = i + 1;
      while (
        j < n &&
        Number.isFinite(top[2 * j + 1] as number) &&
        Number.isFinite(bot[2 * j + 1] as number)
      ) {
        j++;
      }
      const cnt = j - i;
      traceCurve(path, top.subarray(2 * i, 2 * j), cnt, curve, false, tension);
      path.lineTo(bot[2 * (j - 1)] as number, bot[2 * (j - 1) + 1] as number);
      traceCurve(
        path,
        rev.subarray(2 * (n - j), 2 * (n - i)),
        cnt,
        curve,
        true,
        tension,
      );
      path.closePath();
      i = j;
    }
    const g = ctx.createLinearGradient(0, py0, 0, py1);
    g.addColorStop(0, withAlpha(s.color, 0.16));
    g.addColorStop(1, withAlpha(s.color, 0));
    ctx.fillStyle = g;
    ctx.fill(path);
    // the band's top edge is this series' line — stroke it for definition
    const stroke = new Path2D();
    traceCurve(stroke, top, n, curve, false, tension);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(stroke);
  }
  ctx.restore();
}

export function renderLine(r: RenderContext, fill: boolean): void {
  if (!isXY(r.data)) return;
  const d = r.data;
  const ctx = r.ctx;
  const curve = r.opts.curve ?? "linear";
  const tension = r.opts.tension;
  const base = fill ? r.yScale(Math.max(0, r.yScale.domain[0])) : 0;
  // memo key: everything that can change the traced geometry. Series objects
  // are replaced on setData/append, so data identity needs no keying.
  const key = [
    r.t,
    r.xScale.domain[0],
    r.xScale.domain[1],
    r.xScale.range[0],
    r.xScale.range[1],
    r.yScale.domain[0],
    r.yScale.domain[1],
    r.yScale.range[0],
    r.yScale.range[1],
    curve,
    tension,
    r.opts.flow ? 1 : 0,
    r.opts.xScale,
    r.opts.yScale,
    r.opts.logBase,
    fill ? 1 : 0,
  ].join("|");

  // pass 1: resolve paths (cache or rebuild) and track pixel bounds —
  // clip is skipped when every series lands inside the plot
  const plot = r.plot;
  const px0 = plot.x;
  const px1 = plot.x + plot.w;
  const py0 = plot.y;
  const py1 = plot.y + plot.h;
  let needClip = fill && (base < py0 || base > py1);
  const draws: {
    s: (typeof d.series)[number];
    pc: NonNullable<(typeof d.series)[number]["pathCache"]>;
  }[] = [];
  for (let i = 0; i < d.series.length; i++) {
    if (r.hidden.has(i)) continue;
    const s = d.series[i];
    if (!s) continue;
    let pc = s.pathCache;
    if (!pc || pc.key !== key) {
      const pts = seriesPoints(r, s);
      const dn = pts.length / 2;
      if (dn === 0) {
        s.pathCache = null;
        continue;
      }
      const path = new Path2D();
      traceCurve(path, pts, dn, curve, false, tension);
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let j = 0; j < pts.length; j += 2) {
        const xv = pts[j] as number;
        const yv = pts[j + 1] as number;
        if (xv < x0) x0 = xv;
        if (xv > x1) x1 = xv;
        if (yv < y0) y0 = yv;
        if (yv > y1) y1 = yv;
      }
      pc = { key, path, x0, x1, y0, y1 };
      if (fill) {
        const area = new Path2D();
        fillRuns(r, area, pts, base);
        pc.area = area;
      }
      s.pathCache = pc;
    }
    if (pc.x0 < px0 || pc.x1 > px1 || pc.y0 < py0 || pc.y1 > py1) {
      needClip = true;
    }
    draws.push({ s, pc });
  }

  // pass 2: draw
  ctx.save();
  if (needClip) {
    ctx.beginPath();
    ctx.rect(px0, py0, plot.w, plot.h);
    ctx.clip();
  }
  for (const { s, pc } of draws) {
    if (fill && pc.area) {
      const g = ctx.createLinearGradient(0, py0, 0, py1);
      g.addColorStop(0, withAlpha(s.color, 0.16));
      g.addColorStop(1, withAlpha(s.color, 0));
      ctx.fillStyle = g;
      ctx.fill(pc.area);
    }
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(pc.path);
  }
  ctx.restore();
}

export function hitXY(r: RenderContext, px: number): HoverInfo | null {
  if (!isXY(r.data)) return null;
  const d = r.data;
  const idx = nearestIndex(d.sortedX.subarray(0, d.n), r.xScale.invert(px));
  if (idx < 0) return null;
  const xVal = d.sortedX[idx] as number;
  const sx = r.xScale(xVal);
  let py = r.plot.y + r.plot.h;
  const values: {
    label: string;
    color: string;
    y: number;
    si?: number;
  }[] = [];
  for (let i = 0; i < d.series.length; i++) {
    const s = d.series[i];
    if (!s || r.hidden.has(i)) continue;
    const yVal = s.y[idx] as number;
    if (!Number.isFinite(yVal)) continue;
    const sy = r.yScale(yVal);
    if (sy < py) py = sy;
    values.push({ label: s.label, color: s.color, y: yVal, si: i });
  }
  return { kind: "point", index: idx, x: xVal, px: sx, py, values };
}

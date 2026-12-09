# Changelog

## Unreleased

### Added

- **Chart extensions (`use()`)** — `ChartOptions.type` now accepts any string. New `use([ChartExtension])` from `resolvcharts` registers additional chart types at runtime; each extension is a plain `{ type, module }` descriptor shipped as its own entry point (`resolvcharts/<type>`), so unused extensions tree-shake away. `TypeModule` gained optional `normalize` and `extraAxes` hooks so extensions can own their data shape and draw secondary axes. Built-in modules moved to `src/core/ext.ts`; `normalizeCategoryData` is exported for reuse by category-based extensions.
- **Pareto chart** — `resolvcharts/pareto` exports `ParetoChart`: categories sorted by descending total (summed across visible series) rendered as bars, with a cumulative-percentage line and a right-edge 0–100% axis. Reuses `CategoryData`; supports legend toggles, animations, and hit-testing (reports the aggregated "Total" per sorted slot).

## 0.7.0

Primarily another performance release, focused on the streaming path and cold scatter. 

Unbounded `append()` is now amortized O(1) — series channels are over-allocated typed arrays with a logical length (`NormalizedXY.n`), grown geometrically instead of copied per call. 
Canvas2D scatter/bubble iterate only the visible x-window (binary search on `sortedX`), share one pooled pixel-x map across series, inline the affine scale math, and bucket to ≤3 markers per pixel column when points are denser than ~4/column — cold scatter 1M drops from ~140 ms to ~10.6 ms. 
GPU uniform writes go straight into the staging buffer (no per-op temp array) and parsed colors are memoized.

### Added

- **Stacked area** — `type: "area"` now honors `stacked: true`: each series bands between its cumulative edge and the running stack below it, with positive and negative values accumulating into separate stacks. Edge values lerp per point (including `flow` ripples and `curve` modes — the bottom edge is traced in reverse so smooth/cubic curves stay smooth on both sides), the y-domain covers cumulative sums, and legend toggles re-stack live. Ignored under `yScale: "log"` (falls back to a normal area) and not available on the WebGPU path. Note: stacked bands are not decimated, so extremely dense stacks render every point.
- **Horizontal bars** — `type: "bar"` gains `horizontal: true`: categories move to the vertical axis (first category on top) and values to the horizontal axis. Works with grouped and `stacked` bars, including negative values; rounded corners move to the value end. The value axis keeps the `yScale`/`yMin`/`yMax`/`labels.y` semantics (a log value axis is `yScale: "log"`), value ticks/grid draw vertically on x, category labels right-align in a measured left gutter, and hit-testing/hover rects transpose accordingly. `combo`, `waterfall` and other category types ignore the flag.

### Performance

#### Canvas2D

- **`append()` capacity buffers** — `sortedX`/`y`/`prevY`/`y2`/`r`/log channels keep capacity ≥ `n` and shift via `copyWithin`; growth is ×1.5 geometric. Unbounded appends (no `window`/`maxPoints`) went from O(n) copy-per-call to ~O(1): **~85×** faster at a 10k buffer, **~230–300×** at 50–100k (node/jsdom harness: 0.026→0.0003 ms, 0.062→0.0002 ms, 0.093→0.0004 ms per append).
- **Scatter/bubble rewrite** — pooled shared x-pixel map, binary-searched visible window, inlined affine scales (log axes use the cached display-space arrays), and dense-mode column bucketing (min-y/max-y, plus max-radius for bubble) above ~4 points per pixel column. Cold render: **scatter 1M ~140 ms → ~10.6 ms (~13×)**, scatter 100k ~14.3 ms → ~1.5 ms (~9.5×). Sparse views still draw every point exactly.
- **`decimateSeriesPx` scratch bound** — pooled output is sized by gap-run count, not `n + separators`.
- **`layout()` label-width memo** — y-tick `measureText` results are cached per tick value, so pan/wheel moves skip re-measuring.
- **Bar charts** — rounded bars batch into one `Path2D` per series (was `beginPath` + 4 `arcTo` + `fill` per bar); bars narrower than 4 px use `fillRect`.
- **Hover** — `HoverInfo.values` carries the source series index, removing a `series.find()` per value in `drawHover`; `frameKey` uses a hover revision counter instead of `JSON.stringify(this.hover)`.

#### WebGPU

- **`writeU` writes uniforms directly** into the staging buffer — no `Float32Array` temp per draw op.
- **`colorRgba` memo** — `parseColor` runs once per color (bounded 256-entry cache) instead of per draw op per frame.
- **`gpuMs`** — line 100k **0.23 → 0.066 ms (~3.5×)**, line 1M **0.43 → 0.13 ms (~3.3×)**, line 5M ~0.12 → ~0.13–0.20 ms (within timestamp-query noise).

#### All renderers

- **Streaming append** (`window: 50_000`, `flow: true`, append per rAF): append JS avg **0.093 → 0.046 ms canvas (~2×)**, **0.117 → 0.040 ms WebGPU (~2.9×)**; achieved fps unchanged at ~120 (vsync-bound).
- **Cold line renders** — line 1M canvas ~4 ms → ~3.3 ms; memoized repeat `submit` stays ~0.002–0.007 ms across the board.

### Notes

- Dense scatter/bubble bucketing is a visual trade-off only above the density threshold; below it, rendering is per-point identical to before.
- `NormalizedXY` gained a logical `n` field — series channels may be over-allocated; only `[0, n)` is valid. Internal consumers were updated; the public API is unchanged.

## 0.6.2

### Changed

- **Package metadata** — `author` is now `{ name, url }` linking to [resolvocloud.com](https://resolvocloud.com); the react/solid wrapper READMEs link to it as well. No code changes.

## 0.6.1

### Added

- **`fill: false` for `sparkline`** — drops the faint under-series fill (10% alpha) and draws the stroke + end dot only, for contexts where a clean line reads better than the tinted area. Default `true` is unchanged. Declared on `ChartOptions`, so it flows through the React and Solid wrappers automatically.

## 0.6.0

A caching-focused release. Repeat renders of an unchanged view — hover repaints, tooltips, overlay redraws, programmatic `render()` — are now **~0.01–0.03 ms on both renderers** (vs 0.65–140.9 ms in 0.5.0: ~24× faster at line 100k, ~273× at 1M, ~643× at 5M, ~10,000× at scatter 1M canvas, ~9–17× on WebGPU submits). Cold renders also improved — decimation ~2×, linear path trace ~2.6×, spline control points ~5× — putting a cold line-1M canvas render at ~4 ms (was 4.09). WebGPU additionally caches its compute-decimated buffers and batches uniform writes; GPU decimation no longer re-runs on static frames.

### Performance

#### Canvas2D

- **Per-series `Path2D` cache** (`s.pathCache`, previously unused) — decimation + `traceCurve` are memoized per `(view, t, curve, scales)` key; unchanged views only pay `stroke()` + grid blit.
- **Grid-layer cache** — `drawStatic` re-rasterizes ticks/labels only when `(dataRev, gridRev, domain, plot)` change; repeat frames cost one `blitGrid`.
- **Conditional clip** — `renderLine` tracks decimated pixel bounds and skips `save/clip/restore` when every series lands inside the plot.
- **Spline `Math.hypot` → `sqrt(dx²+dy²)`** — ~5× the control-point distance kernel.
- **Fused linear `traceCurve` / `fillRuns`** — single-pass emit for `curve: "linear"` (no `eachRun` pre-scan, no `subarray` views): ~2.6× on decimated points, ~2× on fills.
- **`decimateM4` flat rewrite** — `put`/`flush` closures inlined into the bucket loop: ~2× decimation throughput.
- **Pooled `mapSeriesPx` scratch** — direct (non-decimated) mapping reuses a `Float32Array` pool: ~2–3×.
- Cold-path note: a true first render still pays decimate+trace (~4 ms at line 1M, ~140 ms at scatter 1M — arc-per-point).

#### WebGPU

- **Decimated-output buffer cache** — the M4 compute dispatch is skipped when `(data, view, t)` is unchanged (per-slot `decKey`); the dec buffer is reused across repeat frames.
- **Batched uniform writes** — all per-op uniforms are staged on the CPU and flushed as one `queue.writeBuffer` in `end()` (was one call per series per op).
- Cold scatter remains ~0.2 ms (one instanced quad draw) vs ~140 ms Canvas2D.

#### All renderers

- **Whole-frame render memo** — `render()` keys each frame on `(t, dataRev, gridRev, view domain, plot, hidden, hover, gpu state)`; an unchanged view early-returns before `clearRect`, for both renderers. Repeat renders (hover repaints, tooltips, programmatic `render()`) drop to ~0.01–0.03 ms — vs 0.5.0: **~24×** faster at line 100k canvas, **~273×** at 1M, **~643×** at 5M, **~10,000×** at scatter 1M, **~9–17×** on WebGPU submits.
- **`makeScales` memo** — scale closures are rebuilt only on view/plot change.
- **Scheduler** — direct `Set` iteration replaces per-tick `[...set]` spread (+21%); `panAxis` applies scales without the intermediate `.map` allocation.

### Fixed

- **`renderRangeArea` pooled-buffer aliasing** — the `hi` edge was held across the `lo` computation; dense data (n > 1.5×plotW) made both edges read the same scratch buffer, clobbering `hi`.
- **`decimateM4`/`decimateSeriesPx` small-capacity starvation** — sparse inputs could emit zero points when the output buffer lacked grouped-write slack.
- **React wrapper: `ref` prop unusable on React 18** — switched to `forwardRef` (works on 18 and 19).
- **React wrapper: chart rebuild on every render with inline refs** — `ref` identity was in the mount-effect deps; ref syncing now lives in its own effect (`[ref, type]`), covering mount, `type` rebuilds, and ref swaps.
- **Solid wrapper: `class`/`style` not reactive** — applied inside `createEffect` so signal-bound props update the element live; `data` effect switched to the `on(..., { defer: true })` idiom.

### Added

- **`bench/ab.ts` / `bench/ab2.ts`** — A/B microbenchmark harnesses for render-path candidates (all applied changes above were measured here first; rejected candidates documented in-file).
- **`BENCHMARKS.md` Safari cross-check section** (Safari 27.0.1 / WebKit 605.1.15) — sub-ms memoized renders in both engines; scatter arc raster ~4× slower in WebKit, making `renderer: "auto"` effectively required for large scatter there.
- **`react-dom` peer dependency** and `Chart.displayName` in `resolvcharts-react`.

### Changed

- `biome.json` excludes `.playwright-mcp/` (generated benchmark output).

## 0.5.0

### Added

- **Legend** — `legend: true | { position, toggle }`; click-to-toggle hides series/slices across rendering, domains, hit testing, tooltips, and GPU draws.
- **Zoom / pan** — `zoom: true | ZoomOptions`; wheel zoom around the cursor, drag-select zoom box or drag-pan (`drag: "select" | "pan"`), per-axis control (`axes`), double-click or `chart.resetZoom()` to release, `onZoom` callback. Log axes zoom in log space.
- **Click / select events** — `onClick(info | null, ev)` plus `onSelect` for persistent selection with accent markers; drags ≥6px don't count as clicks.
- **Time-aware x axis** — `xScale: "time"`; calendar-boundary ticks (ms→years) with a span-aware formatter.
- **Log scales** — `xScale: "log"`, `yScale: "log"`, `logBase`; non-positive values render as gaps; decade major ticks + minor gridlines.
- **Gap / null handling** — `null`/`NaN`/non-finite normalize to NaN; decimators emit separators between finite runs; path builders, fills, hits, and GPU shaders all split or cull at gaps.
- **Tooltip formatter** — `tooltip: { format(info, {x, y}) }` returning `{title, rows}`, `{html}`, a string, or `null` to suppress.
- **`resolvcharts-solid`** — SolidJS wrapper package (workspace: `solid/`); props map 1:1 to `ChartOptions`, reactive `data` updates via `setData()`, `type` changes rebuild.

### Performance

- **`hasGaps` fast-path** — clean series run the verbatim v0.4.0 loops; gap checks cost nothing unless data actually contains gaps.
- **Run-based decimation** — stored `gapIdx` break indices let the decimator iterate finite runs verbatim (gapped decimate 0.34 → 0.20 ms/100k).
- **Cached `log_b` display-space arrays** (`sortedXLog`, `yLog`) — built once at `setData`, maintained in `append`; log-axis decimation and `mapSeriesPx` drop all per-point `Math.log` (log-y/log-x decimate ≈ clean linear; `renderLine` log-y 2×100k ≈ linear parity).
- **`domains()` memoized** — zoom/pan no longer re-scan the dataset per event.
- **WebGPU under log scales** — data encodes in log space (reusing the cached arrays) so the affine GPU map reproduces the log scale exactly.
- **Legend inset cached** — no forced layout flush per `layout()` call.
- Zero regressions vs 0.4.0 on clean data; per-config costs documented in `BENCHMARK_COMPARISON.md`.

### Changed

- **`gpuThreshold` default lowered to 50,000** (was 100,000) — the WebGPU path wins per-frame well below this size; the floor only gates one-time adapter/upload cost.

## 0.4.1

### Added

- **Tooltip corner radius** — `tooltip` now accepts `boolean | { radius?: number | string }`. `{ radius: 0 }` gives sharp corners; numbers are px, strings accept any CSS `border-radius` value. Defaults to `6px`.

### Docs

- **Live examples page** (`site/guides/examples`) — 14 charts grouped by use case (ops monitoring, finance, product analytics, business reporting, scientific/comparison), backed by `site/public/demos.js`. Linked from the landing page hero.

## 0.4.0

### Added

- **Five new chart types** — 15 total:
  - `pie` — donut variant that fills to the center (same `{ slices }` data, hover share tooltips included).
  - `bubble` — xy series with a per-point `r` channel mapped to a 3–16 px radius.
  - `rangearea` — filled band between `y` (lower) and `y2` (upper) per point; both edges are M4-decimated, so million-point bands stay fast.
  - `radar` — one spoke axis per category with ring grid and per-series polygons; spoke highlight + vertex dots on hover.
  - `funnel` — one trapezoid stage per category using the first series' values, with in-bar or side labels.
- **`SeriesInput.r` / `SeriesInput.y2`** channels — carried through `setData()`, `append()`, and internal re-sorts.
- **`BENCHMARK_COMPARISON.md`** — reproducible browser benchmarks vs Chart.js, ApexCharts, and Highcharts (init, render, streaming, scatter, bundle size).
- **Demo gallery** rebuilt as a data-driven example registry (`demo/examples.js` + `demo/demo.js`) — global theme/renderer toggles, per-card option source, seeded stable data.
- `resolvcharts-react` supports all new types out of the box (props map 1:1 to `ChartOptions`).

## 0.3.0

### Added

- **`yMin`/`yMax` options** — pin the y-axis domain; each bound overrides the auto-fitted end while unset ends still auto-fit. Values outside the bounds clip at the plot edge. Applies to all axes charts (xy, category, OHLC, waterfall).
- **`gpuThreshold` option** — point count at which `renderer: "auto"` (now the default) engages WebGPU (default: 100,000). Small charts never pay adapter/device acquisition.
- **`gpu.allowFallback` option** — opt in to software adapters (SwiftShader); off by default.
- **GPU compute decimation** — M4 (first/min/max/last per pixel column) runs in a compute shader above ~2 points/column, including flow-animation lerps. No CPU rescan, no readback.
- **Ring-buffer streaming** — `append()` writes only the new tail into per-series GPU buffers; pan/zoom, resize, and view animation are uniform writes (data lives on the GPU in affine-encoded form).
- **Device-loss recovery** — lost GPU devices are re-acquired and all resources rebuilt automatically; charts render via Canvas2D while recovering.

### Changed

- **`renderer: "auto"`** is now threshold-gated (was: attach whenever WebGPU exists). Detection hardened: Firefox `requestAdapter()` rejections and software adapters are treated as unavailable.

## 0.2.0

### Added

- **`combo` chart type** — per-series `kind`: `column` (default), `line`, or `area`. Columns group (or stack with `stacked: true`) per category; line/area series overlay on category centers.
- **`canvas` option** — pass `getContext("2d", …)` settings to all layers, e.g. `{ willReadFrequently: true }` which measurably reduces submit cost in Chrome.
- **`resolvcharts-react`** — React wrapper package (workspace: `react/`).

### Changed

- **Docs**: migrated to Starlight — landing page, guides, full-text search, and auto-generated categorized API reference. Deployed to GitHub Pages.
- **JSDoc coverage** across the public API (`@category` grouping).
- **Release pipeline** now uses npm Trusted Publishing (OIDC) — no tokens.

## 0.1.0

Initial release: 10 chart types, zero-dependency Canvas2D renderer, opt-in WebGPU backend (`renderer: "auto"`), `flow` continuous-motion streaming, `window`/`maxPoints` live retention, typed-array hot paths with M4 decimation.

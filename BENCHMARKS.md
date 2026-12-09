# Benchmarks

Canvas2D vs WebGPU render paths, measured in a real browser.

Benchmark date: 9 December 2026 (v0.7.0 optimization pass; supersedes the 24 October 2026 run).

## Test device

| | |
|---|---|
| Machine | Apple M5 Pro, 48 GB RAM |
| OS | macOS 27.2.1 |
| Browser | Chromium 152 (Playwright) |
| GPU adapter | Apple Metal 3 (WebGPU `core-features-and-limits`, `timestamp-query`, `subgroups`) |
| Display | devicePixelRatio 2 |
| Chart size | 900 × 240 CSS px (~1800 × 480 device px plot) |

## Methodology

- **`submit`** — wall time of `chart.render(1)` on the JS thread (120 iterations, p50/p95/avg). A **whole-frame memo** keys each render on `(t, dataRev, gridRev, view domain, plot, hidden, hover, gpu state)` — an unchanged view returns early before `clearRect`, so `submit` ≈ 0 for repeat renders. A cold render (data/view change) still pays the full path: ~3.3 ms at line 1M canvas, ~10.6 ms at scatter 1M canvas (dense-mode column bucketing), ~0.25–0.4 ms WebGPU encode+submit.
- **`gpuMs`** — measured GPU execution time via `timestamp-query` (quantized ~65 µs on this adapter; indicative, not exact).
- **`appendMs`** — JS-side cost of `chart.append()` per call during a 3 s rAF stream.
- Two series per chart unless noted. Data: `50 + 30·sin(i/500) + (i%17)` style dense signals.

## Results

### Static render — `submit` ms (JS thread)

| Data | Canvas2D avg | WebGPU avg | WebGPU p95 |
|---|---|---|---|
| line 100k (2 series) | 0.007 | 0.007 | 0.10 |
| line 1M (2 series) | 0.004 | 0.005 | 0.10 |
| line 5M (2 series) | 0.002 | 0.003 | 0.10 |
| scatter 1M (2 series) | 0.003 | 0.002 | 0.10 |

`renderer: "auto"` matched `webgpu` in every case (GPU engaged at ≥50k total points via `gpuThreshold`).

The numbers collapsed vs the previous run because `render()` now memoizes the whole frame: a repeat call with unchanged `(data, view, t, hidden, hover)` returns immediately — the previous frame is already on screen. This is the common real-world case (hover repaints, tooltips, programmatic re-renders). During animation/zoom/pan/append the key changes every frame and the full path still runs; streaming numbers below reflect that.

### GPU-side pass time (`gpuMs`)

| Data | avg | p95 |
|---|---|---|
| line 100k | 0.066 ms | 0.066 |
| line 1M | 0.131 ms | 0.131 |
| line 5M | 0.13–0.20 ms | 0.20 |

The 5M case is cheaper than 1M on the GPU because M4 compute decimation collapses the data to ≤4 points per pixel column before rasterization — vertex work is bounded by plot width, not point count. `gpuMs` is quantized to ~65 µs timestamp-query ticks and drifts with session/driver state — treat sub-0.1 ms differences as noise.

### Streaming — `window: 50_000`, `flow: true`, append per rAF

| Renderer | fps | append() JS avg |
|---|---|---|
| canvas | 120.0 | 0.046 ms |
| webgpu | 120.3 | 0.040 ms |

Append itself is already cheap either way — windowed appends shift in place on over-allocated channels (`copyWithin`, amortized O(1)); unbounded appends (no `window`/`maxPoints`) are now ~O(1) too, vs O(n) copy-per-call before v0.7.0 (see `bench/append.ts`: ~85–300× faster at 10–100k buffers). The remaining difference is that the WebGPU path writes only the appended tail (24 bytes/series) to the ring buffer and never re-uploads the window, while each subsequent frame render is ~0.2 ms instead of ms-scale decimation.

## Safari / WebKit cross-check

| | |
|---|---|
| Browser | Playwright WebKit build on macOS 27.2.1 |
| WebGPU | supported (`navigator.gpu`, Apple adapter) |
| Timing note | `performance.now()` quantized to ~1 ms — sub-ms cells only resolvable via averages; `gpuMs` is not meaningful on this port |

`submit` avg ms, v0.7.0 build, same harness as Chromium:

| Cell | Chromium | WebKit |
|---|---|---|
| line 100k canvas | 0.007 | ~0.017 |
| line 100k webgpu | 0.007 | ~0.033 |
| line 1M canvas | 0.004 | ~0 |
| scatter 1M canvas | 0.003 | ~0 |
| cold scatter 1M canvas | ~10.6 ms | ~4.7 ms |
| cold line 1M canvas | ~3.3 ms | ~3.7 ms |
| stream 50k-window canvas | 120.0 fps / 0.046 ms append | 60.7 fps / ~0.07 ms append |
| stream 50k-window webgpu | 120.3 fps / 0.040 ms append | 46.7 fps / ~0.04 ms append |

(Pre-v0.7.0 reference, Safari 27.0.1 / WebKit 605.1.15: ~0.45 ms line 100k canvas, ~545 ms cold scatter 1M canvas.)

Differences vs Chrome:

- **Memoized line path is sub-ms in both engines** — repeat renders of an unchanged view are one `stroke()` + blit in either renderer.
- **WebGPU works end-to-end on WebKit**, including adapter acquisition and `gpuActive` engagement; `gpuMs` values are reported by the port but aren't trustworthy (no real timestamp-query calibration).
- **Dense scatter bucketing helps WebKit enormously** — cold scatter 1M canvas is ~4.7 ms post-v0.7.0 vs ~545 ms pre-v0.7.0 on the older WebKit, and ~10.6 ms on Chromium. `renderer: "auto"`/WebGPU remains a fine choice at large point counts.
- **Streaming fps is vsync/headless-throttled on WebKit** (60.7 canvas / 46.7 webgpu vs 120 on Chromium) — append JS cost itself is comparable (~0.04–0.07 ms, within timer quantization).

## Takeaways

- Repeat renders are **free** (~0.002–0.007 ms, the memo key compare): an unchanged view early-returns before `clearRect`. Cold renders still do the real work.
- Cold-path JS cost is effectively **O(decimated output)**, not O(n): Canvas2D decimates+traces to ≤4 pts/column; WebGPU either reuses the cached decimation buffer or dispatches the compute pass once per (data, view) change.
- Canvas2D remains the right default below ~50k total points (no adapter acquisition, no buffer upload) — hence `renderer: "auto"` + `gpuThreshold`.
- Cold scatter is no longer the dominant cold-path cost (~10.6 ms canvas with dense-mode bucketing vs ~0.2 ms GPU instanced quad); the memo makes repaints free either way.

## Reproduce

```bash
pnpm build
python3 -m http.server 8931
# open http://localhost:8931/bench/browser.html in a WebGPU-capable browser, then:
await window.runBench()   # in devtools; returns a JSON report
```

`bench/browser.html` measures: adapter probes (core + compatibility mode), render `submit`/`gpuMs` at 100k/1M/5M for `canvas`/`webgpu`/`auto`, 1M scatter, and a 3 s streaming-append A/B.

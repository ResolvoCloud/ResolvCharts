/// <reference path="./env.d.ts" />
/**
 * Unbounded-append micro-benchmark. Bundled via tsdown, run under node+jsdom.
 * The headline case for the capacity refactor: no window/maxPoints means
 * the buffer grows — appends must stay ~O(1), not O(n).
 */
import { JSDOM } from "jsdom";

class StubPath {
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  quadraticCurveTo(): void {}
  arc(): void {}
  arcTo(): void {}
  ellipse(): void {}
  rect(): void {}
  roundRect(): void {}
  closePath(): void {}
}

function stubCtx(): unknown {
  const noop = () => {};
  const target: Record<string, unknown> = {
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    getLineDash: () => [],
  };
  return new Proxy(target, {
    get(t, p) {
      if (p in t) return t[p as string];
      return noop;
    },
    set() {
      return true;
    },
  });
}

const dom = new JSDOM("<!doctype html><body></body>");
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.Path2D = StubPath;
g.requestAnimationFrame = (cb: (t: number) => void) =>
  setTimeout(() => cb(performance.now()), 16);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
dom.window.HTMLCanvasElement.prototype.getContext = (() =>
  stubCtx()) as unknown as typeof dom.window.HTMLCanvasElement.prototype.getContext;

const { createChart } = await import("../src/core/chart");

function benchAppend(seed: number, iters: number, label: string): void {
  const el = document.createElement("div");
  document.body.append(el);
  const xs = new Float64Array(seed);
  const ys = new Float64Array(seed);
  for (let i = 0; i < seed; i++) {
    xs[i] = i;
    ys[i] = Math.sin(i * 0.01);
  }
  const ch = createChart(el, {
    type: "line",
    animate: false,
    data: { x: xs, series: [{ y: ys }] },
  });
  // warmup
  for (let i = 0; i < 200; i++) ch.append(seed + i, Math.random());
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) ch.append(seed + 200 + i, Math.random());
  const dt = performance.now() - t0;
  console.log(
    `${label}: buffer=${seed + 200 + iters}  ${(dt / iters).toFixed(4)} ms/op  (${iters} ops, ${dt.toFixed(1)} ms total)`,
  );
  ch.destroy();
  el.remove();
}

benchAppend(10_000, 5_000, "append unbounded 10k");
benchAppend(50_000, 5_000, "append unbounded 50k");
benchAppend(100_000, 5_000, "append unbounded 100k");
console.log("done.");

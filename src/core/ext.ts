import { hitBar, renderBar } from "../charts/bar";
import { hitBaseline, renderBaseline } from "../charts/baseline";
import { hitBubble, renderBubble } from "../charts/bubble";
import { hitCandle, renderCandles } from "../charts/candle";
import { hitCombo, renderCombo } from "../charts/combo";
import { hitDonut, renderDonut } from "../charts/donut";
import { hitFunnel, renderFunnel } from "../charts/funnel";
import {
  FLOW_RIPPLE,
  hitXY,
  renderLine,
  renderStackedArea,
} from "../charts/line";
import { drawRadarHover, hitRadar, renderRadar } from "../charts/radar";
import { hitRangeArea, renderRangeArea } from "../charts/rangearea";
import type { RenderContext, SeriesRenderer } from "../charts/registry";
import { hitScatter, renderScatter } from "../charts/scatter";
import { hitSparkline, renderSparkline } from "../charts/sparkline";
import { hitWaterfall, renderWaterfall } from "../charts/waterfall";
import type {
  ChartData,
  ChartOptions,
  HoverInfo,
  NormalizedData,
  Rect,
  Scale,
  ThemeTokens,
} from "./types";

/** axis-layer paint context handed to {@link TypeModule.extraAxes} */
export interface AxisPaint {
  ctx: CanvasRenderingContext2D;
  plot: Rect;
  theme: ThemeTokens;
  xScale: Scale;
  yScale: Scale;
}

export interface TypeModule {
  render: SeriesRenderer;
  hit?: (r: RenderContext, px: number, py: number) => HoverInfo | null;
  axes: boolean;
  defaultTooltip: boolean;
  /**
   * Extra axis decorations drawn into the cached grid layer after the
   * standard ticks/labels — used by extensions with secondary axes.
   */
  extraAxes?: (a: AxisPaint) => void;
  /**
   * Custom data normalizer for extension chart types. When present it
   * replaces the built-in per-type normalization entirely — return any
   * {@link NormalizedData} the module's render/hit/axes understand.
   */
  normalize?: (
    data: ChartData,
    opts: ChartOptions,
    prev: NormalizedData | null,
    theme: ThemeTokens,
  ) => NormalizedData;
}

/** built-in chart type modules, keyed by `ChartOptions.type` */
export const MODULES: Record<string, TypeModule> = {
  line: {
    render: (r) => renderLine(r, false),
    hit: (r, px) => hitXY(r, px),
    axes: true,
    defaultTooltip: true,
  },
  area: {
    render: (r) =>
      r.opts.stacked && r.opts.yScale !== "log"
        ? renderStackedArea(r)
        : renderLine(r, true),
    hit: (r, px) => hitXY(r, px),
    axes: true,
    defaultTooltip: true,
  },
  scatter: {
    render: renderScatter,
    hit: (r, px) => hitScatter(r, px),
    axes: true,
    defaultTooltip: true,
  },
  bubble: {
    render: renderBubble,
    hit: (r, px) => hitBubble(r, px),
    axes: true,
    defaultTooltip: true,
  },
  rangearea: {
    render: renderRangeArea,
    hit: (r, px) => hitRangeArea(r, px),
    axes: true,
    defaultTooltip: true,
  },
  pie: {
    render: renderDonut,
    hit: hitDonut,
    axes: false,
    defaultTooltip: true,
  },
  radar: {
    render: renderRadar,
    hit: hitRadar,
    axes: false,
    defaultTooltip: true,
  },
  funnel: {
    render: renderFunnel,
    hit: hitFunnel,
    axes: false,
    defaultTooltip: true,
  },
  bar: { render: renderBar, hit: hitBar, axes: true, defaultTooltip: true },
  combo: {
    render: renderCombo,
    hit: (r, px) => hitCombo(r, px),
    axes: true,
    defaultTooltip: true,
  },
  sparkline: {
    render: renderSparkline,
    hit: (r, px) => hitSparkline(r, px),
    axes: false,
    defaultTooltip: false,
  },
  donut: {
    render: renderDonut,
    hit: hitDonut,
    axes: false,
    defaultTooltip: true,
  },
  candle: {
    render: (r) => renderCandles(r, false),
    hit: (r, px) => hitCandle(r, px),
    axes: true,
    defaultTooltip: true,
  },
  ohlc: {
    render: (r) => renderCandles(r, true),
    hit: (r, px) => hitCandle(r, px),
    axes: true,
    defaultTooltip: true,
  },
  waterfall: {
    render: renderWaterfall,
    hit: hitWaterfall,
    axes: true,
    defaultTooltip: true,
  },
  baseline: {
    render: renderBaseline,
    hit: (r, px) => hitBaseline(r, px),
    axes: true,
    defaultTooltip: true,
  },
};

/**
 * An optional chart type shipped as a separate entry point
 * (`resolvcharts/<type>`). Pass the exported descriptor to {@link use}
 * once — the type then works everywhere `createChart` does.
 */
export interface ChartExtension {
  /** registered `ChartOptions.type` name, e.g. `"pareto"` */
  type: string;
  module: TypeModule;
}

/**
 * Register extension chart types (ECharts-style `use`). Descriptors are
 * plain objects — importing the subpath without calling `use` pulls the
 * code into the bundle but leaves it inert, so unused extensions still
 * tree-shake away.
 */
export function use(extensions: ChartExtension[]): void {
  for (const e of extensions) MODULES[e.type] = e.module;
}

import { hitPareto, paretoAxes, renderPareto } from "./charts/pareto";
import { normalizeCategoryData } from "./core/chart";
import type { ChartExtension } from "./core/ext";
import type { CategoryData } from "./core/types";

/**
 * Pareto chart — categories sorted by descending total (summed across
 * visible series) as bars, with a cumulative-percentage line on a
 * right-edge 0–100% axis. Reuses `CategoryData`.
 *
 * ```ts
 * import { createChart, use } from "resolvcharts";
 * import { ParetoChart } from "resolvcharts/pareto";
 * use([ParetoChart]);
 * createChart(el, { type: "pareto", data: { categories, series } });
 * ```
 */
export const ParetoChart: ChartExtension = {
  type: "pareto",
  module: {
    render: renderPareto,
    hit: hitPareto,
    axes: true,
    defaultTooltip: true,
    extraAxes: paretoAxes,
    normalize: (data, _opts, prev, theme) =>
      normalizeCategoryData(data as CategoryData, prev, theme),
  },
};

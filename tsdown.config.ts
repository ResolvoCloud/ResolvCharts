import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "src/index.ts", pareto: "src/pareto.ts" },
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
});

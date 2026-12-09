import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["iife"],
  minify: true,
  dts: false,
  sourcemap: true,
});

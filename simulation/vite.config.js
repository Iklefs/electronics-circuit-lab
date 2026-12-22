import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    outDir: "dist/simulation",
    lib: { entry: "simulation/browser.js", formats: ["es"], fileName: () => "browser.js" },
  },
});

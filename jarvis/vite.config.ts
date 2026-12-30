import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
const here = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  root: path.join(here, "src/renderer"), base: "./", plugins: [react()], worker: { format: "es" },
  build: { outDir: path.join(here, "dist/renderer"), emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1200, target: "chrome140", modulePreload: { polyfill: false }, rollupOptions: { input: { index: path.join(here, "src/renderer/index.html"), overlay: path.join(here, "src/renderer/overlay.html") } } },
});

// The phone interface: hosted at /jarvis/ as a web page, and packed inside the Android app.
import react from "@vitejs/plugin-react";
import { cpSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
const here = path.dirname(fileURLToPath(import.meta.url)), out = process.env.JARVIS_OUT ? path.resolve(process.env.JARVIS_OUT) : path.join(here, "dist/mobile");
export default defineConfig({
  root: path.join(here, "src/mobile"), base: "./", worker: { format: "es" }, define: { __VERSION__: JSON.stringify(JSON.parse(readFileSync(path.join(here, "package.json"), "utf8")).version) },
  plugins: [react(), { name: "vision", closeBundle() { cpSync(path.join(here, "resources/vision"), path.join(out, "vision"), { recursive: true }); } }],
  build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1200, target: ["chrome111", "safari16.4"], modulePreload: { polyfill: false } },
});

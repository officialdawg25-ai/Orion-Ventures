// Builds the phone page into the Orion Ventures site. Run by the site's own build: node jarvis/scripts/build-web.mjs dist/jarvis
import { execFileSync } from "node:child_process"; import { existsSync } from "node:fs";
import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), out = path.resolve(process.argv[2] ?? path.join(root, "dist/mobile"));
const run = (c, a, env = {}) => execFileSync(c, a, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
// Without install scripts, so the desktop program (Electron) is not downloaded just to build a web page.
if (!existsSync(path.join(root, "node_modules/vite"))) run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
run(process.execPath, ["scripts/fetch-models.mjs", "--web"]);
run(process.execPath, ["node_modules/vite/bin/vite.js", "build", "-c", "vite.mobile.config.ts", "--logLevel", "warn"], { JARVIS_OUT: out });

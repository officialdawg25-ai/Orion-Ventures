import { build } from "esbuild"; import { build as vite } from "vite";
import { execFileSync } from "node:child_process"; import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), p = (...x) => path.join(root, ...x);
const node = (entry, outfile) => build({ entryPoints: [p(entry)], outfile: p(outfile), bundle: true, platform: "node", target: "node22", format: "cjs", external: ["electron", "sherpa-onnx-node"], sourcemap: false, legalComments: "none", logLevel: "warning" });
function native() {
  const src = p("native", "windows", "JarvisHost.cs"), exe = p("dist", "native", "JarvisHost.exe");
  if (existsSync(exe) && statSync(exe).mtimeMs > statSync(src).mtimeMs) return;
  mkdirSync(path.dirname(exe), { recursive: true });
  const refs = ["System.Web.Extensions", "System.Drawing", "System.Windows.Forms", "System.Management", "System.Core", "Microsoft.CSharp"];
  // csc.exe is part of every Windows installation. mono's compiler is only for cross-building.
  if (process.platform === "win32") execFileSync(path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), ["/nologo", "/langversion:5", "/platform:x64", "/target:exe", "/optimize+", `/out:${exe}`, ...refs.map((r) => `/r:${r}.dll`), src], { stdio: "inherit" });
  else { try { execFileSync("mcs", ["-langversion:5", "-platform:x64", "-target:exe", `-out:${exe}`, ...refs.map((r) => `-r:${r}`), src], { stdio: "inherit" }); } catch (e) { if (e.code !== "ENOENT") throw e; console.warn("mcs is not installed, so the Windows companion was not built."); } }
}
await Promise.all([node("src/main/main.ts", "dist/main/main.cjs"), node("src/preload/preload.ts", "dist/preload/preload.cjs"), node("src/speech/worker.ts", "dist/speech/worker.cjs"), vite({ configFile: p("vite.config.ts"), root: p("src/renderer"), logLevel: "warn" })]);
copyFileSync(p("tests/fixtures/voice/increase_volume.wav"), p("dist/speech/check.wav"));
native();

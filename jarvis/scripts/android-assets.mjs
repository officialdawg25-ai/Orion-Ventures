// Collects what goes inside the Android app: the built interface and the speech models.
import { execFileSync } from "node:child_process"; import { cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), b = path.join(root, "android/build"), r = path.join(root, "resources"), m = path.join(b, "models");
const run = (a, env = {}) => execFileSync(process.execPath, a, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
run(["scripts/fetch-models.mjs", "--android"]); rmSync(b, { recursive: true, force: true }); mkdirSync(m, { recursive: true });
run(["node_modules/vite/bin/vite.js", "build", "-c", "vite.mobile.config.ts", "--logLevel", "warn"], { JARVIS_OUT: path.join(b, "web/web") });
cpSync(path.join(r, "models/kws"), path.join(m, "kws"), { recursive: true }); cpSync(path.join(r, "android/zipformer"), path.join(m, "asr"), { recursive: true }); cpSync(path.join(r, "models/silero_vad.onnx"), path.join(m, "silero_vad.onnx"));
cpSync(path.join(root, "tests/fixtures/voice/increase_volume.wav"), path.join(m, "check.wav")); cpSync(path.join(root, "THIRD_PARTY.md"), path.join(m, "THIRD_PARTY.md"));

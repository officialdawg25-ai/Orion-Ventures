// Downloads the speech and hand-tracking models once. Every file is checked against a pinned SHA-256.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, rmSync, cpSync, readdirSync, readFileSync, renameSync, mkdtempSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream"; import { pipeline } from "node:stream/promises";
import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), out = path.join(root, "resources"), cache = process.env.JARVIS_MODEL_CACHE ?? path.join(root, ".cache", "models");
const GH = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
const K = "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01", M = "sherpa-onnx-moonshine-base-en-quantized-2026-02-27";
const ANDROID = process.argv.includes("--android"), WEB = process.argv.includes("--web");
const T = "sherpa-onnx-zipformer-gigaspeech-2023-12-12";
// Phones get a smaller model that can be told which words to expect, such as the names of the installed apps. docs/REPORT.md has the comparison.
const items = [
  { url: `${GH}/kws-models/${K}.tar.bz2`, sha: "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a", dir: K, to: "models/kws", pick: /^(encoder.*\.int8\.onnx|joiner.*\.int8\.onnx|decoder.*left-64\.onnx|tokens\.txt|README\.md)$/ },
  { url: `${GH}/asr-models/${M}.tar.bz2`, sha: "43232c1d13013d37317163baec3135bd771a186a4356f28c889bab453bb0e891", dir: M, to: "models/moonshine", pick: /\.(ort|txt)$|^LICENSE$/ },
  { url: `${GH}/asr-models/silero_vad.onnx`, sha: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6", to: "models/silero_vad.onnx" },
  { url: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task", sha: "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1", to: "vision/hand_landmarker.task" },
  { for: "android", url: `${GH}/asr-models/${T}.tar.bz2`, sha: "23be7debbb52e8b0268e70ef92574c29544ac51d7438dea977d16b4ce446bf6b", dir: T, to: "android/zipformer", pick: /^(encoder.*\.int8\.onnx|joiner.*\.int8\.onnx|decoder-epoch-30-avg-1\.onnx|tokens\.txt|bpe\.model|README\.md)$/ },
  { for: "android", url: `${GH}/v2.0.4/sherpa-onnx-2.0.4.aar`, sha: "1a0408dd0b315e20c2f7a340476c56e5581e923f44e0dc38e9f7750640905efc", to: "android/sherpa-onnx.aar" },
].filter((i) => (WEB ? i.to.startsWith("vision/") : ANDROID ? i.to !== "models/moonshine" : i.for !== "android"));
const sha = async (f) => { const h = createHash("sha256"); await pipeline(createReadStream(f), h); return h.digest("hex"); };
function pieces(b) {
  let p = 0, o = ""; const num = () => { let v = 0, m = 1, x; do { x = b[p++]; v += (x & 127) * m; m *= 128; } while (x & 128); return v; };
  const skip = (w) => { if (w === 0) num(); else if (w === 1) p += 8; else if (w === 2) { const n = num(); p += n; } else if (w === 5) p += 4; else throw new Error("bpe.model can't be read"); };
  while (p < b.length) {
    const t = num(); if (t !== 10) { skip(t & 7); continue; }
    const end = num() + p; let text = "", score = 0;
    while (p < end) { const k = num(); if (k === 10) { const n = num(); text = b.toString("utf8", p, p + n); p += n; } else if (k === 21) { score = b.readFloatLE(p); p += 4; } else skip(k & 7); }
    o += `${text}\t${score}\n`;
  }
  return o;
}
mkdirSync(cache, { recursive: true });
await Promise.all(items.map(async (i) => {
  const dest = path.join(out, i.to); if (existsSync(dest)) return;
  const f = path.join(cache, path.basename(i.url));
  if (!existsSync(f) || (await sha(f)) !== i.sha) {
    console.log(`Downloading ${path.basename(f)}`);
    for (let n = 1; ; n++) try { const r = await fetch(i.url); if (!r.ok) throw new Error(`${i.url}: HTTP ${r.status}`); await pipeline(Readable.fromWeb(r.body), createWriteStream(`${f}.part`)); break; } catch (e) { if (n === 4) throw e; await new Promise((ok) => setTimeout(ok, n * 3000)); }
    renameSync(`${f}.part`, f);
    const got = await sha(f); if (got !== i.sha) { rmSync(f); throw new Error(`${path.basename(f)} does not match its checksum (${got}). It was deleted.`); }
  }
  mkdirSync(path.dirname(dest), { recursive: true });
  if (!i.dir) { cpSync(f, dest); return; }
  const tmp = mkdtempSync(path.join(cache, "x-"));
  // Windows ships bsdtar; Git's GNU tar would read "C:" as a host name.
  execFileSync(process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", ["-xf", path.basename(f), "-C", path.basename(tmp)], { cwd: cache, stdio: "inherit" });
  mkdirSync(dest); for (const n of readdirSync(path.join(tmp, i.dir))) if (i.pick.test(n)) cpSync(path.join(tmp, i.dir, n), path.join(dest, n));
  // The speech runtime wants the word pieces and their scores as text; the download has them in a protobuf file.
  const bpe = path.join(dest, "bpe.model"); if (existsSync(bpe)) { writeFileSync(path.join(dest, "bpe.vocab"), pieces(readFileSync(bpe))); rmSync(bpe); }
  rmSync(tmp, { recursive: true, force: true });
}));
const wasm = path.join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
mkdirSync(path.join(out, "vision", "wasm"), { recursive: true });
for (const n of ["vision_wasm_module_internal.js", "vision_wasm_module_internal.wasm"]) cpSync(path.join(wasm, n), path.join(out, "vision", "wasm", n));
console.log("Models are ready.");

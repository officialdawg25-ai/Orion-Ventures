// Hand tracking off the main thread. Frames are read, measured and closed here; none is stored or sent anywhere.
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import type { RawHand } from "../../core/hand";
import { motion } from "../../core/presence";

export type VisionIn = { t: "start"; stream: ReadableStream<VideoFrame> | null; delegate: "auto" | "GPU" | "CPU"; maxFps: number; presence: boolean } | { t: "frame"; b: ImageBitmap } | { t: "stop" } | { t: "config"; maxFps: number; presence: boolean };
export type VisionOut =
  | { t: "next" } | { t: "ready"; delegate: "GPU" | "CPU"; ms: number } | { t: "error"; message: string }
  | { t: "hands"; hands: RawHand[]; aspect: number; at: number; inferMs: number }
  | { t: "stats"; fps: number; inferMs: number; dark: boolean; motion: number; delegate: "GPU" | "CPU" };
const post = (m: VisionOut) => (self as unknown as Worker).postMessage(m);

let lm: HandLandmarker | null = null, delegate: "GPU" | "CPU" = "GPU", want: "auto" | "GPU" | "CPU" = "auto";
let maxFps = 30, presence = false, run = 0;
const small = new OffscreenCanvas(32, 24), sctx = small.getContext("2d", { willReadFrequently: true })!; let prev: Uint8ClampedArray | null = null;

async function load(d: "GPU" | "CPU") {
  const base = new URL("../vision/", self.location.href).href; // this file is served from assets/
  const files = await FilesetResolver.forVisionTasks(`${base}wasm`, true);
  const l = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: `${base}hand_landmarker.task`, delegate: d }, canvas: new OffscreenCanvas(1, 1), runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
  // The first run compiles shaders and can fail on weak drivers. Better to find out here than on a real frame.
  const c = new OffscreenCanvas(320, 240); c.getContext("2d")!.fillRect(0, 0, 320, 240); l.detectForVideo(c as unknown as HTMLCanvasElement, 1);
  return l;
}
/** A software-rendered "GPU" is slower than the CPU path, so it does not count as one. */
function realGpu() {
  try { const gl = new OffscreenCanvas(1, 1).getContext("webgl2"); if (!gl) return false; const x = gl.getExtension("WEBGL_debug_renderer_info"); const n = x ? String(gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) : ""; gl.getExtension("WEBGL_lose_context")?.loseContext(); return !/swiftshader|llvmpipe|software|basic render/i.test(n); } catch { return false; }
}
async function ensure(d: typeof want) {
  const t0 = performance.now(); if (lm && d === want) { post({ t: "ready", delegate, ms: 0 }); return; }
  lm?.close(); lm = null; want = d;
  const order: ("GPU" | "CPU")[] = d === "GPU" ? ["GPU", "CPU"] : d === "CPU" ? ["CPU"] : realGpu() ? ["GPU", "CPU"] : ["CPU"];
  let err: unknown; for (const x of order) { try { lm = await load(x); delegate = x; break; } catch (e) { err = e; } }
  if (!lm) throw err; post({ t: "ready", delegate, ms: Math.round(performance.now() - t0) });
}

/** Without a graphics card, copying a large picture into the model costs more than the model itself. The model looks at far fewer pixels anyway. */
const fit = new OffscreenCanvas(2, 2), fctx = fit.getContext("2d", { alpha: false, willReadFrequently: true })!;
/** In a dim room the picture is brightened, and smoothed a little against grain, before the model looks at it. */
let light = "none"; const lamp = (lum: number) => (lum >= 45 ? "none" : `blur(0.8px) brightness(${Math.min(2, 80 / Math.max(lum, 1)).toFixed(1)})`);
function shrink(f: Pic, w: number, h: number) { const k = Math.min(1, 480 / w), W = Math.round(w * k), H = Math.round(h * k); if (fit.width !== W || fit.height !== H) { fit.width = W; fit.height = H; } fctx.filter = light; fctx.drawImage(f, 0, 0, W, H); return fctx.getImageData(0, 0, W, H); }
function look(f: Pic) {
  sctx.drawImage(f, 0, 0, 32, 24); const d = sctx.getImageData(0, 0, 32, 24).data; let lum = 0; const g = new Uint8ClampedArray(768);
  for (let i = 0; i < 768; i++) { g[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11; lum += g[i]; }
  const m = presence && prev ? motion(g, prev) : 0; prev = g; return { lum: lum / 768, motion: m };
}

type Pic = VideoFrame | ImageBitmap; type Source = { read(): Promise<{ done: boolean; value?: Pic }>; cancel(): Promise<void> };
/** Pictures sent one by one from the page. The next is asked for only when this one is finished with. */
let give: ((b: ImageBitmap | null) => void) | null = null, first: ImageBitmap | null = null;
const posted = (): Source => ({ read: () => { if (first) { const b = first; first = null; return Promise.resolve({ done: false, value: b }); } post({ t: "next" }); return new Promise((res) => { give = (b) => { give = null; res(b ? { done: false, value: b } : { done: true }); }; }); }, cancel: async () => {} });
async function loop(r: Source, id: number) {
  let last = 0, lastHand = performance.now(), ts = 2, infer = 20, n = 0, since = performance.now(), looked = 0, dark = false, moved = 0, fails = 0;
  try {
    for (;;) {
      const { done, value: f } = await r.read(); if (done || !f) break;
      const now = performance.now();
      if (id !== run) { f.close(); break; }
      // With no hand for a while, look less often. With a slow computer, leave half of the time free.
      const fps = now - lastHand > 3000 ? Math.min(10, maxFps) : maxFps, gap = Math.max(1000 / fps - 6, infer * 1.4);
      if (now - last < gap) { f.close(); continue; }
      last = now;
      try {
        if (now - looked > 500) { const m = look(f); dark = m.lum < 34; light = lamp(m.lum); moved = Math.max(moved, m.motion); looked = now; }
        const w = "displayWidth" in f ? f.displayWidth : f.width, h = "displayHeight" in f ? f.displayHeight : f.height; ts = Math.max(ts + 1, Math.round(now));
        const res = lm!.detectForVideo(delegate === "CPU" || light !== "none" ? shrink(f, w, h) : (f as unknown as HTMLVideoElement), ts); fails = 0;
        const ms = performance.now() - now; infer = infer * 0.9 + ms * 0.1; n++;
        const hands: RawHand[] = res.landmarks.map((im, i) => ({
          side: res.handedness[i]?.[0]?.categoryName === "Left" ? "Left" : "Right", score: res.handedness[i]?.[0]?.score ?? 0,
          image: im.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })), world: res.worldLandmarks[i].map((p) => ({ x: -p.x, y: p.y, z: p.z })),
        }));
        if (hands.length) lastHand = now;
        post({ t: "hands", hands, aspect: w / h, at: now + performance.timeOrigin, inferMs: ms });
      } catch (e) { if (++fails > 5) { if (delegate === "GPU") { lm?.close(); lm = null; want = "auto"; await ensure("CPU"); fails = 0; } else throw e; } } finally { f.close(); }
      if (now - since > 1000) { post({ t: "stats", fps: Math.round((n * 1000) / (now - since)), inferMs: Math.round(infer * 10) / 10, dark, motion: moved, delegate }); moved = 0; n = 0; since = now; }
    }
  } catch (e) { post({ t: "error", message: e instanceof Error ? e.message : String(e) }); } finally { r.cancel().catch(() => {}); prev = null; }
}

let loading: Promise<void> = Promise.resolve();
self.onmessage = async ({ data: m }: MessageEvent<VisionIn>) => {
  if (m.t === "frame") { if (give) give(m.b); else { first?.close(); first = m.b; } return; }
  if (m.t === "stop") { run++; prev = null; first?.close(); first = null; give?.(null); return; }
  maxFps = m.maxFps; presence = m.presence; if (m.t === "config") return;
  const id = ++run; try { loading = loading.catch(() => {}).then(() => (id === run ? ensure(m.delegate) : undefined)); await loading; if (id === run) void loop(m.stream ? (m.stream.getReader() as unknown as Source) : posted(), id); else void m.stream?.cancel(); } catch (e) { if (id === run) post({ t: "error", message: e instanceof Error ? e.message : String(e) }); }
};

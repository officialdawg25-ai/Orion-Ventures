// Offline speech, in its own process so a crash or a slow model never stalls the interface.
// Audio is held in memory only. Speech that is not addressed to the assistant is discarded without being transcribed.
import fs from "node:fs";
import path from "node:path";
import { ClapDetector, DEFAULT_CLAP, type ClapConfig } from "../core/clap";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const sherpa = require("sherpa-onnx-node");
const SR = 16000;
export type SpeechOut = { t: "ready"; ms: number } | { t: "error"; message: string } | { t: "wake" } | { t: "clap" } | { t: "vad"; active: boolean } | { t: "text"; text: string; wake: boolean; ms: number; seconds: number } | { t: "listening"; on: boolean };
export type SpeechIn = { t: "init"; models: string; tmp: string; wake: number; check?: string; clap?: Partial<ClapConfig> } | { t: "audio"; s: Float32Array } | { t: "listen"; ms: number } | { t: "speaking"; on: boolean; barge?: boolean } | { t: "clap"; cfg: Partial<ClapConfig> } | { t: "reset" };

export class SpeechEngine {
  private kws: any; private ks: any; private vad: any; private asr: any;
  private n = 0; private wakeAt = -1e12; private armedUntil = -1; private armed = false; private speakingSince = -1; private spokeUntil = -1; private active = false;
  private clap = new ClapDetector({ ...DEFAULT_CLAP }); private rest = new Float32Array(0);
  constructor(private out: (m: SpeechOut) => void) {}

  init(m: Extract<SpeechIn, { t: "init" }>) {
    const t0 = Date.now(), K = path.join(m.models, "kws"), A = path.join(m.models, "moonshine");
    const f = (d: string, re: RegExp) => { const x = fs.readdirSync(d).find((n) => re.test(n)); if (!x) throw new Error(`speech model file missing in ${path.basename(d)}`); return path.join(d, x); };
    // Lower threshold and higher boost = easier to wake.
    const s = Math.max(0, Math.min(1, m.wake)), boost = (1.5 + 1.9 * s).toFixed(2), thr = (0.3 - 0.31 * s < 0.03 ? 0.03 : 0.3 - 0.31 * s).toFixed(3);
    fs.mkdirSync(m.tmp, { recursive: true });
    const kw = path.join(m.tmp, "keywords.txt"); fs.writeFileSync(kw, ["▁JA R VI S", "▁JA R V IS", "▁JE R VI S", "▁JE R V IS"].map((x) => `${x} :${boost} #${thr} @JARVIS\n`).join("")); // a very loud or distorted "Jarvis" sounds like "Jervis"
    this.kws = new sherpa.KeywordSpotter({ featConfig: { sampleRate: SR, featureDim: 80 }, modelConfig: { transducer: { encoder: f(K, /^encoder/), decoder: f(K, /^decoder/), joiner: f(K, /^joiner/) }, tokens: path.join(K, "tokens.txt"), numThreads: 1, provider: "cpu" }, keywordsFile: kw });
    this.ks = this.kws.createStream();
    this.vad = new sherpa.Vad({ sileroVad: { model: path.join(m.models, "silero_vad.onnx"), threshold: 0.45, minSpeechDuration: 0.12, minSilenceDuration: 0.5, maxSpeechDuration: 14, windowSize: 512 }, sampleRate: SR, numThreads: 1, provider: "cpu", debug: false }, 30);
    this.asr = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: SR, featureDim: 80 }, modelConfig: { moonshine: { encoder: path.join(A, "encoder_model.ort"), mergedDecoder: path.join(A, "decoder_model_merged.ort") }, tokens: path.join(A, "tokens.txt"), numThreads: 2, provider: "cpu", debug: false } });
    if (m.check) this.check(m.check);
    if (m.clap) this.clap.cfg = { ...this.clap.cfg, ...m.clap };
    this.out({ t: "ready", ms: Date.now() - t0 });
  }
  /** Loading is not proof of working. A recorded "Jarvis, ..." goes through the whole chain before "ready" is reported. It also warms the models up. */
  private check(file: string) {
    const b = fs.readFileSync(file), i = b.indexOf("data") + 8, n = (b.length - i) >> 1, s = new Float32Array(n + SR); for (let k = 0; k < n; k++) s[k] = b.readInt16LE(i + k * 2) / 32768;
    const out = this.out, got: SpeechOut[] = []; this.out = (x) => got.push(x);
    try { for (let k = 0; k < s.length; k += 512) this.audio(s.slice(k, k + 512)); } finally { this.out = out; }
    this.reset(); this.active = false; this.clap = new ClapDetector({ ...DEFAULT_CLAP }); this.kws.reset(this.ks); this.n = 0;
    if (!got.some((x) => x.t === "wake") || !got.some((x) => x.t === "text" && /volume/i.test(x.text))) throw new Error("the speech models loaded but did not understand the test recording");
  }
  setClap(c: Partial<ClapConfig>) { this.clap.cfg = { ...this.clap.cfg, ...c }; }
  /** Accept speech without the wake word for a while (follow-ups and approvals). Time is counted in audio samples. */
  listen(ms: number) { this.armedUntil = Math.max(this.armedUntil, this.n + (ms / 1000) * SR); if (ms > 0 && !this.armed) { this.armed = true; this.out({ t: "listening", on: true }); } }
  /**
   * While the assistant talks, its own voice reaches the microphone. Only the wake word can interrupt it, unless the conversation is open:
   * then everything is recognised, and the assistant takes its own words out. Never while it waits for an approval, which it could otherwise give itself.
   */
  private barge = false;
  speaking(on: boolean, barge = false) {
    if (on) { this.barge = barge && this.armed; if (this.speakingSince < 0) this.speakingSince = this.n; } else if (this.speakingSince >= 0) { this.spokeUntil = this.n + 0.25 * SR; if (this.armed) this.armedUntil = Math.max(this.armedUntil, this.n + 6 * SR); this.speakingSince = -1; }
  }
  reset() { this.vad?.reset(); this.armedUntil = -1; this.wakeAt = -1e12; this.rest = new Float32Array(0); if (this.armed) { this.armed = false; this.out({ t: "listening", on: false }); } }

  audio(s: Float32Array) {
    if (!this.asr) return;
    if (this.clap.push(s) && this.speakingSince < 0) this.out({ t: "clap" });
    const buf = new Float32Array(this.rest.length + s.length); buf.set(this.rest); buf.set(s, this.rest.length);
    let i = 0;
    for (; i + 512 <= buf.length; i += 512) {
      const w = buf.slice(i, i + 512); this.n += 512;
      this.vad.acceptWaveform(w);
      const det = this.vad.isDetected(); if (det !== this.active) { this.active = det; this.out({ t: "vad", active: det }); }
      this.ks.acceptWaveform({ sampleRate: SR, samples: w });
      while (this.kws.isReady(this.ks)) {
        this.kws.decode(this.ks);
        if (this.kws.getResult(this.ks).keyword) { this.kws.reset(this.ks); if (this.n - this.wakeAt > SR) this.out({ t: "wake" }); this.wakeAt = this.n; this.speakingSince = -1; this.listen(9000); }
      }
      while (!this.vad.isEmpty()) { const seg = this.vad.front(false);  this.vad.pop(); this.segment(seg.samples); } // copied: Electron does not allow memory owned by native code
      if (this.armed && !this.active && this.n > this.armedUntil && this.speakingSince < 0) { this.armed = false; this.out({ t: "listening", on: false }); }
    }
    this.rest = buf.slice(i);
  }

  private segment(samples: Float32Array) {
    const start = this.n - samples.length - 0.5 * SR; // the segment is released after the closing silence
    const wake = this.wakeAt >= start - 0.3 * SR;
    const overOwnVoice = (this.speakingSince >= 0 && start + samples.length > this.speakingSince) || start < this.spokeUntil - 0.25 * SR;
    if (!wake && !(this.barge && this.armed && overOwnVoice) && (overOwnVoice || !this.armed || start > this.armedUntil)) return; // not for us: never transcribed
    const t0 = Date.now(), pad = new Float32Array(samples.length + 0.4 * SR); pad.set(samples, 0.2 * SR);
    const st = this.asr.createStream(); st.acceptWaveform({ sampleRate: SR, samples: pad }); this.asr.decode(st);
    const text = String(this.asr.getResult(st).text ?? "").trim();
    if (text && /[a-z0-9]/i.test(text)) this.out({ t: "text", text, wake, ms: Date.now() - t0, seconds: samples.length / SR });
  }
}

const port = (process as unknown as { parentPort?: { on(e: "message", f: (m: { data: SpeechIn }) => void): void; postMessage(m: SpeechOut): void } }).parentPort;
if (port) {
  const e = new SpeechEngine((m) => port.postMessage(m));
  port.on("message", ({ data: m }) => {
    try {
      if (m.t === "init") e.init(m); else if (m.t === "audio") e.audio(m.s); else if (m.t === "listen") e.listen(m.ms); else if (m.t === "speaking") e.speaking(m.on, m.barge); else if (m.t === "clap") e.setClap(m.cfg); else if (m.t === "reset") e.reset();
    } catch (x) { port.postMessage({ t: "error", message: x instanceof Error ? x.message : String(x) }); }
  });
}

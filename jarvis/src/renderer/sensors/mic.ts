import type { Settings } from "../../core/settings";
import worklet from "./mic.worklet.js?url";

export class Mic {
  /** Loudness of the last block, 0..1. Drives the core and the waveform. */
  level = 0; private ctx: AudioContext | null = null; private stream: MediaStream | null = null; private seq = 0;
  constructor(private out: (s: Float32Array) => void, private ended: (why: string) => void) {}
  get on() { return !!this.stream; }
  async start(v: Settings["voice"]) {
    this.stop(); const id = ++this.seq;
    // Noise suppression removes claps, and automatic gain hides how loud they are. Echo cancellation stays, so the assistant does not hear itself.
    const s = await navigator.mediaDevices.getUserMedia({ video: false, audio: { ...(v.deviceId ? { deviceId: { ideal: v.deviceId } } : {}), echoCancellation: true, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    if (id !== this.seq) { s.getTracks().forEach((t) => t.stop()); return; }
    const ctx = new AudioContext({ sampleRate: 16000, latencyHint: "interactive" });
    try { await ctx.audioWorklet.addModule(worklet); } catch (e) { s.getTracks().forEach((t) => t.stop()); void ctx.close(); throw e; }
    if (id !== this.seq) { s.getTracks().forEach((t) => t.stop()); void ctx.close(); return; }
    this.stream = s; this.ctx = ctx;
    const n = new AudioWorkletNode(ctx, "mic", { numberOfInputs: 1, numberOfOutputs: 0 }); ctx.createMediaStreamSource(s).connect(n);
    n.port.onmessage = (e: MessageEvent<Float32Array>) => { if (!this.stream) return; let a = 0; for (const x of e.data) a += x * x; this.level = Math.min(1, Math.sqrt(a / e.data.length) * 6); this.out(e.data); };
    s.getAudioTracks()[0].onended = () => { this.stop(); this.ended("The microphone was disconnected"); };
    await ctx.resume();
  }
  stop() { this.seq++; this.level = 0; this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); this.stream = null; void this.ctx?.close(); this.ctx = null; }
}

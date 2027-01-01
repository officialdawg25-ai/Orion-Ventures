import type { Settings } from "../../core/settings";
import { phone } from "../device";
import { live } from "../store";
import type { VisionIn, VisionOut } from "./vision.worker";

type Proc = { new (o: { track: MediaStreamTrack; maxBufferSize?: number }): { readable: ReadableStream<VideoFrame> } };
export class Camera {
  private video: HTMLVideoElement | null = null; private busy = false;
  stream: MediaStream | null = null; private worker: Worker | null = null; private seq = 0; private idle = 0; private took = 0;
  constructor(private out: (m: VisionOut) => void, private ended: (why: string) => void) {}
  private send(m: VisionIn, t: Transferable[] = []) {
    if (!this.worker) { this.worker = new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module", name: "vision" }); this.worker.onmessage = (e) => { if (e.data.t === "next") this.busy = false; else if (this.stream) this.out(e.data); }; this.worker.onerror = (e) => { this.ended(e.message || "Hand tracking stopped"); }; }
    this.worker.postMessage(m, t);
  }
  async start(c: Settings["camera"]) {
    this.stop(); clearTimeout(this.idle); const id = ++this.seq;
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(c.deviceId ? { deviceId: { ideal: c.deviceId } } : phone ? { facingMode: "user" } : {}), width: { ideal: phone ? 640 : 1280 }, height: { ideal: phone ? 480 : 720 }, frameRate: { ideal: Math.max(30, c.maxFps) } } });
    if (id !== this.seq) { s.getTracks().forEach((t) => t.stop()); return; }
    this.stream = s; const track = s.getVideoTracks()[0];
    track.onended = () => { this.stop(); this.ended("The camera was disconnected"); };
    if (phone || !("MediaStreamTrackProcessor" in window)) { await this.pictures(s, id, c); return; }
    const p = new (window as unknown as { MediaStreamTrackProcessor: Proc }).MediaStreamTrackProcessor({ track, maxBufferSize: 1 });
    this.send({ t: "start", stream: p.readable, delegate: c.delegate, maxFps: c.maxFps, presence: c.presence }, [p.readable as unknown as Transferable]);
  }
  /** Phones turn the sensor picture to match how the phone is held, and only the video element applies that everywhere. So frames come from there. */
  private async pictures(s: MediaStream, id: number, c: Settings["camera"]) {
    const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.srcObject = s; this.video = v; this.busy = false;
    this.send({ t: "start", stream: null, delegate: c.delegate, maxFps: c.maxFps, presence: c.presence }); await v.play();
    const next = (f: () => void) => ("requestVideoFrameCallback" in v ? void v.requestVideoFrameCallback(f) : void setTimeout(f, 33));
    const take = async () => {
      if (id !== this.seq) return; next(() => void take()); if (this.busy || !v.videoWidth || (live.strained && performance.now() - this.took < 500)) return; this.busy = true; this.took = performance.now(); // two a second while Android itself is short of time
      const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
      try { const b = await createImageBitmap(v, { resizeWidth: Math.round(v.videoWidth * k), resizeHeight: Math.round(v.videoHeight * k), resizeQuality: "low" }); if (id !== this.seq) { b.close(); return; } this.send({ t: "frame", b }, [b]); } catch { this.busy = false; }
    };
    next(() => void take());
  }
  config(c: Settings["camera"]) { if (this.stream) this.send({ t: "config", maxFps: c.maxFps, presence: c.presence }); }
  /** Stopping the track is what releases the device and turns the camera light off. */
  stop() { this.seq++; const s = this.stream; this.stream = null; if (this.video) { this.video.srcObject = null; this.video = null; } if (s) { s.getTracks().forEach((t) => { t.onended = null; t.stop(); }); this.worker?.postMessage({ t: "stop" } satisfies VisionIn);
    // The model takes hundreds of megabytes. Give them back when the camera stays off.
    clearTimeout(this.idle); this.idle = window.setTimeout(() => { if (!this.stream) { this.worker?.terminate(); this.worker = null; } }, 15000); } }
}

import type { Settings } from "../../core/settings";
import type { VisionIn, VisionOut } from "./vision.worker";

type Proc = { new (o: { track: MediaStreamTrack; maxBufferSize?: number }): { readable: ReadableStream<VideoFrame> } };
export class Camera {
  stream: MediaStream | null = null; private worker: Worker | null = null; private seq = 0; private idle = 0;
  constructor(private out: (m: VisionOut) => void, private ended: (why: string) => void) {}
  private send(m: VisionIn, t: Transferable[] = []) {
    if (!this.worker) { this.worker = new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module", name: "vision" }); this.worker.onmessage = (e) => this.stream && this.out(e.data); this.worker.onerror = (e) => { this.ended(e.message || "Hand tracking stopped"); }; }
    this.worker.postMessage(m, t);
  }
  async start(c: Settings["camera"]) {
    this.stop(); clearTimeout(this.idle); const id = ++this.seq;
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(c.deviceId ? { deviceId: { ideal: c.deviceId } } : {}), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: Math.max(30, c.maxFps) } } });
    if (id !== this.seq) { s.getTracks().forEach((t) => t.stop()); return; }
    this.stream = s; const track = s.getVideoTracks()[0];
    track.onended = () => { this.stop(); this.ended("The camera was disconnected"); };
    const p = new (window as unknown as { MediaStreamTrackProcessor: Proc }).MediaStreamTrackProcessor({ track, maxBufferSize: 1 });
    this.send({ t: "start", stream: p.readable, delegate: c.delegate, maxFps: c.maxFps, presence: c.presence }, [p.readable as unknown as Transferable]);
  }
  config(c: Settings["camera"]) { if (this.stream) this.send({ t: "config", maxFps: c.maxFps, presence: c.presence }); }
  /** Stopping the track is what releases the device and turns the camera light off. */
  stop() { this.seq++; const s = this.stream; this.stream = null; if (s) { s.getTracks().forEach((t) => { t.onended = null; t.stop(); }); this.worker?.postMessage({ t: "stop" } satisfies VisionIn);
    // The model takes hundreds of megabytes. Give them back when the camera stays off.
    clearTimeout(this.idle); this.idle = window.setTimeout(() => { if (!this.stream) { this.worker?.terminate(); this.worker = null; } }, 15000); } }
}

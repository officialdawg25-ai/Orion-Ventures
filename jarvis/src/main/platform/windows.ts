import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { AppInfo, BrightnessState, Host, KeyName, MediaAction, PowerAction, PowerInfo, ProcessInfo, SystemEvent, VolumeState, WindowInfo } from "../../core/host";

/** Talks to JarvisHost.exe over its private stdin/stdout. No port is opened, so no other program can connect to it. */
export class WindowsHost implements Host {
  readonly platform = "windows" as const;
  private p: ChildProcessWithoutNullStreams | null = null; private seq = 0; private buf = ""; private stopped = false; private restarts: number[] = [];
  private wait = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; t: ReturnType<typeof setTimeout> }>();
  constructor(private exe: string) { this.start(); }
  private start() {
    const p = spawn(this.exe, [], { windowsHide: true, stdio: "pipe" }); this.p = p; this.buf = "";
    p.stdout.setEncoding("utf8"); p.stdout.on("data", (s: string) => {
      this.buf += s; let i: number;
      while ((i = this.buf.indexOf("\n")) >= 0) { const l = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (l) this.line(l); }
    });
    p.stdin.on("error", () => {}); p.on("error", (e) => this.down(e.message)); p.on("exit", (c) => this.down(`the Windows companion stopped (${c})`));
  }
  private line(l: string) { let m: any; try { m = JSON.parse(l); } catch { return; } const w = this.wait.get(m.i); if (!w) return; this.wait.delete(m.i); clearTimeout(w.t); if ("e" in m) w.rej(new Error(m.e)); else w.res(m.r); }
  private down(why: string) {
    if (!this.p) return; this.p = null;
    for (const w of this.wait.values()) { clearTimeout(w.t); w.rej(new Error(why)); } this.wait.clear();
    const now = Date.now(); this.restarts = this.restarts.filter((t) => now - t < 60000);
    if (!this.stopped && this.restarts.length < 5) { this.restarts.push(now); setTimeout(() => !this.stopped && this.start(), 500); }
  }
  get alive() { return !!this.p; }
  call<T>(op: string, a: object = {}, ms = 20000): Promise<T> {
    return new Promise((res, rej) => {
      if (!this.p) return rej(new Error("the Windows companion isn't running"));
      const i = ++this.seq; const t = setTimeout(() => { this.wait.delete(i); rej(new Error("Windows took too long to answer")); }, ms);
      this.wait.set(i, { res, rej, t }); this.p.stdin.write(`${JSON.stringify({ i, op, a })}\n`);
    });
  }
  getVolume() { return this.call<VolumeState>("volume.get"); } async setVolume(level: number) { await this.call("volume.set", { level }); } async setMuted(muted: boolean) { await this.call("volume.mute", { muted }); }
  getBrightness() { return this.call<BrightnessState>("brightness.get"); } async setBrightness(level: number) { await this.call("brightness.set", { level }); }
  windows() { return this.call<WindowInfo[]>("windows"); } async focusWindow(id: string) { await this.call("window.focus", { id }); }
  async setWindowState(id: string, state: string) { await this.call("window.state", { id, state }); } async closeWindow(id: string) { await this.call("window.close", { id }); }
  apps() { return this.call<AppInfo[]>("apps"); } async launch(id: string, args: string[] = []) { await this.call("launch", { id, args }); }
  processes() { return this.call<ProcessInfo[]>("processes"); } power() { return this.call<PowerInfo>("power"); } events() { return this.call<SystemEvent[]>("events"); }
  async screenshot(path: string) { await this.call("screenshot", { path }); } async key(key: KeyName) { await this.call("key", { key }); } async typeText(text: string) { await this.call("text", { text }); }
  async media(action: MediaAction) { await this.call("media", { action }); } playing() { return this.call<boolean | null>("playing"); } async powerAction(action: PowerAction) { await this.call("power.do", { action }); }
  private fast(s: string) { this.p?.stdin.write(`${s}\n`); }
  pointer(x: number, y: number) { this.fast(`p ${x.toFixed(5)} ${y.toFixed(5)}`); } button(d: boolean) { this.fast(`b ${d ? 1 : 0}`); } wheel(dx: number, dy: number) { this.fast(`w ${Math.round(dx)} ${Math.round(dy)}`); }
  dispose() { this.stopped = true; this.p?.stdin.end(); }
}

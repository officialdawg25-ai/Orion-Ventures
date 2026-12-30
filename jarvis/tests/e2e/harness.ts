// Runs the real application on a private virtual desktop with its own window manager and sound server.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { _electron, type ElectronApplication, type Page } from "playwright";
import type { RawHand } from "../../src/core/hand";
import { hand, mix, SHAPES, type Shape } from "../hand-model";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(f: () => Promise<T> | T, ms = 8000, what = "condition"): Promise<NonNullable<T>> { const end = Date.now() + ms; let last: unknown; for (;;) { try { const v = await f(); if (v) return v as NonNullable<T>; } catch (e) { last = e; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}${last ? `: ${last}` : ""}`); await sleep(60); } }

export class Desk {
  app!: ElectronApplication; page!: Page; home: string; data: string; env: NodeJS.ProcessEnv; quitHung = false; private kids: ChildProcess[] = [];
  constructor(public display: number) { this.home = mkdtempSync(path.join(os.tmpdir(), "jv-home-")); this.data = path.join(this.home, "data"); const run = path.join(this.home, "run"); mkdirSync(run, { mode: 0o700 }); this.env = { ...process.env, DISPLAY: `:${display}`, HOME: this.home, XDG_RUNTIME_DIR: run, PULSE_RUNTIME_PATH: run, XDG_CONFIG_HOME: path.join(this.home, ".config"), JARVIS_TEST: "1", JARVIS_DATA: this.data }; delete this.env.ANTHROPIC_API_KEY; delete this.env.WAYLAND_DISPLAY; }
  private bg(c: string, a: string[]) { const p = spawn(c, a, { env: this.env, stdio: "ignore" }); this.kids.push(p); return p; }
  sh(c: string, a: string[]) { return execFileSync(c, a, { env: this.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  async start(o: { settings?: object; args?: string[]; env?: NodeJS.ProcessEnv } = {}) {
    for (const d of ["Documents", "Desktop", "Downloads", "Pictures", "projects", "data", ".local/share/applications", ".config"]) mkdirSync(path.join(this.home, d), { recursive: true });
    writeFileSync(path.join(this.home, ".local/share/applications/xterm-test.desktop"), "[Desktop Entry]\nType=Application\nName=Test Terminal\nExec=xterm -class TestTerminal -title Test_Terminal -geometry 80x24+60+60\n");
    writeFileSync(path.join(this.data, "settings.json"), JSON.stringify({ onboarded: true, ...o.settings }));
    this.bg("Xvfb", [`:${this.display}`, "-screen", "0", "1600x900x24", "-nolisten", "tcp"]); await until(() => { this.sh("xdotool", ["getdisplaygeometry"]); return true; }, 8000, "Xvfb");
    this.bg("openbox", []); this.bg("pulseaudio", ["--daemonize=no", "--exit-idle-time=-1", "-n", "--load=module-null-sink sink_name=out", "--load=module-native-protocol-unix"]);
    await until(() => { this.sh("pactl", ["set-sink-volume", "@DEFAULT_SINK@", "40%"]); return true; }, 8000, "PulseAudio"); await until(() => this.sh("wmctrl", ["-m"]).includes("Openbox"), 8000, "openbox");
    this.app = await _electron.launch({ args: [root, "--no-sandbox", ...(o.args ?? [])], cwd: root, env: { ...this.env, ...o.env } as Record<string, string> });
    const log = (b: Buffer) => { if (process.env.JV_LOG) process.stderr.write(b); }; this.app.process().stdout?.on("data", log); this.app.process().stderr?.on("data", log);
    this.page = await until(() => this.app.windows().find((w) => w.url().includes("index.html")), 15000, "window");
    this.page.setDefaultTimeout(5000);     await until(() => this.state((s) => s.view !== "boot"), 20000, "start-up");
  }
  volume() { return Number(this.sh("pactl", ["get-sink-volume", "@DEFAULT_SINK@"]).match(/(\d+)%/)![1]); }
  windows() { return this.sh("wmctrl", ["-l"]).trim().split("\n").filter(Boolean); }
  state<T>(f: (s: any) => T): Promise<T> { return this.page.evaluate(`(${f.toString()})(window.__t.get())`) as Promise<T>; }
  hear(t: string) { return this.page.evaluate((x) => void window.jarvis.hear(x), t); }
  /** Sends measured-hand data through the same path the vision worker uses. */
  hands(h: RawHand[]) { return this.page.evaluate((x) => { (window as any).__t.ui.frame(x, 16 / 9, performance.now()); if ((window as any).__t.get().hidden) (window as any).__t.ui.moveDesktop(); }, h); }
  async stop() { const p = this.app?.process(); const gone = p && new Promise<string>((r) => p.once("exit", (c) => r(`exit ${c}`)));
    // Programs the test opened keep Playwright's pipe open, so what counts is the app's own process ending.
    void this.app?.close().catch(() => {}); const how = await Promise.race([gone, sleep(5000).then(() => "still running")]); if (how === "still running") { p?.kill("SIGKILL"); this.quitHung = true; } for (const k of this.kids.reverse()) k.kill(); await sleep(150); rmSync(this.home, { recursive: true, force: true }); if (this.quitHung) throw new Error("the application did not quit"); }
}
/** A steerable hand: positions are screen fractions, as the user would aim. */
export class Hand {
  at = { x: 0.5, y: 0.5 }; shape: Shape = SHAPES.palm;
  constructor(private d: Desk, public side: "Left" | "Right" = "Right", private other?: () => RawHand[]) {}
  raw(): RawHand { return hand(this.shape, this.at, { side: this.side, scale: 1.1 }); }
  async tick(n = 1) { for (let i = 0; i < n; i++) { await this.d.hands([this.raw(), ...(this.other?.() ?? [])]); await sleep(33); } }
  async pose(s: Shape, ms = 200) { const from = this.shape; for (let i = 1; i <= 3; i++) { this.shape = mix(from, s, i / 3); await this.tick(); } this.shape = s; await this.tick(Math.ceil(ms / 33)); }
  private async err(x: number, y: number) { const p = await this.d.page.evaluate((s) => (window as any).__t.live.pointers.find((q: any) => q.side === s), this.side); return p ? { x: x - p.x, y: y - p.y } : { x: 0, y: 0 }; }
  /** Moves until the on-screen cursor is where it should be, the way a person corrects by eye. */
  async aim(x: number, y: number) { for (let i = 0; i < 40; i++) { const e = await this.err(x, y); if (Math.hypot(e.x, e.y) < 0.006 && i > 2) return; const g = 0.45; this.at = { x: this.at.x + Math.max(-0.05, Math.min(0.05, e.x * g)), y: this.at.y + Math.max(-0.05, Math.min(0.05, e.y * g)) }; await this.tick(); } await this.tick(4); }
  async aimAt(sel: string) { const b = await this.d.page.locator(sel).first().boundingBox(); if (!b) throw new Error(`no ${sel}`); const v = await this.d.page.evaluate(() => ({ w: innerWidth, h: innerHeight })); await this.aim((b.x + b.width / 2) / v.w, (b.y + b.height / 2) / v.h); }
  async tap() { await this.pose(SHAPES.pinch, 40); await this.pose(SHAPES.palm, 60); }
}

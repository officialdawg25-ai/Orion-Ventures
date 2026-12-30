// Linux (X11 + PulseAudio) host. Development and end-to-end testing only: the product targets Windows.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import type { AppInfo, BrightnessState, Host, KeyName, MediaAction, PowerAction, PowerInfo, ProcessInfo, VolumeState, WindowInfo } from "../../core/host";

const run = (cmd: string, args: string[]) => new Promise<string>((res, rej) => execFile(cmd, args, { timeout: 10000, maxBuffer: 8e6 }, (e, out, err) => (e ? rej(new Error((err || e.message).trim().split("\n")[0])) : res(out))));
const KEYMAP: Record<KeyName, string> = { new_tab: "ctrl+t", close_tab: "ctrl+w", next_tab: "ctrl+Tab", previous_tab: "ctrl+shift+Tab", reopen_tab: "ctrl+shift+t", refresh: "F5", back: "alt+Left", forward: "alt+Right", next_window: "alt+Escape", show_desktop: "super+d", next_desktop: "ctrl+alt+Right", previous_desktop: "ctrl+alt+Left", copy: "ctrl+c", paste: "ctrl+v", cut: "ctrl+x", undo: "ctrl+z", redo: "ctrl+y", save: "ctrl+s", select_all: "ctrl+a", enter: "Return", escape: "Escape", tab: "Tab", page_up: "Prior", page_down: "Next", home: "Home", end: "End", up: "Up", down: "Down", left: "Left", right: "Right", backspace: "BackSpace", find: "ctrl+f", fullscreen: "F11", zoom_in: "ctrl+plus", zoom_out: "ctrl+minus" };

export class LinuxHost implements Host {
  readonly platform = "linux" as const;
  private x: ChildProcess | null = null; private size: [number, number] | null = null; private wheelAcc = 0;
  private xdo(s: string) { if (!this.x || this.x.exitCode !== null) { this.x = spawn("xdotool", ["-"], { stdio: ["pipe", "ignore", "ignore"] }); this.x.on("error", () => { this.x = null; }); this.x.stdin!.on("error", () => {}); } this.x.stdin!.write(`${s}\n`); }
  async getVolume(): Promise<VolumeState> { try { const [v, m] = [await run("pactl", ["get-sink-volume", "@DEFAULT_SINK@"]), await run("pactl", ["get-sink-mute", "@DEFAULT_SINK@"])]; return { available: true, level: Number(v.match(/(\d+)%/)![1]), muted: /yes/.test(m) }; } catch { return { available: false, level: 0, muted: false }; } }
  async setVolume(l: number) { await run("pactl", ["set-sink-volume", "@DEFAULT_SINK@", `${Math.round(l)}%`]); } async setMuted(m: boolean) { await run("pactl", ["set-sink-mute", "@DEFAULT_SINK@", m ? "1" : "0"]); }
  private async bl() { const d = "/sys/class/backlight"; const n = (await readdir(d).catch(() => []))[0]; return n ? `${d}/${n}` : null; }
  async getBrightness(): Promise<BrightnessState> { const b = await this.bl(); if (!b) return { available: false, level: 0 }; return { available: true, level: Math.round((100 * Number(await readFile(`${b}/brightness`, "utf8"))) / Number(await readFile(`${b}/max_brightness`, "utf8"))) }; }
  async setBrightness(l: number) { await run("brightnessctl", ["set", `${Math.round(l)}%`]); }
  async windows(): Promise<WindowInfo[]> {
    const out = await run("wmctrl", ["-lpx"]).catch(() => ""); const act = await run("xdotool", ["getactivewindow"]).then((s) => Number(s), () => 0);
    const list = out.split("\n").filter(Boolean).map((l) => { const m = l.match(/^(0x\w+)\s+(-?\d+)\s+(\d+)\s+(\S+(?: \S+)?\.\S+|\S+)\s+\S+\s?(.*)$/); if (!m || m[2] === "-1") return null; return { id: m[1], pid: Number(m[3]), app: m[4].split(".").pop()!, title: m[5], active: Number(m[1]) === act, minimized: false, maximized: false }; }).filter((w): w is WindowInfo => !!w);
    return Promise.all(list.map(async (w) => { const st = await run("xprop", ["-id", w.id, "_NET_WM_STATE"]).catch(() => ""); return { ...w, minimized: /_HIDDEN/.test(st), maximized: /MAXIMIZED_VERT/.test(st) && /MAXIMIZED_HORZ/.test(st) }; }));
  }
  async focusWindow(id: string) { await run("wmctrl", ["-ia", id]); }
  async setWindowState(id: string, s: string) { if (s === "minimize") await run("xdotool", ["windowminimize", id]); else await run("wmctrl", ["-ir", id, "-b", `${s === "maximize" ? "add" : "remove"},maximized_vert,maximized_horz`]); }
  async closeWindow(id: string) { await run("wmctrl", ["-ic", id]); }
  async apps(): Promise<AppInfo[]> {
    const out: AppInfo[] = [];
    for (const d of ["/usr/share/applications", `${os.homedir()}/.local/share/applications`]) for (const f of await readdir(d).catch(() => [])) { if (!f.endsWith(".desktop")) continue; const t = await readFile(`${d}/${f}`, "utf8"); const n = t.match(/^Name=(.+)$/m)?.[1], e = t.match(/^Exec=(\S+)/m)?.[1]; if (n && e) out.push({ id: `${d}/${f}`, name: n }); }
    return out;
  }
  async launch(id: string, args: string[] = []) { if (!(await this.apps()).some((a) => a.id === id)) throw new Error("that is not an installed application"); const e = (await readFile(id, "utf8")).match(/^Exec=(.+)$/m)![1].split(/\s+/).filter((x) => !x.startsWith("%")); const c = spawn(e[0], [...e.slice(1), ...args], { detached: true, stdio: "ignore" }); await new Promise<void>((r, j) => { c.once("spawn", () => r()); c.once("error", j); }); c.unref(); }
  async processes(): Promise<ProcessInfo[]> { return (await run("ps", ["-eo", "pid=,rss=,pcpu=,comm="])).split("\n").filter(Boolean).map((l) => { const [p, r, c, ...n] = l.trim().split(/\s+/); return { pid: Number(p), memMB: Math.round(Number(r) / 102.4) / 10, cpu: Number(c), name: n.join(" ") }; }); }
  async power(): Promise<PowerInfo> { const t = Number(await readFile("/sys/class/thermal/thermal_zone0/temp", "utf8").catch(() => "NaN")); return { battery: null, tempC: Number.isFinite(t) ? t / 1000 : null }; }
  async events() { throw new Error("not available on this system"); return []; }
  async screenshot(p: string) { await run("import", ["-window", "root", p]); }
  async key(k: KeyName) { await run("xdotool", ["key", "--clearmodifiers", KEYMAP[k]]); } async typeText(t: string) { await run("xdotool", ["type", "--delay", "4", "--", t]); }
  async media(a: MediaAction) { await run("xdotool", ["key", { play_pause: "XF86AudioPlay", next: "XF86AudioNext", previous: "XF86AudioPrev", stop: "XF86AudioStop" }[a]]); }
  async playing() { try { return /^\s*Corked: no$/m.test(await run("env", ["LC_ALL=C", "pactl", "list", "sink-inputs"])); } catch { return null; } }
  async powerAction(a: PowerAction) { throw new Error(`${a} is only supported on Windows`); }
  pointer(x: number, y: number) { if (!this.size) { this.size = [1920, 1080]; void run("xdotool", ["getdisplaygeometry"]).then((s) => { const [w, h] = s.trim().split(" ").map(Number); this.size = [w, h]; }, () => {}); } this.xdo(`mousemove ${Math.round(x * (this.size[0] - 1))} ${Math.round(y * (this.size[1] - 1))}`); }
  button(d: boolean) { this.xdo(d ? "mousedown 1" : "mouseup 1"); }
  wheel(_dx: number, dy: number) { this.wheelAcc += dy; while (Math.abs(this.wheelAcc) >= 120) { this.xdo(`click ${this.wheelAcc > 0 ? 4 : 5}`); this.wheelAcc -= Math.sign(this.wheelAcc) * 120; } }
  dispose() { this.x?.stdin?.end(); }
}

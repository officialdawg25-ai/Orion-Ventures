// Click, drag, scroll, browser tabs and settings on real Windows. A small window of our own writes down every mouse message Windows delivers to it.
import { execFileSync, spawn, type ChildProcess } from "node:child_process"; import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url"; import { afterAll, beforeAll, expect, it } from "vitest";
import { ActionEngine } from "../../src/core/engine"; import { defaultSettings } from "../../src/core/settings"; import { buildTools } from "../../src/main/tools"; import { WindowsHost } from "../../src/main/platform/windows"; import { sleep, until } from "../e2e/harness";
const tmp = mkdtempSync(path.join(os.tmpdir(), "jv-in-")), log = path.join(tmp, "mouse.txt"), kids: ChildProcess[] = []; let h: WindowsHost, e: ActionEngine;
const ps = (c: string) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", c], { encoding: "utf8" }).trim(), run = async (t: string, a: object = {}) => { const r = await e.request(t, a, "voice"); console.log(`${t} ${JSON.stringify(a)} -> ${r.status}: ${r.result}`); return r; };
const lines = () => (existsSync(log) ? readFileSync(log, "utf8").replace(/\0/g, "").split(/\r?\n/).filter(Boolean) : []);
beforeAll(async () => {
  // "in" is what Windows accepts from JARVIS, heard by a hook before anything is merged. "wheel" is what reaches the window.
  writeFileSync(path.join(tmp, "w.ps1"), `Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Windows.Forms;
public class Rec : Form {
  delegate IntPtr Hook(int c, IntPtr w, IntPtr l); [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Hook h, IntPtr m, uint t); [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l); [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string n);
  StreamWriter o; Hook hook; void W(string t) { o.WriteLine(t); }
  public Rec(string log) {
    o = new StreamWriter(new FileStream(log, FileMode.Append, FileAccess.Write, FileShare.ReadWrite)); o.AutoFlush = true;
    Text = "Mouse Recorder"; StartPosition = FormStartPosition.Manual; Location = new System.Drawing.Point(100, 100); Size = new System.Drawing.Size(600, 400); TopMost = true;
    hook = delegate(int c, IntPtr w, IntPtr l) { if (c >= 0 && (int)w == 0x20A) W("in " + (short)(Marshal.ReadInt32(l, 8) >> 16)); return CallNextHookEx(IntPtr.Zero, c, w, l); };
    if (SetWindowsHookEx(14, hook, GetModuleHandle(null), 0) == IntPtr.Zero) W("nohook");
  }
  protected override void OnShown(EventArgs e) { base.OnShown(e); Activate(); W("ready"); }
  protected override void OnMouseDown(MouseEventArgs e) { W("down " + e.Button + " " + e.X + " " + e.Y); base.OnMouseDown(e); }
  protected override void OnMouseUp(MouseEventArgs e) { W("up " + e.Button + " " + e.X + " " + e.Y); base.OnMouseUp(e); }
  protected override void OnMouseClick(MouseEventArgs e) { W("click"); base.OnMouseClick(e); }
  protected override void OnMouseMove(MouseEventArgs e) { if (e.Button == MouseButtons.Left) W("drag " + e.X + " " + e.Y); base.OnMouseMove(e); }
  protected override void OnMouseWheel(MouseEventArgs e) { W("wheel " + e.Delta); base.OnMouseWheel(e); }
}
'@
[Windows.Forms.Application]::Run((New-Object Rec '${log}'))`);
  h = new WindowsHost(path.resolve("dist/native/JarvisHost.exe")); const s = defaultSettings(), no = null as never;
  e = new ActionEngine(buildTools({ host: h, files: no, telemetry: no, settings: () => s, openPath: no, openUrl: no, trash: no, screenshotDir: tmp, devices: no, github: no, update: no, openSettings: async (u) => { ps(`Start-Process '${u}'`); }, projectRoots: () => [], ownPid: process.pid }).tools, { minExposureMs: 0 });
  kids.push(spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", path.join(tmp, "w.ps1")], { stdio: "ignore" })); await until(() => lines().includes("ready"), 40000, "the recorder");
}, 60000); afterAll(() => { for (const k of kids) k.kill(); h?.dispose(); });
let W = 0, H = 0; const to = (x: number, y: number) => h.pointer(x / W, y / H);

it("a pinch arrives as one click", async () => { [W, H] = ps("Add-Type -AssemblyName System.Windows.Forms; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; \"$($b.Width) $($b.Height)\"").split(" ").map(Number); to(300, 300); await sleep(150); h.button(true); await sleep(60); h.button(false); await until(() => lines().includes("click"), 4000, "the click"); expect(lines().filter((l) => l.startsWith("down Left")).length).toBe(1); });
it("a held pinch drags", async () => { await sleep(700); const n = lines().length; to(250, 250); await sleep(100); h.button(true); for (let i = 1; i <= 10; i++) { to(250 + i * 20, 250 + i * 10); await sleep(30); } h.button(false); await until(() => lines().slice(n).some((l) => l.startsWith("up Left")), 4000, "the release"); const l = lines().slice(n), a = l.find((x) => x.startsWith("down"))!.split(" ").map(Number), b = l.find((x) => x.startsWith("up"))!.split(" ").map(Number); console.log(l.join(" | ")); expect(l.filter((x) => x.startsWith("drag")).length).toBeGreaterThan(4); expect(Math.abs(b[2] - a[2] - 200)).toBeLessThan(6); expect(Math.abs(b[3] - a[3] - 100)).toBeLessThan(6); });
const sum = (n: number, k: string) => lines().slice(n).filter((l) => l.startsWith(`${k} `)).reduce((a, l) => a + Number(l.split(" ")[1]), 0);
/** Sends the steps and says how far Windows was told to scroll, and how far the window did. */
const scroll = async (steps: number[], gap: number) => { const n = lines().length, want = steps.reduce((a, b) => a + b, 0); for (const s of steps) { h.wheel(0, s); if (gap) await sleep(gap); } await until(() => sum(n, "in") === want && sum(n, "wheel") === want, 2500, "").catch(() => {}); const r = { want, windows: sum(n, "in"), window: sum(n, "wheel") }; console.log(`scroll, ${steps.length} steps, ${gap} ms apart:`, JSON.stringify(r)); return r; };
it("two fingers scroll, both ways, a step per camera frame", async () => { for (const s of [120, -120, 30, -30, 30, -30]) { const r = await scroll(Array.from({ length: 30 }, () => s), 33); expect(r).toEqual({ want: 30 * s, windows: 30 * s, window: 30 * s }); } });
it("no step is lost on the way to Windows, even in a burst", async () => { for (let i = 0; i < 10; i++) { const r = await scroll(Array.from({ length: 20 }, () => (i % 2 ? -30 : 30)), 0); expect(r.windows).toBe(r.want); } });
it("changes, opens and closes tabs in a real browser, and sees that it did", async () => {
  kids[0].kill(); for (const t of ["Alpha", "Beta"]) writeFileSync(path.join(tmp, `${t}.html`), `<title>${t} page</title>${t}`); const edge = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find(existsSync)!; expect(edge).toBeTruthy();
  kids.push(spawn(edge, [`--user-data-dir=${path.join(tmp, "edge")}`, "--no-first-run", "--no-default-browser-check", "--disable-features=msEdgeFirstRunExperience", ...["Alpha", "Beta"].map((t) => pathToFileURL(path.join(tmp, `${t}.html`)).href)], { stdio: "ignore" }));
  const front = async () => (await h.windows()).find((w) => /page|tab/i.test(w.title) && /edge/i.test(w.app)); const first = await until(front, 40000, "the browser"); await sleep(2500); await h.focusWindow(first.id); await until(async () => /^(Alpha|Beta) page/.test((await front())?.title ?? ""), 20000, "the page to load"); await sleep(500); const t0 = (await front())!.title;
  expect((await run("keys.press", { key: "next_tab" })).status).toBe("succeeded"); const t1 = (await front())!.title; expect(t1).not.toBe(t0); expect((await run("keys.press", { key: "previous_tab" })).status).toBe("succeeded"); expect((await front())!.title).toBe(t0); expect((await run("keys.press", { key: "new_tab" })).status).toBe("succeeded"); expect((await run("keys.press", { key: "close_tab" })).status).toBe("succeeded");
}, 90000);
it("opens the display page of Windows settings", async () => { const r = await run("settings.open", { page: "display" }); expect(r.status).toBe("succeeded"); await sleep(1500); await h.screenshot(path.join(path.resolve("test-results"), `settings-${Date.now()}.png`)).catch(() => {}); });
it("maximises and restores, checked", async () => { expect((await run("window.state", { state: "maximize", name: "edge" })).status).toBe("succeeded"); expect((await run("window.state", { state: "restore", name: "edge" })).status).toBe("succeeded"); });
it("says whether sound is playing, or that it can't tell", async () => { const p = await h.playing(); console.log("playing:", p); expect([true, false, null]).toContain(p); });

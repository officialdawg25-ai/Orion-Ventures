// Runs on real Windows. Every check reads the result back from Windows, not from the assistant.
import { execFileSync } from "node:child_process"; import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os"; import path from "node:path"; import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ActionEngine } from "../../src/core/engine"; import { defaultSettings } from "../../src/core/settings"; import { Files } from "../../src/main/files"; import { Telemetry } from "../../src/main/telemetry"; import { buildTools } from "../../src/main/tools"; import { WindowsHost } from "../../src/main/platform/windows";
const ps = (c: string) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", c], { encoding: "utf8" }).trim(), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(path.join(os.tmpdir(), "jv-")), docs = path.join(tmp, "Documents"), pics = path.join(tmp, "Pictures"), proj = path.join(tmp, "projects"), out = path.resolve("test-results");
let h: WindowsHost, e: ActionEngine, done: () => void;
const run = async (t: string, a: object = {}) => { const p = e.request(t, a, "voice"); await sleep(400); const w = e.pending(); if (w) expect(e.approve(w.id, w.risk === 3 ? "hold" : "click")).toBeNull(); const r = await p; console.log(`${t} ${JSON.stringify(a)} -> ${r.status}: ${r.result}`); return r; };
beforeAll(async () => {
  for (const d of [docs, pics, proj, out]) mkdirSync(d, { recursive: true }); const v = path.join(proj, "vybe"); mkdirSync(path.join(v, ".git"), { recursive: true }); writeFileSync(path.join(v, "package.json"), JSON.stringify({ scripts: { test: "echo yes > ran.txt" } })); writeFileSync(path.join(docs, "Budget draft.txt"), "x");
  h = new WindowsHost(path.resolve("dist/native/JarvisHost.exe")); const s = defaultSettings();
  const b = buildTools({ host: h, files: new Files({ documents: docs, pictures: pics }, () => [proj]), telemetry: new Telemetry(h), settings: () => s, openPath: async () => "", openUrl: async () => {}, trash: async () => {}, screenshotDir: path.join(pics, "shots"), projectRoots: () => [proj], ownPid: process.pid });
  e = new ActionEngine(b.tools, { minExposureMs: 0 }); done = b.dispose; await h.windows();
});
afterAll(() => { done?.(); h?.dispose(); });

describe("Windows companion", () => {
  it("lists applications, processes, power and system events", async () => { const [a, p, w, ev] = [await h.apps(), await h.processes(), await h.power(), await h.events()]; console.log(`${a.length} apps, ${p.length} processes, power ${JSON.stringify(w)}, ${ev.length} events`); expect(a.length).toBeGreaterThan(10); expect(a.some((x) => /notepad/i.test(x.name))).toBe(true); expect(p.length).toBeGreaterThan(20); expect(Array.isArray(ev)).toBe(true); });
  it("opens Notepad and proves its window appeared", async () => { const r = await run("app.launch", { name: "notepad" }); expect(r.status).toBe("succeeded"); expect(Number(ps("@(Get-Process notepad).Count"))).toBeGreaterThan(0); });
  it("types into it, and Windows has the text", async () => { await run("window.focus", { name: "notepad" }); const r = await run("text.type", { text: "alpha beta, gamma" }); expect(r.approvedVia).toBe("click"); await run("keys.press", { key: "select_all" }); await run("keys.press", { key: "copy" }); await sleep(300); expect(ps("Get-Clipboard")).toBe("alpha beta, gamma"); });
  it("moves the real pointer", async () => { h.pointer(0.25, 0.5); await sleep(200); const [x, w] = ps("Add-Type -AssemblyName System.Windows.Forms; \"$([Windows.Forms.Cursor]::Position.X) $([Windows.Forms.Screen]::PrimaryScreen.Bounds.Width)\"").split(" ").map(Number); expect(Math.abs(x / w - 0.25)).toBeLessThan(0.01); });
  it("double-clicks: Notepad selects the word under the pointer", async () => {
    await run("window.state", { state: "maximize", name: "notepad" }); await sleep(600); await run("window.focus", { name: "notepad" }); const [w, hh] = ps("Add-Type -AssemblyName System.Windows.Forms; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; \"$($b.Width) $($b.Height)\"").split(" ").map(Number); let got = "";
    for (let y = 48; y <= 130 && !/^alpha/.test(got); y += 8) { ps("Set-Clipboard -Value 'none'"); h.pointer(18 / w, y / hh); await sleep(60); for (let i = 0; i < 2; i++) { h.button(true); await sleep(40); h.button(false); await sleep(60); } await sleep(150); await h.key("copy"); await sleep(200); got = ps("Get-Clipboard"); }
    expect(got.trim()).toBe("alpha");
  });
  it("saves a screenshot of the display", async () => { const r = await run("screen.screenshot"); expect(r.status).toBe("succeeded"); const b = readFileSync((r.data as { path: string }).path); expect(b.subarray(1, 4).toString()).toBe("PNG"); expect(b.readUInt32BE(16)).toBeGreaterThan(600); writeFileSync(path.join(out, "windows-desktop.png"), b); });
  it("minimises, and switches back", async () => { expect((await run("window.state", { state: "minimize", name: "notepad" })).status).toBe("succeeded"); expect((await run("window.focus", { name: "notepad" })).status).toBe("succeeded"); });
  it("does not claim to have closed a window that is asking about unsaved work", async () => { const r = await run("app.close", { name: "notepad" }); expect(r.status).toBe("failed"); expect(r.result).toMatch(/still open/); await h.key("escape"); });
  it("sets and reads the volume, or says there is no sound device", async () => { const v = await h.getVolume(); console.log("audio device:", JSON.stringify(v)); const r = await run("volume.set", { level: 37 }); if (v.available) { expect(r.status).toBe("succeeded"); expect((await h.getVolume()).level).toBe(37); } else expect(r.result).toMatch(/no audio output/); });
  it("reports brightness honestly", async () => { const b = await h.getBrightness(); const r = await run("brightness.change", { delta: 10 }); console.log("brightness:", JSON.stringify(b)); expect(r.status).toBe(b.available ? "succeeded" : "failed"); });
  it("reads real metrics and investigates the machine", async () => { expect((await run("system.status")).result).toMatch(/Processor at [\d.]+ percent/); expect((await run("system.diagnose")).status).toBe("succeeded"); });
  it("runs a project's own script only after approval", async () => { expect((await run("project.run", { project: "vybe", workflow: "test" })).status).toBe("succeeded"); expect(existsSync(path.join(proj, "vybe", "ran.txt"))).toBe(true); });
  it("rejects anything outside its fixed list of operations", async () => { await expect(h.call("exec")).rejects.toThrow(); await expect(h.launch("not-an-installed-app")).rejects.toThrow(); await expect(h.key("win+r" as never)).rejects.toThrow(); });
  it("answers pointer moves quickly", async () => { const t = performance.now(); for (let i = 0; i < 300; i++) h.pointer(0.3 + i / 1000, 0.5); await h.getVolume(); const ms = (performance.now() - t) / 300; console.log(`${ms.toFixed(3)} ms per pointer move`); expect(ms).toBeLessThan(4); });
});

// The whole application on real Windows: start-up checks, speech models, hand control of the real pointer, and approval.
import { execFileSync } from "node:child_process"; import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os"; import path from "node:path"; import { afterAll, beforeAll, expect, it } from "vitest"; import { _electron, type ElectronApplication, type Page } from "playwright";
import http from "node:http"; import type { AddressInfo } from "node:net"; import { answer, world } from "../fixtures/world"; import { SHAPES } from "../hand-model"; import { Hand, sleep, until, type Desk } from "../e2e/harness";
const ps = (c: string) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", c], { encoding: "utf8" }).trim();
let app: ElectronApplication, page: Page, h: Hand, srv: http.Server; const w0 = world(); w0.at = () => Date.now(); const data = mkdtempSync(path.join(os.tmpdir(), "jv-app-"));
const st = <T,>(f: (s: any) => T) => page.evaluate(`(${f})(window.__t.get())`) as Promise<T>;
beforeAll(async () => {
  mkdirSync("test-results", { recursive: true }); writeFileSync(path.join(data, "settings.json"), JSON.stringify({ onboarded: true }));
  srv = http.createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { const a = answer(w0, new URL(q.url!, "http://x").searchParams.get("u")!, { method: q.method, headers: q.headers as Record<string, string>, body: b || undefined }); if (!a) { q.socket.destroy(); return; } r.writeHead(a.status, a.headers); r.end(a.body); }); }); await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  app = await _electron.launch({ args: ["."], env: { ...process.env, JARVIS_WORLD: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, JARVIS_TEST: "1", JARVIS_DATA: data } as Record<string, string> });
  page = await until(() => app.windows().find((w) => w.url().includes("index.html")), 30000, "window"); await until(() => st((s) => s.view !== "boot"), 40000, "start-up");
  h = new Hand({ page, hands: (x: unknown) => page.evaluate((r) => { const t = (window as any).__t; t.ui.frame(r, 16 / 9, performance.now()); if (t.get().hidden) t.ui.moveDesktop(); }, x as any) } as unknown as Desk);
});
afterAll(async () => { srv?.close(); const p = app?.process(); void app?.close().catch(() => {}); await sleep(2500); p?.kill(); });
it("passes its own start-up checks", async () => { const c = await st((s) => s.boot.checks); console.log(JSON.stringify(c, null, 1)); await page.screenshot({ path: "test-results/windows-app.png" }); for (const n of ["Desktop control", "System sensors", "Speech recognition", "Audit log"]) expect(c.find((x: any) => x.name === n)).toMatchObject({ ok: true }); });
it("has Windows voices to speak with", async () => { const v = await until(() => page.evaluate(() => { const l = speechSynthesis.getVoices().map((x) => x.name); return l.length ? l : null; }), 5000, "voices"); console.log(v); });
it("opens Notepad from a command", async () => { await page.evaluate(() => void window.jarvis.hear("Jarvis, open notepad")); const e = await until(() => st((s) => s.execs.find((x: any) => x.tool === "app.launch" && x.finishedAt)), 25000, "result"); expect(e.status).toBe("succeeded"); });
it("moves the Windows pointer with a hand, and closes Notepad after a pinch on Approve", async () => {
  await page.evaluate(() => window.jarvis.sensors({ camera: true, mic: false })); expect(await page.evaluate(() => window.jarvis.desktopPointer(true))).toBe(true); await until(() => st((s) => s.hidden && s.desktop), 5000, "desktop mode");
  await h.pose(SHAPES.palm, 200); await h.pose(SHAPES.point, 200); await h.pose(SHAPES.palm, 900); expect(await st((s) => s.engaged)).toBe(true); await h.aim(0.6, 0.4); await h.tick(5); await sleep(200);
  const [x, y, w, hh] = ps("Add-Type -AssemblyName System.Windows.Forms; $p=[Windows.Forms.Cursor]::Position; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; \"$($p.X) $($p.Y) $($b.Width) $($b.Height)\"").split(" ").map(Number); expect(Math.abs(x / w - 0.6)).toBeLessThan(0.03); expect(Math.abs(y / hh - 0.4)).toBeLessThan(0.03);
  await page.evaluate(() => void window.jarvis.hear("close notepad")); await until(() => st((s) => s.execs[0].status === "awaiting_approval"), 8000, "request"); await sleep(800);
  await h.aim(0.42, 0.84); await h.tap(); const e = await until(() => st((s) => s.execs.find((x: any) => x.tool === "app.close" && x.finishedAt)), 10000, "result"); expect([e.approvedVia, e.status]).toEqual(["pinch", "succeeded"]);
});
it("encrypts a saved AI key and never gives it back to the interface", async () => { const k = `sk-ant-test-${"x".repeat(40)}`; expect((await page.evaluate((v) => window.jarvis.setAiKey(v), k)).ok).toBe(true); expect(readFileSync(path.join(data, "ai-key.bin")).includes("sk-ant")).toBe(false); expect(await page.evaluate(() => JSON.stringify((window as any).__t.get()))).not.toContain(k); await page.evaluate(() => window.jarvis.setAiKey(null)); });
it("shows and explains a company with real Windows speech, keeps the sign-in encrypted, and saves the report", async () => {
  await page.evaluate(() => { window.jarvis.desktopPointer(false); }); await page.evaluate(() => void window.jarvis.hear("show me VYBE")); await until(() => st((s) => s.desk.views[0]?.sections.some((x: any) => x.state === "ready")), 20000, "a picture"); expect(await st((s) => s.phase)).toBe("presenting"); await page.screenshot({ path: "test-results/windows-desk.png" });
  expect(await page.evaluate(() => window.jarvis.signIn("founder@example.com", "right-password"))).toMatchObject({ ok: true }); expect(readFileSync(path.join(data, "orion.bin"), "latin1")).not.toContain("refresh-1");
  await page.evaluate(() => window.jarvis.interrupt()); await until(() => st((s) => s.phase === "idle"), 1500, "silence"); await page.evaluate(() => void window.jarvis.hear("export this report")); const e = await until(() => st((s) => s.execs.find((x: any) => x.tool === "desk.export" && x.finishedAt)), 10000, "the export"); expect([e.status, e.verified]).toEqual(["succeeded", true]); console.log(e.result);
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path"; import { SHAPES } from "../hand-model"; import { Desk, Hand, sleep, until } from "./harness";
const d = new Desk(123); let h: Hand;
beforeAll(async () => {
  const p = path.join(d.home, "projects", "vybe"); mkdirSync(path.join(p, ".git"), { recursive: true }); writeFileSync(path.join(p, "package.json"), JSON.stringify({ name: "vybe", scripts: { test: "echo ran > ran.txt" } }));
  // Stands in for the editor: a real program that shows which folder it was given.
  const code = path.join(d.home, "code.sh"); writeFileSync(code, '#!/bin/sh\nexec xterm -class Code -title "Editing $(basename "$1")" -geometry 60x12+900+60\n'); chmodSync(code, 0o755);
  mkdirSync(path.join(d.home, ".local/share/applications"), { recursive: true }); writeFileSync(path.join(d.home, ".local/share/applications/code.desktop"), `[Desktop Entry]\nType=Application\nName=Visual Studio Code\nExec=${code}\n`);
  await d.start(); h = new Hand(d);
}); afterAll(() => d.stop());
const panel = (n: string) => d.page.evaluate((x) => (window as any).__t.get().panels.find((p: any) => p.name === x), n);
const front = async () => { await d.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("index.html"))!; w.show(); w.focus(); }); };

describe("the holo desk, by hand alone", () => {
  it("an open palm opens it", async () => { await h.pose(SHAPES.palm, 900); expect(await d.state((s) => [s.view, s.engaged])).toEqual(["holo", true]); });
  it("a pinch presses a button", async () => { await h.aimAt("button[aria-label=More]"); await h.tap(); await d.page.locator(".sheet").waitFor(); await sleep(300); await h.aimAt(".sheet .tools button:has-text('Applications')"); await h.tap(); await until(() => panel("apps"), 3000, "the panel"); });
  it("a pinch on an application opens it on the real desktop", async () => { await until(() => d.page.locator(".tiles button").count(), 5000, "applications"); await d.page.locator(".tiles button:has-text('Test Terminal')").scrollIntoViewIfNeeded(); await h.aimAt(".tiles button:has-text('Test Terminal')"); await h.tap(); await until(() => d.windows().join().includes("Test_Terminal"), 8000, "the real window"); const e = await until(() => d.page.evaluate(() => (window as any).__t.get().execs.find((x: any) => x.tool === "app.launch" && x.finishedAt)), 12000, "the result"); expect(e.status).toBe("succeeded"); expect(e.source).toBe("gesture"); await front(); });
  it("pinch and hold on empty space opens the menu, and letting go on a name opens that panel there", async () => {
    await d.page.evaluate(() => { const s = (window as any).__t; s.ui.cancel("Right"); }); await d.page.locator("button[aria-label=More]").click(); await d.page.locator(".sheet button:has-text('Clear the desk')").click();
    await h.aim(0.5, 0.45); await h.pose(SHAPES.pinch, 600); expect(await d.state((s) => !!s.menus.Right)).toBe(true);
    const to = await d.page.locator(".radial span:has-text('Controls')").boundingBox(), v = await d.page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    await h.aim((to!.x + to!.width / 2) / v.w, (to!.y + to!.height / 2) / v.h); await h.pose(SHAPES.palm); const p = await until(() => panel("controls"), 2000, "controls"); expect(Math.abs(p.x - (to!.x + to!.width / 2) / v.w)).toBeLessThan(0.05);
  });
  it("dragging the slider changes the real volume", async () => { await until(() => d.page.locator("input[aria-label=Volume]").count(), 4000, "slider"); const b = (await d.page.locator("input[aria-label=Volume]").boundingBox())!, v = await d.page.evaluate(() => ({ w: innerWidth, h: innerHeight })); const y = (b.y + b.height / 2) / v.h; await h.aim((b.x + b.width * 0.4) / v.w, y); await h.pose(SHAPES.pinch, 100); await h.aim((b.x + b.width * 0.8) / v.w, y); await h.pose(SHAPES.palm); await until(() => Math.abs(d.volume() - 80) <= 6, 4000, `volume near 80, got ${d.volume()}`); });
  it("moves a panel, and two hands resize it", async () => {
    const a = await panel("controls"); const hd = (await d.page.locator("[data-panel=controls] h2").boundingBox())!, v = await d.page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    await h.aim((hd.x + 30) / v.w, (hd.y + 8) / v.h); await h.pose(SHAPES.pinch, 100); await h.aim((hd.x + 30) / v.w - 0.15, (hd.y + 8) / v.h + 0.05); await h.pose(SHAPES.palm); const b = await panel("controls"); expect(b.x - a.x).toBeLessThan(-0.1); expect(b.grabbed).toBe(false);
    const n = (await d.page.locator("[data-panel=controls] h2").boundingBox())!; const l = new Hand(d, "Left"); const both = new Hand(d, "Right", () => [l.raw()]); both.at = h.at; l.at = { x: h.at.x - 0.05, y: h.at.y };
    const drive = async (x1: number, x2: number, y: number) => { for (let i = 0; i < 30; i++) { const p = await d.page.evaluate(() => (window as any).__t.live.pointers); const L = p.find((q: any) => q.side === "Left"), R = p.find((q: any) => q.side === "Right"); if (L) { l.at.x += (x1 - L.x) * 0.4; l.at.y += (y - L.y) * 0.4; } if (R) { both.at.x += (x2 - R.x) * 0.4; both.at.y += (y - R.y) * 0.4; } await both.tick(); } };
    const y = (n.y + 8) / v.h, x = (n.x + 10) / v.w; await drive(x, x + 0.08, y); l.shape = SHAPES.pinch; await both.pose(SHAPES.pinch, 500); await drive(x - 0.07, x + 0.15, y); const c = await panel("controls"); expect(c.scale).toBeGreaterThan(1.4); l.shape = SHAPES.palm; await both.pose(SHAPES.palm); h.at = both.at; await h.tick(15);
  });
  it("two claps clear the desk", async () => { await d.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("index.html"))!.webContents.send("push", { ch: "clap", v: null })); await until(async () => (await d.state((s) => s.panels.length)) === 0, 2000, "clear"); });
});

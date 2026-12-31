import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path"; import { SHAPES } from "../hand-model"; import { Desk, Hand, sleep, until } from "./harness";
const d = new Desk(124); let h: Hand;
beforeAll(async () => {
  const p = path.join(d.home, "projects", "vybe"); mkdirSync(path.join(p, ".git"), { recursive: true }); writeFileSync(path.join(p, "package.json"), JSON.stringify({ name: "vybe", scripts: { test: "echo ran > ran.txt" } }));
  // Stands in for the editor: a real program that shows which folder it was given.
  const code = path.join(d.home, "code.sh"); writeFileSync(code, '#!/bin/sh\nexec xterm -class Code -title "Editing $(basename "$1")" -geometry 60x12+900+60\n'); chmodSync(code, 0o755);
  mkdirSync(path.join(d.home, ".local/share/applications"), { recursive: true }); writeFileSync(path.join(d.home, ".local/share/applications/code.desktop"), `[Desktop Entry]\nType=Application\nName=Visual Studio Code\nExec=${code}\n`);
  await d.start(); h = new Hand(d);
}); afterAll(() => d.stop());
const front = async () => { await d.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("index.html"))!; w.show(); w.focus(); }); };

describe("voice with gesture", () => {
  beforeAll(async () => { await h.pose(SHAPES.palm, 900); });
  it("'open my project', then a pinch on Approve, opens the real project", async () => {
    await d.hear("Open my project."); await until(() => d.page.locator("[data-approve]").count(), 5000, "the card"); expect(await d.page.locator(".card").innerText()).toContain("vybe"); expect(d.windows().join()).not.toContain("Editing vybe");
    await sleep(650); await h.aimAt("[data-approve]"); await h.tap(); await until(() => d.windows().join().includes("Editing vybe"), 9000, "the editor"); const e = await until(() => d.page.evaluate(() => (window as any).__t.get().execs.find((x: any) => x.tool === "project.open" && x.finishedAt)), 12000, "result"); expect([e.approvedVia, e.status]).toEqual(["pinch", "succeeded"]); await front();
  });
  it("a pinch that was already closed when the card appears does not approve it", async () => { await h.aim(0.5, 0.74); await h.pose(SHAPES.pinch, 60); await d.hear("run the tests for vybe"); await until(() => d.page.locator("[data-approve]").count(), 5000, "card").catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify(await d.state((s) => [s.view, s.phase, s.turns.slice(-3), s.execs[0]]))}`); }); await h.tick(8); await h.pose(SHAPES.palm); await h.tick(5); expect(await d.state((s) => s.execs[0].status)).toBe("awaiting_approval"); });
  it("a double pinch anywhere confirms a normal request, and the project's own script really runs", async () => { await h.aim(0.2, 0.3); await sleep(300); await h.tap(); await h.tap(); await until(() => readFileSync(path.join(d.home, "projects/vybe/ran.txt"), "utf8").includes("ran"), 8000, "the script"); });
  it("a high-risk request ignores taps and needs a held pinch", async () => {
    await d.hear("shut down"); await until(() => d.page.locator(".card.high").count(), 5000, "card"); await sleep(650); await h.aimAt("[data-approve]"); await h.tap(); await h.tap(); expect(await d.state((s) => s.execs[0].status)).toBe("awaiting_approval");
    await h.pose(SHAPES.pinch, 600); expect(await d.state((s) => s.approveHold)).toBeGreaterThan(0.2); await h.pose(SHAPES.palm); expect(await d.state((s) => s.execs[0].status)).toBe("awaiting_approval");
    await h.pose(SHAPES.pinch, 1700); const e = await until(() => d.page.evaluate(() => { const x = (window as any).__t.get().execs[0]; return x.finishedAt ? x : null; }), 4000, "result"); expect(e.approvedVia).toBe("hold"); expect(e.status).toBe("failed"); /* the test computer refuses to shut down, and the app says so */ await h.pose(SHAPES.palm);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs"; import { spawn } from "node:child_process";
import path from "node:path"; import { SHAPES } from "../hand-model"; import { Desk, Hand, sleep, until } from "./harness";
const d = new Desk(125); let h: Hand;
beforeAll(async () => {
  const p = path.join(d.home, "projects", "vybe"); mkdirSync(path.join(p, ".git"), { recursive: true }); writeFileSync(path.join(p, "package.json"), JSON.stringify({ name: "vybe", scripts: { test: "echo ran > ran.txt" } }));
  // Stands in for the editor: a real program that shows which folder it was given.
  const code = path.join(d.home, "code.sh"); writeFileSync(code, '#!/bin/sh\nexec xterm -class Code -title "Editing $(basename "$1")" -geometry 60x12+900+60\n'); chmodSync(code, 0o755);
  mkdirSync(path.join(d.home, ".local/share/applications"), { recursive: true }); writeFileSync(path.join(d.home, ".local/share/applications/code.desktop"), `[Desktop Entry]\nType=Application\nName=Visual Studio Code\nExec=${code}\n`);
  await d.start(); h = new Hand(d);
}); afterAll(() => d.stop());

describe("the real desktop, by hand", () => {
  const ev = () => readFileSync(path.join(d.home, "xev.log"), "utf8"); const blocks = (t: string) => ev().split("\n\n").filter((b) => b.startsWith(t)).map((b) => ({ x: Number(b.match(/root:\((-?\d+),/)?.[1]), t: Number(b.match(/time (\d+)/)?.[1]), b: Number(b.match(/button (\d+)/)?.[1]) }));
  beforeAll(async () => {
    await h.pose(SHAPES.palm, 900);
    const x = spawn("stdbuf", ["-oL", "xev", "-geometry", "700x500+300+150", "-event", "button"], { env: d.env, stdio: ["ignore", openSync(path.join(d.home, "xev.log"), "w"), "ignore"] }); void x; await until(() => d.windows().join().includes("Event Tester"), 5000, "xev");
    // The camera is required for desktop control. The virtual machine has none, so its state is declared here.
    await d.page.evaluate(() => window.jarvis.sensors({ camera: true, mic: false })); expect(await d.page.evaluate(() => window.jarvis.desktopPointer(true))).toBe(true); await until(() => d.state((s) => s.hidden && s.desktop), 3000, "desktop mode"); d.sh("wmctrl", ["-a", "Event Tester"]);
  });
  it("does nothing until an open palm is held", async () => { const b = d.sh("xdotool", ["getmouselocation"]); await h.pose(SHAPES.palm, 600); expect(await d.state((s) => s.engaged)).toBe(false); await h.pose(SHAPES.point, 200); h.at = { x: 0.4, y: 0.6 }; await h.tick(10); expect(d.sh("xdotool", ["getmouselocation"])).toBe(b); await h.pose(SHAPES.palm, 900); expect(await d.state((s) => s.engaged)).toBe(true); });
  it("moves the system pointer", async () => { await h.aim(0.4, 0.45); await h.tick(5); const m = d.sh("xdotool", ["getmouselocation"]); const x = Number(m.match(/x:(\d+)/)![1]), y = Number(m.match(/y:(\d+)/)![1]); expect(Math.abs(x - 640)).toBeLessThan(25); expect(Math.abs(y - 405)).toBeLessThan(25); });
  it("clicks once, in one place", async () => { await h.tap(); await sleep(150); const p = blocks("ButtonPress"), r = blocks("ButtonRelease"); expect([p.length, r.length]).toEqual([1, 1]); expect(p[0].x).toBe(r[0].x); expect(p[0].b).toBe(1); });
  it("two quick pinches are a double click any program accepts", async () => { await sleep(700); const n = blocks("ButtonPress").length; await h.tap(); await h.tap(); await sleep(150); const p = blocks("ButtonPress").slice(n); expect(p).toHaveLength(2); expect(Math.abs(p[1].x - p[0].x)).toBeLessThanOrEqual(3); expect(p[1].t - p[0].t).toBeLessThan(500); });
  it("holds the button while dragging", async () => { await sleep(600); const n = blocks("ButtonPress").length; await h.pose(SHAPES.pinch, 500); const m = (await d.page.evaluate(() => (window as any).__t.live.pointers[0])) as any; await h.aim(m.x + 0.12, m.y); await h.pose(SHAPES.palm); await sleep(150); const p = blocks("ButtonPress")[n], r = blocks("ButtonRelease")[n]; expect(r.x - p.x).toBeGreaterThan(120); });
  it("scrolls with two fingers", async () => { const n = blocks("ButtonPress").length; await h.pose(SHAPES.two, 250); for (let i = 0; i < 14; i++) { h.at.y -= 0.012; await h.tick(); } await sleep(150); const p = blocks("ButtonPress").slice(n); expect(p.length).toBeGreaterThan(1); expect(p.every((x) => x.b === 5)).toBe(true); await h.pose(SHAPES.palm); });
  it("a request waiting for an answer takes the pointer away from the desktop, and is answered on the overlay", async () => {
    const n = blocks("ButtonPress").length; await d.hear("close event tester"); await until(() => d.state((s) => s.execs[0].status === "awaiting_approval"), 5000, "request"); await sleep(700); await h.aim(0.42, 0.84); await h.tap(); await until(() => !d.windows().join().includes("Event Tester"), 6000, "the window to close"); expect(blocks("ButtonPress").length).toBe(n); expect(await d.state((s) => s.execs.find((e: any) => e.tool === "app.close").approvedVia)).toBe("pinch");
  });
  it("a held fist stops hand control", async () => { await h.pose(SHAPES.fist, 1100); expect(await d.state((s) => s.engaged)).toBe(false); });
});

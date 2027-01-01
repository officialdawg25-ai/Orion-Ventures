// What a new user meets: set-up, settings, the AI key, calibration, moving files by hand, locking.
import http from "node:http"; import type { AddressInfo } from "node:net"; import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"; import path from "node:path"; import { afterAll, beforeAll, expect, it } from "vitest";
import { stream } from "../fixtures/claude";
import { Desk, Hand, sleep, until } from "./harness"; import { SHAPES } from "../hand-model";
const d = new Desk(127), KEY = `sk-ant-test-${"k".repeat(40)}`; let srv: http.Server; const asked: any[] = [];
const last = () => d.state((s) => s.execs[0]) as Promise<any>;
beforeAll(async () => {
  srv = http.createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { asked.push({ key: q.headers["x-api-key"] ?? q.headers.authorization?.replace("Bearer ", ""), headers: Object.keys(q.headers).join(), body: JSON.parse(b) }); s.setHeader("content-type", "text/event-stream"); s.end(stream({ id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: "It is a kind of tea, sir." }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })); }); }); await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  mkdirSync(path.join(d.home, "Documents"), { recursive: true }); writeFileSync(path.join(d.home, "Documents", "Quarterly notes.txt"), "x");
  await d.start({ settings: { onboarded: false }, args: ["--use-fake-device-for-media-stream", "--password-store=basic"], env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` } });
}); afterAll(async () => { srv.close(); await d.stop(); });
const btn = (n: string | RegExp) => d.page.getByRole("button", { name: n, exact: typeof n === "string" });

it("asks before it uses the microphone or camera", async () => {
  const box = d.page.getByRole("dialog", { name: "Set up" }); await box.waitFor(); expect(await d.state((s) => [s.camera, s.mic])).toEqual(["off", "off"]); await d.page.screenshot({ path: "test-results/onboarding.png" });
  await box.getByRole("button", { name: "Allow" }).first().click(); await until(() => d.state((s) => s.mic === "on"), 8000, "microphone"); expect(await d.state((s) => s.camera)).toBe("off");
  await box.getByRole("button", { name: "Allow", exact: true }).click(); await until(() => d.state((s) => s.camera === "on"), 15000, "camera"); await box.getByRole("button", { name: "Finish" }).click(); await box.waitFor({ state: "detached" });
  expect(JSON.parse(readFileSync(path.join(d.data, "settings.json"), "utf8"))).toMatchObject({ onboarded: true, camera: { allowed: true }, voice: { allowed: true } });
});
it("locking the computer switches both off, and unlocking brings them back", async () => {
  await d.app.evaluate(({ powerMonitor }) => { powerMonitor.emit("lock-screen"); }); await until(() => d.state((s) => s.camera === "off" && s.mic === "off"), 3000, "sensors off"); await d.app.evaluate(({ powerMonitor }) => { powerMonitor.emit("unlock-screen"); }); await until(() => d.state((s) => s.camera === "on" && s.mic === "on"), 8000, "sensors on").catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify(await d.state((s) => [s.camera, s.mic, s.sensorError]))}`); });
});
it("saves settings, including what a gesture does", async () => {
  await btn("Settings").click(); const dlg = d.page.locator(".settings"); await dlg.waitFor(); await d.page.screenshot({ path: "test-results/settings.png" }); await dlg.locator("label", { hasText: "Hold a thumb down" }).locator("select").selectOption("menu"); await dlg.locator("label", { hasText: "Speak replies" }).locator("input").uncheck();
  await until(() => { const s = JSON.parse(readFileSync(path.join(d.data, "settings.json"), "utf8")); return s.gestures.map.thumb_down_hold === "menu" && s.voice.speak === false; }, 3000, "the file");
});
it("rejects a wrong AI key, and stores a real one encrypted", async () => {
  // Without a system key store the app refuses to keep a key at all. For the rest of this test, a basic store is switched on.
  expect(await btn("Save key").isDisabled()).toBe(true); await d.app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true)); await d.page.reload(); await until(() => d.state((s) => s.view === "hud" && !!s.boot), 15000, "restart"); await btn("Settings").click();
  const f = d.page.getByLabel("Claude API key", { exact: true }); await f.fill("hello"); await btn("Save key").click(); await d.page.getByText("doesn't look like a Claude API key").waitFor(); await f.fill(KEY); await btn("Save key").click(); await btn("Remove key").waitFor();
  expect(readFileSync(path.join(d.data, "ai-key.bin"), "latin1")).not.toContain("sk-ant"); expect(await d.page.content()).not.toContain(KEY); await d.page.keyboard.press("Escape"); await until(async () => !(await d.state((s) => s.settingsOpen)), 2000, "settings closed");
});
it("sends open questions to the AI from the desktop process only", async () => { await d.hear("what is lapsang souchong"); await until(() => d.state((s) => s.turns.at(-1)?.text === "It is a kind of tea, sir."), 8000, "the answer"); expect(asked[0].key).toBe(KEY); expect(asked[0].body.model).toBe("claude-opus-5-6"); await d.hear("mute"); await until(async () => (await last()).tool === "volume.mute", 4000); expect(asked.length).toBe(1); });
it("calibrates the reach of a hand", async () => {
  // Real camera frames show no hand here, so only the test's hand is let through.
  await d.page.evaluate(() => { const u = (window as any).__t.ui, f = u.frame.bind(u); u.frame = (h: any[], a: number, t: number) => { if (h.length) f(h, a, t); }; });
  await d.page.locator("button.sensor", { hasText: "Camera" }).click(); await until(() => d.state((s) => s.camera === "on"), 10000, "camera"); await btn("Settings").click(); await btn("Calibrate reach").click(); const h = new Hand(d); await h.pose(SHAPES.point, 60); const e = Date.now() + 8200; let k = 0; while (Date.now() < e) { k += 0.09; h.at = { x: 0.5 + 0.22 * Math.cos(k), y: 0.5 + 0.2 * Math.sin(k) }; await h.tick(); }
  await until(async () => (await d.state((s) => s.settings.region.x0)) !== 0.2, 3000, "the new area"); const r = (await d.state((s) => s.settings.region)) as any; expect(r.x1 - r.x0).toBeGreaterThan(0.3); expect(r.x1 - r.x0).toBeLessThan(0.55); await until(async () => !(await d.state((s) => s.calibrating)), 3000); await d.page.evaluate(() => window.jarvis.saveSettings({ region: { x0: 0.2, y0: 0.15, x1: 0.8, y1: 0.7 } })); await d.page.keyboard.press("Escape");
});
it("drags a file to the bin, which then needs a held approval", async () => {
  if (await d.state((s) => s.settingsOpen)) await d.page.keyboard.press("Escape"); await d.hear("open the holo desk"); await until(() => d.state((s) => s.view === "holo"), 3000); await btn("Menu").click(); await d.page.locator(".sheet .tools button", { hasText: "Files" }).click(); await d.page.locator("[data-item]", { hasText: "Quarterly notes" }).waitFor();
  const h = new Hand(d); await h.pose(SHAPES.palm, 1000); expect(await d.state((s) => s.engaged)).toBe(true); await h.aimAt('[data-item*="Quarterly"]'); await h.pose(SHAPES.pinch, 60); await h.aim(0.5, 0.6); await until(() => d.state((s) => !!s.drag), 2000, "the drag"); await sleep(60); await h.aimAt("[data-drop].danger"); await d.page.screenshot({ path: "test-results/drag.png" }); await h.pose(SHAPES.palm, 80);
  await until(async () => (await last()).status === "awaiting_approval", 3000, "the request"); expect(await last()).toMatchObject({ tool: "files.delete", risk: 3 }); await d.page.screenshot({ path: "test-results/approval-high.png" }); expect(existsSync(path.join(d.home, "Documents/Quarterly notes.txt"))).toBe(true);
  await h.pose(SHAPES.palm, 700); await h.aimAt("[data-approve]"); await h.pose(SHAPES.pinch, 1700); await h.pose(SHAPES.palm, 100); const r = await until(async () => { const e = await last(); return e.finishedAt && e; }, 5000, "the result"); expect(r.approvedVia).toBe("hold"); expect(r.status, r.result).toBe("succeeded"); expect(existsSync(path.join(d.home, "Documents/Quarterly notes.txt"))).toBe(false);
});
it("grants the page nothing but the camera and microphone", async () => { expect(await d.page.evaluate(async () => (await Promise.all(["geolocation", "notifications", "clipboard-read"].map((n) => navigator.permissions.query({ name: n as PermissionName }).then((p) => p.state, () => "denied")))).join())).toBe("denied,denied,denied"); expect(await d.page.evaluate(() => fetch("https://example.com").then(() => "reached", () => "blocked"))).toBe("blocked"); });

// Walking into view opens the assistant. Music, update notice and keys, on the same desk.
import { execFileSync } from "node:child_process"; import http from "node:http"; import type { AddressInfo } from "node:net"; import { mkdirSync, readFileSync, writeFileSync } from "node:fs"; import path from "node:path"; import { afterAll, beforeAll, expect, it } from "vitest"; import { Desk, sleep, until } from "./harness";
const d = new Desk(136); let srv: http.Server;
beforeAll(async () => {
  const v = path.resolve(".cache/arrival.mjpeg"); mkdirSync(".cache", { recursive: true });
  // The virtual camera plays 30 pictures a second. An empty room for 20 s, then a figure walks through it for 6 s.
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "gradients=s=640x480:c0=0x8a8f94:c1=0x50565c:x0=0:y0=0:x1=640:y1=480:speed=0.00001:r=30:d=26", "-f", "lavfi", "-i", "color=c=0x1c2430:s=150x380:r=30:d=26", "-filter_complex", "[0][1]overlay=x='if(lt(t,20),-200,-150+(t-20)*130)':y=100,noise=alls=4:allf=t", "-pix_fmt", "yuvj420p", "-q:v", "4", "-f", "mjpeg", v]);
  srv = http.createServer((_q, r) => { r.end(JSON.stringify([{ tag_name: "jarvis-v99.0.0" }])); }); await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  mkdirSync(path.join(d.home, "Music"), { recursive: true });
  const n = 8000 * 25, w = Buffer.alloc(44 + n * 2); w.write("RIFF"); w.writeUInt32LE(36 + n * 2, 4); w.write("WAVEfmt ", 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22); w.writeUInt32LE(8000, 24); w.writeUInt32LE(16000, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write("data", 36); w.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) w.writeInt16LE(Math.round(6000 * Math.sin(i / 4)), 44 + i * 2); writeFileSync(path.join(d.home, "Music", "Morning song.wav"), w);
  // Stands in for the computer's default music player, which this test system doesn't have.
  mkdirSync(path.join(d.home, "bin")); writeFileSync(path.join(d.home, "bin", "xdg-open"), "#!/bin/sh\nexec setsid paplay \"$1\" >/dev/null 2>&1 &\n", { mode: 0o755 });
  await d.start({ settings: { music: "morning song", camera: { allowed: true, autoStart: true, presence: true, welcome: true } }, env: { PATH: `${path.join(d.home, "bin")}:${process.env.PATH}`, JARVIS_GITHUB: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` }, args: ["--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${v}`] });
}); afterAll(async () => { srv.close(); await d.stop(); });
it("opens and greets when somebody walks in, with the camera mark showing until then", async () => {
  await until(() => d.state((s) => s.camera === "on"), 15000, "the camera"); await d.page.evaluate(() => window.jarvis.hide()); await sleep(1500); expect(await d.state((s) => [s.hidden, s.camera])).toEqual([true, "on"]);
  const mark = await d.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("overlay"))?.isVisible()); expect(mark).toBe(true); expect(await d.state((s) => s.turns.length)).toBe(0);
  await until(() => d.state((s) => !s.hidden && s.turns.at(-1)?.text === "Welcome back, sir."), 40000, "the greeting"); expect(await d.state((s) => s.turns.length)).toBe(1);
}, 70000);
it("plays the chosen music, and hears it", async () => { await d.hear("Jarvis, play my selected music"); const e = await until(() => d.state((s) => s.execs.find((x: any) => x.tool === "media.play" && x.finishedAt)), 16000, "the result") as any; expect([e.status, e.result]).toEqual(["succeeded", "Your music is playing."]); expect(d.sh("pactl", ["list", "short", "sink-inputs"]).trim()).not.toBe(""); });
it("tells about a new version, without installing anything", async () => { await d.page.getByRole("button", { name: "Version 99.0.0 is out" }).waitFor({ timeout: 8000 }); });
it("keeps other keys encrypted and out of the interface", async () => {
  await d.app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true)); const k = `ghp_${"q".repeat(36)}`; expect((await d.page.evaluate(() => window.jarvis.setKey("github", "hello"))).ok).toBe(false); expect((await d.page.evaluate((x) => window.jarvis.setKey("github", x), k)).ok).toBe(true); expect(readFileSync(path.join(d.data, "github-key.bin"), "latin1")).not.toContain(k); expect(await d.page.evaluate(async () => JSON.stringify(await window.jarvis.boot()))).not.toContain(k); expect(await d.page.evaluate(async () => (await window.jarvis.boot()).keys)).toEqual({ github: true, home: false });
  await d.page.evaluate(() => window.jarvis.saveSettings({ homeUrl: "http://example.com" })); expect(JSON.parse(readFileSync(path.join(d.data, "settings.json"), "utf8")).homeUrl).toBe("");
  await d.page.getByRole("button", { name: "Settings" }).click(); await d.page.getByText("Connected devices").scrollIntoViewIfNeeded(); await d.page.screenshot({ path: "test-results/settings-devices.png", timeout: 25000 });
});

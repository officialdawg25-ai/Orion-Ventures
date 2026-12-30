// Real pictures of hands -> virtual camera -> real browser capture -> MediaPipe in its worker -> gesture engine -> interface.
import { execFileSync } from "node:child_process"; import { createHash } from "node:crypto"; import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"; import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest"; import { Desk, sleep, until } from "./harness";
const dir = path.resolve(".cache/fixtures"), G = "https://storage.googleapis.com/";
const PICS = { woman_hands: ["mediapipe-tasks/hand_landmarker/woman_hands.jpg", "70cbeb38e198c9862202e0979c21a99b40ca980d3e7b250176c85b1636a40f12"], fist: ["mediapipe-assets/fist.jpg", "43fa1cabf3f90d574accc9a56986e2ee48638ce59fc65af1846487f73bb2ef24"], pointing_up: ["mediapipe-assets/pointing_up.jpg", "ecf8ca2611d08fa25948a4fc10710af9120e88243a54da6356bacea17ff3e36e"], victory: ["mediapipe-assets/victory.jpg", "f8"], thumb_up: ["mediapipe-assets/thumb_up.jpg", "5d673c081ab13b8a1812269ff57047066f9c33c07db5f4178089e8cb3fdc0291"] } as Record<string, [string, string]>;
PICS.victory[1] = "84cb8853e3df614e0cb5c93a25e3e2f38ea5e4f92fd428ee7d867ed3479d5764";
const d = new Desk(126), seen: { t: number; pose: string; side: string; score: number; n: number }[] = [];
beforeAll(async () => {
  mkdirSync(dir, { recursive: true });
  for (const [n, [u, sha]] of Object.entries(PICS)) { const f = path.join(dir, `${n}.jpg`); if (!existsSync(f)) writeFileSync(f, Buffer.from(await (await fetch(G + u)).arrayBuffer())); expect(createHash("sha256").update(readFileSync(f)).digest("hex")).toBe(sha); }
  const list = path.join(dir, "list.txt"), out = path.join(dir, "hands.mjpeg"); writeFileSync(list, Object.keys(PICS).map((n) => `file '${n}.png'\nduration 2\n`).join(""));
  if (!existsSync(out)) { for (const n of Object.keys(PICS)) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(dir, `${n}.jpg`), "-vf", "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x303438", path.join(dir, `${n}.png`)]); execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-r", "30", "-pix_fmt", "yuvj420p", "-q:v", "3", "-f", "mjpeg", out]); }
  await d.start({ settings: { camera: { allowed: true } }, args: ["--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${out}`] });
}); afterAll(() => d.stop());

it("recognises real hands", async () => {
  expect(await d.state((s) => s.camera)).toBe("off"); await d.page.locator("button.sensor", { hasText: "Camera" }).click(); await until(() => d.state((s) => { if (s.camera === "error") return s.sensorError.camera; return s.camera === "on" && "on"; }), 20000, "the camera").then((r) => expect(r).toBe("on"));
  const end = Date.now() + 11500; while (Date.now() < end) { seen.push(...(await d.page.evaluate(() => (window as any).__t.live.pointers.map((p: any) => ({ t: performance.now(), pose: p.pose, side: p.side, score: p.score, n: (window as any).__t.live.pointers.length }))))); await sleep(50); }
  const c: Record<string, number> = {}; for (const s of seen) c[`${s.side} ${s.pose} (${s.n})`] = (c[`${s.side} ${s.pose} (${s.n})`] ?? 0) + 1; const v = await d.state((s) => s.vision); console.log(c, v, "latency", await d.page.evaluate(() => (window as any).__t.live.latencyMs)); await d.page.screenshot({ path: "test-results/vision.png" });
  const poses = new Set(seen.map((s) => s.pose)); for (const p of ["fist", "point", "two", "thumb_up"]) expect(poses).toContain(p); expect(seen.some((s) => s.n === 2)).toBe(true);
});
it("the camera button releases the device and removes the hands", async () => { await d.page.locator("button.sensor", { hasText: "Camera" }).click(); await sleep(300); expect(await d.page.evaluate(() => [(window as any).__t.get().camera, (window as any).__t.live.pointers.length])).toEqual(["off", 0]); });

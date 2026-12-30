// The same photographs of hands under other light and from other camera positions, through the real camera path.
import { execFileSync } from "node:child_process"; import { existsSync } from "node:fs"; import path from "node:path"; import { expect, it } from "vitest"; import { Desk, sleep, until } from "./harness"; import { handVideo } from "../fixtures/hands";
const CASES: [string, string, number][] = [["dim room with a noisy camera", "eq=brightness=-0.32:contrast=0.55:saturation=0.6,noise=alls=14:allf=t", 131], ["bright, washed out", "eq=brightness=0.22:contrast=0.65", 132], ["warm lamp light", "colorbalance=rs=.35:gs=.05:bs=-.4,eq=brightness=-0.12", 133], ["tilted camera, further away", "scale=820:-2,rotate=0.3:ow=1280:oh=720:c=0x303438", 134]];
it.concurrent.each(CASES)("recognises hands: %s", async (name, filter, display) => {
  const src = await handVideo(), out = path.join(path.dirname(src), `light-${display}.mjpeg`); if (!existsSync(out)) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "mjpeg", "-r", "30", "-i", src, "-vf", filter, "-r", "30", "-pix_fmt", "yuvj420p", "-q:v", "3", "-f", "mjpeg", out]);
  const d = new Desk(display); try {
    await d.start({ settings: { camera: { allowed: true } }, args: ["--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${out}`] }); await d.page.locator("button.sensor", { hasText: "Camera" }).click(); await until(() => d.state((s) => s.camera === "on"), 30000, "the camera");
    const seen = new Map<string, number>(); let both = 0, n = 0; const end = Date.now() + 12000; while (Date.now() < end) { for (const p of (await d.page.evaluate(() => (window as any).__t.live.pointers.map((p: any) => p.pose))) as string[]) seen.set(p, (seen.get(p) ?? 0) + 1); both += Number((await d.page.evaluate(() => (window as any).__t.live.pointers.length)) === 2); n++; await sleep(60); }
    process.stderr.write(`${name}: ${JSON.stringify([...seen])}, both hands ${both}/${n}\n`); for (const p of ["fist", "point", "two", "thumb_up"]) expect([...seen.keys()], name).toContain(p); expect(both).toBeGreaterThan(name.startsWith("tilted") ? 0 : 10);
  } finally { await d.stop(); }
}, 100000);

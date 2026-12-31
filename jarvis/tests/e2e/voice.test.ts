// Recorded speech and claps -> virtual microphone -> real capture -> offline speech models -> the real volume.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"; import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest"; import { Desk, sleep, until } from "./harness";
const SR = 16000, clip = (n: string) => { const b = readFileSync(path.resolve("tests/fixtures/voice", `${n}.wav`)), i = b.indexOf("data") + 8; return new Int16Array(b.buffer.slice(b.byteOffset + i, b.byteOffset + i + ((b.length - i) & ~1))); };
const quiet = (s: number) => { const a = new Int16Array(s * SR); for (let i = 0; i < a.length; i++) a[i] = (Math.random() - 0.5) * 40; return a; };
const claps = () => { const a = quiet(0.9); for (const t of [0.1, 0.36]) for (let i = 0; i < 0.12 * SR; i++) a[Math.round(t * SR) + i] = (Math.random() * 2 - 1) * 24000 * Math.exp(-i / (0.018 * SR)); return a; };
const marks: Record<string, number> = {}; let at = 0; const parts: Int16Array[] = []; const add = (n: string, a: Int16Array) => { marks[n] = at / SR; parts.push(a); at += a.length; };
add("start", quiet(2)); add("travis", clip("travis")); add("g1", quiet(2.5)); add("cmd", clip("increase_volume")); add("g2", quiet(2.5)); add("follow", clip("volume_thirty")); add("g3", quiet(11)); add("ignored", clip("screenshot")); add("g4", quiet(2)); add("clap", claps()); add("g5", quiet(3)); add("noisy", clip("increase_volume_noisy")); add("g6", quiet(30));
const d = new Desk(128); let t0 = 0; const when = async (s: number) => { const w = t0 + s * 1000 - Date.now(); if (w > 0) await sleep(w); };
beforeAll(async () => {
  mkdirSync(".cache", { recursive: true }); const n = at * 2, h = Buffer.alloc(44); h.write("RIFF"); h.writeUInt32LE(36 + n, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(n, 40);
  const f = path.resolve(".cache/voice-test.wav"); writeFileSync(f, Buffer.concat([h, ...parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))]));
  await d.start({ settings: { voice: { allowed: true, mode: "wake" } }, args: ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${f}%noloop`] });
  expect(await d.state((s) => s.mic)).toBe("off"); await d.page.locator("button.sensor", { hasText: "Microphone" }).click(); await until(() => d.state((s) => s.mic === "on"), 8000, "the microphone"); t0 = Date.now();
}); afterAll(() => d.stop());
const turns = () => d.state((s) => s.turns.map((t: any) => `${t.role}: ${t.text}`)) as Promise<string[]>;

it("ignores speech that is not addressed to it", async () => { await when(marks.cmd - 0.3); expect(await turns()).toEqual([]); });
it("hears its name and a command, and the volume really rises", async () => { const v = d.volume(); await until(() => d.volume() > v, 8000, "the volume to rise"); process.stderr.write(`end of speech to changed volume: ${Date.now() - t0 - marks.g2 * 1000} ms (includes 500 ms of silence to detect the end)` + '\n'); });
it("takes a follow-up without its name", async () => { await until(() => d.volume() === 30, 9000 + 3000, "30 percent"); });
it("stops listening after a while", async () => { await when(marks.clap); expect((await turns()).join("\n")).not.toMatch(/screenshot/i); expect(readdirSync(path.join(d.home, "Pictures")).length).toBe(0); });
it("opens the holo desk on a double clap", async () => { await until(() => d.state((s) => s.view === "holo"), 3000, "the holo desk"); });
it("understands a command with noise behind it", async () => { await until(() => d.volume() > 30 && d.volume() < 45, 12000, "the volume to rise"); process.stderr.write((await turns()).join("\n") + "\n"); });
it("the microphone button releases the device", async () => { await d.page.locator("button.sensor", { hasText: "Microphone" }).click(); await sleep(200); expect(await d.state((s) => s.mic)).toBe("off"); });

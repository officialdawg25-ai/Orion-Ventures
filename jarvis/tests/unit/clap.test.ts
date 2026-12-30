import { describe, expect, it } from "vitest";
import { ClapDetector, DEFAULT_CLAP } from "../../src/core/clap";
import { seeded } from "../hand-model";
const SR = 16000;
function scene(sec: number, floor = 0.002) { const r = seeded(3); const b = new Float32Array(sec * SR); for (let i = 0; i < b.length; i++) b[i] = (r() - 0.5) * 2 * floor; return { b, clap(at: number, peak = 0.5, decay = 0.02, bright = 1) { let lp = 0; for (let i = 0; i < 0.25 * SR; i++) { const n = (r() - 0.5) * 2; lp = lp * (1 - bright) + n * bright; b[Math.floor(at * SR) + i] += lp * peak * Math.exp(-i / (decay * SR)) * Math.min(1, i / 16); } return this; }, tone(at: number, dur: number, f: number, a = 0.3) { for (let i = 0; i < dur * SR; i++) b[Math.floor(at * SR) + i] += a * Math.sin((2 * Math.PI * f * i) / SR) * Math.min(1, i / 800, (dur * SR - i) / 800); return this; } }; }
const hits = (b: Float32Array, cfg = {}) => { const d = new ClapDetector({ ...DEFAULT_CLAP, ...cfg }); let n = 0; for (let i = 0; i < b.length; i += 512) if (d.push(b.subarray(i, i + 512))) n++; return n; };
describe("double clap", () => {
  it("fires once for two claps", () => expect(hits(scene(4).clap(1).clap(1.3).b)).toBe(1));
  it("works in a live room and at a distance", () => expect(hits(scene(4).clap(1, 0.15, 0.045).clap(1.35, 0.12, 0.045).b)).toBe(1));
  it("ignores one clap", () => expect(hits(scene(4).clap(1).b)).toBe(0));
  it("ignores claps too far apart", () => expect(hits(scene(5).clap(1).clap(2.4).b)).toBe(0));
  it("ignores low thuds such as doors", () => expect(hits(scene(4).clap(1, 0.8, 0.03, 0.03).clap(1.3, 0.8, 0.03, 0.03).b)).toBe(0));
  it("ignores sustained tones", () => expect(hits(scene(5).tone(1, 0.3, 300).tone(1.5, 0.3, 500).tone(2, 1, 900).b)).toBe(0));
  it("does not fire again within the rest period", () => expect(hits(scene(5).clap(1).clap(1.3).clap(1.7).clap(2).b)).toBe(1));
  it("can be switched off", () => expect(hits(scene(4).clap(1).clap(1.3).b, { enabled: false })).toBe(0));
  it("lower sensitivity needs a louder clap", () => { const b = scene(4).clap(1, 0.12).clap(1.3, 0.12).b; expect(hits(b, { sensitivity: 1 })).toBe(1); expect(hits(b, { sensitivity: 0 })).toBe(0); });
});

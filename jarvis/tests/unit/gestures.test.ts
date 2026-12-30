import { describe, expect, it } from "vitest";
import { features } from "../../src/core/hand";
import { GestureEngine, DEFAULT_GESTURES, type GestureEvent } from "../../src/core/gestures";
import { calibrate, FULL_REGION } from "../../src/core/filter";
import { hand, mix, seeded, SHAPES, type Shape } from "../hand-model";

const A = 16 / 9, P = { x: 0.5, y: 0.5 };
class Rig {
  e: GestureEngine; t = 0; ev: GestureEvent[] = []; rng = seeded(7);
  constructor(cfg = {}, public noise = 0.0015, engaged = true) { this.e = new GestureEngine({ ...DEFAULT_GESTURES, ...cfg }, FULL_REGION); this.e.setEngaged(engaged); }
  run(ms: number, f: (k: number) => (Shape & { at?: { x: number; y: number } }) | null, side: "Left" | "Right" = "Right", fps = 30) { const n = Math.max(1, Math.round((ms * fps) / 1000)); for (let i = 1; i <= n; i++) { this.t += 1000 / fps; const s = f(i / n); this.ev.push(...this.e.frame(s ? [hand(s, s.at ?? P, { side, noise: this.noise, rng: this.rng })] : [], A, this.t)); } return this; }
  tap(at = P) { return this.run(70, (k) => ({ ...mix(SHAPES.palm, SHAPES.pinch, k), at })).run(80, () => ({ ...SHAPES.pinch, at })).run(70, (k) => ({ ...mix(SHAPES.pinch, SHAPES.palm, k), at })).run(70, () => ({ ...SHAPES.palm, at })); }
  types() { return this.ev.map((e) => e.type).filter((t) => t !== "hold"); }
  count(t: string) { return this.ev.filter((e) => e.type === t).length; }
}
describe("poses", () => {
  for (const [k, s] of Object.entries(SHAPES)) for (const side of ["Left", "Right"] as const) it(`${side} ${k}`, () => { const f = features(hand(s, P, { side }), A); expect(f.pose).toBe(k); expect(f.poseConfidence).toBeGreaterThan(0.35); });
  it("estimates nearer hands as nearer", () => { expect(features(hand(SHAPES.palm, P, { scale: 3 }), A).distanceM).toBeLessThan(features(hand(SHAPES.palm, P, { scale: 1.2 }), A).distanceM); });
});
describe("pinch", () => {
  it("one tap is one click, at the point where the pinch began", () => { const r = new Rig().run(400, () => SHAPES.palm).tap(); expect(r.count("click")).toBe(1); expect(r.count("down")).toBe(1); expect(r.count("up")).toBe(1); expect(r.count("double")).toBe(0); });
  it("two quick taps are a click then a double", () => { const r = new Rig().run(400, () => SHAPES.palm).tap().tap(); expect(r.count("click")).toBe(1); expect(r.count("double")).toBe(1); });
  it("two slow taps are two clicks", () => { const r = new Rig().run(400, () => SHAPES.palm).tap().run(800, () => SHAPES.palm).tap(); expect(r.count("click")).toBe(2); expect(r.count("double")).toBe(0); });
  it("pinch, move and release is a drag, not a click", () => {
    const r = new Rig().run(400, () => SHAPES.palm).run(150, () => SHAPES.pinch).run(600, (k) => ({ ...SHAPES.pinch, at: { x: 0.5 + 0.2 * k, y: 0.5 } })).run(200, () => ({ ...SHAPES.palm, at: { x: 0.7, y: 0.5 } }));
    expect(r.count("grab")).toBe(1); expect(r.count("click")).toBe(0); const up = r.ev.find((e) => e.type === "up") as any, down = r.ev.find((e) => e.type === "down") as any; expect(up.x - down.x).toBeGreaterThan(0.15);
  });
  it("closing the fingers does not pull the cursor off its target", () => { const r = new Rig({}, 0).run(600, () => SHAPES.palm); const a = r.e.pointers()[0]; r.run(150, (k) => mix(SHAPES.palm, SHAPES.pinch, k)).run(100, () => SHAPES.pinch); const b = r.e.pointers()[0]; expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.025); });
  it("nor when the fingers close within one frame", () => { const r = new Rig({}, 0).run(600, () => SHAPES.palm); const a = r.e.pointers()[0]; r.run(200, () => SHAPES.pinch); const b = r.e.pointers()[0]; expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.01); });
  it("a single stray frame does nothing", () => { const r = new Rig().run(400, () => SHAPES.palm).run(33, () => SHAPES.pinch).run(300, () => SHAPES.palm); expect(r.count("down")).toBe(0); });
  it("a fist is not a pinch", () => { const r = new Rig({ map: { ...DEFAULT_GESTURES.map, fist_hold: "none" } }).run(300, () => SHAPES.palm).run(900, () => SHAPES.fist); expect(r.count("down")).toBe(0); });
  it("losing the hand mid-drag cancels without clicking", () => { const r = new Rig().run(400, () => SHAPES.palm).run(500, () => SHAPES.pinch).run(600, () => null); expect(r.count("cancel")).toBe(1); expect(r.count("click")).toBe(0); expect(r.count("lost")).toBe(1); });
  it("a short tracking gap keeps the drag", () => { const r = new Rig().run(400, () => SHAPES.palm).run(500, () => SHAPES.pinch).run(200, () => null).run(300, () => SHAPES.pinch); expect(r.count("cancel")).toBe(0); expect(r.count("down")).toBe(1); });
  it("a pinch held before a card appears cannot act on it", () => { const r = new Rig().run(400, () => SHAPES.palm).run(300, () => SHAPES.pinch); r.e.discardPinches(); r.ev = []; r.run(200, () => SHAPES.palm); expect(r.types()).toEqual([]); });
});
describe("modes", () => {
  it("nothing acts until an open palm is held", () => { const r = new Rig({}, 0.0015, false).run(300, () => SHAPES.point).tap(); expect(r.count("click")).toBe(0); r.run(700, () => SHAPES.palm); expect(r.count("engaged")).toBe(1); r.tap(); expect(r.count("click")).toBe(1); });
  it("a held fist pauses, a brief one does not", () => { const r = new Rig().run(300, () => SHAPES.palm).run(300, () => SHAPES.fist).run(200, () => SHAPES.palm); expect(r.count("paused")).toBe(0); r.run(1100, () => SHAPES.fist); expect(r.count("paused")).toBe(1); expect(r.e.engaged).toBe(false); });
  it("reacquires after loss", () => { const r = new Rig().run(300, () => SHAPES.palm).run(600, () => null).run(300, () => SHAPES.palm).tap(); expect(r.count("found")).toBe(2); expect(r.count("click")).toBe(1); });
});
describe("movement gestures", () => {
  it("two fingers scroll", () => { const r = new Rig().run(300, () => SHAPES.two).run(500, (k) => ({ ...SHAPES.two, at: { x: 0.5, y: 0.5 - 0.2 * k } })); const dy = r.ev.reduce((a, e) => a + (e.type === "scroll" ? e.dy : 0), 0); expect(dy).toBeLessThan(-0.12); });
  it("three fingers up adjust, sideways swipe", () => {
    const r = new Rig().run(300, () => SHAPES.three).run(600, (k) => ({ ...SHAPES.three, at: { x: 0.5, y: 0.5 - 0.2 * k } })); expect(r.ev.reduce((a, e) => a + (e.type === "adjust" ? e.delta : 0), 0)).toBeGreaterThan(0.06); expect(r.count("gesture")).toBe(0);
    const s = new Rig().run(300, () => ({ ...SHAPES.three, at: { x: 0.3, y: 0.5 } })).run(350, (k) => ({ ...SHAPES.three, at: { x: 0.3 + 0.4 * k, y: 0.5 } })).run(300, () => ({ ...SHAPES.three, at: { x: 0.7, y: 0.5 } })); const g = s.ev.filter((e) => e.type === "gesture") as any[]; expect(g.map((x) => x.action)).toEqual(["window_next"]);
    s.run(600, () => ({ ...SHAPES.three, at: { x: 0.7, y: 0.5 } })).run(600, (k) => ({ ...SHAPES.three, at: { x: 0.7, y: 0.5 - 0.2 * k } })); expect(s.count("adjust")).toBeGreaterThan(1);
  });
});
describe("both hands", () => {
  it("tracks two hands separately, even when both are labelled the same", () => { const e = new GestureEngine(DEFAULT_GESTURES, FULL_REGION); e.setEngaged(true); for (let t = 0; t < 600; t += 33) e.frame([hand(SHAPES.palm, { x: 0.3, y: 0.5 }), hand(SHAPES.pinch, { x: 0.7, y: 0.5 })], A, t); const p = e.pointers(); expect(p).toHaveLength(2); expect(p.find((x) => x.side === "Right")!.pinching).toBe(true); expect(p.find((x) => x.side === "Left")!.pinching).toBe(false); });
});
describe("false positives", () => {
  it("ten minutes of random idle movement never clicks while paused, and rarely while engaged", () => {
    const run = (engaged: boolean) => { const r = new Rig({}, 0.004, engaged); r.rng = seeded(42); const g = seeded(9); let from: Shape = SHAPES.palm; for (let i = 0; i < 600; i++) { const to: Shape = { curl: [0, 0, 0, 0].map(() => 0.15 + g() * 0.55) as Shape["curl"], thumb: "open" }; const a = { x: 0.3 + g() * 0.4, y: 0.4 + g() * 0.2 }; const f = from; r.run(1000, (k) => ({ ...mix(f, to, Math.min(1, k * 2)), at: a })); from = to; } return r; };
    expect(run(false).count("click")).toBe(0); expect(run(true).count("down")).toBeLessThan(3);
  });
});
it("cursor jitter at rest stays under two pixels on a 1080p screen", () => { const r = new Rig({}, 0.002).run(1000, () => SHAPES.point); const xs: number[] = []; for (let i = 0; i < 60; i++) { r.run(33, () => SHAPES.point); xs.push(r.e.pointers()[0].x * 1920); } const m = xs.reduce((a, b) => a + b) / xs.length; expect(Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length)).toBeLessThan(2); });
it("calibration needs a real sweep", () => { expect(calibrate(Array.from({ length: 50 }, () => P))).toBeNull(); const r = calibrate(Array.from({ length: 100 }, (_, i) => ({ x: 0.2 + 0.006 * i, y: 0.3 + 0.4 * ((i * 7) % 100) / 100 })))!; expect(r.x0).toBeCloseTo(0.22, 1); expect(r.x1).toBeCloseTo(0.78, 1); });

describe("which hand is which", () => {
  const two = (a: "Left" | "Right", b: "Left" | "Right", dx: number) => [hand(SHAPES.palm, { x: 0.5 - dx, y: 0.5 }, { side: a }), hand(SHAPES.palm, { x: 0.5 + dx, y: 0.5 }, { side: b })];
  it("counts a hand reported twice once", () => { const r = new Rig(); for (let i = 0; i < 10; i++) { r.t += 33; r.e.frame(two("Left", "Right", 0.01), A, r.t); } expect(r.e.pointers().length).toBe(1); });
  it("tells two hands with the same label apart by position", () => { const r = new Rig(); r.t += 33; r.e.frame(two("Right", "Right", 0.25), A, r.t); const p = r.e.pointers(); expect(p.length).toBe(2); expect(p.find((x) => x.side === "Left")!.x).toBeLessThan(p.find((x) => x.side === "Right")!.x); });
  it("keeps a drag going when the label flickers", () => { const r = new Rig().run(300, () => SHAPES.palm).run(500, () => SHAPES.pinch).run(200, () => SHAPES.pinch, "Left").run(200, () => SHAPES.pinch); expect(r.count("lost")).toBe(0); expect(r.count("cancel")).toBe(0); expect(r.count("found")).toBe(1); });
  it("accepts a correction that lasts", () => { const r = new Rig().run(300, () => SHAPES.palm).run(1800, () => SHAPES.palm, "Left"); expect(r.e.pointers()[0].side).toBe("Left"); });
});

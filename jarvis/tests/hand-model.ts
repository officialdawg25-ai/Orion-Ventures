// A small articulated hand, so gestures can be tested with exact, repeatable motion.
import type { Pt, RawHand, Side } from "../src/core/hand";
export type Shape = { curl: [number, number, number, number]; thumb: "open" | "tucked" | "up" | "down"; pinch?: number };
export const SHAPES = {
  palm: { curl: [0, 0, 0, 0], thumb: "open" }, fist: { curl: [1, 1, 1, 1], thumb: "tucked" }, point: { curl: [0, 1, 1, 1], thumb: "tucked" },
  two: { curl: [0, 0, 1, 1], thumb: "tucked" }, three: { curl: [0, 0, 0, 1], thumb: "tucked" }, pinch: { curl: [0.45, 0.05, 0.05, 0.05], thumb: "open", pinch: 1 },
  thumb_up: { curl: [1, 1, 1, 1], thumb: "up" }, thumb_down: { curl: [1, 1, 1, 1], thumb: "down" },
} satisfies Record<string, Shape>;
const MCP = [[-0.028, -0.088], [-0.006, -0.092], [0.014, -0.086], [0.032, -0.075]], LEN = [[0.042, 0.026, 0.022], [0.046, 0.03, 0.023], [0.042, 0.028, 0.023], [0.034, 0.021, 0.02]];
export function hand(shape: Shape, at: { x: number; y: number }, o: { side?: Side; scale?: number; noise?: number; aspect?: number; score?: number; rng?: () => number } = {}): RawHand {
  const { side = "Right", scale = 1.6, noise = 0, aspect = 16 / 9, score = 0.95, rng = Math.random } = o;
  const w: Pt[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  MCP.forEach(([x, y], f) => {
    let px = x, py = y, pz = 0, a = 0; const b = 5 + f * 4; w[b] = { x, y, z: 0 };
    LEN[f].forEach((l, j) => { a += shape.curl[f] * [1.35, 1.75, 1.2][j]; px += x * 0.12 * (1 - shape.curl[f]) * 0.3; py -= Math.cos(a) * l; pz -= Math.sin(a) * l; w[b + 1 + j] = { x: px, y: py, z: pz }; });
  });
  const T = { open: [[-0.03, -0.02], [-0.052, -0.045], [-0.072, -0.066], [-0.09, -0.085]], tucked: [[-0.025, -0.02], [-0.036, -0.045], [-0.03, -0.066], [-0.012, -0.072]], up: [[-0.02, -0.03], [-0.03, -0.06], [-0.04, -0.105], [-0.05, -0.15]], down: [[-0.03, 0.0], [-0.04, 0.03], [-0.042, 0.07], [-0.043, 0.1]] }[shape.thumb];
  T.forEach(([x, y], i) => { w[1 + i] = { x, y, z: shape.thumb === "tucked" ? -0.03 : 0 }; });
  if (shape.pinch) { const k = shape.pinch, t = w[8]; for (const [i, f] of [[4, 0.96], [3, 0.6], [2, 0.25]] as const) w[i] = { x: w[i].x + (t.x - w[i].x) * k * f, y: w[i].y + (t.y - w[i].y) * k * f, z: w[i].z + (t.z - w[i].z) * k * f }; }
  const j = () => (rng() - 0.5) * 2 * noise, m = side === "Right" ? 1 : -1;
  return { side, score, world: w.map((p) => ({ x: m * p.x + j() * 0.1, y: p.y + j() * 0.1, z: p.z + j() * 0.1 })), image: w.map((p) => ({ x: at.x + (m * p.x * scale) / aspect + j(), y: at.y + p.y * scale + 0.1 + j(), z: p.z })) };
}
export const mix = (a: Shape, b: Shape, k: number): Shape => ({ curl: a.curl.map((v, i) => v + (b.curl[i] - v) * k) as Shape["curl"], thumb: k < 0.5 ? a.thumb : b.thumb, pinch: (a.pinch ?? 0) + ((b.pinch ?? 0) - (a.pinch ?? 0)) * k });
export function seeded(s = 1) { return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

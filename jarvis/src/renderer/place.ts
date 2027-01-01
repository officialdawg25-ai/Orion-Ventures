// Where a new window goes: the free spot nearest to where it would like to be. Never over the bars, never off the screen, and over another window only when there is no free spot.
export type Box = { x: number; y: number; w: number; h: number };
/** The part of the screen windows may use, in pixels. */
export type Area = { left: number; top: number; right: number; bottom: number };
const over = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Boxes are given by their upper left corner. */
export function freeSpot(w: number, h: number, others: Box[], a: Area, want?: { x: number; y: number }): Box {
  const W = Math.min(w, a.right - a.left), H = Math.min(h, a.bottom - a.top), gap = 12, xs = new Set([a.left, a.right - W, (a.left + a.right - W) / 2]), ys = new Set([a.top, a.bottom - H, (a.top + a.bottom - H) / 2]);
  for (const o of others) { xs.add(o.x + o.w + gap); xs.add(o.x - W - gap); ys.add(o.y + o.h + gap); ys.add(o.y - H - gap); ys.add(o.y); xs.add(o.x); } if (want) { xs.add(want.x); ys.add(want.y); }
  let best: Box = { x: a.left, y: a.top, w: W, h: H }, cost = Infinity; for (const x of xs) for (const y of ys) { if (x < a.left - 0.5 || y < a.top - 0.5 || x + W > a.right + 0.5 || y + H > a.bottom + 0.5) continue; const b = { x, y, w: W, h: H }, c = others.reduce((s, o) => s + over(b, { x: o.x - gap / 2, y: o.y - gap / 2, w: o.w + gap, h: o.h + gap }), 0) * 1000 + (want ? Math.hypot(x - want.x, y - want.y) : y * 0.6 + x * 0.4); if (c < cost) { cost = c; best = b; } } return best;
}

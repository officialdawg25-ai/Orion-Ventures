// Where a window may go. All in pixels, measured from the top left.
export type Box = { x: number; y: number; w: number; h: number };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(Math.max(a, b), v));
export const inside = (b: Box, area: Box): Box => { const w = Math.min(b.w, area.w), h = Math.min(b.h, area.h); return { w, h, x: clamp(b.x, area.x, area.x + area.w - w), y: clamp(b.y, area.y, area.y + area.h - h) }; };
/** A few pixels of overlap are not a collision. */
export const hits = (a: Box, b: Box, slack = 4) => a.x + a.w > b.x + slack && b.x + b.w > a.x + slack && a.y + a.h > b.y + slack && b.y + b.h > a.y + slack;

/** The nearest place inside the area where the window covers no other. When there is none, it stays where it was put, inside the area. */
export function settle(b: Box, others: Box[], area: Box, gap = 12, /** How far it may be moved for that. */ far = Infinity): Box {
  const at = inside(b, area); if (!others.some((o) => hits(at, o))) return at;
  const xs = [at.x, area.x, area.x + area.w - at.w, ...others.flatMap((o) => [o.x - at.w - gap, o.x + o.w + gap])], ys = [at.y, area.y, area.y + area.h - at.h, ...others.flatMap((o) => [o.y - at.h - gap, o.y + o.h + gap])];
  let best = at, d = far;
  for (const x of xs) for (const y of ys) { const c = { ...at, x, y }; if (x < area.x - 0.5 || y < area.y - 0.5 || x + at.w > area.x + area.w + 0.5 || y + at.h > area.y + area.h + 0.5 || others.some((o) => hits(c, o))) continue; const k = Math.hypot(x - at.x, y - at.y); if (k < d) { d = k; best = c; } }
  return best;
}
/** Windows of equal rank next to each other, in as many columns as keep them readable. */
export function grid(n: number, area: Box, gap = 14, min = 360): Box[] {
  if (!n) return []; const cols = clamp(Math.floor((area.w + gap) / (min + gap)), 1, n), rows = Math.ceil(n / cols), h = (area.h - gap * (rows - 1)) / rows;
  return Array.from({ length: n }, (_, i) => { const r = Math.floor(i / cols), in_ = r === rows - 1 ? n - cols * (rows - 1) : cols, w = (area.w - gap * (in_ - 1)) / in_; return { x: area.x + (i % cols) * (w + gap), y: area.y + r * (h + gap), w, h }; });
}

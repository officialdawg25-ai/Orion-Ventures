// One-Euro filter (Casiez et al., 2012): heavy smoothing at rest, little lag in motion.
class LowPass { y: number | null = null; f(x: number, a: number) { this.y = this.y === null ? x : a * x + (1 - a) * this.y; return this.y; } }
const alpha = (cutoff: number, dt: number) => { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); };

export class OneEuro {
  private x = new LowPass(); private dx = new LowPass(); private last: number | null = null; private t = 0;
  constructor(public minCutoff = 1.2, public beta = 0.02, public dCutoff = 1) {}
  next(v: number, tMs: number): number {
    if (this.last === null) { this.last = v; this.t = tMs; return this.x.f(v, 1); }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000);
    const d = this.dx.f((v - this.last) / dt, alpha(this.dCutoff, dt));
    this.last = v; this.t = tMs;
    return this.x.f(v, alpha(this.minCutoff + this.beta * Math.abs(d), dt));
  }
  reset() { this.x.y = null; this.dx.y = null; this.last = null; }
}

export type Region = { x0: number; y0: number; x1: number; y1: number };
export const FULL_REGION: Region = { x0: 0, y0: 0, x1: 1, y1: 1 };
/** Comfortable reach without the hand leaving the frame. Calibration replaces it. */
export const DEFAULT_REGION: Region = { x0: 0.2, y0: 0.15, x1: 0.8, y1: 0.7 };

export const mapRegion = (p: { x: number; y: number }, r: Region) => ({
  x: Math.max(0, Math.min(1, (p.x - r.x0) / Math.max(0.05, r.x1 - r.x0))),
  y: Math.max(0, Math.min(1, (p.y - r.y0) / Math.max(0.05, r.y1 - r.y0))),
});

/** Builds a region from calibration samples (the user sweeps their reach). Null when the sweep was too small. */
export function calibrate(samples: { x: number; y: number }[]): Region | null {
  if (samples.length < 20) return null;
  const q = (k: "x" | "y", f: number) => { const a = samples.map((s) => s[k]).sort((m, n) => m - n); return a[Math.min(a.length - 1, Math.floor(a.length * f))]; };
  const r = { x0: q("x", 0.03), y0: q("y", 0.03), x1: q("x", 0.97), y1: q("y", 0.97) };
  return r.x1 - r.x0 < 0.15 || r.y1 - r.y0 < 0.12 ? null : r;
}

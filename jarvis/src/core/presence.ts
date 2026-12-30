// Notices movement in a 32x24 grey picture. It cannot tell people apart, and only the previous picture is kept, in memory.
const N = 768;
/** The share of the picture that changed. A lamp or the camera's own exposure shifts everything at once, so the common shift is taken out first. */
export function motion(now: ArrayLike<number>, before: ArrayLike<number>): number {
  const d = new Float32Array(N); for (let i = 0; i < N; i++) d[i] = now[i] - before[i];
  const mid = Float32Array.from(d).sort()[N / 2]; let n = 0; for (let i = 0; i < N; i++) if (Math.abs(d[i] - mid) > 14) n++;
  return n / N;
}
/** Two movements in a row mean somebody is there. Three quiet minutes mean nobody is: people sitting still move less than one would think. */
export class Presence {
  state: boolean | null = null; private seen = 0; private hits = 0; private since: number | null = null;
  constructor(private awayMs = 180000) {}
  /** Returns "arrived" once, when somebody appears after nobody was there. */
  push(share: number, hand: boolean, t: number): "arrived" | "left" | null {
    this.since ??= t; if (this.state) { if (share > 0.004 || hand) { this.seen = t; return null; } if (t - this.seen < this.awayMs) return null; this.state = false; this.hits = 0; return "left"; }
    this.hits = share > 0.03 || hand ? this.hits + 1 : 0; if (this.hits < 2) return null;
    // Whoever switched the camera on is already there, so the first few seconds are not an arrival.
    const first = this.state === null && t - this.since < 8000; this.state = true; this.seen = t; this.hits = 0; return first ? null : "arrived";
  }
}

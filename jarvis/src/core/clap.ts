// Clap detection on 16 kHz mono audio. A clap is a sudden, broadband burst that dies away quickly.
// Speech is slower to rise and tonal; a door slam is low-frequency; music does not go quiet between beats.
export type ClapConfig = { enabled: boolean; sensitivity: number; count: 1 | 2 | 3; minGapMs: number; maxGapMs: number; refractoryMs: number };
export const DEFAULT_CLAP: ClapConfig = { enabled: true, sensitivity: 0.5, count: 2, minGapMs: 120, maxGapMs: 700, refractoryMs: 2500 };

const HOP = 160; // 10 ms at 16 kHz
type Burst = { t: number; peak: number };

export class ClapDetector {
  private buf = new Float32Array(HOP); private n = 0; private t = 0;
  private floor = 0.002; private hist: { e: number; hf: number }[] = [];
  private pending: { t: number; e: number; hf: number; age: number } | null = null;
  private bursts: Burst[] = []; private lastFire = -1e9; private lastRejected = -1e9;
  constructor(public cfg: ClapConfig = DEFAULT_CLAP) {}

  /** Returns true when the full pattern has just been completed. */
  push(samples: Float32Array): boolean {
    let fired = false;
    for (let i = 0; i < samples.length; i++) {
      this.buf[this.n++] = samples[i];
      if (this.n === HOP) { this.n = 0; if (this.hop()) fired = true; }
    }
    return fired && this.cfg.enabled;
  }

  private hop(): boolean {
    let s = 0, d = 0, prev = this.buf[0];
    for (const v of this.buf) { s += v * v; d += (v - prev) ** 2; prev = v; }
    const e = Math.sqrt(s / HOP), hf = s > 1e-9 ? d / s : 0; // hf: about 0 for bass, 2 for white noise
    this.t += 10;
    const quiet = this.hist.slice(-3).reduce((a, h) => Math.max(a, h.e), 0);
    this.hist.push({ e, hf }); if (this.hist.length > 40) this.hist.shift();
    const minPeak = 0.1 * 10 ** (-0.95 * this.cfg.sensitivity); // 0.1 (strict) .. 0.011 (sensitive), RMS
    let fired = false;

    if (this.pending) {
      const p = this.pending; p.age++;
      if (e > p.e) { p.e = e; p.hf = Math.max(p.hf, hf); if (p.age > 3) { this.lastRejected = this.t; this.pending = null; } } // still rising: not an impulse
      else if (p.age === 14) {
        // 140 ms on, a clap has lost most of its energy even in a live room. Speech has not.
        const tail = this.hist.slice(-4).reduce((a, h) => a + h.e, 0) / 4;
        this.pending = null;
        if (tail < p.e * 0.3 && p.hf > 0.18) fired = this.burst({ t: p.t, peak: p.e });
        else this.lastRejected = this.t;
      }
    } else if (e > minPeak && e > this.floor * 6 && e > quiet * 3) this.pending = { t: this.t, e, hf, age: 0 };

    this.floor = e < this.floor ? this.floor * 0.9 + e * 0.1 : this.floor * 0.998 + Math.min(e, this.floor * 4) * 0.002;
    return fired;
  }

  private burst(b: Burst): boolean {
    const c = this.cfg, last = this.bursts.at(-1);
    if (last && (b.t - last.t > c.maxGapMs || b.t - last.t < c.minGapMs || b.peak > last.peak * 5 || b.peak < last.peak / 5)) this.bursts = [];
    // A non-clap sound between the two claps means this is speech or music.
    if (last && this.lastRejected > last.t) this.bursts = [];
    this.bursts.push(b);
    if (this.bursts.length < c.count) return false;
    this.bursts = [];
    if (this.t - this.lastFire < c.refractoryMs) return false;
    this.lastFire = this.t; return true;
  }
}

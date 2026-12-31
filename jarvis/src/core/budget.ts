// Keeps the use of a paid AI service inside a limit. Counted on this device from what the service itself reports.
export type Kept = { load(): string | null; save(s: string): void };
const MINUTE = 60_000, PER_MINUTE = 20;
export class Budget {
  private day = ""; private used = 0; private calls: number[] = [];
  constructor(private kept: Kept, private limit: () => number, private now = () => Date.now()) { try { const k = JSON.parse(kept.load() ?? "null"); if (k && typeof k.day === "string" && Number.isFinite(k.used)) { this.day = k.day; this.used = k.used; } } catch { /* start at nothing */ } }
  private today() { const d = new Date(this.now()), s = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; if (s !== this.day) { this.day = s; this.used = 0; } }
  get spent() { this.today(); return this.used; }
  /** Before each request. Throws, in words, when it may not be made. */
  check() {
    this.today(); const t = this.now(), max = this.limit(); this.calls = this.calls.filter((c) => t - c < MINUTE);
    if (max > 0 && this.used >= max) throw new Error("today's limit for the AI model is used up. You can raise it in Settings. Direct commands still work");
    if (this.calls.length >= PER_MINUTE) throw new Error("that is more AI requests in a minute than I allow. Wait a moment");
    this.calls.push(t);
  }
  /** After each request: every token the service counted, cached ones included. */
  add(u: { input_tokens?: number | null; output_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null } | undefined) {
    this.today(); this.used += (u?.input_tokens ?? 0) + (u?.output_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);
    try { this.kept.save(JSON.stringify({ day: this.day, used: this.used })); } catch { /* storage full: counted until the app closes */ }
  }
}

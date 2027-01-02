import type { Freshness, Source } from "./types";
import { HOSTS } from "./businesses";
export type Reply = { status: number; body: string; ms: number; headers: Record<string, string> };
export interface Net {
  request(url: string, o?: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string }): Promise<Reply>;
  /** Asks an address whether it answers. A web page is not allowed to read the status of another site: then it is null. */
  probe(url: string): Promise<{ status: number | null; ms: number }>;
}
export const allowed = (url: string) => { try { const u = new URL(url); return u.protocol === "https:" && HOSTS.includes(u.host) && !u.username && !u.port; } catch { return false; } };

/** Reads with fetch. `base` lets tests answer in place of the internet. */
export function fetchNet(opt: { opaque?: boolean; extra?: (url: string) => Record<string, string>; fetch?: typeof fetch } = {}): Net {
  const f: typeof fetch = opt.fetch ?? ((...a) => fetch(...a)), limit = (ms: number) => AbortSignal.timeout(ms);
  const check = (u: string) => { if (!allowed(u)) throw new Error("that address is not on the list"); };
  return {
    async request(url, o = {}) {
      check(url); const t = performance.now(), r = await f(url, { method: o.method ?? "GET", headers: { ...opt.extra?.(url), ...o.headers }, body: o.body, signal: limit(20000), credentials: "omit", redirect: "error", cache: "no-store" }), body = await r.text();
      return { status: r.status, body, ms: performance.now() - t, headers: Object.fromEntries(["x-ratelimit-remaining", "x-ratelimit-reset"].map((h) => [h, r.headers.get(h) ?? ""])) };
    },
    async probe(url) { check(url); const t = performance.now(), r = await f(url, { method: "GET", mode: opt.opaque ? "no-cors" : "cors", signal: limit(12000), credentials: "omit", cache: "no-store", redirect: "follow" }); void r.body?.cancel(); return { status: r.type === "opaque" ? null : r.status, ms: performance.now() - t }; },
  };
}

export class Unavailable extends Error { constructor(m: string, public signIn = false) { super(m); } }
export type Read<T> = { value: T; source: Source };
type Kept = { at: number; value: unknown };
const FRESH = 60_000, KEPT: Record<string, string> = { activity: "Code changes", builds: "Automated checks", failures: "Failed checks", deploy: "Deployments", parts: "Parts of each app", site: "Website response times", db: "Database response times" };
/** Remembers what was read and when. If a source stops answering, the earlier reading is shown and called "cached", never "live". */
export class Reader {
  private kept = new Map<string, Kept>(); private busy = new Map<string, Promise<unknown>>(); hold = 180_000; private since = -1;
  constructor(public net: Net, private disk?: { load(): string | null; save(s: string): void }, private now = () => Date.now()) { try { for (const [k, v] of Object.entries(JSON.parse(disk?.load() ?? "{}") as Record<string, Kept>)) if (typeof v?.at === "number") this.kept.set(k, v); } catch { /* start empty */ } }
  /** `secret` readings live in memory only and go when the user signs out. */
  async read<T>(key: string, name: string, f: () => Promise<T>, o: { url?: string; secret?: boolean; state?: Freshness; hold?: number } = {}): Promise<Read<T>> {
    const k = o.secret ? `!${key}` : key, had = this.kept.get(k), src = (x: Kept, state: Freshness, note?: string): Read<T> => ({ value: x.value as T, source: { name, at: x.at, state, ...(note ? { note } : {}), ...(o.url ? { url: o.url } : {}) } }), ok = o.state ?? "live";
    if (had && had.at > this.since && this.now() - had.at < (o.hold ?? this.hold)) return src(had, this.now() - had.at < FRESH ? ok : ok === "historical" ? ok : "cached");
    try {
      let p = this.busy.get(k) as Promise<T> | undefined; if (!p) { p = f(); this.busy.set(k, p); void p.finally(() => this.busy.delete(k)).catch(() => {}); }
      const x: Kept = { at: this.now(), value: await p }; this.kept.set(k, x); this.write(); return src(x, ok);
    } catch (e) { if (!had || (e instanceof Unavailable && e.signIn)) throw e; return src(had, "cached", `Couldn't refresh: ${why(e)}`); }
  }
  forget(secretOnly = false) { for (const k of [...this.kept.keys()]) if (!secretOnly || k.startsWith("!")) this.kept.delete(k); if (!secretOnly) this.write(); }
  /** What is kept, in groups, for the page that shows the user what JARVIS remembers. */
  summary(): { readings: { name: string; n: number; newest: number }[]; secret: number } {
    const by = new Map<string, { name: string; n: number; newest: number }>(); let secret = 0;
    for (const [k, v] of this.kept) { if (k.startsWith("!")) { secret++; continue; } const name = KEPT[k.split("/")[0]] ?? "Other", g = by.get(name) ?? { name, n: 0, newest: 0 }; by.set(name, { name, n: g.n + 1, newest: Math.max(g.newest, v.at) }); }
    return { readings: [...by.values()].sort((a, b) => b.newest - a.newest), secret };
  }
  /** Everything read before now has to be read again. */
  refresh() { this.since = this.now(); }
  private write() { const l = [...this.kept].filter(([k]) => !k.startsWith("!")).sort((a, b) => b[1].at - a[1].at).slice(0, 60); try { this.disk?.save(JSON.stringify(Object.fromEntries(l))); } catch { /* storage full: keep in memory */ } }
}
export function why(e: unknown): string {
  if (e instanceof Unavailable) return e.message; const n = (e as Error)?.name, m = (e as Error)?.message ?? String(e);
  return n === "TimeoutError" || /timed? ?out/i.test(m) ? "it took too long to answer" : /fetch|network|ENOTFOUND|resolve host|connect/i.test(m) ? "there is no connection to it" : m;
}

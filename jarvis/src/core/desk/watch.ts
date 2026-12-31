// Reports every request as it really happens, so the interface can show which service is being asked, and only then.
import { BUSINESSES, ORION_URL } from "./businesses";
import type { Net } from "./net";

export const SERVICES = ["github", "sites", "databases", "orion", "model"] as const;
export type Service = (typeof SERVICES)[number];
/** denied: the service answered, but not with what was asked. first: milliseconds until the first words of an answer. */
export type Reading = { id: number; to: Service; what: string; state: "open" | "ok" | "denied" | "failed"; at: number; ms?: number; first?: number; /** Tokens used with the AI model today, this answer included. */ used?: number };

const ORION = new URL(ORION_URL).host;
/** Which service an address belongs to, and what is asked of it, without anything private from the address. */
export function place(url: string): { to: Service; what: string } {
  const u = new URL(url), of = (f: (b: (typeof BUSINESSES)[number]) => boolean) => BUSINESSES.find(f)?.name ?? "";
  if (u.host === "api.github.com") return { to: "github", what: of((b) => u.pathname.startsWith(`/repos/${b.repo}/`)) };
  if (u.host === ORION && !u.pathname.startsWith("/auth/v1/health")) return { to: "orion", what: u.pathname.startsWith("/auth/") ? "Sign-in" : "Records" };
  if (u.host.endsWith(".supabase.co")) return { to: "databases", what: of((b) => !!b.db && u.host === `${b.db}.supabase.co`) };
  return { to: "sites", what: of((b) => !!b.site && new URL(b.site).host === u.host) };
}

let ids = 0;
/** One request, from its start to its end. Shared with the AI model, which is reached another way. */
export function reading(to: Service, what: string, tell: (r: Reading) => void) {
  const t = performance.now(), r: Reading = { id: ++ids, to, what, state: "open", at: Date.now() }; let first: number | undefined, over = false; tell(r);
  const ms = () => Math.round(performance.now() - t);
  return { first: () => { first ??= ms(); }, end: (state: "ok" | "denied" | "failed", used?: number) => { if (over) return; over = true; tell({ ...r, state, ms: ms(), ...(first !== undefined ? { first } : {}), ...(used !== undefined ? { used } : {}) }); } };
}
export function watched(net: Net, tell: (r: Reading) => void): Net {
  const follow = async <T extends { status: number | null }>(url: string, f: () => Promise<T>, fine: (s: number | null) => boolean): Promise<T> => { const p = place(url), r = reading(p.to, p.what, tell); try { const x = await f(); r.end(fine(x.status) ? "ok" : (x.status ?? 0) >= 500 ? "failed" : "denied"); return x; } catch (e) { r.end("failed"); throw e; } };
  return { request: (u, o) => follow(u, () => net.request(u, o), (s) => s !== null && s < 400), probe: (u) => follow(u, () => net.probe(u), (s) => s === null || s < 500) };
}

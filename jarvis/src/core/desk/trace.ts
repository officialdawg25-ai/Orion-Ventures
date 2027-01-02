// What is being read right now, and from whom. The picture of the core and the request's timeline are drawn from these events and from nothing else,
// so a line only lights up while an answer is really being waited for.
import { BUSINESSES, ORION_URL } from "./businesses";
import type { Net } from "./net";

export const SERVICES = ["github", "sites", "databases", "orion", "ai", "device"] as const;
export type Service = (typeof SERVICES)[number];
export const SERVICE: Record<Service, string> = { github: "GitHub", sites: "Company sites", databases: "Databases", orion: "Orion", ai: "Claude", device: "This device" };
export type Trace = { id: number; service: Service; business?: string; state: "start" | "ok" | "failed"; at: number; ms?: number };

/** Which service an address belongs to, and which company it is about. */
export function serviceOf(url: string): { service: Service; business?: string } {
  const u = new URL(url); if (u.host === "api.github.com") { const b = BUSINESSES.find((x) => `${u.pathname}/`.toLowerCase().startsWith(`/repos/${x.repo.toLowerCase()}/`)); return { service: "github", ...(b ? { business: b.code } : {}) }; }
  if (u.host.endsWith(".supabase.co")) { if (`https://${u.host}` === ORION_URL && !u.pathname.endsWith("/health")) return { service: "orion" }; const b = BUSINESSES.find((x) => x.db && u.host === `${x.db}.supabase.co`); return { service: "databases", ...(b ? { business: b.code } : {}) }; }
  const b = BUSINESSES.find((x) => x.site && new URL(x.site).host === u.host); return { service: "sites", ...(b ? { business: b.code } : {}) };
}
export type Tracer = { begin(service: Service, business?: string): (ok: boolean) => void };
export function tracer(emit: (t: Trace) => void, now = () => Date.now()): Tracer {
  let n = 0; return { begin(service, business) { const id = ++n, at = now(), b = business ? { business } : {}; let over = false; emit({ id, service, ...b, state: "start", at }); return (ok) => { if (over) return; over = true; emit({ id, service, ...b, state: ok ? "ok" : "failed", at: now(), ms: now() - at }); }; } };
}
/** The same network, with every question reported. Reading is tried a second time when the connection itself failed; an answer, even a refusal, is never asked for twice. */
export function traced(net: Net, t: Tracer, pause = 350): Net {
  const again = (e: unknown) => { const n = (e as Error)?.name, m = String((e as Error)?.message ?? e); return n !== "TimeoutError" && n !== "AbortError" && !/not on the list|too large|timed? ?out/i.test(m); };
  return {
    async request(url, o) { const s = serviceOf(url), end = t.begin(s.service, s.business); try { let r; try { r = await net.request(url, o); } catch (e) { if ((o?.method ?? "GET") !== "GET" || !again(e)) throw e; await new Promise((w) => setTimeout(w, pause)); r = await net.request(url, o); } end(r.status < 500); return r; } catch (e) { end(false); throw e; } },
    async probe(url) { const s = serviceOf(url), end = t.begin(s.service, s.business); try { const r = await net.probe(url); end(r.status === null || r.status < 500); return r; } catch (e) { end(false); throw e; } },
  };
}

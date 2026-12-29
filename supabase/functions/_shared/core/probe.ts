// External health probes for subsidiary applications.
// Runtime-neutral: the edge function passes its fetch; Vitest passes a fake.

export type ProbeOutcome = "up" | "degraded" | "down";
export type ProbeResult = { outcome: ProbeOutcome; httpStatus: number | null; latencyMs: number | null; error: string; url: string };

export const SLOW_MS = 3000;
export const PROBE_TIMEOUT_MS = 8000;

/** Only public https hosts: no IP literals, localhost or internal names (the URL is stored data). */
export function probeAllowed(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return false;
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|svc|cluster\.local)$/.test(host);
}

export function classify(httpStatus: number | null, latencyMs: number | null, error: string): ProbeOutcome {
  if (error || httpStatus === null) return "down";
  if (httpStatus >= 500) return "down";
  // 401/403 mean the app is alive behind authentication.
  if (httpStatus >= 400 && httpStatus !== 401 && httpStatus !== 403) return "degraded";
  if (latencyMs !== null && latencyMs > SLOW_MS) return "degraded";
  return "up";
}

/** Back off from a subsidiary that keeps failing, so a dead app is not hammered every run. */
export function shouldProbe(s: { consecutive_failures: number; last_checked_at: string | null }, now: Date): boolean {
  if (!s.last_checked_at || s.consecutive_failures < 3) return true;
  const waitMin = Math.min(60, 5 * 2 ** (s.consecutive_failures - 3));
  return now.getTime() - new Date(s.last_checked_at).getTime() >= waitMin * 60_000;
}

export async function probe(url: string, fetchFn: typeof fetch, timeoutMs = PROBE_TIMEOUT_MS, clock: () => number = Date.now): Promise<ProbeResult> {
  if (!probeAllowed(url)) return { outcome: "down", httpStatus: null, latencyMs: null, error: "url_not_allowed", url };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = clock();
  try {
    const res = await fetchFn(url, { method: "GET", redirect: "follow", signal: controller.signal, headers: { "User-Agent": "OrionHealthCheck/1.0" } });
    const latency = clock() - started;
    try { await res.body?.cancel(); } catch { /* body already consumed */ }
    return { outcome: classify(res.status, latency, ""), httpStatus: res.status, latencyMs: latency, error: "", url };
  } catch (e) {
    const aborted = (e as { name?: string })?.name === "AbortError";
    return { outcome: "down", httpStatus: null, latencyMs: aborted ? timeoutMs : null, error: aborted ? `timeout after ${timeoutMs} ms` : String((e as Error)?.message ?? e).slice(0, 200), url };
  } finally {
    clearTimeout(timer);
  }
}

// Read-only connectors: GitHub build state per subsidiary, and each subsidiary's own status endpoint.
// Everything returned by them is data from outside Orion: it is validated, bounded and never followed.

export type DeploymentState = { commit_sha: string; state: "passing" | "failing" | "pending" | "none"; failing: string[]; url: string };
type Run = { name?: string; status?: string; conclusion?: string | null; head_sha?: string; html_url?: string };

export function summariseRuns(sha: string, runs: Run[], repo: string): DeploymentState {
  const failing = runs.filter((r) => ["failure", "timed_out", "startup_failure"].includes(String(r.conclusion))).map((r) => String(r.name ?? "check").slice(0, 100)).slice(0, 10);
  const pending = runs.some((r) => r.status !== "completed");
  const state = failing.length ? "failing" : pending ? "pending" : runs.length ? "passing" : "none";
  return { commit_sha: sha, state, failing, url: `https://github.com/${repo}/commit/${sha}` };
}

export async function deploymentState(repo: string, token: string, apiBase: string, fetchFn: typeof fetch = fetch): Promise<DeploymentState | { error: string }> {
  const get = (path: string) => fetchFn(`${apiBase}/repos/${repo}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "Rigel/1.0" }, signal: AbortSignal.timeout(10000),
  });
  try {
    const head = await get("/commits/HEAD");
    if (!head.ok) return { error: `github ${head.status}` };
    const sha = String((await head.json() as { sha?: string }).sha ?? "");
    if (!/^[0-9a-f]{40}$/.test(sha)) return { error: "github returned no commit" };
    const checks = await get(`/commits/${sha}/check-runs?per_page=100`);
    if (!checks.ok) return { error: `github ${checks.status}` };
    return summariseRuns(sha, (await checks.json() as { check_runs?: Run[] }).check_runs ?? [], repo);
  } catch (e) {
    return { error: String((e as Error)?.message ?? e).slice(0, 200) };
  }
}

export async function createIssue(repo: string, title: string, body: string, token: string, apiBase: string, fetchFn: typeof fetch = fetch): Promise<{ url: string } | { error: string }> {
  try {
    const res = await fetchFn(`${apiBase}/repos/${repo}/issues`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "Rigel/1.0", "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.slice(0, 200), body: body.slice(0, 8000) }), signal: AbortSignal.timeout(10000),
    });
    const out = await res.json().catch(() => ({})) as { html_url?: string; message?: string };
    if (!res.ok || !out.html_url?.startsWith("https://")) return { error: `github ${res.status}: ${String(out.message ?? "no issue url").slice(0, 200)}` };
    return { url: out.html_url };
  } catch (e) {
    return { error: String((e as Error)?.message ?? e).slice(0, 200) };
  }
}

export type Metric = { key: string; label: string; value: number; unit: string };
export type Issue = { key: string; severity: "warning" | "critical"; title: string; detail: string };
export type StatusReport = { reported_at: string; metrics: Metric[]; issues: Issue[] };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[<>]/g, "").trim().slice(0, max) : "");

/** The contract a subsidiary's status endpoint answers with (docs/rigel/INTEGRATIONS.md). Invalid entries are dropped. */
export function parseStatusReport(raw: unknown, now = new Date()): StatusReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const at = Date.parse(String(r.generated_at ?? ""));
  if (!Number.isFinite(at) || at > now.getTime() + 300_000) return null;
  const metrics = (Array.isArray(r.metrics) ? r.metrics : []).slice(0, 20).flatMap((m: Record<string, unknown>) => {
    const key = text(m?.key, 40), label = text(m?.label, 80);
    return key && label && typeof m.value === "number" && Number.isFinite(m.value) ? [{ key, label, value: m.value, unit: text(m.unit, 16) }] : [];
  });
  const issues = (Array.isArray(r.issues) ? r.issues : []).slice(0, 10).flatMap((i: Record<string, unknown>) => {
    const key = text(i?.key, 60), title = text(i?.title, 150);
    return key && title.length >= 3 ? [{ key, title, detail: text(i.detail, 500), severity: i.severity === "critical" ? "critical" as const : "warning" as const }] : [];
  });
  return { reported_at: new Date(at).toISOString(), metrics, issues };
}

export async function fetchStatus(url: string, token: string, fetchFn: typeof fetch = fetch): Promise<StatusReport | { error: string }> {
  try {
    // No redirects: the token goes only to the host that was configured.
    const res = await fetchFn(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "Rigel/1.0" }, redirect: "error", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { error: `status endpoint ${res.status}` };
    const body = await res.text();
    if (body.length > 20000) return { error: "status response too large" };
    return parseStatusReport(JSON.parse(body)) ?? { error: "status response not in the expected shape" };
  } catch (e) {
    return { error: String((e as Error)?.message ?? e).slice(0, 200) };
  }
}

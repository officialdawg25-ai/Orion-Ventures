// Stands in for the internet in tests: GitHub, the companies' addresses and Orion's database, answering in the shapes the real ones use.
export const NOW = Date.parse("2026-12-31T09:00:00Z"), H = 3_600_000, D = 24 * H;
const iso = (t: number) => new Date(t).toISOString();
export type World = { at: () => number; down: Set<string>; limit: boolean; delay: number; signed: boolean; empty: boolean; asked: string[]; role: "founder" | "stranger"; refreshes: number; tokenDies: boolean };
export const world = (o: Partial<World> = {}): World => ({ at: () => NOW, down: new Set(), limit: false, delay: 0, signed: true, empty: false, asked: [], role: "founder", refreshes: 0, tokenDies: false, ...o });
const RUNS: Record<string, [string, boolean][]> = { Vybe: [["Booking deadlines", false], ["Booking deadlines", false], ["Smoke test", true], ["Booking deadlines", true]], "Learnora-": [["Learnora CI", true], ["Learnora CI", true]], "Orion-Ventures": [["JARVIS", true]], "Noctra-Hours-": [["Build verification", true]], "AI-Pulse-Grow": [["CI", true]] };
const COMMITS: Record<string, number> = { Vybe: 40, "Learnora-": 25, "Orion-Ventures": 12, "Noctra-Hours-": 3, "AI-Pulse-Grow": 6 };
const FILES: Record<string, string[]> = { Vybe: ["wrangler.jsonc", "src/App.tsx", "src/Home.tsx", "supabase/migrations/20260101_a.sql", "supabase/migrations/20261201_bookings.sql", "supabase/functions/orion-status/index.ts", "supabase/functions/checkout/index.ts", "supabase/functions/_shared/x.ts", ".github/workflows/smoke.yml", "android/app/src/main/AndroidManifest.xml", "tests/a.test.ts"] };
export type Answer = { status: number; body: string; headers?: Record<string, string> };
const json = (v: unknown, status = 200): Answer => ({ status, body: JSON.stringify(v), headers: { "content-type": "application/json", "x-ratelimit-remaining": "50" } });
/** Null means: no answer at all. */
export function answer(w: World, url: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}): Answer | null {
  const u = new URL(url), now = w.at(); w.asked.push(`${o.method ?? "GET"} ${url}`); if (w.down.has("*") || w.down.has(u.host)) return null;
  if (u.host === "api.github.com") {
    if (w.limit) return { status: 403, body: "{}", headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor((now + H) / 1000)) } };
    const [, , , repo, ...rest] = u.pathname.split("/"), p = rest.join("/"); if (!RUNS[repo]) return json({ message: "Not Found" }, 404); const gh = `https://github.com/officialdawg25-ai/${repo}`;
    if (p === "commits") { const n = COMMITS[repo], since = Date.parse(u.searchParams.get("since") ?? iso(0)), until = Date.parse(u.searchParams.get("until") ?? iso(now)); const all = Array.from({ length: n * 2 }, (_, i) => now - 2 * H - i * (i < n ? (29 * D) / n : (29 * D) / n)).filter((t) => t >= since && t <= until); return json(all.slice(0, Number(u.searchParams.get("per_page") ?? 30)).map((t, i) => ({ sha: `${i}abcdef1234567`, html_url: `${gh}/commit/${i}`, author: { login: "dev" }, commit: { message: `Change number ${i + 1}\n\nbody`, committer: { date: iso(t) } } }))); }
    if (p === "actions/runs") return json({ total_count: 9, workflow_runs: RUNS[repo].map(([name, ok], i) => ({ id: i + 1, name, status: "completed", conclusion: ok ? "success" : "failure", updated_at: iso(now - (i + 1) * 3 * H), html_url: `${gh}/actions/runs/${i + 1}`, event: name === "Booking deadlines" ? "schedule" : "push" })) });
    if (/^actions\/runs\/\d+\/jobs$/.test(p)) return json({ jobs: [{ name: "sweep", conclusion: "failure", steps: [{ name: "Set up job", conclusion: "success" }, { name: "Run the sweep", conclusion: "failure" }] }] });
    if (/check-runs$/.test(p)) return json({ check_runs: [{ name: "build", app: { slug: "github-actions" }, status: "completed", conclusion: "success", completed_at: iso(now - 5 * H) }, { name: `Workers Builds: ${repo.toLowerCase()}`, app: { slug: "cloudflare-workers-and-pages" }, status: "completed", conclusion: "success", completed_at: iso(now - 5 * H) }] });
    if (p.startsWith("git/trees")) return json({ truncated: false, tree: (FILES[repo] ?? ["src/App.tsx", "wrangler.jsonc", "supabase/migrations/1_a.sql"]).map((path) => ({ path, type: "blob" })) });
    return json({ message: "Not Found" }, 404);
  }
  if (u.pathname === "/auth/v1/health") return json({ message: "No API key found in request" }, 401);
  if (u.host === "blbtppjqbpcuoivvqqhe.supabase.co") {
    const h = Object.fromEntries(Object.entries(o.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])); if (!h.apikey) return json({ message: "No API key" }, 401);
    const session = (n: number) => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(now / 1000) + 3600, user: { id: "u1", email: "founder@example.com" } });
    if (u.pathname === "/auth/v1/token") { const b = JSON.parse(o.body ?? "{}"); if (u.searchParams.get("grant_type") === "password") return b.password === "right-password" ? json(session(1)) : json({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400); w.refreshes++; return w.signed ? json(session(w.refreshes + 1)) : json({ code: 400, error_code: "refresh_token_not_found" }, 400); }
    if (u.pathname === "/auth/v1/logout") return { status: 204, body: "" };
    if (!/^Bearer access-/.test(h.authorization ?? "")) return json({ message: "JWT required" }, 401); if (w.tokenDies && h.authorization === "Bearer access-1") return json({ code: "PGRST303", message: "JWT expired" }, 401);
    if (w.role === "stranger") return json([]);
    const P = "p1", t = u.pathname.replace("/rest/v1/", ""); const ids: Record<string, string> = { orion: "s0", vybe: "s1", learnora: "s2", noctra: "s3", pulse: "s4", cozywash: "s5", dawg: "s6", ocean_breeze: "s7" };
    if (t === "portfolios") return json(w.empty ? [] : [{ id: P, name: "Orion portfolio", base_currency: "ZAR" }]); if (u.searchParams.get("portfolio_id") !== `eq.${P}`) return json([]);
    switch (t) {
      case "group_subsidiaries": return json(Object.entries(ids).map(([code, id]) => ({ id, code, name: code, integration_level: "health_probe", health_status: "up", last_checked_at: iso(now - 5 * 60000), monitoring_enabled: true })));
      case "core_alerts": return json([{ id: "a1", subsidiary_id: "s1", category: "database", severity: "warning", title: "Nine database errors in an hour", what_happened: "The bookings table refused nine writes.", recommended_response: "Check the newest migration.", last_seen_at: iso(now - H), occurrences: 2 }]);
      case "subsidiary_health_checks": return json(Array.from({ length: 48 }, (_, i) => ({ checked_at: iso(now - i * H), outcome: i === 7 ? "down" : "up", http_status: 200, latency_ms: 180 + (i % 9) * 12, error: "" })));
      case "core_subsidiary_reports": return json([{ subsidiary_id: "s1", reported_at: iso(now - 6 * 60000), metrics: [{ key: "users_total", label: "Members", value: 412, unit: "" }, { key: "sales_30d", label: "Ticket sales, 30 days", value: 18250, unit: "ZAR" }] }]);
      case "executive_agents": return json([{ id: "g1", display_name: "CTO", title: "Group CTO", configuration_status: "configured", availability: "available", unavailability_reason: "", agent_kind: "executive" }, { id: "g2", display_name: "CFO", title: "Group CFO", configuration_status: "unconfigured", availability: "available", unavailability_reason: "", agent_kind: "executive" }]);
      case "agent_model_runs": return json([{ agent_id: "g1", status: "succeeded", cost_usd: 0.12, started_at: iso(now - 2 * H) }, { agent_id: "g1", status: "failed", cost_usd: 0.02, started_at: iso(now - 30 * H) }]);
      case "ai_budgets": return json([{ monthly_cap_usd: 20, spent_usd: 3.4, reserved_usd: 0, period_start: "2026-12-01" }]);
      case "action_items": return json([{ task_ref: "TSK-000001", description: "Renew the domain", status: "in_progress", priority: "high", deadline: iso(now - D), updated_at: iso(now - D) }]);
      case "portfolio_memberships": return json([{ role: "owner" }]);
      case "corporate_memory": return json([{ kind: "decision", title: "Every app keeps its own database", body: "Companies are linked through Orion's read-only reports, not by merging their data.", sensitivity: "internal", source_type: "meeting", subsidiary_id: null, updated_at: iso(now - 3 * D) }, { kind: "fact", title: "VYBE tickets are sold in rand", body: "Prices include VAT.", sensitivity: "confidential", source_type: "manual", subsidiary_id: "s1", updated_at: iso(now - 9 * D) }]);
      case "core_emails": return json([{ to_address: "partner@example.com", subject: "Venue agreement", status: "draft", error: "", created_at: iso(now - 4 * H), sent_at: null }, { to_address: "press@example.com", subject: "Launch date", status: "failed", error: "The mailbox refused it", created_at: iso(now - 30 * H), sent_at: null }]);
      case "core_calendar_events": return json([{ title: "Investor call", starts_at: iso(now + 5 * H), ends_at: iso(now + 6 * H), all_day: false, fetched_at: iso(now - H) }]);
      case "meetings": return json([{ title: "January planning", objective: "Agree the first quarter's priorities", status: "scheduled", scheduled_start: iso(now + 3 * D) }]);
      case "approval_requests": return json([{ summary: "Send the partner email", authority_level: 3, created_at: iso(now - H) }]);
    }
    return json({ message: `relation ${t} does not exist` }, 404);
  }
  return { status: 200, body: "<html></html>" };
}
export function worldFetch(w: World): typeof fetch {
  return (async (u: string, i: RequestInit = {}) => { if (w.delay) await new Promise((r, no) => { const t = setTimeout(r, w.delay); i.signal?.addEventListener("abort", () => { clearTimeout(t); no(new DOMException("timed out", "TimeoutError")); }); }); const a = answer(w, String(u), { method: i.method, headers: i.headers as Record<string, string>, body: i.body as string }); if (!a) throw new TypeError("fetch failed"); return new Response(a.status === 204 ? null : a.body, { status: a.status, headers: a.headers }); }) as typeof fetch;
}

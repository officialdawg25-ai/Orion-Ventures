// Error logs, calendar and email: read or sent through each provider's documented HTTP API.
// Everything returned is outside data: validated, bounded and never treated as instructions.

const why = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 200);

export type LogSummary = { errors: number; paths: { path: string; errors: number }[] };

/** 5xx responses from a Supabase project's API gateway and edge functions in the last hour (ClickHouse SQL). */
export const LOG_SQL = `select log_attributes['request.path'] as path, count() as errors from logs
where source in ('edge_logs', 'function_edge_logs') and toInt32OrZero(log_attributes['response.status_code']) between 500 and 599
group by path order by errors desc limit 20`;

export async function logErrors(ref: string, token: string, apiBase: string, now = new Date(), fetchFn: typeof fetch = fetch): Promise<LogSummary | { error: string }> {
  if (!/^[a-z]{20}$/.test(ref)) return { error: "invalid project ref" };
  const query = new URLSearchParams({ sql: LOG_SQL, iso_timestamp_start: new Date(now.getTime() - 3_600_000).toISOString(), iso_timestamp_end: now.toISOString() });
  try {
    const res = await fetchFn(`${apiBase}/v1/projects/${ref}/analytics/endpoints/logs?${query}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "Rigel/1.0" }, redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { error: `logs ${res.status}` };
    const body = await res.json() as { result?: { path?: unknown; errors?: unknown }[]; error?: unknown };
    // "No rows" must mean no errors, so a failed query is never read as a clean one.
    if (body.error || !Array.isArray(body.result)) return { error: "log query failed" };
    const paths = body.result.map((r) => ({ path: String(r.path ?? "").split("?")[0].replace(/[<>]/g, "").slice(0, 120), errors: Number(r.errors) || 0 }));
    return { errors: paths.reduce((n, p) => n + p.errors, 0), paths: paths.slice(0, 5) };
  } catch (e) {
    return { error: why(e) };
  }
}

export async function sendEmail(mail: { from: string; to: string; subject: string; text: string; key: string }, apiKey: string, apiBase: string, fetchFn: typeof fetch = fetch): Promise<{ id: string } | { error: string }> {
  try {
    const res = await fetchFn(`${apiBase}/emails`, {
      method: "POST",
      // The same key is never delivered twice by the provider, so a retry cannot duplicate a message.
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": mail.key },
      body: JSON.stringify({ from: mail.from, to: [mail.to], subject: mail.subject.slice(0, 200), text: mail.text.slice(0, 20000) }),
      signal: AbortSignal.timeout(10000),
    });
    const out = await res.json().catch(() => ({})) as { id?: string; message?: string };
    if (!res.ok || !out.id) return { error: `email provider ${res.status}: ${String(out.message ?? "no message id").slice(0, 200)}` };
    return { id: out.id };
  } catch (e) {
    return { error: why(e) };
  }
}

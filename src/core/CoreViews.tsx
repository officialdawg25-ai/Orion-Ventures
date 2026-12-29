import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { listAgents, listModelRuns, setAgentConfiguration, type ExecutiveAgent } from "../lib/boardroom";
import {
  archiveMemory, deleteMemory, generateBriefing, listBriefings, listHealthChecks, listMemory, MEMORY_KINDS, probeNow, saveMemory,
  setAlertStatus, setMonitoring, suspendAllAgents, updateSettings, type Briefing, type CoreAlert, type HealthCheck, type MemoryItem, type Situation,
} from "../lib/core";
import { listVoices, synthesisAvailable } from "./voice";
import { renderLite, ROLE_TITLES, type CoreCtx } from "./CommandCentre";

const fmt = (iso: string | null | undefined) => {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short" }).format(d);
};
const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "Something went wrong.");

const HEALTH_LABEL: Record<string, string> = { unknown: "Unknown", up: "Responding", degraded: "Degraded", down: "Not responding" };
const VERIFY_LABEL: Record<string, string> = { verified: "Verified", partial: "Partial", inferred: "Inferred", blocked: "Blocked" };
const INTEGRATION_LABEL: Record<string, string> = { none: "Not connected", health_probe: "Health probe", records: "Records integration" };

// ------------------------------------------------------------ situational awareness

export function SituationView({ ctx }: { ctx: CoreCtx }) {
  const sit = ctx.situation as Situation;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [checks, setChecks] = useState<HealthCheck[]>([]);
  const monitored = sit.subsidiaries.filter((s) => s.monitoring_enabled).length;

  useEffect(() => { if (open) void listHealthChecks(open).then(setChecks).catch(() => setChecks([])); }, [open]);

  return (
    <div className="cc-grid-page">
      <section className="cc-panel">
        <div className="cc-panel-head">
          <div>
            <h3>Subsidiaries</h3>
            <p className="cc-muted cc-small">{sit.subsidiaries.length} registered · {monitored} monitored · last update {fmt(sit.generated_at)}. Unmonitored means unknown, not healthy.</p>
          </div>
          {ctx.isAdmin && (
            <button className="cc-ghost" disabled={busy || monitored === 0} onClick={async () => {
              setBusy(true);
              const r = await probeNow(ctx.portfolioId);
              setBusy(false);
              ctx.notify(r.ok ? `Checked ${String(r.data.checked ?? 0)} subsidiaries.` : `Check failed: ${r.error}`, r.ok ? "ok" : "error");
              await ctx.reload();
            }}>{busy ? "Checking…" : "Check now"}</button>
          )}
        </div>
        <div className="cc-subs">
          {sit.subsidiaries.map((s) => (
            <article key={s.id} className={`cc-sub ${s.health_status}`}>
              <header>
                <span className={`cc-health ${s.health_status}`} aria-hidden="true" />
                <h4>{s.name}{s.is_holding ? <span className="cc-tag">Holding</span> : null}</h4>
              </header>
              <p className="cc-small cc-muted">{s.description}</p>
              <dl>
                <div><dt>Health</dt><dd>{s.monitoring_enabled ? HEALTH_LABEL[s.health_status] : "Not monitored"}</dd></div>
                <div><dt>Last check</dt><dd>{s.last_check ? `${fmt(s.last_check.checked_at)}${s.last_check.http_status ? ` · HTTP ${s.last_check.http_status}` : ""}${s.last_check.latency_ms != null ? ` · ${s.last_check.latency_ms} ms` : ""}` : "never"}</dd></div>
                <div><dt>Integration</dt><dd>{INTEGRATION_LABEL[s.integration_level]}</dd></div>
                <div><dt>Infrastructure</dt><dd><span className={`cc-verify ${s.infrastructure_verification}`}>{VERIFY_LABEL[s.infrastructure_verification]}</span></dd></div>
              </dl>
              <div className="cc-sub-actions">
                {ctx.isAdmin && s.public_url && (
                  <label className="cc-switch">
                    <input type="checkbox" checked={s.monitoring_enabled} onChange={async (e) => {
                      try { await setMonitoring(s.id, e.target.checked); await ctx.reload(); }
                      catch (err) { ctx.notify(errText(err), "error"); }
                    }} /> Monitor
                  </label>
                )}
                {!s.public_url && <span className="cc-muted cc-small">No public application found</span>}
                <button className="cc-link" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>Details</button>
              </div>
              {open === s.id && (
                <div className="cc-sub-detail">
                  <p className="cc-small">{s.public_url ?? "No URL"} · {s.repository ?? "no repository"} · Worker {s.worker_name ?? "—"}{s.has_database_ref ? " · own database (not connected to Orion)" : ""}</p>
                  <ul className="cc-checks">
                    {checks.slice(0, 8).map((c) => <li key={c.id}><span className={`cc-health ${c.outcome}`} /> {fmt(c.checked_at)} · {c.outcome}{c.http_status ? ` · HTTP ${c.http_status}` : ""}{c.latency_ms != null ? ` · ${c.latency_ms} ms` : ""}{c.error ? ` · ${c.error}` : ""}</li>)}
                    {!checks.length && <li className="cc-muted">No checks recorded.</li>}
                  </ul>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="cc-panel">
        <h3>Alerts</h3>
        {sit.alerts.length ? sit.alerts.map((a) => <AlertCard key={a.id} a={a} ctx={ctx} subName={sit.subsidiaries.find((s) => s.id === a.subsidiary_id)?.name ?? "Group"} />)
          : <p className="cc-muted">No open alerts.{monitored < sit.subsidiaries.length ? " Subsidiaries that are not monitored cannot raise any." : ""}</p>}
      </section>

      <section className="cc-panel cc-stats">
        <div><span className="cc-stat">{sit.approvals_pending.length}</span><span>approvals pending</span></div>
        <div><span className="cc-stat">{sit.open_tasks.total}</span><span>open tasks · {sit.open_tasks.blocked} blocked · {sit.open_tasks.overdue} overdue</span></div>
        <div><span className="cc-stat">{sit.agents.executives_configured}/{sit.agents.executives}</span><span>executives configured</span></div>
        <div><span className="cc-stat">{sit.meetings_next_7_days.length}</span><span>meetings in the next 7 days</span></div>
        <div><span className="cc-stat">—</span><span>Business performance: no financial or product data connected</span></div>
      </section>
    </div>
  );
}

function AlertCard({ a, ctx, subName }: { a: CoreAlert; ctx: CoreCtx; subName: string }) {
  const change = async (status: "acknowledged" | "resolved" | "dismissed") => {
    const note = status === "acknowledged" ? "" : window.prompt(status === "resolved" ? "What resolved it?" : "Why dismiss it?") ?? null;
    if (note === null) return;
    try { await setAlertStatus(a.id, status, note); await ctx.reload(); } catch (e) { ctx.notify(errText(e), "error"); }
  };
  return (
    <article className={`cc-alert ${a.severity}`}>
      <header><span className={`cc-sev ${a.severity}`}>{a.severity}</span><h4>{a.title}</h4><span className="cc-muted cc-small">{subName} · {a.category}</span></header>
      <dl>
        <div><dt>What happened</dt><dd>{a.what_happened}</dd></div>
        {a.why_it_matters && <div><dt>Why it matters</dt><dd>{a.why_it_matters}</dd></div>}
        {a.recommended_response && <div><dt>Recommended</dt><dd>{a.recommended_response}</dd></div>}
        <div><dt>Human needed</dt><dd>{a.requires_human ? "Yes" : "No"}</dd></div>
        <div><dt>Seen</dt><dd>{a.occurrences}× · first {fmt(a.first_seen_at)} · last {fmt(a.last_seen_at)}</dd></div>
      </dl>
      {a.evidence.length > 0 && (
        <details><summary>Evidence ({a.evidence.length})</summary><pre className="cc-pre">{JSON.stringify(a.evidence, null, 2)}</pre></details>
      )}
      {ctx.isAdmin && (
        <div className="cc-row">
          {a.status === "open" && <button className="cc-ghost" onClick={() => void change("acknowledged")}>Acknowledge</button>}
          <button className="cc-ghost" onClick={() => void change("resolved")}>Resolve</button>
          <button className="cc-link" onClick={() => void change("dismissed")}>Dismiss</button>
        </div>
      )}
    </article>
  );
}

// ------------------------------------------------------------ agent command

export function AgentCommand({ ctx }: { ctx: CoreCtx }) {
  const [agents, setAgents] = useState<ExecutiveAgent[]>([]);
  const [runs, setRuns] = useState<{ agent_id: string | null; status: string; started_at: string; context_type: string }[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [a, r] = await Promise.all([listAgents(ctx.portfolioId), listModelRuns(ctx.portfolioId).catch(() => [])]);
      setAgents(a.filter((x) => (x.agent_kind ?? "executive") === "executive"));
      setRuns(r as typeof runs);
    } catch (e) { setError(errText(e)); }
  }, [ctx.portfolioId]);
  useEffect(() => { void load(); }, [load]);

  const group = agents.filter((a) => a.role_key.startsWith("orion."));
  const others = agents.filter((a) => !a.role_key.startsWith("orion."));
  const toggle = async (a: ExecutiveAgent) => {
    try {
      await setAgentConfiguration(a.id, a.availability === "available"
        ? { availability: "unavailable", unavailability_reason: "Suspended from the command centre" }
        : { availability: "available", unavailability_reason: "" });
      await load();
    } catch (e) { ctx.notify(errText(e), "error"); }
  };

  const row = (a: ExecutiveAgent) => {
    const recent = runs.filter((r) => r.agent_id === a.id);
    return (
      <tr key={a.id}>
        <th scope="row">{ROLE_TITLES[a.role_key] ?? a.title}<span className="cc-muted cc-small"> {a.display_name !== a.title ? a.display_name : ""}</span></th>
        <td><span className={`cc-verify ${a.configuration_status === "configured" ? "verified" : "inferred"}`}>{a.configuration_status}</span></td>
        <td>{a.availability === "available" ? "Available" : `Suspended${a.unavailability_reason ? ` · ${a.unavailability_reason}` : ""}`}</td>
        <td>Up to L{a.max_authority_level}</td>
        <td>{recent.length ? `${recent.length} runs · last ${fmt(recent[0].started_at)} (${recent[0].status})` : "No runs"}</td>
        <td>{ctx.isAdmin && <button className="cc-link" onClick={() => void toggle(a)}>{a.availability === "available" ? "Suspend" : "Resume"}</button>}</td>
      </tr>
    );
  };

  return (
    <div className="cc-grid-page">
      <section className="cc-panel">
        <div className="cc-panel-head">
          <div><h3>Group executives</h3><p className="cc-muted cc-small">The core routes each question to these executives. An unconfigured executive never answers; the core falls back to records.</p></div>
          {ctx.isAdmin && <button className="cc-ghost cc-danger" onClick={async () => {
            if (!window.confirm("Suspend every agent in the group?")) return;
            const r = await suspendAllAgents(ctx.portfolioId);
            ctx.notify(r.ok ? `${String(r.data.suspended ?? 0)} agents suspended.` : r.error, r.ok ? "ok" : "error");
            await load();
          }}>Suspend all agents</button>}
        </div>
        {error && <p className="cc-warn">{error}</p>}
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead><tr><th>Agent</th><th>Configuration</th><th>Availability</th><th>Authority</th><th>Execution history</th><th /></tr></thead>
            <tbody>{group.map(row)}</tbody>
          </table>
        </div>
        {!group.length && <p className="cc-muted">Install the boardroom first: the executives come from its roster.</p>}
      </section>
      {others.length > 0 && (
        <section className="cc-panel">
          <h3>Subsidiary executives</h3>
          <div className="cc-table-wrap"><table className="cc-table"><thead><tr><th>Agent</th><th>Configuration</th><th>Availability</th><th>Authority</th><th>Execution history</th><th /></tr></thead><tbody>{others.map(row)}</tbody></table></div>
        </section>
      )}
      <section className="cc-panel">
        <h3>Permissions</h3>
        <ul className="cc-small cc-list">
          <li>L1 advisory and L2 supervised work can be created by you or an admin; L3 and L4 always wait for an explicit approval.</li>
          <li>No agent can move money, sign, deploy, delete production data or change permissions. Those stay with people.</li>
          <li>Tool grants and full execution evidence live in the Executive Boardroom's Operations centre.</li>
        </ul>
      </section>
    </div>
  );
}

// ------------------------------------------------------------ reports

export function ReportsView({ ctx }: { ctx: CoreCtx }) {
  const [items, setItems] = useState<Briefing[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const load = useCallback(async () => { setItems(await listBriefings(ctx.portfolioId).catch(() => [])); }, [ctx.portfolioId]);
  useEffect(() => { void load(); }, [load]);
  const current = items.find((b) => b.id === selected) ?? items[0];
  const canWrite = ctx.role === "owner" || ctx.role === "admin" || ctx.role === "editor";
  return (
    <div className="cc-reports">
      <aside className="cc-panel">
        <h3>Executive reports</h3>
        {canWrite && (
          <div className="cc-row">
            {(["daily", "weekly", "monthly"] as const).map((k) => (
              <button key={k} className="cc-ghost" onClick={async () => {
                try { const b = await generateBriefing(ctx.portfolioId, k); await load(); setSelected(b.id); }
                catch (e) { ctx.notify(errText(e), "error"); }
              }}>Write {k}</button>
            ))}
          </div>
        )}
        <p className="cc-muted cc-small">Every figure comes from Orion's records. The daily briefing is also written automatically at {ctx.settings?.briefing_hour_local ?? 7}:00 once the scheduled job is enabled.</p>
        <ul className="cc-list">
          {items.map((b) => <li key={b.id}><button className={current?.id === b.id ? "active" : ""} onClick={() => setSelected(b.id)}>{b.kind} · {b.period_start}</button></li>)}
          {!items.length && <li className="cc-muted">No reports yet.</li>}
        </ul>
      </aside>
      <section className="cc-panel">
        {current ? (
          <>
            <div className="cc-panel-head">
              <p className="cc-small cc-muted">{current.generated_by === "schedule" ? "Written on schedule" : "Written on request"} · {fmt(current.updated_at)}</p>
              {synthesisAvailable() && <button className="cc-ghost" onClick={() => { const u = new SpeechSynthesisUtterance(current.spoken); u.rate = Number(ctx.settings?.voice_rate ?? 1); speechSynthesis.cancel(); speechSynthesis.speak(u); }}>Read aloud</button>}
            </div>
            <blockquote className="cc-spoken">{current.spoken}</blockquote>
            <div className="cc-report" dangerouslySetInnerHTML={{ __html: renderLite(current.markdown.replace(/^#+\s*(.+)$/gm, "**$1**")) }} />
          </>
        ) : <p className="cc-muted">Write a report to see it here.</p>}
      </section>
    </div>
  );
}

// ------------------------------------------------------------ corporate memory

const empty = { id: undefined as string | undefined, kind: "fact", title: "", body: "", sensitivity: "internal", subsidiary_id: "", retain_until: "" };

export function MemoryView({ ctx }: { ctx: CoreCtx }) {
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [form, setForm] = useState(empty);
  const [filter, setFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const canWrite = ctx.role === "owner" || ctx.role === "admin" || ctx.role === "editor";
  const load = useCallback(async () => { setItems(await listMemory(ctx.portfolioId).catch(() => [])); }, [ctx.portfolioId]);
  useEffect(() => { void load(); }, [load]);
  const subs = ctx.situation?.subsidiaries ?? [];
  const visible = useMemo(() => items.filter((m) => (showArchived || m.status === "active")
    && (!filter || `${m.title} ${m.body} ${m.kind}`.toLowerCase().includes(filter.toLowerCase()))), [items, filter, showArchived]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await saveMemory({ id: form.id, portfolio_id: ctx.portfolioId, kind: form.kind, title: form.title.trim(), body: form.body.trim(),
        sensitivity: form.sensitivity, subsidiary_id: form.subsidiary_id || null, retain_until: form.retain_until || null });
      setForm(empty); await load(); ctx.notify("Saved to corporate memory.");
    } catch (err) {
      const msg = errText(err);
      ctx.notify(/memory_no_secrets/.test(msg) ? "Not saved: it looks like a credential. Corporate memory is not a place for secrets." : msg, "error");
    }
  };

  return (
    <div className="cc-memory">
      <section className="cc-panel">
        <div className="cc-panel-head">
          <h3>Corporate memory</h3>
          <input className="cc-field" placeholder="Search memory" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search memory" />
        </div>
        <label className="cc-small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
        <ul className="cc-mem-list">
          {visible.map((m) => (
            <li key={m.id} className={m.status}>
              <header>
                <span className="cc-tag">{m.kind}</span><span className={`cc-tag sens-${m.sensitivity}`}>{m.sensitivity}</span>
                <strong>{m.title}</strong>
              </header>
              <p>{m.body}</p>
              <p className="cc-muted cc-small">
                {m.source_type === "founder" ? "Written by a person" : `Recorded by the ${m.source_type}`}{m.source_ref ? ` · ${m.source_ref}` : ""} · v{m.version} · {fmt(m.updated_at)}
                {m.retain_until ? ` · kept until ${m.retain_until}` : ""}{m.subsidiary_id ? ` · ${subs.find((s) => s.id === m.subsidiary_id)?.name ?? ""}` : ""}
              </p>
              {canWrite && m.status === "active" && (
                <div className="cc-row">
                  <button className="cc-link" onClick={() => setForm({ id: m.id, kind: m.kind, title: m.title, body: m.body, sensitivity: m.sensitivity, subsidiary_id: m.subsidiary_id ?? "", retain_until: m.retain_until ?? "" })}>Edit</button>
                  <button className="cc-link" onClick={async () => { try { await archiveMemory(m.id); await load(); } catch (e) { ctx.notify(errText(e), "error"); } }}>Archive</button>
                  {ctx.isAdmin && <button className="cc-link cc-danger" onClick={async () => { if (!window.confirm("Delete this memory permanently?")) return; try { await deleteMemory(m.id); await load(); } catch (e) { ctx.notify(errText(e), "error"); } }}>Delete</button>}
                </div>
              )}
            </li>
          ))}
          {!visible.length && <li className="cc-muted">Nothing recorded yet. Say “Remember that …” to the core, or add it here.</li>}
        </ul>
      </section>
      {canWrite && (
        <form className="cc-panel cc-form" onSubmit={submit}>
          <h3>{form.id ? "Edit memory" : "Add memory"}</h3>
          <label>Kind<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{MEMORY_KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Title<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required minLength={3} maxLength={200} /></label>
          <label>Body<textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required minLength={3} maxLength={8000} rows={6} /></label>
          <label>Subsidiary<select value={form.subsidiary_id} onChange={(e) => setForm({ ...form, subsidiary_id: e.target.value })}>
            <option value="">Whole group</option>{subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Who can read it<select value={form.sensitivity} onChange={(e) => setForm({ ...form, sensitivity: e.target.value })}>
            <option value="internal">Internal · every member</option><option value="confidential">Confidential · editors and above</option>
            {ctx.isAdmin && <option value="restricted">Restricted · owners and admins</option>}</select></label>
          <label>Keep until (optional)<input type="date" value={form.retain_until} onChange={(e) => setForm({ ...form, retain_until: e.target.value })} /></label>
          <div className="cc-row"><button className="cc-primary" type="submit">Save</button>{form.id && <button type="button" className="cc-link" onClick={() => setForm(empty)}>Cancel</button>}</div>
          <p className="cc-muted cc-small">Never store passwords, keys or personal ID numbers here. Credential-looking text is refused.</p>
        </form>
      )}
    </div>
  );
}

// ------------------------------------------------------------ settings

export function CoreSettingsView({ ctx }: { ctx: CoreCtx }) {
  const s = ctx.settings;
  const [form, setForm] = useState(() => ({
    assistant_name: s?.assistant_name ?? "ORION J.A.R.V.I.S.", autonomy_level: s?.autonomy_level ?? 1, language: s?.language ?? "en-ZA",
    voice_name: s?.voice_name ?? "", voice_rate: Number(s?.voice_rate ?? 1), wake_word: s?.wake_word ?? "jarvis", briefing_hour_local: s?.briefing_hour_local ?? 7,
  }));
  const [voices, setVoices] = useState(listVoices());
  useEffect(() => {
    if (!synthesisAvailable()) return;
    const update = () => setVoices(listVoices());
    speechSynthesis.addEventListener?.("voiceschanged", update);
    return () => speechSynthesis.removeEventListener?.("voiceschanged", update);
  }, []);
  if (!ctx.isAdmin) return <section className="cc-panel"><p className="cc-muted">Only owners and admins change the core's settings.</p></section>;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try { await updateSettings(ctx.portfolioId, { ...form, autonomy_level: form.autonomy_level as 1 | 2 | 3 }); await ctx.reload(); ctx.notify("Settings saved."); }
    catch (err) { ctx.notify(errText(err), "error"); }
  };
  return (
    <form className="cc-panel cc-form cc-settings" onSubmit={save}>
      <h3>Settings</h3>
      <label>Assistant name<input value={form.assistant_name} onChange={(e) => setForm({ ...form, assistant_name: e.target.value })} maxLength={60} required /></label>
      <fieldset>
        <legend>Autonomy</legend>
        {[
          [1, "Level 1 · Advisory", "Researches, analyses, recommends and prepares work. Nothing runs."],
          [2, "Level 2 · Supervised execution", "Proposed tasks run only after you create or approve them."],
          [3, "Level 3 · Bounded autonomy", "Adds only scheduled health checks, record scans and briefings. Money, contracts, deployments, deletions and permissions always need you. Owner only."],
        ].map(([v, label, help]) => (
          <label key={v as number} className="cc-radio">
            <input type="radio" name="autonomy" checked={form.autonomy_level === v} disabled={v === 3 && !ctx.isOwner}
              onChange={() => setForm({ ...form, autonomy_level: v as number as 1 | 2 | 3 })} />
            <span><strong>{label}</strong><br /><span className="cc-muted cc-small">{help}</span></span>
          </label>
        ))}
      </fieldset>
      <label>Language<select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
        {["en-ZA", "en-GB", "en-US", "af-ZA", "zu-ZA", "xh-ZA", "fr-FR", "pt-PT"].map((l) => <option key={l}>{l}</option>)}</select></label>
      <label>Voice<select value={form.voice_name} onChange={(e) => setForm({ ...form, voice_name: e.target.value })}>
        <option value="">Browser default for the language</option>{voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}</select></label>
      <label>Speaking speed: {form.voice_rate.toFixed(2)}×<input type="range" min={0.5} max={2} step={0.05} value={form.voice_rate} onChange={(e) => setForm({ ...form, voice_rate: Number(e.target.value) })} /></label>
      <label>Wake word<input value={form.wake_word} onChange={(e) => setForm({ ...form, wake_word: e.target.value.toLowerCase() })} pattern="[a-z][a-z .]{1,30}" /></label>
      <label>Daily briefing hour<input type="number" min={0} max={23} value={form.briefing_hour_local} onChange={(e) => setForm({ ...form, briefing_hour_local: Number(e.target.value) })} /></label>
      <button className="cc-primary" type="submit">Save settings</button>
    </form>
  );
}

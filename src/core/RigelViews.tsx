import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  callMe, createIssue, enablePush, getCapabilities, getContact, listCalls, listDeployments, listExecutableActions, listExecutions,
  listReports, pushSupported, refreshIntegrations, removeContact, saveContact,
  type ActionRow, type Capabilities, type Contact, type CoreCall, type Deployment, type Execution, type Report,
} from "../lib/rigel";
import type { CoreCtx } from "./CommandCentre";

const when = (iso: string) => new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const problem = (e: unknown) => (typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "Something went wrong.");
const blank: Omit<Contact, "locked_until"> = { phone: "", calls_enabled: true, call_for_approvals: true, call_min_severity: "critical", quiet_start: 22, quiet_end: 6, max_calls_per_day: 6 };

export function PhoneAndAlerts({ ctx }: { ctx: CoreCtx }) {
  const [form, setForm] = useState(blank);
  const [saved, setSaved] = useState(false);
  const [pin, setPin] = useState("");
  const [calls, setCalls] = useState<CoreCall[]>([]);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [c, l, k] = await Promise.all([getContact(ctx.portfolioId).catch(() => null), listCalls(ctx.portfolioId).catch(() => []), getCapabilities(ctx.portfolioId)]);
    if (c) { setForm({ ...c }); setSaved(true); } else setSaved(false);
    setCalls(l); setCaps(k);
  }, [ctx.portfolioId]);
  useEffect(() => { void load(); }, [load]);

  if (!ctx.isAdmin) return null;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try { await saveContact(ctx.portfolioId, form, pin); setPin(""); await load(); ctx.notify("Phone saved."); }
    catch (err) { ctx.notify(problem(err), "error"); }
  };
  const ring = async () => {
    setBusy(true);
    const r = await callMe(ctx.portfolioId);
    setBusy(false);
    ctx.notify(r.ok ? "Calling your phone now." : `No call was placed: ${r.error}`, r.ok ? "ok" : "error");
    await load();
  };
  const hours = Array.from({ length: 24 }, (_, i) => i);

  return (
    <form className="cc-panel cc-form cc-settings" onSubmit={save}>
      <h3>Phone calls and notifications</h3>
      {caps && !caps.phone && <p className="cc-warn cc-small">Calls are not connected yet. Missing on the server: {caps.phone_missing.join(", ")}.</p>}
      <label>Your mobile number<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[\s-]/g, "") })} placeholder="+27821234567" pattern="\+[1-9][0-9]{7,14}" required inputMode="tel" autoComplete="tel" /></label>
      <label>{saved ? "New PIN (leave empty to keep the current one)" : "PIN you will enter on the call (6 to 10 digits)"}
        <input type="password" inputMode="numeric" pattern="[0-9]{6,10}" value={pin} onChange={(e) => setPin(e.target.value)} required={!saved} autoComplete="new-password" /></label>
      <label className="cc-small"><input type="checkbox" checked={form.calls_enabled} onChange={(e) => setForm({ ...form, calls_enabled: e.target.checked })} /> Rigel may call me</label>
      <label className="cc-small"><input type="checkbox" checked={form.call_for_approvals} onChange={(e) => setForm({ ...form, call_for_approvals: e.target.checked })} /> Call when a level 3 approval is waiting</label>
      <label>Call about alerts<select value={form.call_min_severity} onChange={(e) => setForm({ ...form, call_min_severity: e.target.value as Contact["call_min_severity"] })}>
        <option value="critical">Critical only</option><option value="warning">Warnings and critical</option><option value="never">Never</option></select></label>
      <label>Quiet from<select value={form.quiet_start} onChange={(e) => setForm({ ...form, quiet_start: Number(e.target.value) })}>{hours.map((h) => <option key={h} value={h}>{h}:00</option>)}</select></label>
      <label>Quiet until<select value={form.quiet_end} onChange={(e) => setForm({ ...form, quiet_end: Number(e.target.value) })}>{hours.map((h) => <option key={h} value={h}>{h}:00</option>)}</select></label>
      <p className="cc-muted cc-small">Critical alerts ring even during quiet hours. Level 4 approvals (money, contracts, ownership) are only decided here in the app.</p>
      <div className="cc-row">
        <button className="cc-primary" type="submit">Save phone</button>
        {saved && <button type="button" className="cc-ghost" onClick={() => void ring()} disabled={busy}>{busy ? "Calling…" : "Call me now"}</button>}
        {saved && <button type="button" className="cc-link cc-danger" onClick={async () => { try { await removeContact(ctx.portfolioId); setForm(blank); await load(); ctx.notify("Phone removed."); } catch (e) { ctx.notify(problem(e), "error"); } }}>Remove</button>}
      </div>
      {pushSupported() && caps?.push_public_key && (
        <button type="button" className="cc-ghost" onClick={async () => { try { await enablePush(caps.push_public_key!); ctx.notify("This device will get notifications."); } catch (e) { ctx.notify(problem(e), "error"); } }}>Notify me on this device</button>
      )}
      {calls.length > 0 && (
        <ul className="cc-list cc-small" aria-label="Recent calls">
          {calls.map((c) => <li key={c.id}>{when(c.created_at)} · {c.direction === "inbound" ? "you called" : c.reason} · {c.status.replace("_", " ")}{c.outcome ? ` · ${c.outcome}` : ""}{c.error ? ` · ${c.error}` : ""}</li>)}
        </ul>
      )}
    </form>
  );
}

export function Integrations({ ctx }: { ctx: CoreCtx }) {
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [d, r] = await Promise.all([listDeployments(ctx.portfolioId).catch(() => []), listReports(ctx.portfolioId).catch(() => [])]);
    setDeployments(d); setReports(r);
  }, [ctx.portfolioId]);
  useEffect(() => { void load(); }, [load]);
  const subs = ctx.situation?.subsidiaries ?? [];

  return (
    <section className="cc-panel">
      <div className="cc-panel-head">
        <div><h3>Builds and company reports</h3><p className="cc-muted cc-small">Build results come from GitHub. Figures are what each company's own status address reports. Nothing here is estimated.</p></div>
        {ctx.isAdmin && <button className="cc-ghost" disabled={busy} onClick={async () => {
          setBusy(true);
          const r = await refreshIntegrations(ctx.portfolioId);
          setBusy(false);
          ctx.notify(r.ok ? "Integrations checked." : r.error, r.ok ? "ok" : "error");
          await load(); await ctx.reload();
        }}>{busy ? "Checking…" : "Check now"}</button>}
      </div>
      <div className="cc-table-wrap"><table className="cc-table">
        <thead><tr><th>Company</th><th>Latest build</th><th>Reported figures</th></tr></thead>
        <tbody>{subs.map((s) => {
          const d = deployments.find((x) => x.subsidiary_id === s.id), r = reports.find((x) => x.subsidiary_id === s.id);
          return (
            <tr key={s.id}>
              <th scope="row">{s.name}</th>
              <td>{d ? <a href={d.url} target="_blank" rel="noreferrer">{d.state}</a> : "Not checked"}{d?.failing.length ? ` · ${d.failing.join(", ")}` : ""}</td>
              <td>{r ? `${r.metrics.map((m) => `${m.label}: ${m.value} ${m.unit}`.trim()).join(" · ") || "No figures"} (${when(r.reported_at)})` : "Not connected"}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </section>
  );
}

export function ExecutableActions({ ctx }: { ctx: CoreCtx }) {
  const [actions, setActions] = useState<ActionRow[]>([]);
  const [runs, setRuns] = useState<Execution[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [a, r] = await Promise.all([listExecutableActions(ctx.portfolioId).catch(() => []), listExecutions(ctx.portfolioId).catch(() => [])]);
    setActions(a); setRuns(r);
  }, [ctx.portfolioId]);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="cc-panel">
      <h3>Ready to execute</h3>
      <p className="cc-muted cc-small">Approved work Rigel can hand to engineering as a GitHub issue in that company's repository. It runs only when you press the button.</p>
      <ul className="cc-list">
        {actions.map((a) => {
          const run = runs.find((r) => r.action_item_id === a.id && r.status !== "failed") ?? runs.find((r) => r.action_item_id === a.id);
          return (
            <li key={a.id}>
              <span className="cc-tag">{a.task_ref} · L{a.authority_level}</span> {a.description}{" "}
              {run?.status === "completed" ? <a href={run.result_url} target="_blank" rel="noreferrer">Issue created</a>
                : ctx.isAdmin && <button className="cc-link" disabled={busy === a.id} onClick={async () => {
                  setBusy(a.id);
                  const r = await createIssue(ctx.portfolioId, a.id);
                  setBusy(null);
                  ctx.notify(r.ok ? "GitHub issue created." : `No issue was created: ${r.error}`, r.ok ? "ok" : "error");
                  await load();
                }}>Create GitHub issue</button>}
              {run?.status === "failed" ? <span className="cc-warn cc-small"> Last attempt failed: {run.error}</span> : null}
            </li>
          );
        })}
        {!actions.length && <li className="cc-muted">Nothing is approved and waiting.</li>}
      </ul>
    </section>
  );
}

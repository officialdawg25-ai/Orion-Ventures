import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  RULE_FOLDERS, RULE_FOLDER_HINTS, attestIntegration, createContent, createLead, deleteKnowledge, feedLoop, generateBrief, listBriefs,
  listLeads, listLoopRuns, listOutcomes, listPerformance, listWeeklyRevenue, recordEngagement, recordOutcome, resolveInterrupt,
  saveKnowledge, updateContent, updateLead,
  type ContentItem, type ContentStatus, type KnowledgeDoc, type Lead, type LoopRun, type MorningBrief, type Outcome, type Performance,
  type RuleFolder, type WeeklyRevenue,
} from "../lib/growth";
import { agentOf, Empty, errorText, fmtDateTime, humanize, Pill, statusTone } from "./shared";
import type { TeamCtx } from "./OperatingTeams";

const KINDS = ["post", "short_video", "long_video", "carousel", "graphic", "email", "newsletter", "article", "landing_page", "case_study", "lead_magnet", "idea", "research_note"];
const CHANNELS = ["", "tiktok", "instagram", "youtube", "linkedin", "beehiiv", "kit", "gmail", "webflow", "cloudflare_pages"];

const useAsync = <T,>(load: () => Promise<T>, deps: unknown[], initial: T) => {
  const [value, setValue] = useState<T>(initial);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try { setValue(await load()); setError(""); } catch (e) { setError(errorText(e)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  return { value, error, reload };
};

const act = async (tctx: TeamCtx, work: () => Promise<unknown>, ok: string, after?: () => Promise<void>) => {
  try { await work(); tctx.notify(ok); await tctx.refresh(); if (after) await after(); }
  catch (e) { tctx.notify(errorText(e), "error"); }
};

// ---------------------------------------------------------------- rules once

export function RulesOnce({ tctx }: { tctx: TeamCtx }) {
  const [editing, setEditing] = useState<{ doc?: KnowledgeDoc; folder: RuleFolder } | null>(null);
  const byFolder = (f: RuleFolder) => tctx.team.knowledge.filter((k) => k.folder === f);
  return (
    <div>
      <header className="br-section-head"><div><p className="br-kicker">YOU · RULES ONCE</p><h2>Rule files every agent reads</h2></div></header>
      <p className="br-footnote">Write these once. Every agent in {tctx.team.company.name}'s team reads them before it drafts anything, and no agent writes public-facing
        work until /voice, /offer and /rules exist. Never put passwords or keys here; the database refuses them.</p>
      <div className="ot-folders">
        {RULE_FOLDERS.map((f) => (
          <section key={f} className="ot-folder">
            <header><code>/{f}</code>{tctx.canEdit && <button className="br-link" onClick={() => setEditing({ folder: f })}>Add file</button>}</header>
            <p className="br-muted br-small">{RULE_FOLDER_HINTS[f]}</p>
            {byFolder(f).length === 0 ? <p className="br-small ot-missing">Not written yet.</p> : byFolder(f).map((d) => (
              <button key={d.id} className="ot-file" onClick={() => setEditing({ doc: d, folder: f })}>
                <span>{d.title}</span><small>v{d.version} · {fmtDateTime(d.updated_at)}</small>
              </button>
            ))}
          </section>
        ))}
      </div>
      {editing && <RuleEditor tctx={tctx} folder={editing.folder} doc={editing.doc} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RuleEditor({ tctx, folder, doc, onClose }: { tctx: TeamCtx; folder: RuleFolder; doc?: KnowledgeDoc; onClose: () => void }) {
  const [title, setTitle] = useState(doc?.title ?? folder.charAt(0).toUpperCase() + folder.slice(1));
  const [body, setBody] = useState(doc?.body ?? "");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    await act(tctx, () => saveKnowledge({ id: doc?.id, portfolioId: tctx.portfolioId, companyId: tctx.team.company.id, folder, title, body, userId: tctx.userId }),
      `/${folder}/${title} saved.`);
    onClose();
  };
  return (
    <form className="ot-editor" onSubmit={save}>
      <header><code>/{folder}/</code><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required aria-label="File title" disabled={!tctx.canEdit} /></header>
      <textarea rows={14} value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} aria-label="Rule file" readOnly={!tctx.canEdit}
        placeholder={RULE_FOLDER_HINTS[folder]} />
      <div className="br-inline-actions">
        {tctx.canEdit && <button className="primary-button">Save</button>}
        <button type="button" className="br-link" onClick={onClose}>Close</button>
        {doc && tctx.canAdminister && <button type="button" className="br-link" onClick={async () => {
          if (!window.confirm(`Delete /${folder}/${doc.title}?`)) return;
          await act(tctx, () => deleteKnowledge(doc.id), "Rule file deleted."); onClose();
        }}>Delete</button>}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- approval desk

const LANES: { key: string; label: string; statuses: ContentStatus[] }[] = [
  { key: "waiting", label: "Waiting on you", statuses: ["pending_approval"] },
  { key: "drafts", label: "Drafts", statuses: ["drafted"] },
  { key: "ideas", label: "Next week's plan & ideas", statuses: ["idea"] },
  { key: "approved", label: "Approved & scheduled", statuses: ["approved", "scheduled"] },
  { key: "posted", label: "Posted", statuses: ["posted"] },
  { key: "closed", label: "Rejected & archived", statuses: ["rejected", "archived"] },
];

export function ApprovalDesk({ tctx }: { tctx: TeamCtx }) {
  const [lane, setLane] = useState("waiting");
  const [creating, setCreating] = useState(false);
  const current = LANES.find((l) => l.key === lane)!;
  const items = tctx.team.content.filter((c) => current.statuses.includes(c.status));
  return (
    <div>
      <header className="br-section-head">
        <div><p className="br-kicker">APPROVAL DESK</p><h2>Nothing goes out without you</h2></div>
        {tctx.canEdit && <button className="secondary-button" onClick={() => setCreating(!creating)}>{creating ? "Close" : "New draft"}</button>}
      </header>
      {creating && <NewDraft tctx={tctx} onDone={() => setCreating(false)} />}
      <div className="br-subtabs">
        {LANES.map((l) => {
          const n = tctx.team.content.filter((c) => l.statuses.includes(c.status)).length;
          return <button key={l.key} className={lane === l.key ? "active" : ""} onClick={() => setLane(l.key)}>{l.label} ({n})</button>;
        })}
      </div>
      {items.length === 0 ? <Empty title="Nothing here." /> : items.map((c) => <ContentCard key={c.id} tctx={tctx} item={c} />)}
    </div>
  );
}

function NewDraft({ tctx, onDone }: { tctx: TeamCtx; onDone: () => void }) {
  const [kind, setKind] = useState("post");
  const [channel, setChannel] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  return (
    <form className="br-schedule" onSubmit={async (e) => {
      e.preventDefault();
      await act(tctx, () => createContent({ portfolioId: tctx.portfolioId, companyId: tctx.team.company.id, userId: tctx.userId, kind, channel: channel || null, title, body }),
        "Draft saved.");
      onDone();
    }}>
      <div className="br-schedule-row">
        <label>Format<select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{humanize(k)}</option>)}</select></label>
        <label>Channel<select value={channel} onChange={(e) => setChannel(e.target.value)}>{CHANNELS.map((k) => <option key={k} value={k}>{k ? humanize(k) : "None"}</option>)}</select></label>
      </div>
      <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={300} /></label>
      <label>Script or copy<textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} /></label>
      <button className="primary-button">Save draft</button>
    </form>
  );
}

function ContentCard({ tctx, item }: { tctx: TeamCtx; item: ContentItem }) {
  const [open, setOpen] = useState(item.status === "pending_approval");
  const [when, setWhen] = useState("");
  const [url, setUrl] = useState("");
  const [views, setViews] = useState(item.views?.toString() ?? "");
  const [engagements, setEngagements] = useState(item.engagements?.toString() ?? "");
  const author = item.created_by_agent_id ? agentOf(tctx, item.created_by_agent_id)?.title ?? "Agent" : "You";
  const flagged = item.risky_claim || item.compliance_flags.includes("unlicensed_audio");
  const s = item.status;
  return (
    <article className="ot-content">
      <button className="br-task-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="br-mono">{humanize(item.kind)}{item.channel ? ` · ${humanize(item.channel)}` : ""}</span>
        <span className="br-task-desc">{item.title}</span>
        <span className="ot-content-pills">
          {item.risky_claim && <Pill tone="bad">Claim to check</Pill>}
          {item.compliance_flags.includes("unlicensed_audio") && <Pill tone="bad">Music not licensed</Pill>}
          <Pill tone={statusTone(s === "posted" ? "completed" : s === "pending_approval" ? "pending" : s)}>{humanize(s)}</Pill>
        </span>
      </button>
      {open && (
        <div className="br-task-body">
          <p className="br-muted br-small">By {author} · {fmtDateTime(item.created_at)}{item.model_run_id ? " · model run recorded" : ""}
            {item.plan_week ? ` · planned for week of ${item.plan_week}` : ""}{item.approved_at ? ` · approved ${fmtDateTime(item.approved_at)}` : ""}</p>
          {item.body && <div className="br-msg-body ot-body">{item.body}</div>}
          {item.review_notes && <p className="br-warning">{item.review_notes}</p>}
          {item.rejection_reason && <p className="br-muted">Rejected: {item.rejection_reason}</p>}
          {s === "posted" && <p className="br-small">Live at <a href={item.external_url ?? "#"} target="_blank" rel="noreferrer noopener">{item.external_url}</a> · {fmtDateTime(item.posted_at)}</p>}

          <div className="br-inline-actions">
            {tctx.canEdit && ["idea", "drafted"].includes(s) && (
              <button className="br-link" onClick={() => void act(tctx, () => updateContent(item.id, { status: "pending_approval" }), "Sent to the approval desk.")}>Send for approval</button>
            )}
            {tctx.canAdminister && ["drafted", "pending_approval"].includes(s) && (
              <>
                <button className="br-link" disabled={flagged} title={flagged ? "Resolve the interrupt first" : ""}
                  onClick={() => void act(tctx, () => updateContent(item.id, { status: "approved" }), "Approved.")}>Approve</button>
                <button className="br-link" onClick={() => {
                  const reason = window.prompt("Why is this rejected? The agent sees this next time.");
                  if (reason !== null) void act(tctx, () => updateContent(item.id, { status: "rejected", rejection_reason: reason }), "Rejected.");
                }}>Reject</button>
              </>
            )}
            {tctx.canEdit && !["posted", "archived"].includes(s) && (
              <button className="br-link" onClick={() => void act(tctx, () => updateContent(item.id, { status: "archived" }), "Archived.")}>Archive</button>
            )}
          </div>

          {tctx.canEdit && s === "approved" && (
            <form className="br-reschedule" onSubmit={(e) => { e.preventDefault(); void act(tctx, () => updateContent(item.id, { status: "scheduled", scheduled_for: new Date(when).toISOString() }), "Scheduled."); }}>
              <label>Schedule for<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required /></label>
              <button className="secondary-button">Schedule</button>
            </form>
          )}
          {tctx.canEdit && ["approved", "scheduled"].includes(s) && (
            <form className="br-reschedule" onSubmit={(e) => {
              e.preventDefault();
              void act(tctx, () => updateContent(item.id, { status: "posted", posted_at: new Date().toISOString(), external_url: url.trim() }), "Recorded as posted.");
            }}>
              <label>Public link (evidence it is live)<input type="url" pattern="https://.*" value={url} onChange={(e) => setUrl(e.target.value)} required placeholder="https://…" /></label>
              <button className="secondary-button">Mark posted</button>
            </form>
          )}
          {tctx.canEdit && s === "posted" && (
            <form className="br-reschedule" onSubmit={(e) => {
              e.preventDefault();
              void act(tctx, () => updateContent(item.id, { views: views ? Number(views) : null, engagements: engagements ? Number(engagements) : null }), "Results updated.");
            }}>
              <label>Views<input type="number" min={0} value={views} onChange={(e) => setViews(e.target.value)} /></label>
              <label>Engagements<input type="number" min={0} value={engagements} onChange={(e) => setEngagements(e.target.value)} /></label>
              <button className="secondary-button">Update results</button>
            </form>
          )}
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- leads & bookings

export function LeadsAndBookings({ tctx }: { tctx: TeamCtx }) {
  const cid = tctx.team.company.id;
  const leads = useAsync<Lead[]>(() => listLeads(cid), [cid, tctx.team.interrupts], []);
  const outcomes = useAsync<Outcome[]>(() => listOutcomes(cid), [cid], []);
  const posted = tctx.team.content.filter((c) => c.status === "posted");
  const [form, setForm] = useState<"lead" | "outcome" | "engagement" | null>(null);
  const reloadAll = async () => { await leads.reload(); await outcomes.reload(); };

  if (!tctx.canEdit) return <Empty title="Leads and bookings are visible to editors, admins and the owner.">They hold personal and commercial details.</Empty>;

  return (
    <div>
      <header className="br-section-head">
        <div><p className="br-kicker">LEADS & BOOKING</p><h2>Every lead, call and sale, tied to the post that started it</h2></div>
        <div className="br-inline-actions">
          <button className="secondary-button" onClick={() => setForm(form === "lead" ? null : "lead")}>Add lead</button>
          <button className="secondary-button" onClick={() => setForm(form === "engagement" ? null : "engagement")}>Log comment or DM</button>
          {tctx.canAdminister && <button className="secondary-button" onClick={() => setForm(form === "outcome" ? null : "outcome")}>Record call or sale</button>}
        </div>
      </header>
      <p className="br-footnote">Until the CRM, calendar and payment tools are connected and verified, these records are entered by people. Leads keep a reference into
        the CRM (for example <code>hubspot:contact/123</code>), not email addresses or phone numbers.</p>
      {(leads.error || outcomes.error) && <p className="form-error">{leads.error || outcomes.error}</p>}
      {form === "lead" && <LeadForm tctx={tctx} posted={posted} onDone={async () => { setForm(null); await reloadAll(); }} />}
      {form === "engagement" && <EngagementForm tctx={tctx} posted={posted} onDone={async () => { setForm(null); }} />}
      {form === "outcome" && <OutcomeForm tctx={tctx} posted={posted} leads={leads.value} onDone={async () => { setForm(null); await reloadAll(); }} />}

      <h3 className="br-h3-gap">Leads ({leads.value.length})</h3>
      {leads.value.length === 0 ? <Empty title="No leads recorded." /> : (
        <table className="br-table">
          <thead><tr><th>Lead</th><th>Score</th><th>Source post</th><th>Consent</th><th>Status</th><th>Added</th></tr></thead>
          <tbody>{leads.value.map((l) => (
            <tr key={l.id}>
              <td>{l.display_name}<small className="br-block br-muted br-mono">{l.contact_ref}</small></td>
              <td>{l.score}</td>
              <td>{posted.find((p) => p.id === l.source_content_id)?.title ?? "—"}</td>
              <td>{humanize(l.consent_basis)}</td>
              <td><select value={l.status} aria-label={`Status of ${l.display_name}`}
                onChange={(e) => void act(tctx, () => updateLead(l.id, { status: e.target.value }), "Lead updated.", leads.reload)}>
                {["new", "qualified", "booked", "won", "lost", "unsubscribed", "needs_human"].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
              </select></td>
              <td>{fmtDateTime(l.created_at)}</td>
            </tr>))}</tbody>
        </table>
      )}

      <h3 className="br-h3-gap">Calls, sales and commitments ({outcomes.value.length})</h3>
      {outcomes.value.length === 0 ? <Empty title="No outcomes recorded." /> : (
        <table className="br-table">
          <thead><tr><th>When</th><th>What</th><th>Lead</th><th>Post</th><th>Amount</th><th>Source</th></tr></thead>
          <tbody>{outcomes.value.map((o) => (
            <tr key={o.id}>
              <td>{fmtDateTime(o.occurred_at)}</td><td>{humanize(o.kind)}</td>
              <td>{leads.value.find((l) => l.id === o.lead_id)?.display_name ?? "—"}</td>
              <td>{posted.find((p) => p.id === o.content_id)?.title ?? "—"}</td>
              <td>{o.amount === null ? "—" : `${o.currency} ${Number(o.amount).toLocaleString("en-ZA")}`}</td>
              <td>{humanize(o.source_system)}</td>
            </tr>))}</tbody>
        </table>
      )}
    </div>
  );
}

function LeadForm({ tctx, posted, onDone }: { tctx: TeamCtx; posted: ContentItem[]; onDone: () => Promise<void> }) {
  const [name, setName] = useState(""); const [ref, setRef] = useState(""); const [score, setScore] = useState(50);
  const [consent, setConsent] = useState("consent"); const [source, setSource] = useState(""); const [notes, setNotes] = useState("");
  return (
    <form className="br-schedule" onSubmit={async (e) => {
      e.preventDefault();
      await act(tctx, () => createLead({ portfolioId: tctx.portfolioId, companyId: tctx.team.company.id, userId: tctx.userId, displayName: name,
        contactRef: ref, score, consent, sourceContentId: source || null, notes }), "Lead added.");
      await onDone();
    }}>
      <div className="br-schedule-row">
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></label>
        <label>CRM reference<input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={200} placeholder="hubspot:contact/123" /></label>
        <label>Score (0–100)<input type="number" min={0} max={100} value={score} onChange={(e) => setScore(Number(e.target.value))} /></label>
      </div>
      <div className="br-schedule-row">
        <label>Lawful basis<select value={consent} onChange={(e) => setConsent(e.target.value)}>{["consent", "legitimate_interest", "contract", "unknown"].map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</select></label>
        <label>Came from<select value={source} onChange={(e) => setSource(e.target.value)}><option value="">Unknown</option>{posted.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
      </div>
      <label>Notes<input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
      <button className="primary-button">Add lead</button>
    </form>
  );
}

function EngagementForm({ tctx, posted, onDone }: { tctx: TeamCtx; posted: ContentItem[]; onDone: () => Promise<void> }) {
  const [kind, setKind] = useState("comment"); const [sentiment, setSentiment] = useState("neutral"); const [wantsHuman, setWantsHuman] = useState(false);
  const [content, setContent] = useState(""); const [summary, setSummary] = useState("");
  return (
    <form className="br-schedule" onSubmit={async (e) => {
      e.preventDefault();
      await act(tctx, () => recordEngagement({ portfolioId: tctx.portfolioId, companyId: tctx.team.company.id, userId: tctx.userId, contentId: content || null,
        kind, sentiment, wantsHuman, summary }), "Logged.");
      await onDone();
    }}>
      <div className="br-schedule-row">
        <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}>{["comment", "dm", "mention"].map((k) => <option key={k} value={k}>{humanize(k)}</option>)}</select></label>
        <label>Sentiment<select value={sentiment} onChange={(e) => setSentiment(e.target.value)}>{["positive", "neutral", "negative"].map((k) => <option key={k} value={k}>{humanize(k)}</option>)}</select></label>
        <label>On post<select value={content} onChange={(e) => setContent(e.target.value)}><option value="">—</option>{posted.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
      </div>
      <label>Summary (no personal details)<input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={1000} /></label>
      <label className="br-check"><input type="checkbox" checked={wantsHuman} onChange={(e) => setWantsHuman(e.target.checked)} /> They asked for a person</label>
      <button className="primary-button">Log</button>
    </form>
  );
}

function OutcomeForm({ tctx, posted, leads, onDone }: { tctx: TeamCtx; posted: ContentItem[]; leads: Lead[]; onDone: () => Promise<void> }) {
  const [kind, setKind] = useState("call_booked"); const [lead, setLead] = useState(""); const [content, setContent] = useState("");
  const [amount, setAmount] = useState(""); const [currency, setCurrency] = useState("ZAR"); const [when, setWhen] = useState(""); const [note, setNote] = useState("");
  const money = kind === "sale" || kind === "refund" || kind === "commitment";
  return (
    <form className="br-schedule" onSubmit={async (e) => {
      e.preventDefault();
      await act(tctx, () => recordOutcome({ portfolioId: tctx.portfolioId, companyId: tctx.team.company.id, userId: tctx.userId, leadId: lead || null,
        contentId: content || null, kind, amount: money && amount ? Number(amount) : null, currency: money && amount ? currency : null,
        occurredAt: new Date(when).toISOString(), note }), "Recorded.");
      await onDone();
    }}>
      <div className="br-schedule-row">
        <label>What happened<select value={kind} onChange={(e) => setKind(e.target.value)}>{["call_booked", "call_held", "sale", "refund", "commitment"].map((k) => <option key={k} value={k}>{humanize(k)}</option>)}</select></label>
        <label>When<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required /></label>
        <label>Lead<select value={lead} onChange={(e) => setLead(e.target.value)}><option value="">—</option>{leads.map((l) => <option key={l.id} value={l.id}>{l.display_name}</option>)}</select></label>
        <label>From post<select value={content} onChange={(e) => setContent(e.target.value)}><option value="">—</option>{posted.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
      </div>
      {money && (
        <div className="br-schedule-row">
          <label>Amount<input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required={kind !== "commitment"} /></label>
          <label>Currency<select value={currency} onChange={(e) => setCurrency(e.target.value)}>{["ZAR", "USD", "EUR", "GBP"].map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
      )}
      <label>Note<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></label>
      <button className="primary-button">Record</button>
    </form>
  );
}

// ---------------------------------------------------------------- analytics loop

export function AnalyticsLoop({ tctx }: { tctx: TeamCtx }) {
  const cid = tctx.team.company.id;
  const perf = useAsync<Performance[]>(() => listPerformance(cid), [cid, tctx.team.content], []);
  const weekly = useAsync<WeeklyRevenue[]>(() => listWeeklyRevenue(cid), [cid], []);
  const runs = useAsync<LoopRun[]>(() => listLoopRuns(cid), [cid], []);
  const lastWeek = perf.value.filter((p) => Date.now() - new Date(p.posted_at).getTime() < 7 * 86400_000);
  const winner = [...lastWeek].sort((a, b) => b.revenue - a.revenue || b.calls - a.calls || b.leads - a.leads || b.views - a.views)[0];
  const weeks = [...weekly.value].reverse();
  const max = Math.max(1, ...weeks.map((w) => Number(w.revenue)));
  const plan = tctx.team.content.filter((c) => c.derived_from_content_id && c.plan_week);

  return (
    <div>
      <header className="br-section-head">
        <div><p className="br-kicker">THE ANALYTICS LOOP</p><h2>Which posts brought calls and sales</h2></div>
        {tctx.canEdit && <button className="primary-button" disabled={!winner} onClick={() => void act(tctx, () => feedLoop(cid), "Next week's plan updated from the winner.", runs.reload)}>
          Feed next week's plan</button>}
      </header>
      {perf.error && <p className="form-error">{perf.error}</p>}
      <div className="br-grid">
        <section className="br-panel br-span-2">
          <h3>Posts, last 30 days</h3>
          {perf.value.length === 0 ? <Empty title="No posted content with results yet.">Mark approved items as posted with their public link, then record views, leads and sales.</Empty> : (
            <table className="br-table">
              <thead><tr><th>Post</th><th>Views</th><th>Leads</th><th>Calls</th><th>Sales</th></tr></thead>
              <tbody>{perf.value.map((p) => (
                <tr key={p.content_id} className={winner?.content_id === p.content_id ? "ot-winner-row" : ""}>
                  <td>{p.title}<small className="br-block br-muted">{humanize(p.kind)}{p.channel ? ` · ${humanize(p.channel)}` : ""} · {fmtDateTime(p.posted_at)}</small></td>
                  <td>{Number(p.views).toLocaleString("en-ZA")}</td><td>{p.leads}</td><td>{p.calls}</td>
                  <td>{Number(p.revenue) ? `${p.currency ?? ""} ${Number(p.revenue).toLocaleString("en-ZA")}` : "—"}</td>
                </tr>))}</tbody>
            </table>
          )}
        </section>
        <section className="br-panel">
          <h3>This week's winner</h3>
          {winner ? (<>
            <p className="ot-winner">{winner.title}</p>
            <p className="br-small">{humanize(winner.kind)} · {winner.calls} calls · {winner.revenue ? `${winner.currency ?? ""} ${Number(winner.revenue).toLocaleString("en-ZA")}` : "no sales yet"}</p>
            <p className="br-footnote">Feeding the loop adds two follow-ups in the same format to next week's plan for the agents to draft.</p>
          </>) : <Empty title="No posts in the last 7 days." />}
          <h3 className="br-h3-gap">Revenue from content, by week</h3>
          {weeks.length === 0 ? <p className="br-muted br-small">No sales recorded.</p> : (
            <div className="ot-bars" role="img" aria-label="Weekly revenue">
              {weeks.map((w) => (
                <div key={w.week_start} className="ot-bar">
                  <span style={{ height: `${Math.max(4, (Number(w.revenue) / max) * 100)}%` }} />
                  <small>{Number(w.revenue).toLocaleString("en-ZA", { maximumFractionDigits: 0 })}</small>
                  <small className="br-muted">{w.week_start.slice(5)}</small>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      <h3 className="br-h3-gap">Next week's plan from the loop</h3>
      {plan.length === 0 ? <Empty title="The loop has not been fed yet." /> : plan.map((c) => (
        <p key={c.id} className="br-side-line">{c.plan_week} · {c.title} <Pill>{humanize(c.status)}</Pill></p>
      ))}
      {runs.value.length > 0 && <p className="br-footnote">Loop runs: {runs.value.map((r) => `${r.week_start} (${String(r.winner_summary.title ?? "")})`).join(" · ")}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- interrupts

export function InterruptsView({ tctx }: { tctx: TeamCtx }) {
  const [showClosed, setShowClosed] = useState(false);
  const rules = new Map(tctx.team.rules.map((r) => [r.rule_key, r]));
  const items = tctx.team.interrupts.filter((i) => showClosed || i.status === "open");
  return (
    <div>
      <header className="br-section-head">
        <div><p className="br-kicker">WHAT INTERRUPTS THE LOOP</p><h2>Moments that need a person</h2></div>
        <label className="br-check"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed</label>
      </header>
      <p className="br-footnote">Raised automatically by the database: risky claims and unlicensed music block approval; hot leads, people asking for a person,
        angry comments, unsubscribes, viral posts and low AI credits notify the owner and admins.</p>
      {items.length === 0 ? <Empty title="No open interrupts." /> : items.map((i) => {
        const r = rules.get(i.rule_key);
        const clears = i.rule_key === "risky_claim" || i.rule_key === "unlicensed_music";
        return (
          <div key={i.id} className="br-approval">
            <div><Pill tone={i.status === "open" ? "bad" : "neutral"}>{r?.title ?? i.rule_key}</Pill> <small className="br-muted">{fmtDateTime(i.created_at)} · {r?.handled_by}</small></div>
            <p>{i.summary}</p>
            {i.status !== "open" ? <p className="br-muted br-small">{humanize(i.status)}: {i.resolution_note}</p> : tctx.canAdminister && (
              <div className="br-inline-actions">
                <button className="br-link" onClick={() => {
                  const note = window.prompt(clears ? "What did you check or change? (This clears the flag so the item can be approved.)" : "How was this handled?");
                  if (note) void act(tctx, () => resolveInterrupt(i.id, "resolved", note, clears), "Resolved.");
                }}>{clears ? "Checked — clear the flag" : "Mark handled"}</button>
                <button className="br-link" onClick={() => {
                  const note = window.prompt("Why dismiss this?");
                  if (note) void act(tctx, () => resolveInterrupt(i.id, "dismissed", note, false), "Dismissed.");
                }}>Dismiss</button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- morning page

export function MorningPage({ tctx, command }: { tctx: TeamCtx; command: string }) {
  const cid = tctx.team.company.id;
  const briefs = useAsync<MorningBrief[]>(() => listBriefs(cid), [cid], []);
  const [index, setIndex] = useState(0);
  const brief = briefs.value[index];
  const s = tctx.team.status;
  return (
    <div>
      <header className="br-section-head">
        <div><p className="br-kicker">MORNING PAGE</p><h2>What worked, what's booked, what's next</h2></div>
        {tctx.canEdit && <button className="secondary-button" onClick={() => void act(tctx, () => generateBrief(cid), "Morning page written.", briefs.reload)}>Write today's page now</button>}
      </header>
      <p className="br-footnote">Written automatically at 07:00 (company time) once the scheduled job is enabled on the database; until then use the button.
        Every number comes from the records above, never from an agent.</p>
      <div className="br-grid">
        <pre className="ot-terminal br-span-1">{`$ ${command} status --today
posts written     ${s?.posts_written ?? "—"}
videos posted     ${s?.videos_posted ?? "—"}
comments replied  ${s?.comments_replied ?? "—"}
calls booked      ${s?.calls_booked ?? "—"}
waiting on you    ${s?.waiting_on_you ?? "—"}`}</pre>
        <section className="br-panel br-span-2">
          {brief ? (<>
            <div className="br-inline-actions">
              {briefs.value.map((b, i) => <button key={b.id} className={`br-link ${i === index ? "ot-active" : ""}`} onClick={() => setIndex(i)}>{b.brief_date}</button>)}
            </div>
            <pre className="ot-brief">{brief.markdown}</pre>
            <p className="br-footnote">{brief.generated_by === "schedule" ? "Written by the schedule" : "Written on request"} · {fmtDateTime(brief.generated_at)}</p>
          </>) : <Empty title="No morning page yet." />}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- connections

export function Connections({ tctx }: { tctx: TeamCtx }) {
  const groups = useMemo(() => (["channel", "system_of_record", "rules", "tool"] as const).map((p) => ({
    placement: p, rows: tctx.team.integrations.filter((i) => i.placement === p),
  })), [tctx.team.integrations]);
  return (
    <div>
      <header className="br-section-head"><div><p className="br-kicker">CONNECTIONS</p><h2>What is actually connected</h2></div></header>
      <p className="br-footnote">Every tool starts <strong>not connected</strong>. An owner or admin can attest a connection with evidence (who set it up and where);
        "verified" is reserved for a server-side check that has called the tool successfully, and no such check exists yet. Agents never use a tool that is not connected.</p>
      {groups.map((g) => (
        <section key={g.placement} className="br-subsection">
          <h3>{g.placement === "system_of_record" ? "System of record" : g.placement === "rules" ? "Rules once" : g.placement === "tool" ? "Agent tools" : "Channels"}</h3>
          <table className="br-table">
            <thead><tr><th>Tool</th><th>Used for</th><th>Status</th><th>Evidence</th><th /></tr></thead>
            <tbody>{g.rows.map((i) => {
              const entry = tctx.team.catalog.get(i.integration_key);
              return (
                <tr key={i.id}>
                  <td>{entry?.name ?? i.integration_key}</td>
                  <td className="br-muted">{entry?.purpose}</td>
                  <td><Pill tone={i.status === "verified" ? "good" : i.status === "owner_attested" ? "accent" : i.status === "error" ? "bad" : "neutral"}>{humanize(i.status)}</Pill></td>
                  <td className="br-small">{i.evidence || "—"}{i.attested_at ? <small className="br-block br-muted">{fmtDateTime(i.attested_at)}</small> : null}</td>
                  <td>{tctx.canAdminister && (i.status === "owner_attested"
                    ? <button className="br-link" onClick={() => void act(tctx, () => attestIntegration(i.id, "not_connected", ""), "Marked not connected.")}>Mark not connected</button>
                    : <button className="br-link" onClick={() => {
                        const evidence = window.prompt(`How is ${entry?.name ?? i.integration_key} connected for ${tctx.team.company.name}? (account, who set it up, where the credential is stored — never the credential itself)`);
                        if (evidence) void act(tctx, () => attestIntegration(i.id, "owner_attested", evidence), "Attested.");
                      }}>Attest connection</button>)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

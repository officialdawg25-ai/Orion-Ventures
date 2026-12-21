import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  cancelMeeting, listTemplates, MEETING_CATEGORIES, rescheduleMeeting, scheduleMeeting,
  type Meeting, type MeetingTemplate,
} from "../lib/boardroom";
import { Empty, errorText, fmtDateTime, humanize, Pill, statusOf, statusTone, StatusDot, type BoardroomCtx } from "./shared";

function localInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function MeetingsView({ ctx, meetings, scheduleOpen, setScheduleOpen, onOpenMeeting }: {
  ctx: BoardroomCtx; meetings: Meeting[]; scheduleOpen: boolean; setScheduleOpen: (v: boolean) => void; onOpenMeeting: (id: string) => void;
}) {
  const [tab, setTab] = useState<"upcoming" | "history">("upcoming");
  const upcoming = meetings.filter((m) => m.status === "scheduled" || m.status === "in_progress").sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
  const history = meetings.filter((m) => m.status === "completed" || m.status === "cancelled");

  return (
    <div className="br-meetings">
      <header className="br-section-head">
        <div><p className="br-kicker">MEETING CALENDAR</p><h2>Board meetings</h2></div>
        {ctx.canAdminister && <button className="br-call" onClick={() => setScheduleOpen(!scheduleOpen)}>{scheduleOpen ? "Close" : "Call a board meeting"}</button>}
      </header>
      {scheduleOpen && ctx.canAdminister && <ScheduleForm ctx={ctx} onDone={(id) => { setScheduleOpen(false); if (id) onOpenMeeting(id); }} />}

      <div className="br-subtabs">
        <button className={tab === "upcoming" ? "active" : ""} onClick={() => setTab("upcoming")}>Upcoming & active ({upcoming.length})</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>History ({history.length})</button>
      </div>
      {(tab === "upcoming" ? upcoming : history).map((m) => <MeetingRow key={m.id} ctx={ctx} m={m} onOpen={onOpenMeeting} />)}
      {(tab === "upcoming" ? upcoming : history).length === 0 && <Empty title={tab === "upcoming" ? "No scheduled meetings." : "No meeting history yet."} />}
    </div>
  );
}

function MeetingRow({ ctx, m, onOpen }: { ctx: BoardroomCtx; m: Meeting; onOpen: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState(localInputValue(new Date(m.scheduled_start)));
  const [reason, setReason] = useState("");
  return (
    <article className="br-meeting-card">
      <div className="br-meeting-card-main">
        <button className="br-meeting-title-btn" onClick={() => onOpen(m.id)}>{m.title}</button>
        <p className="br-muted">{fmtDateTime(m.scheduled_start)} · {m.expected_duration_minutes} min · {humanize(m.category)}{m.recurrence !== "none" ? ` · repeats ${m.recurrence}` : ""}</p>
        <p>{m.objective}</p>
        {m.status === "cancelled" && m.cancelled_reason && <p className="br-muted">Cancelled: {m.cancelled_reason}</p>}
      </div>
      <div className="br-meeting-card-side">
        <Pill tone={statusTone(m.status)}>{humanize(m.status)}</Pill>
        {m.priority !== "normal" && <Pill tone={m.priority === "critical" ? "bad" : "warn"}>{humanize(m.priority)}</Pill>}
        {ctx.canAdminister && m.status === "scheduled" && !editing && (
          <div className="br-inline-actions">
            <button className="br-link" onClick={() => setEditing(true)}>Reschedule</button>
            <button className="br-link" onClick={async () => {
              const r = window.prompt("Reason for cancelling this meeting");
              if (r === null) return;
              try { await cancelMeeting(m.id, r); ctx.notify("Meeting cancelled."); await ctx.reload(); } catch (e) { ctx.notify(errorText(e), "error"); }
            }}>Cancel</button>
          </div>
        )}
      </div>
      {editing && (
        <form className="br-reschedule" onSubmit={async (e) => {
          e.preventDefault();
          try { await rescheduleMeeting(m.id, new Date(start).toISOString(), reason); ctx.notify("Meeting rescheduled. Earlier reminders were superseded."); setEditing(false); await ctx.reload(); }
          catch (err) { ctx.notify(errorText(err), "error"); }
        }}>
          <label>New start<input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
          <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
          <button className="primary-button">Save</button><button type="button" className="br-link" onClick={() => setEditing(false)}>Close</button>
        </form>
      )}
    </article>
  );
}

function ScheduleForm({ ctx, onDone }: { ctx: BoardroomCtx; onDone: (meetingId: string | null) => void }) {
  const [templates, setTemplates] = useState<MeetingTemplate[]>([]);
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("general_board_discussion");
  const [priority, setPriority] = useState("normal");
  const [outcome, setOutcome] = useState("");
  const [agenda, setAgenda] = useState("");
  const [start, setStart] = useState(localInputValue(new Date(Date.now() + 86400_000)));
  const [duration, setDuration] = useState(60);
  const [recurrence, setRecurrence] = useState("none");
  const [rounds, setRounds] = useState(2);
  const [mode, setMode] = useState<"scheduled" | "now" | "emergency">("scheduled");
  const [selected, setSelected] = useState<string[]>([]);
  const [companyFilter, setCompanyFilter] = useState<string[]>(ctx.companies.map((c) => c.id));
  const [busy, setBusy] = useState(false);

  useEffect(() => { void listTemplates().then(setTemplates).catch(() => setTemplates([])); }, []);

  const applyTemplate = (key: string) => {
    const t = templates.find((x) => x.template_key === key);
    if (!t) return;
    setTitle(t.title); setObjective(t.objective); setCategory(t.category); setDuration(t.default_duration_minutes);
    setRecurrence(t.recurrence === "none" ? "none" : t.recurrence);
    setSelected(ctx.agents.filter((a) => t.participant_role_keys.includes(a.role_key)).map((a) => a.id));
  };

  const candidates = useMemo(() => ctx.agents.filter((a) => companyFilter.includes(a.company_id)), [ctx.agents, companyFilter]);
  const unavailableSelected = ctx.agents.filter((a) => selected.includes(a.id) && (a.configuration_status !== "configured" || a.availability !== "available"));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected.length) { ctx.notify("Invite at least one executive.", "error"); return; }
    setBusy(true);
    try {
      const startIso = mode === "scheduled" ? new Date(start).toISOString() : new Date().toISOString();
      const id = await scheduleMeeting({
        portfolioId: ctx.portfolioId, title, objective, category, start: startIso, agentIds: selected,
        agenda: agenda.split("\n").map((s) => s.trim()).filter(Boolean), description, priority: mode === "emergency" ? "critical" : priority,
        desiredOutcome: outcome, durationMinutes: duration, recurrence: mode === "scheduled" ? recurrence : "none",
        emergency: mode !== "scheduled", maxRounds: rounds,
      });
      ctx.notify(mode === "scheduled" ? "Meeting scheduled and reminders created." : "Meeting created. Open it and start the session.");
      await ctx.reload();
      onDone(mode === "scheduled" ? null : id);
    } catch (e) {
      ctx.notify(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="br-schedule" onSubmit={submit}>
      <div className="br-schedule-row">
        <label>Template
          <select defaultValue="" onChange={(e) => applyTemplate(e.target.value)}>
            <option value="">None</option>
            {templates.map((t) => <option key={t.template_key} value={t.template_key}>{t.title}</option>)}
          </select>
        </label>
        <fieldset className="br-mode">
          <legend>When</legend>
          {(["scheduled", "now", "emergency"] as const).map((m) => (
            <label key={m}><input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} /> {m === "scheduled" ? "Schedule" : m === "now" ? "Start now" : "Emergency"}</label>
          ))}
        </fieldset>
      </div>
      <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} /></label>
      <label>Objective<input value={objective} onChange={(e) => setObjective(e.target.value)} required maxLength={2000} /></label>
      <label>Description<textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={10000} /></label>
      <div className="br-schedule-row">
        <label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}>{MEETING_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label>Priority<select value={priority} onChange={(e) => setPriority(e.target.value)} disabled={mode === "emergency"}>{["low", "normal", "high", "critical"].map((p) => <option key={p} value={p}>{humanize(p)}</option>)}</select></label>
        <label>Discussion rounds<select value={rounds} onChange={(e) => setRounds(Number(e.target.value))}><option value={1}>1 · assessments only</option><option value={2}>2 · with challenge</option><option value={3}>3 · extended</option></select></label>
      </div>
      {mode === "scheduled" && (
        <div className="br-schedule-row">
          <label>Start<input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
          <label>Duration (min)<input type="number" min={5} max={480} value={duration} onChange={(e) => setDuration(Number(e.target.value))} /></label>
          <label>Repeats<select value={recurrence} onChange={(e) => setRecurrence(e.target.value)}>{["none", "daily", "weekdays", "weekly", "monthly"].map((r) => <option key={r} value={r}>{humanize(r)}</option>)}</select></label>
        </div>
      )}
      <label>Agenda (one item per line)<textarea value={agenda} onChange={(e) => setAgenda(e.target.value)} rows={3} /></label>
      <label>Desired outcome<input value={outcome} onChange={(e) => setOutcome(e.target.value)} maxLength={2000} /></label>

      <fieldset className="br-invitees">
        <legend>Participants</legend>
        <div className="br-company-filter">
          {ctx.companies.map((c) => (
            <label key={c.id}><input type="checkbox" checked={companyFilter.includes(c.id)}
              onChange={(e) => setCompanyFilter(e.target.checked ? [...companyFilter, c.id] : companyFilter.filter((x) => x !== c.id))} /> {c.name}</label>
          ))}
        </div>
        <div className="br-invitee-grid">
          {candidates.map((a) => (
            <label key={a.id} className="br-invitee">
              <input type="checkbox" checked={selected.includes(a.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, a.id] : selected.filter((x) => x !== a.id))} />
              <span>{a.display_name}</span><StatusDot status={statusOf(ctx, a)} />
            </label>
          ))}
        </div>
        {unavailableSelected.length > 0 && (
          <p className="br-warning">{unavailableSelected.map((a) => a.title).join(", ")} {unavailableSelected.length > 1 ? "are" : "is"} not configured or available and will be recorded as unavailable, not as attending. Their supervisor is suggested as an alternative where available.</p>
        )}
      </fieldset>
      <button className="primary-button" disabled={busy}>{busy ? "Saving…" : mode === "scheduled" ? "Schedule meeting" : "Create meeting"}</button>
    </form>
  );
}

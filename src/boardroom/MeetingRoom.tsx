import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createActionItem, invokeBoardroom, listAgenda, listMeetingMessages, listMinutes, listParticipants, listTurns,
  postFounderMessage, setMeetingStatus, type AgendaItem, type Meeting, type MeetingMessage, type MeetingTurn,
  type Minutes, type Participant, type ProposedActionItem,
} from "../lib/boardroom";
import { agentOf, authorityLabel, companyOf, Empty, errorText, fmtDateTime, humanize, Pill, statusTone, type BoardroomCtx } from "./shared";

export function MeetingRoom({ ctx, meeting, onClose }: { ctx: BoardroomCtx; meeting: Meeting; onClose: () => void }) {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [agenda, setAgenda] = useState<AgendaItem[]>([]);
  const [messages, setMessages] = useState<MeetingMessage[]>([]);
  const [turns, setTurns] = useState<MeetingTurn[]>([]);
  const [minutes, setMinutes] = useState<Minutes[]>([]);
  const [draft, setDraft] = useState("");
  const [running, setRunning] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, a, m, t, mi] = await Promise.all([listParticipants(meeting.id), listAgenda(meeting.id), listMeetingMessages(meeting.id), listTurns(meeting.id), listMinutes(meeting.id)]);
      setParticipants(p); setAgenda(a); setMessages(m); setTurns(t); setMinutes(mi);
    } catch (e) { ctx.notify(errorText(e), "error"); }
  }, [meeting.id, ctx]);
  useEffect(() => { void load(); }, [load]);

  // While a turn runs server-side, refresh the transcript so contributions appear as they are recorded.
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => { void load(); }, 2500);
    return () => window.clearInterval(timer);
  }, [running, load]);

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    try {
      const messageId = await postFounderMessage(ctx.portfolioId, meeting.id, ctx.userId, text);
      setDraft("");
      setRunning(messageId);
      await load();
      const res = await invokeBoardroom({ action: "meeting_turn", meeting_id: meeting.id, founder_message_id: messageId });
      if (!res.ok) ctx.notify(`The board could not respond: ${res.error.replace(/_/g, " ")}.`, "error");
      else if (res.data.status === "partial") ctx.notify("Some executives could not contribute; see the notices in the transcript.");
    } catch (e) {
      ctx.notify(errorText(e), "error");
    } finally {
      setRunning(null);
      await load();
      await ctx.reload();
    }
  };

  const cancelTurn = async () => {
    const turn = turns.find((t) => t.status === "running");
    if (!turn) return;
    const res = await invokeBoardroom({ action: "cancel_turn", turn_id: turn.id });
    ctx.notify(res.ok ? "Discussion cancelled after the current step." : `Could not cancel: ${res.error}`, res.ok ? "ok" : "error");
  };

  const transition = async (status: "in_progress" | "completed") => {
    try { await setMeetingStatus(meeting.id, status); await ctx.reload(); ctx.notify(status === "in_progress" ? "Meeting in session." : "Meeting closed. Minutes are retained in history."); }
    catch (e) { ctx.notify(errorText(e), "error"); }
  };

  const convert = async (p: ProposedActionItem) => {
    const company = ctx.companies.find((c) => c.code === p.company_code);
    if (!company) { ctx.notify(`Unknown company “${p.company_code}”.`, "error"); return; }
    const assignee = ctx.agents.find((a) => a.company_id === company.id && (a.display_name === p.assignee_title || a.title === p.assignee_title));
    try {
      await createActionItem({ portfolioId: ctx.portfolioId, companyId: company.id, description: p.description, acceptanceCriteria: p.acceptance_criteria,
        assignedAgentId: assignee?.id ?? null, meetingId: meeting.id, authorityLevel: p.authority_level });
      ctx.notify(p.authority_level >= 3 ? "Task created; it waits for your approval before execution." : "Task created.");
      await ctx.reload();
    } catch (e) { ctx.notify(errorText(e), "error"); }
  };

  const invited = participants.filter((p) => p.invite_status === "invited");
  const unavailable = participants.filter((p) => p.invite_status === "unavailable");
  const latestMinutes = minutes[0];
  const proposedItems = (latestMinutes?.recommendations?.action_items ?? []) as ProposedActionItem[];
  const speaker = (m: MeetingMessage) => m.speaker_kind === "founder" ? "Founder" : m.speaker_kind === "agent" ? (agentOf(ctx, m.agent_id)?.display_name ?? "Executive")
    : m.speaker_kind === "coordinator" ? "Meeting coordinator" : "System";

  return (
    <div className="br-room">
      <header className="br-room-head">
        <button className="br-link" onClick={onClose}>← Boardroom</button>
        <div>
          <p className="br-kicker">{humanize(meeting.category).toUpperCase()} · {fmtDateTime(meeting.scheduled_start)}</p>
          <h2>{meeting.title}</h2>
          <p className="br-lede">{meeting.objective}</p>
        </div>
        <div className="br-room-actions">
          <Pill tone={statusTone(meeting.status)}>{humanize(meeting.status)}</Pill>
          {ctx.canAdminister && meeting.status === "scheduled" && <button className="primary-button" onClick={() => void transition("in_progress")}>Start session</button>}
          {ctx.canAdminister && meeting.status === "in_progress" && <button className="secondary-button" disabled={!!running} onClick={() => void transition("completed")}>Adjourn</button>}
        </div>
      </header>

      <div className="br-room-body">
        <div className="br-room-main">
          <div className="br-transcript br-transcript-room" aria-live="polite">
            {messages.length === 0 && <Empty title="No discussion yet.">{meeting.status === "in_progress" ? "Put a question or business problem to the board." : "Start the session to open the discussion."}</Empty>}
            {messages.map((m) => (
              <article key={m.id} className={`br-msg br-msg-${m.speaker_kind} br-type-${m.message_type}`}>
                <header>
                  <strong>{speaker(m)}</strong>
                  {m.speaker_kind === "agent" && <small>{companyOf(ctx, agentOf(ctx, m.agent_id)?.company_id)?.name}</small>}
                  {m.round > 0 && <Pill>{m.message_type === "challenge" ? `Round ${m.round} · response` : m.message_type === "failure_notice" ? "Did not contribute" : `Round ${m.round} · assessment`}</Pill>}
                  <small>{fmtDateTime(m.created_at)}</small>
                  {m.model_run_id && <small title={`Model run ${m.model_run_id}`}>run recorded</small>}
                </header>
                <div className="br-msg-body">{m.content}</div>
              </article>
            ))}
            {running && <p className="br-muted" role="status">The board is deliberating. Contributions appear as each executive completes.{" "}
              <button className="br-link" onClick={() => void cancelTurn()}>Cancel discussion</button></p>}
          </div>
          {meeting.status === "in_progress" && ctx.canAdminister && (
            <form className="br-composer" onSubmit={ask}>
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={8000}
                placeholder="Present a problem, ask for an assessment, or challenge a recommendation" aria-label="Message to the board" />
              <button className="primary-button" disabled={!!running || !draft.trim()}>{running ? "In discussion…" : "Put to the board"}</button>
            </form>
          )}
        </div>

        <aside className="br-room-side">
          <section>
            <h3>Present ({invited.length})</h3>
            {invited.map((p) => { const a = agentOf(ctx, p.agent_id); return <p key={p.id} className="br-side-line">{a?.display_name}</p>; })}
            {unavailable.length > 0 && <>
              <h4>Unavailable</h4>
              {unavailable.map((p) => (
                <p key={p.id} className="br-side-line br-muted">{agentOf(ctx, p.agent_id)?.display_name} — {p.unavailability_reason}
                  {p.suggested_alternative_agent_id ? ` Alternative: ${agentOf(ctx, p.suggested_alternative_agent_id)?.display_name}.` : ""}</p>
              ))}
            </>}
          </section>
          {agenda.length > 0 && <section><h3>Agenda</h3><ol className="br-agenda">{agenda.map((a) => <li key={a.id}>{a.title}</li>)}</ol></section>}
          {turns.length > 0 && <section><h3>Discussion turns</h3>{turns.map((t, i) => (
            <p key={t.id} className="br-side-line">#{i + 1} <Pill tone={statusTone(t.status)}>{humanize(t.status)}</Pill> {t.rounds_completed} round(s)
              {t.failed_participants?.length ? ` · ${t.failed_participants.length} did not contribute` : ""}</p>
          ))}</section>}
          {latestMinutes && (
            <section>
              <h3>Minutes v{latestMinutes.version}</h3>
              <p className="br-small">{latestMinutes.summary}</p>
              {latestMinutes.disagreements.length > 0 && <><h4>Disagreements</h4>{latestMinutes.disagreements.map((d, i) => <p key={i} className="br-small">{d.topic}: {d.positions.join(" / ")}</p>)}</>}
              {latestMinutes.outstanding_questions.length > 0 && <><h4>Outstanding questions</h4><ul className="br-small">{latestMinutes.outstanding_questions.map((q, i) => <li key={i}>{q}</li>)}</ul></>}
              {proposedItems.length > 0 && <><h4>Proposed action items</h4>{proposedItems.map((p, i) => (
                <div key={i} className="br-proposal">
                  <p className="br-small">{p.description}</p>
                  <p className="br-small br-muted">{p.assignee_title} · {authorityLabel(p.authority_level)}</p>
                  {ctx.canAdminister && <button className="br-link" onClick={() => void convert(p)}>Convert to task</button>}
                </div>
              ))}</>}
              <p className="br-footnote">Proposed decisions are in the Decision register for your approval.</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

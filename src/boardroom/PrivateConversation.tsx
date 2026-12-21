import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  createActionItem, createConversation, invokeBoardroom, listConversationMessages, listConversations,
  postConversationMessage, updateConversation, type Conversation, type ConversationMessage, type ExecutiveAgent,
} from "../lib/boardroom";
import { errorText, fmtDateTime, type BoardroomCtx } from "./shared";

type Proposed = { description: string; acceptance_criteria: string; authority_level: number };

export function PrivateConversation({ ctx, agent }: { ctx: BoardroomCtx; agent: ExecutiveAgent }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [waiting, setWaiting] = useState(false);

  const loadConversations = useCallback(async () => {
    try { setConversations(await listConversations(ctx.portfolioId, agent.id)); }
    catch (e) { ctx.notify(errorText(e), "error"); }
  }, [ctx, agent.id]);
  const loadMessages = useCallback(async (id: string) => {
    try { setMessages(await listConversationMessages(id)); } catch (e) { ctx.notify(errorText(e), "error"); }
  }, [ctx]);

  useEffect(() => { void loadConversations(); }, [loadConversations]);
  useEffect(() => { if (activeId) void loadMessages(activeId); else setMessages([]); }, [activeId, loadMessages]);

  const visible = useMemo(() => conversations.filter((c) => (showArchived ? true : !c.archived_at) && c.title.toLowerCase().includes(search.toLowerCase())), [conversations, search, showArchived]);
  const active = conversations.find((c) => c.id === activeId);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setWaiting(true);
    try {
      let id = activeId;
      if (!id) {
        id = await createConversation(ctx.portfolioId, agent.id, ctx.userId, text.slice(0, 80));
        setActiveId(id);
        await loadConversations();
      }
      const messageId = await postConversationMessage(ctx.portfolioId, id, ctx.userId, text);
      setDraft("");
      await loadMessages(id);
      const res = await invokeBoardroom({ action: "conversation_reply", conversation_id: id, message_id: messageId });
      if (!res.ok) ctx.notify(`${agent.title} did not respond: ${res.error.replace(/_/g, " ")}.`, "error");
      await loadMessages(id);
      await ctx.reload();
    } catch (e) {
      ctx.notify(errorText(e), "error");
    } finally {
      setWaiting(false);
    }
  };

  const exportConversation = () => {
    if (!active) return;
    const text = [`# ${active.title}`, `${agent.display_name} — exported ${new Date().toISOString()}`, "",
      ...messages.map((m) => `## ${m.speaker_kind === "founder" ? "Founder" : m.speaker_kind === "agent" ? agent.title : "System"} · ${m.created_at}\n\n${m.content}\n`)].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${active.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "conversation"}.md`; a.click();
    URL.revokeObjectURL(url);
  };

  const convert = async (p: Proposed) => {
    try {
      await createActionItem({ portfolioId: ctx.portfolioId, companyId: agent.company_id, description: p.description, acceptanceCriteria: p.acceptance_criteria,
        assignedAgentId: agent.id, conversationId: activeId, authorityLevel: p.authority_level });
      ctx.notify(p.authority_level >= 3 ? "Action item created and sent for approval." : "Action item created.");
      await ctx.reload();
    } catch (e) { ctx.notify(errorText(e), "error"); }
  };

  return (
    <section className="br-conversation" aria-label={`Private conversation with ${agent.title}`}>
      <div className="br-conversation-side">
        <div className="br-conversation-head"><h3>Private conversations</h3><button className="br-link" onClick={() => setActiveId(null)}>New</button></div>
        <input className="br-search" placeholder="Search conversations" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search conversations" />
        <label className="br-check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
        {visible.map((c) => (
          <button key={c.id} className={`br-conv-item ${c.id === activeId ? "active" : ""}`} onClick={() => setActiveId(c.id)}>
            <span>{c.title}</span><small>{c.archived_at ? "Archived" : fmtDateTime(c.updated_at)}</small>
          </button>
        ))}
        {!visible.length && <p className="br-muted">No conversations yet.</p>}
      </div>

      <div className="br-conversation-main">
        {active && (
          <div className="br-conversation-tools">
            <button className="br-link" onClick={async () => { const t = window.prompt("Rename conversation", active.title); if (t?.trim()) { await updateConversation(active.id, { title: t.trim() }).catch((e) => ctx.notify(errorText(e), "error")); await loadConversations(); } }}>Rename</button>
            <button className="br-link" onClick={async () => { await updateConversation(active.id, { archived_at: active.archived_at ? null : new Date().toISOString() }).catch((e) => ctx.notify(errorText(e), "error")); await loadConversations(); }}>{active.archived_at ? "Restore" : "Archive"}</button>
            <button className="br-link" onClick={exportConversation}>Export</button>
          </div>
        )}
        <div className="br-transcript" aria-live="polite">
          {!activeId && <p className="br-muted">Start a private conversation with the {agent.title}. Only you can see it; other executives never receive it.</p>}
          {messages.map((m) => (
            <article key={m.id} className={`br-msg br-msg-${m.speaker_kind}`}>
              <header><strong>{m.speaker_kind === "founder" ? "You" : m.speaker_kind === "agent" ? agent.title : "System"}</strong><small>{fmtDateTime(m.created_at)}</small></header>
              <div className="br-msg-body">{m.content}</div>
              {m.speaker_kind === "agent" && Array.isArray(m.structured?.proposed_actions) && (m.structured.proposed_actions as Proposed[]).length > 0 && (
                <div className="br-proposals">
                  {(m.structured.proposed_actions as Proposed[]).map((p, i) => (
                    <div key={i} className="br-line"><span>[L{p.authority_level}] {p.description}</span><button className="br-link" onClick={() => void convert(p)}>Convert to task</button></div>
                  ))}
                </div>
              )}
            </article>
          ))}
          {waiting && <p className="br-muted" role="status">Waiting for the {agent.title}…</p>}
        </div>
        {!active?.archived_at && (
          <form className="br-composer" onSubmit={send}>
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Message the ${agent.title}`} rows={3} maxLength={8000} aria-label="Message" />
            <button className="primary-button" disabled={waiting || !draft.trim()}>{waiting ? "Sending…" : "Send"}</button>
          </form>
        )}
      </div>
    </section>
  );
}

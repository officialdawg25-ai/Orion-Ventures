import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Mic, MicOff, Send, Volume2, VolumeX } from "lucide-react";
import {
  createTaskFromProposal, getSettings, getSituation, installCore, listMessages, listThreads, newClientId, sendToCore, suspendAllAgents,
  type CoreMessage, type CoreSettings, type CoreThread, type ProposedAction, type Situation,
} from "../lib/core";
import { useVoice } from "./voice";
import { AgentCommand, CoreSettingsView, MemoryView, ReportsView, SituationView } from "./CoreViews";
import { ExecutableActions, Integrations, MailAndCalendar, PhoneAndAlerts } from "./RigelViews";
import "./core.css";

export type CoreView = "intelligence" | "situation" | "agents" | "reports" | "memory" | "settings";
const VIEWS: { key: CoreView; label: string }[] = [
  { key: "intelligence", label: "Intelligence" },
  { key: "situation", label: "Situational awareness" },
  { key: "agents", label: "Agent command" },
  { key: "reports", label: "Reports" },
  { key: "memory", label: "Corporate memory" },
  { key: "settings", label: "Settings" },
];

export const ROLE_TITLES: Record<string, string> = {
  "orion.group_ceo": "Group CEO", "orion.group_cfo": "Group CFO", "orion.group_coo": "Group COO", "orion.group_cto": "Group CTO",
  "orion.group_strategy": "Strategy", "orion.group_intelligence": "Research & Intelligence", "orion.group_risk": "Legal & Compliance",
  "orion.group_comms": "Communications",
};
const INTENT_LABELS: Record<string, string> = {
  greeting: "Greeting", briefing: "Executive briefing", situation: "Situation report", technical: "Technical investigation",
  financial: "Financial question", legal: "Legal & compliance", research: "Research", communications: "Communications",
  operations: "Operations review", coordinate: "Coordination", approvals: "Approvals", alerts: "Risk & alerts",
  capability: "Cross-company capability", remember: "Recording to memory", recall: "Recalling memory", stop: "Stop request", general: "Open question",
};
const SOURCE_LABEL: Record<CoreMessage["answered_from"], string> = {
  records: "From records", model: "Analysed · grounded in records", refused: "Refused", failed: "Analysis failed · records only",
};

export type CoreCtx = {
  portfolioId: string; userId: string; role: string | null; isAdmin: boolean; isOwner: boolean;
  settings: CoreSettings | null; situation: Situation | null; reload: () => Promise<void>; notify: (m: string, kind?: "ok" | "error") => void;
};

export default function CommandCentre({ portfolioId, userId, role }: { portfolioId: string; userId: string; role: string | null }) {
  const [view, setView] = useState<CoreView>("intelligence");
  const [settings, setSettings] = useState<CoreSettings | null>(null);
  const [situation, setSituation] = useState<Situation | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ message: string; kind: "ok" | "error" } | null>(null);
  const isOwner = role === "owner";
  const isAdmin = isOwner || role === "admin";

  const reload = useCallback(async () => {
    try {
      const [s, sit] = await Promise.all([getSettings(portfolioId), getSituation(portfolioId)]);
      setSettings(s); setSituation(sit); setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The intelligence core could not be loaded. Confirm its migration is installed.");
    } finally { setLoaded(true); }
  }, [portfolioId]);
  useEffect(() => { void reload(); }, [reload]);

  const notify = useCallback((message: string, kind: "ok" | "error" = "ok") => {
    setToast({ message, kind });
    setTimeout(() => setToast(null), 5000);
  }, []);
  const ctx: CoreCtx = { portfolioId, userId, role, isAdmin, isOwner, settings, situation, reload, notify };

  if (!loaded) return <div className="cc-shell"><p className="cc-muted" role="status">Connecting to the intelligence core…</p></div>;
  if (error) return <div className="cc-shell"><div className="cc-panel cc-error" role="alert">{error}</div></div>;
  if (!situation?.subsidiaries.length) {
    return (
      <div className="cc-shell">
        <section className="cc-install">
          <p className="cc-kicker">ORION INTELLIGENCE CORE</p>
          <h2>Install the intelligence core</h2>
          <p>Installing registers Orion's eight subsidiaries (Orion Ventures, VYBE, Learnora, Noctra Hours, DAWG Clothing, CozyWash, Ocean Breeze and AI Pulse Grow) with the infrastructure found in the audit, and adds the Group CTO and Communications executives.</p>
          <p>Every subsidiary starts <strong>unmonitored with health unknown</strong>. Nothing connects to a subsidiary's own database. The core answers from records, and analysis needs the model gateway.</p>
          {isOwner ? (
            <button className="cc-primary" onClick={async () => {
              try { await installCore(portfolioId); notify("Intelligence core installed."); await reload(); }
              catch (e) { notify(e instanceof Error ? e.message : "Installation failed.", "error"); }
            }}>Install intelligence core</button>
          ) : <p className="cc-muted">Only the portfolio owner can install it.</p>}
        </section>
      </div>
    );
  }

  return (
    <div className="cc-shell">
      <header className="cc-header">
        <div>
          <p className="cc-kicker">ORION VENTURES · EXECUTIVE INTELLIGENCE</p>
          <h2 className="cc-title">{settings?.assistant_name ?? "RIGEL"}</h2>
        </div>
        <AutonomyBadge level={settings?.autonomy_level ?? 1} />
      </header>
      <nav className="cc-tabs" role="tablist" aria-label="Command centre">
        {VIEWS.map((v) => (
          <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setView(v.key)}>
            {v.label}
            {v.key === "situation" && situation.alerts.length ? <span className="cc-count">{situation.alerts.length}</span> : null}
          </button>
        ))}
      </nav>
      {view === "intelligence" && <Intelligence ctx={ctx} onNavigate={setView} />}
      {view === "situation" && <><SituationView ctx={ctx} /><Integrations ctx={ctx} /></>}
      {view === "agents" && <><AgentCommand ctx={ctx} /><ExecutableActions ctx={ctx} /></>}
      {view === "reports" && <ReportsView ctx={ctx} />}
      {view === "memory" && <MemoryView ctx={ctx} />}
      {view === "settings" && <><CoreSettingsView ctx={ctx} /><PhoneAndAlerts ctx={ctx} /><MailAndCalendar ctx={ctx} /></>}
      {toast && <div className={`cc-toast ${toast.kind}`} role="status">{toast.message}</div>}
    </div>
  );
}

function AutonomyBadge({ level }: { level: number }) {
  const label = level === 3 ? "Level 3 · bounded autonomy" : level === 2 ? "Level 2 · supervised execution" : "Level 1 · advisory";
  return <span className={`cc-autonomy l${level}`} title="Autonomy level, set in Settings">{label}</span>;
}

type CoreState = "idle" | "listening" | "thinking" | "speaking";

export function CoreOrb({ state, label }: { state: CoreState; label: string }) {
  return (
    <div className={`cc-orb ${state}`} role="img" aria-label={`Intelligence core: ${label}`}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <radialGradient id="cc-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#dfe9ff" stopOpacity="0.95" />
            <stop offset="35%" stopColor="#5b8cff" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#5b8cff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle className="cc-orb-halo" cx="100" cy="100" r="92" />
        <circle className="cc-orb-ring r1" cx="100" cy="100" r="78" />
        <circle className="cc-orb-ring r2" cx="100" cy="100" r="64" />
        <circle className="cc-orb-ring r3" cx="100" cy="100" r="50" />
        <g className="cc-orb-ticks">
          {Array.from({ length: 48 }, (_, i) => (
            <line key={i} x1="100" y1="12" x2="100" y2={i % 4 === 0 ? 20 : 16} transform={`rotate(${i * 7.5} 100 100)`} />
          ))}
        </g>
        <circle className="cc-orb-core" cx="100" cy="100" r="34" fill="url(#cc-core-glow)" />
        <circle className="cc-orb-pupil" cx="100" cy="100" r="9" />
      </svg>
      <span className="cc-orb-label">{label}</span>
    </div>
  );
}

function Intelligence({ ctx, onNavigate }: { ctx: CoreCtx; onNavigate: (v: CoreView) => void }) {
  const [threads, setThreads] = useState<CoreThread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CoreMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [voiceOut, setVoiceOut] = useState(() => localStorage.getItem("orion-core-voice-out") !== "off");
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [consented, setConsented] = useState(() => localStorage.getItem("orion-core-mic-consent") === "yes");
  const [gateway, setGateway] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const sendRef = useRef<(text: string, channel: "text" | "voice") => Promise<void>>(async () => {});

  const s = ctx.settings;
  const voice = useVoice({
    lang: s?.language ?? "en-ZA", rate: Number(s?.voice_rate ?? 1), voiceName: s?.voice_name ?? "",
    wakeWord: s?.wake_word ?? "rigel", wakeEnabled, onFinal: (text) => void sendRef.current(text, "voice"),
  });

  useEffect(() => { void listThreads(ctx.portfolioId).then(setThreads).catch(() => setThreads([])); }, [ctx.portfolioId]);
  // A thread created by sending already has its messages loaded; only a thread the founder opens is fetched.
  const ownThread = useRef<string | null>(null);
  useEffect(() => {
    if (!threadId) { setMessages([]); return; }
    if (ownThread.current === threadId) return;
    void listMessages(threadId).then(setMessages).catch(() => ctx.notify("This conversation could not be loaded.", "error"));
  }, [threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { endRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" }); }, [messages.length, busy]);

  const send = useCallback(async (text: string, channel: "text" | "voice") => {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    const clientMessageId = newClientId();
    const optimistic: CoreMessage = {
      id: `local-${clientMessageId}`, thread_id: threadId ?? "", role: "founder", content: message, spoken: "", channel, intent: "",
      subsidiary_codes: [], routed_roles: [], answered_from: "records", evidence: [], proposed_actions: [], uncertainties: [], model_run_id: null,
      created_at: new Date().toISOString(),
    };
    setMessages((m) => [...m, optimistic]);
    setDraft("");
    let res = await sendToCore({ portfolioId: ctx.portfolioId, threadId, message, channel, clientMessageId });
    // One retry on a transient failure; the client id makes it safe (the server answers once).
    if (!res.ok && /unreachable|fetch|network|timeout|5\d\d/i.test(res.error)) {
      await new Promise((r) => setTimeout(r, 1200));
      res = await sendToCore({ portfolioId: ctx.portfolioId, threadId, message, channel, clientMessageId });
    }
    setBusy(false);
    if (!res.ok) {
      setMessages((m) => m.map((x) => (x.id === optimistic.id ? { ...x, uncertainties: [`Not delivered: ${res.error}`] } : x)));
      ctx.notify(res.error === "access_denied" ? "You are not a member of this portfolio." : `The core could not be reached (${res.error}). Your message was not answered.`, "error");
      return;
    }
    const data = res.data as { thread_id?: string; message: CoreMessage | null; model_gateway?: string };
    if (!data.thread_id) {
      setMessages((m) => m.map((x) => (x.id === optimistic.id ? { ...x, uncertainties: ["Not answered: the server returned no conversation."] } : x)));
      return;
    }
    setGateway(data.model_gateway ?? null);
    if (!threadId) {
      ownThread.current = data.thread_id;
      setThreadId(data.thread_id);
      void listThreads(ctx.portfolioId).then(setThreads).catch(() => {});
    }
    const fresh = await listMessages(data.thread_id!).catch(() => null);
    if (fresh) setMessages(fresh);
    else if (data.message) setMessages((m) => [...m, data.message!]);
    if (data.message && voiceOut && (channel === "voice" || localStorage.getItem("orion-core-voice-always") === "yes")) voice.speak(data.message.spoken || data.message.content);
    if (data.message?.intent === "remember") void ctx.reload();
  }, [busy, ctx, threadId, voice, voiceOut]);
  useEffect(() => { sendRef.current = send; }, [send]);

  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(draft, "text"); };
  const last = [...messages].reverse().find((m) => m.role === "core");
  const state: CoreState = voice.listening ? "listening" : busy ? "thinking" : voice.speaking ? "speaking" : "idle";
  const stateLabel = { idle: wakeEnabled && voice.listening ? "Waiting for the wake word" : "Standing by", listening: wakeEnabled ? `Listening for “${s?.wake_word ?? "rigel"}”` : "Listening", thinking: "Working", speaking: "Speaking" }[state];
  const activeAgents = (last?.routed_roles ?? []).map((r) => ROLE_TITLES[r] ?? r);

  const micToggle = () => {
    if (voice.listening) { voice.stop(); return; }
    if (!consented) return;
    voice.start();
  };

  return (
    <div className="cc-intel">
      <aside className="cc-threads" aria-label="Conversations">
        <button className="cc-ghost" onClick={() => { setThreadId(null); setMessages([]); }}>New conversation</button>
        <ul>
          {threads.map((t) => (
            <li key={t.id}><button className={t.id === threadId ? "active" : ""} onClick={() => setThreadId(t.id)}>{t.title}</button></li>
          ))}
          {!threads.length && <li className="cc-muted">No conversations yet.</li>}
        </ul>
      </aside>

      <section className="cc-stage">
        <CoreOrb state={state} label={stateLabel} />
        <dl className="cc-telemetry">
          <div><dt>Active agents</dt><dd>{activeAgents.length ? activeAgents.join(" · ") : "—"}</dd></div>
          <div><dt>Current task</dt><dd>{busy ? "Interpreting your instruction" : last ? INTENT_LABELS[last.intent] ?? last.intent : "—"}</dd></div>
          <div><dt>Execution</dt><dd>{busy ? "Executing" : last ? SOURCE_LABEL[last.answered_from] : "—"}</dd></div>
          <div><dt>Analysis</dt><dd>{gateway === "configured" ? "Model gateway online" : gateway === "not_configured" ? "Records only · gateway not configured" : "—"}</dd></div>
        </dl>
        {!consented && voice.canListen && (
          <div className="cc-consent">
            <p>Voice input uses your browser's speech recognition. In Chrome and Edge your audio is sent to the browser maker's speech service to be transcribed. The microphone runs only while the indicator is lit.</p>
            <button className="cc-ghost" onClick={() => { localStorage.setItem("orion-core-mic-consent", "yes"); setConsented(true); }}>I understand, enable voice</button>
          </div>
        )}
        <div className="cc-voicebar">
          <button className={`cc-mic ${voice.listening ? "on" : ""}`} onClick={micToggle} disabled={!voice.canListen || !consented}
            aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak to the core"}>
            {voice.listening ? <MicOff size={20} /> : <Mic size={20} />}
          </button>
          <button className="cc-ghost cc-icon" onClick={() => { const v = !voiceOut; setVoiceOut(v); localStorage.setItem("orion-core-voice-out", v ? "on" : "off"); if (!v) voice.cancelSpeech(); }}
            aria-pressed={voiceOut} aria-label={voiceOut ? "Mute spoken replies" : "Speak replies"} disabled={!voice.canSpeak}>
            {voiceOut ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </button>
          <label className="cc-wake">
            <input type="checkbox" checked={wakeEnabled} disabled={!voice.canListen || !consented}
              onChange={(e) => { setWakeEnabled(e.target.checked); if (voice.listening) voice.stop(); }} />
            Wake word “{s?.wake_word ?? "rigel"}”
          </label>
          {voice.listening && <span className="cc-live" aria-live="polite"><span className="cc-dot" /> Microphone on</span>}
        </div>
        {!voice.canListen && <p className="cc-muted cc-small">Voice input is not available in this browser; type instead.</p>}
        {voice.error && <p className="cc-warn cc-small" role="alert">{voice.error}</p>}
        {voice.interim && <p className="cc-interim" aria-live="polite">{voice.interim}</p>}
      </section>

      <section className="cc-conversation" aria-label="Conversation">
        <div className="cc-log" aria-live="polite">
          {!messages.length && (
            <div className="cc-suggest">
              <p className="cc-muted">Try:</p>
              {["Good morning, Rigel.", "Give me today's executive briefing.", "Walk me through the infrastructure warning.", "How is VYBE performing?", "Can Noctra Hours help solve the issue?"].map((q) => (
                <button key={q} className="cc-chip" onClick={() => void send(q, "text")}>{q}</button>
              ))}
            </div>
          )}
          {messages.map((m) => <MessageView key={m.id} m={m} ctx={ctx} onNavigate={onNavigate} onSpeak={() => voice.speak(m.spoken || m.content)} />)}
          {busy && <p className="cc-thinking" role="status">Working…</p>}
          <div ref={endRef} />
        </div>
        <form className="cc-input" onSubmit={onSubmit}>
          <label htmlFor="cc-message" className="cc-sr">Message the intelligence core</label>
          <input id="cc-message" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Ask ${s?.assistant_name ?? "the core"}…`} maxLength={4000} autoComplete="off" />
          <button type="submit" className="cc-primary cc-icon" disabled={busy || !draft.trim()} aria-label="Send"><Send size={18} /></button>
        </form>
      </section>
    </div>
  );
}

function MessageView({ m, ctx, onNavigate, onSpeak }: { m: CoreMessage; ctx: CoreCtx; onNavigate: (v: CoreView) => void; onSpeak: () => void }) {
  const [created, setCreated] = useState<Record<number, string>>({});
  const html = useMemo(() => renderLite(m.content), [m.content]);
  if (m.role === "founder") {
    return <div className="cc-msg founder"><p>{m.content}</p>{m.uncertainties.length ? <p className="cc-warn cc-small">{m.uncertainties[0]}</p> : null}</div>;
  }
  const act = async (p: ProposedAction, i: number) => {
    if (p.kind === "enable_monitoring") { onNavigate("situation"); return; }
    if (p.kind === "suspend_agents") {
      if (!window.confirm("Suspend every agent in the group? They stay suspended until you resume them.")) return;
      const r = await suspendAllAgents(ctx.portfolioId);
      ctx.notify(r.ok ? `${String(r.data.suspended ?? 0)} agents suspended.` : `Not suspended: ${r.error}`, r.ok ? "ok" : "error");
      if (r.ok) setCreated((c) => ({ ...c, [i]: "Suspended" }));
      return;
    }
    const r = await createTaskFromProposal(ctx.portfolioId, m.id, i);
    if (r.ok) {
      setCreated((c) => ({ ...c, [i]: r.data.needs_approval ? "Created · waiting for approval" : "Created" }));
      ctx.notify(r.data.needs_approval ? "Task created. It needs your approval before it starts." : "Task created in the boardroom.");
    } else ctx.notify(`Task not created: ${String(r.detail?.detail ?? r.error)}`, "error");
  };
  return (
    <div className="cc-msg core">
      <div className="cc-msg-meta">
        <span className={`cc-source ${m.answered_from}`}>{SOURCE_LABEL[m.answered_from]}</span>
        {m.routed_roles.length ? <span>{m.routed_roles.map((r) => ROLE_TITLES[r] ?? r).join(" · ")}</span> : null}
        <button className="cc-link" onClick={onSpeak} aria-label="Read this answer aloud">Read aloud</button>
      </div>
      <div className="cc-msg-body" dangerouslySetInnerHTML={{ __html: html }} />
      {m.uncertainties.length > 0 && (
        <ul className="cc-uncertain" aria-label="What I cannot confirm">{m.uncertainties.map((u, i) => <li key={i}>{u}</li>)}</ul>
      )}
      {m.evidence.length > 0 && (
        <details className="cc-evidence"><summary>Evidence ({m.evidence.length})</summary>
          <ul>{m.evidence.map((e) => <li key={e.id}><span className="cc-tag">{e.type.replace("_", " ")}</span> {e.label}</li>)}</ul>
        </details>
      )}
      {m.proposed_actions.length > 0 && (
        <div className="cc-proposals">
          {m.proposed_actions.map((p, i) => (
            <div key={i} className="cc-proposal">
              <div>
                <span className="cc-tag">Proposed · L{p.authority_level}{p.authority_level >= 3 ? " · needs approval" : ""}</span>
                <p>{p.description}</p>
                <p className="cc-muted cc-small">Owner: {ROLE_TITLES[p.role_key] ?? p.role_key}{p.subsidiary_code ? ` · ${p.subsidiary_code}` : ""}. {p.reason}</p>
              </div>
              {created[i] ? <span className="cc-done">{created[i]}</span> : (
                <button className="cc-ghost" onClick={() => void act(p, i)} disabled={(p.kind === "suspend_agents") && !ctx.isAdmin}>
                  {p.kind === "enable_monitoring" ? "Open situational awareness" : p.kind === "suspend_agents" ? "Suspend all agents" : "Create task"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Minimal, safe markdown: escape everything, then bold and bullet lists only. */
export function renderLite(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const lines = esc.split("\n");
  const out: string[] = [];
  let inList = false;
  for (const line of lines) {
    const bullet = /^\s*-\s+(.*)$/.exec(line);
    const formatted = (bullet ? bullet[1] : line).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\s)_([^_\s][^_]*?)_(?=[\s.,:;]|$)/g, "$1<em>$2</em>"); // italics only between spaces, so snake_case survives
    if (bullet) { if (!inList) { out.push("<ul>"); inList = true; } out.push(`<li>${formatted}</li>`); continue; }
    if (inList) { out.push("</ul>"); inList = false; }
    if (formatted.trim()) out.push(`<p>${formatted}</p>`);
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

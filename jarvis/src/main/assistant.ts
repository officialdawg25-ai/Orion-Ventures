// Turns what was heard into actions and replies. Voice and gestures meet here.
import type { ActionEngine, Approver, Execution, Source } from "../core/engine";
import { restrictedReason } from "../core/engine";
import { soundsLike } from "../core/hearing";
import { parse, stripWake, clean, type Parsed, type UiCommand } from "../core/intents";
import type { Ai } from "./ai";
import { overlap, Talk, withoutEcho } from "../core/desk/talk";
import type { Presenter } from "../core/desk/presenter";

export type Phase = "idle" | "listening" | "thinking" | "executing" | "approval" | "presenting";
export type Turn = { id: number; role: "user" | "assistant" | "note"; text: string; at: number; via?: Source; ms?: number };
export type AssistantDeps = {
  /** Is there an app with this name? Lets a misheard "open ..." be recognised as misheard. */
  knowsApp?: (name: string) => Promise<boolean>;
  engine: ActionEngine; ai: Ai | null; aiEnabled: () => boolean; honorific: () => string;
  /** Speaks one sentence. `spoke(id)` has to be called when it has been said. */
  say: (text: string, id: number) => void; hush: () => void; ui: (c: UiCommand) => Promise<string | null>; activate: (how: string) => void;
  onPhase: (p: Phase) => void; onTurn: (t: Turn) => void; listenFor: (ms: number) => void; followUpMs: () => number; /** Is the conversation meant to go on without the wake word? */ open?: () => boolean; /** Back to waiting for the wake word. */ rest?: () => void; desk?: Presenter; /** Does the user have a set of applications saved under this name? Then "open the engineering workspace" means theirs. */ ownWorkspace?: (name: string) => boolean; voiceActive: () => boolean; onExecuted?: (e: Execution) => void;
  /** Set on a phone. `unavailable` explains, in words, why this device can't do something the computer version can. */
  phone?: { unavailable: (tool: string) => string | null };
};

export class Assistant {
  private seq = 0; private busy = 0; private greetTimer: ReturnType<typeof setTimeout> | null = null; private lastTool: Execution | null = null;
  private talk: Talk; private question = ""; private showing = false;
  constructor(private d: AssistantDeps) { this.talk = new Talk({ say: (t, id) => d.say(t, id), hush: () => d.hush() }); }
  spoke(id: number) { this.talk.ended(id); }
  /** One part of a presentation. */
  speak(text: string) { return this.talk.say(text); }
  quiet() { this.talk.hush(); }
  note(text: string) { this.turn("assistant", text); }
  presenting(on: boolean) { this.showing = on; this.phase(); }
  /** Keeps the conversation going. */
  stay() { this.d.listenFor(this.d.followUpMs()); }
  /** Something else matters more now. Talking, showing and thinking stop; what was said and shown is kept. */
  interrupt() { this.talk.hush(); this.d.desk?.interrupt(); this.d.ai?.cancel(); this.phase(); }
  private sir() { const h = this.d.honorific(); return h ? `, ${h}` : ""; }
  private turn(role: Turn["role"], text: string, extra: Partial<Turn> = {}) { this.d.onTurn({ id: ++this.seq, role, text, at: Date.now(), ...extra }); }
  private say(text: string, extra: Partial<Turn> = {}) { if (!text) return; this.turn("assistant", text, extra); void this.talk.say(text); }
  private phase() { this.d.onPhase(this.d.engine.pending() ? "approval" : this.busy ? "executing" : this.showing ? "presenting" : "idle"); }

  /** Called from the engine whenever an execution changes. */
  onExecution(e: Execution) {
    if (e.status === "awaiting_approval") {
      const how = e.risk === 3 ? `This one needs a clear yes. Say confirm ${e.confirmWord}, or pinch and hold approve.` : `Shall I go ahead${this.sir()}?`;
      this.d.desk?.interrupt(); this.question = `${e.title}. ${how}`; this.say(this.question); this.d.listenFor(Math.max(0, (e.expiresAt ?? 0) - Date.now()));
    }
    this.phase();
  }

  /** The wake word was heard. The command may still be on its way in the same breath. */
  wake() { this.talk.hush(); this.d.desk?.interrupt(); this.d.activate("voice"); if (!this.busy && !this.d.engine.pending()) this.d.onPhase("listening"); }

  /** Somebody came into view. Nothing is known about who, so nothing is said that assumes it. */
  arrived() { if (this.busy || this.d.engine.pending() || Date.now() - this.met < 60000) return; this.met = Date.now(); this.d.activate("presence"); this.say(`Welcome back${this.sir()}.`); this.d.listenFor(12000); }
  private met = -1e9;

  approve(via: Approver, spoken = ""): void {
    const p = this.d.engine.pending(); if (!p) return;
    const no = this.d.engine.approve(p.id, via, spoken);
    if (no && !no.startsWith("Too soon")) this.say(no); else if (!no) this.talk.hush();
    this.phase();
  }
  reject(): void { const p = this.d.engine.pending(); if (p) this.d.engine.deny(p.id); this.phase(); }

  /** Commands from the interface or a gesture. No speech unless something went wrong, because the user sees the result. */
  async run(tool: string, args: unknown, source: Source): Promise<Execution> {
    // Reading data for a panel is not something the assistant is seen to be doing.
    if (this.d.engine.tools.get(tool)?.readOnly) return this.d.engine.request(tool, args, source);
    this.busy++; this.phase();
    try { const e = await this.d.engine.request(tool, args, source); this.d.onExecuted?.(e); if (e.risk > 1 || e.status === "failed") this.say(e.result ?? ""); return e; } finally { this.busy--; this.phase(); }
  }

  /** A sentence that means nothing may be a known one, misheard. With an AI connected only near-identical sounds count, because the AI can answer the rest. */
  private async reheard(text: string, p: Parsed): Promise<Parsed> {
    const open = p.kind === "tools" && p.intents.length === 1 && p.intents[0].tool === "app.launch" ? String(p.intents[0].args.name) : null;
    if (p.kind !== "unknown" && !(open && this.d.knowsApp && !(await this.d.knowsApp(open).catch(() => true)))) return p;
    const phone = !!this.d.phone, read = (s: string) => parse(s, { phone }), key = (s: string) => JSON.stringify(read(s));
    const s = soundsLike(text, phone, (a, b) => key(a) === key(b), this.d.ai?.ready && this.d.aiEnabled() ? 0.15 : 0.3);
    return s ? read(s) : p;
  }

  async hear(text: string, source: Source = "voice"): Promise<void> {
    // With an open conversation the microphone also hears JARVIS himself. Only what is left after taking that away was said by somebody.
    const own = this.talk.heard; if (source === "voice" && own && own !== this.question) { text = withoutEcho(text, own, this.talk.speaking); if (!text) return; }
    // JARVIS must never answer his own question. An answer adds words of its own or is shorter than the question's.
    if (source === "voice" && own && own === this.question && text.trim().split(/\s+/).length > 3 && overlap(text, own) >= 0.75) return;
    const t0 = Date.now(); if (this.greetTimer) { clearTimeout(this.greetTimer); this.greetTimer = null; }
    const pending = this.d.engine.pending(), { addressed, rest } = stripWake(text);
    let p = parse(rest, { pending: !!pending, phone: !!this.d.phone });
    const desk = this.d.desk, open = !!this.d.open?.(), ai = !!this.d.ai?.ready && this.d.aiEnabled(), found = desk && !pending ? desk.understand(rest) : null, theirs = found?.t === "workspace" && p.kind === "tools" && p.intents[0]?.tool === "workspace.open" && !!this.d.ownWorkspace?.(String(p.intents[0].args.name)), wants = theirs ? null : found, show = wants && (wants.t !== "continue" || desk!.canContinue || p.kind === "unknown") && p.kind !== "stop" ? wants : null;
    if (source === "voice" && !pending && !show && !addressed && p.kind === "unknown") p = await this.reheard(rest, p);
    // Half-heard pieces of JARVIS's own sentence must never move anything.
    if (source === "voice" && !pending && this.talk.speaking && !addressed && !show && p.kind !== "stop" && p.kind !== "unknown" && overlap(rest, own) >= 0.5) return;
    // Talk in the room that means nothing to JARVIS doesn't stop him, and isn't answered.
    if (source === "voice" && open && !addressed && !pending && !show && p.kind === "unknown" && !ai && !restrictedReason(rest)) { if (this.showing || this.talk.speaking) return; this.turn("user", text, { via: source }); this.turn("note", "I didn't recognise a request in that."); return; }
    if (!pending) this.interrupt();
    if (rest || addressed) this.turn("user", text, { via: source });

    if (p.kind === "approve") { this.approve("voice", p.text); return; }
    if (p.kind === "reject") { this.talk.hush(); this.reject(); this.say(`Very well${this.sir()}. Cancelled.`); return; }
    if (p.kind === "stop") { this.interrupt(); this.reject(); this.stay(); this.phase(); return; }
    if (open && /^(?:that'?s all|that is all|that will be all|that'?ll be all|we'?re done|end (?:the |this )?conversation|stand down|stand by)(?: (?:for now|thanks|thank you))?[.!]?$/i.test(rest)) { this.say(`Very well${this.sir()}. Say Jarvis when you need me.`); this.d.rest?.(); this.phase(); return; }
    if (p.kind === "greeting") {
      this.d.activate("voice"); this.d.listenFor(9000); this.d.onPhase("listening");
      const home = /home/.test(rest); const reply = () => this.say(home ? `Welcome home${this.sir()}.` : rest ? `At your service${this.sir()}.` : `Yes${this.sir()}?`);
      // "Jarvis ... open Chrome": do not talk over a command that is already being spoken.
      if (rest) reply(); else this.greetTimer = setTimeout(() => { if (!this.d.voiceActive()) reply(); }, 650);
      return;
    }
    const bad = restrictedReason(rest);
    if (bad) { this.say(this.d.engine.blocked(rest.slice(0, 120), bad, source).result!); return; }

    if (show && show.t !== "export") {
      this.d.activate("voice"); this.d.onPhase("thinking"); this.stay();
      try { await desk!.handle(show, rest); } catch (e) { this.say(`Sorry${this.sir()}, ${e instanceof Error ? e.message : String(e)}.`); }
      this.stay(); this.phase(); return;
    }
    if (show) p = { kind: "tools", intents: [{ tool: "desk.export", args: {} }] };
    this.busy++; this.d.onPhase("thinking");
    try {
      if (source === "voice") p = await this.reheard(rest, p);
      if (p.kind === "ui") { if (p.command.type === "clear") desk?.clear(); const r = await this.d.ui(p.command); if (r) this.say(r, { ms: Date.now() - t0 }); }
      else if (p.kind === "tools") {
        const said: string[] = [];
        for (const i of p.intents) { const no = this.d.phone?.unavailable(i.tool); if (no) { said.push(no); continue; } const e = await this.d.engine.request(i.tool, i.args, source); this.lastTool = e; this.d.onExecuted?.(e); if (e.result) said.push(e.result); if (["denied", "expired", "failed", "blocked"].includes(e.status)) break; }
        this.say(said.join(" "), { ms: Date.now() - t0 });
      } else if (this.d.ai && ai) {
        const n = this.lastTool; this.lastTool = null;
        // The first sentence is spoken while the rest is still being written.
        let first = 0; const speak = (s: string) => { void this.talk.say(s, first > 0); first ||= Date.now(); }, on = desk?.summary(), note = [n ? `the last direct command was "${n.title}", status ${n.status}: ${n.result}` : "", on ?? ""].filter(Boolean).join("; ");
        const r = await this.d.ai.ask(rest, note || undefined, !!n && !!this.d.engine.tools.get(n.tool)?.untrusted, speak);
        for (const e of r.executions) this.d.onExecuted?.(e);
        if (r.text) this.turn("assistant", r.text, { ms: (first || Date.now()) - t0 }); if (!first && r.text) void this.talk.say(r.text);
      } else this.say(addressed || source !== "voice" ? "I didn't understand that as a command. Open questions need an AI model, which isn't connected yet." : "Sorry, I didn't catch that.");
      this.stay();
    } catch (e) { this.say(`Sorry${this.sir()}, ${e instanceof Error ? e.message : String(e)}.`); }
    finally { this.busy--; this.phase(); }
  }
}
export { clean };

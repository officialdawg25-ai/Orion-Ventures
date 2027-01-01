// The one controller of a presentation: what is shown, what is said about it, in which order, and what happens when the user interrupts.
import { ALL, business, names } from "./businesses";
import { differences, missing, plan, title, type Cx, type Step } from "./build";
import { applyDesk, emptyDesk, type Account, type Ask, type Desk, type DeskEvent, type Measure, type Shown, type View } from "./types";
import { isRoom, ROOMS, WORDS } from "./places";
import { emptyContext, follow, understand, type Context, type DeskCommand } from "./understand";
import type { Reader } from "./net";

export type PresenterDeps = {
  cx: Cx; reader: Reader; emit: (e: DeskEvent) => void; speak: (text: string) => Promise<boolean>; hush: () => void;
  /** Brings the desk on screen before anything is shown on it. */
  open: () => Promise<unknown>;
  brief: () => boolean; quiet: () => boolean; onActive: (on: boolean) => void; onSay?: (text: string) => void; memory?: { load(): string | null; save(s: string): void };
};
type Loose<T> = T extends unknown ? Omit<T, "n"> : never;

/** Things that can be asked for but that nothing connected can supply. */
const CANNOT = {
  map: "I have no map to show, because no connected source says where anything is.",
  screenshot: "I have no pictures of the companies' apps. Nothing I'm connected to takes them. I can open the site instead, if you say open and its name, then website.",
  forecast: "I can't forecast that. Orion keeps only each company's latest figures, so there is no history to work from, and I won't guess.",
};
export class Presenter {
  desk: Desk = emptyDesk(); context: Context = emptyContext(); active = false;
  private n = 0; private ids = 0; private run = 0; private past: Ask[] = []; private current: string | null = null; private halted: { view: string; seq: number } | null = null; private lastSaid = ""; private asked: { title: string; ask: Ask; at: number }[] = [];
  constructor(private d: PresenterDeps) {
    try { const m = JSON.parse(d.memory?.load() ?? "null"); if (m && Array.isArray(m.recent)) { const ok = (l: unknown) => (Array.isArray(l) ? l.filter((c): c is string => ALL.includes(c)) : []); this.context = { ...emptyContext(), recent: ok(m.recent), days: Number(m.days) >= 1 && Number(m.days) <= 90 ? Number(m.days) : 30 }; this.lastAsked = ok(m.last); if (ok(m.last).length) this.desk = { ...this.desk, suggest: [`Show ${names(ok(m.last).slice(0, 1))}`] }; } } catch { /* start fresh */ }
  }
  private emit(e: Loose<DeskEvent>) { const x = { ...e, n: ++this.n } as DeskEvent; this.desk = applyDesk(this.desk, x); this.d.emit(x); }
  /** Everything as it stands, for an interface that has just connected. */
  snapshot() { this.remember(); this.d.emit({ t: "all", n: this.n, views: this.desk.views, suggest: this.desk.suggest, account: this.desk.account, memory: this.desk.memory }); }
  /** Tells the interface what is remembered, so that the user can see it and take it away. */
  private remember() { this.emit({ t: "memory", memory: { recent: this.context.recent, days: this.context.days, last: this.lastAsked, asked: this.asked, ...this.d.reader.summary() } }); }
  private lastAsked: string[] = [];
  /** Forgets, for good: the subjects, the saved readings, or both. Figures that need the sign-in go with the readings and are read again when asked for. */
  forget(what: "subjects" | "readings" | "all") {
    if (what !== "readings") { this.context = { ...emptyContext() }; this.past = []; this.asked = []; this.lastAsked = []; this.save([]); this.emit({ t: "suggest", items: [] }); } if (what !== "subjects") this.d.reader.forget(); this.remember();
  }
  pin(id: string, on: boolean) { if (this.desk.views.some((v) => v.id === id)) this.emit({ t: "act", view: id, do: on ? "pin" : "unpin" }); }
  setAccount(account: Account) { const lost = this.desk.account.state === "in" && account.state !== "in"; this.emit({ t: "account", account }); if (lost) for (const v of this.desk.views) if (v.sections.some((s) => s.section?.privateFigures || /Orion/.test(s.section?.sources.map((q) => q.name).join() ?? ""))) this.close(v.id); }
  /** Is anything on show? A closed desk keeps its windows, but words like "that" no longer mean them. */
  get open() { return this.visible && this.desk.views.length > 0; }
  visible = false;
  get canContinue() { return !!this.halted; }
  get view(): View | null { return this.desk.views.find((v) => v.id === this.current) ?? this.desk.views.at(-1) ?? null; }
  understand(text: string) { const c = understand(text, this.context, this.open); return c?.t === "offer" && !this.offer ? null : c; }
  /** What the presentation in front offered to look into, if anything. */
  private get offer() { return this.view?.sections.findLast((s) => s.state === "ready" && s.section?.offer)?.section?.offer; }
  /** The interface tells which window the user is working in. */
  select(id: string) { const v = this.desk.views.find((x) => x.id === id); if (!v || id === this.current) return; this.current = id; this.context = { ...this.context, businesses: v.ask.businesses, topic: v.ask.topic, days: v.ask.days, investigating: v.ask.topic === "overview" ? null : v.ask.topic }; }
  close(id: string) { if (this.active && this.current === id) this.interrupt(); this.emit({ t: "act", view: id, do: "close" }); if (this.halted?.view === id) this.halted = null; if (this.current === id) { this.current = null; const v = this.desk.views.at(-1); if (v) this.select(v.id); else this.context = { ...this.context, businesses: [], investigating: null }; } }
  clear() { this.interrupt(); for (const v of this.desk.views.filter((x) => !x.pinned)) this.close(v.id); }

  /** Stops talking and stops every update that belongs to the old question. What is already on show stays. */
  interrupt(): boolean {
    this.run++; if (!this.active) return false; const v = this.view; this.active = false;
    if (v?.state === "presenting") { this.halted = { view: v.id, seq: v.speaking ?? v.sections.find((s) => s.state === "loading")?.seq ?? v.sections.length }; this.emit({ t: "done", view: v.id, state: "interrupted" }); }
    this.d.hush(); this.d.onActive(false); return true;
  }

  async handle(c: DeskCommand, said: string): Promise<void> {
    const v = this.view;
    switch (c.t) {
      case "show": return void (await this.present(c.ask, { said }));
      case "offer": { const o = this.offer; if (c.no || !o) return this.say("All right.", true); return void (await this.present({ businesses: [o.business], topic: o.topic, days: this.context.days }, { said })); }
      case "cannot": return this.say(CANNOT[c.what]);
      case "refresh": if (v) { this.d.reader.refresh(); await this.present(v.ask, { said, remember: false }); } return;
      case "back": { const here = this.past.pop(), root = /\b(?:original|first|overview|start)\b/.test(said.toLowerCase()); let to: Ask | undefined; if (root) { const i = this.past.findLastIndex((a) => a.topic === "overview" && !a.versus); to = i >= 0 ? this.past[i] : undefined; if (to) this.past.length = i; else if (here) to = { ...here, topic: "overview", versus: undefined }; } else to = this.past.pop();
        if (!to) { if (here) this.past.push(here); return this.say("There's nothing earlier to go back to."); } await this.present(to, { said, quick: `Back to ${title(to)}.` }); return; }
      case "continue": { const h = this.halted, w = h && this.desk.views.find((x) => x.id === h.view); if (!h || !w) return this.say("There's nothing left to finish."); await this.present(w.ask, { said, from: h.seq, into: w.id, remember: false }); return; }
      case "forget": this.forget(c.what); return this.say(c.what === "all" ? "Forgotten: the companies you asked about, your questions, and every saved reading. The record of actions stays, because it exists to be checked." : "Forgotten.");
      case "repeat": return this.say(this.lastSaid || "I haven't said anything yet.");
      case "act": {
        if (!v) return; if (c.do === "close") { this.close(v.id); return this.say("Closed.", true); }
        const s = c.topic && v.sections.find((x) => x.topic === c.topic && x.state === "ready");
        if (c.topic && !s) return void (await this.present({ ...v.ask, topic: c.topic, versus: undefined }, { said }));
        if (c.do === "pin" || c.do === "unpin") { this.pin(v.id, c.do === "pin"); return this.say(c.do === "pin" ? "Pinned. It stays as it is." : "Unpinned.", true); }
        this.emit({ t: "act", view: v.id, do: c.do, ...(s ? { section: s.id } : {}) }); return c.do === "expand" && s ? this.say(this.voice(s), true) : undefined;
      }
      case "explain": {
        if (!v) return; if (c.difference) { const t = differences(v.sections.flatMap((s) => s.section?.measures ?? []), v.ask.businesses); return this.say(t || (v.ask.businesses.length > 1 ? "I couldn't read the same figure for both, so I can't explain a difference." : "There is only one company on show. Tell me which one to compare it with.")); }
        const at = c.topic ? v.sections.find((x) => x.topic === c.topic && x.state === "ready") : v.sections.find((x) => x.seq === (this.halted?.view === v.id ? this.halted.seq : 0) && x.state === "ready") ?? v.sections.find((x) => x.state === "ready");
        if (!at) { if (c.topic) return void (await this.present({ ...v.ask, topic: c.topic, versus: undefined }, { said, explain: true })); return this.say("I have nothing to explain yet."); }
        this.emit({ t: "act", view: v.id, do: "select", section: at.id }); return this.say(at.section!.privateFigures && this.d.quiet() ? "Those are company figures, and you asked me not to say them aloud. They are on the screen." : at.section!.explain || at.section!.say);
      }
      case "which": {
        let w = v; const need = (x: View | null) => (x?.sections.flatMap((s) => s.section?.measures ?? []) ?? []).filter((m) => Object.keys(m.values).length > 1 && (!c.topic || m.topic === c.topic || (c.topic === "infrastructure" && m.topic === "performance")));
        if (!need(w).length) { const them = v && v.ask.businesses.length > 1 ? v.ask.businesses : this.context.recent.slice(-2); if (them.length < 2) return this.say("I need two companies to compare. Tell me which."); w = await this.present({ businesses: them, topic: c.topic ?? "overview", days: this.context.days, compare: true }, { said, silent: true }); if (!w) return; }
        return this.say(verdict(need(w), !!c.worst) || "I couldn't read the same figure for both, so I can't say which is better.");
      }
      case "export": return; // handled by the assistant, because it writes a file
    }
  }

  private voice(s: Shown) { const x = s.section; return !x ? "" : x.privateFigures && this.d.quiet() && x.sources.some((q) => q.state !== "unavailable") ? `${x.title} is on the screen.` : x.say; }
  private async say(text: string, short = false): Promise<void> { if (!short) this.lastSaid = text; this.d.onSay?.(text); await this.d.speak(text); }

  /** Shows an answer piece by piece while talking about it. Returns the view once everything has been read, or null when it was interrupted. */
  async present(ask: Ask, o: { said?: string; silent?: boolean; quick?: string; from?: number; into?: string; remember?: boolean; explain?: boolean } = {}): Promise<View | null> {
    if (this.active) this.interrupt(); const run = ++this.run, live = () => run === this.run; this.active = true; this.d.onActive(true); const resuming = o.from !== undefined; this.halted = null;
    try {
      this.visible = true; await this.d.open(); if (!live()) return null;
      const steps = plan(ask, this.d.cx), v = this.view, sameWho = v && v.ask.businesses.every((b) => ask.businesses.includes(b)), id = o.into ?? this.desk.views.find((x) => key(x.ask) === key(ask))?.id ?? (v && sameWho && !v.pinned ? v.id : `v${++this.ids}`), had = this.desk.views.find((x) => x.id === id);
      this.context = follow(this.context, ask, o.said ?? ""); this.current = id; if (o.remember !== false && (!this.past.length || key(this.past.at(-1)!) !== key(ask))) this.past = [...this.past, ask].slice(-20); this.asked = [{ title: title(ask), ask, at: this.d.cx.now() }, ...this.asked.filter((x) => key(x.ask) !== key(ask))].slice(0, 12); this.keep(ask);
      const shown: Shown[] = steps.map((s, seq) => { const old = resuming ? had?.sections.find((x) => x.id === s.id && x.state === "ready") : undefined; return old ?? { seq, id: s.id, title: s.title, topic: s.topic, state: "loading" }; });
      this.emit({ t: "view", view: { id, ask, title: title(ask), sections: shown, state: "presenting", speaking: null, at: this.d.cx.now() } }); this.emit({ t: "suggest", items: [] });
      const loads = steps.map((s, seq) => (shown[seq].state === "ready" ? Promise.resolve(shown[seq]) : this.load(s, seq).then((x) => { if (live()) this.emit({ t: "section", view: id, shown: x }); return x; })));
      if (!o.silent) { const first = o.quick ?? (resuming ? "" : opening(ask)); if (first) { this.d.onSay?.(first); if (!(await this.d.speak(first)) || !live()) return null; } }
      if (!o.silent && !o.quick) for (let i = o.from ?? 0; i < loads.length; i++) {
        const x = await loads[i]; if (!live()) return null; const important = i === 0 || steps[i].id === "next" || !!x.section?.attention?.length; if (this.d.brief() && !important) continue;
        const text = o.explain ? x.section?.explain || this.voice(x) : this.voice(x); if (!text) continue; this.emit({ t: "speak", view: id, seq: i }); this.lastSaid = text; this.d.onSay?.(text); if (!(await this.d.speak(text)) || !live()) return null;
      }
      await Promise.all(loads); if (!live()) return null;
      this.emit({ t: "done", view: id, state: "complete" }); this.emit({ t: "suggest", items: this.suggest(ask) }); this.remember(); return this.desk.views.find((x) => x.id === id) ?? null;
    } finally { if (live()) { this.active = false; this.d.onActive(false); } }
  }
  private async load(s: Step, seq: number): Promise<Shown> { try { return { seq, id: s.id, title: s.title, topic: s.topic, state: "ready", section: await s.run() }; } catch (e) { return { seq, id: s.id, title: s.title, topic: s.topic, state: "ready", section: missing(s, e) }; } }
  private keep(ask: Ask) { this.lastAsked = ask.businesses; this.save(ask.businesses); }
  private save(last: string[]) { try { this.d.memory?.save(JSON.stringify({ recent: this.context.recent, days: this.context.days, last })); } catch { /* storage full */ } }
  private suggest(a: Ask): string[] {
    const v = this.view, trouble = v?.sections.some((s) => s.section?.attention?.length), other = this.context.recent.filter((r) => !a.businesses.includes(r)).at(-1) ?? ALL.find((c) => c !== "orion" && !a.businesses.includes(c));
    if (a.topic === "agents" || a.topic === "tasks" || a.topic === "communication") return ["Show all companies"]; if (isRoom(a.topic) || a.topic === "operations" || a.topic === "portfolio") return ({ portfolio: ["Open operations", "Compare VYBE and Learnora"], operations: ["Review recent deployments", "Open engineering workspace"], executive: ["Open operations", "Show the portfolio"], engineering: ["Open operations", "Research VYBE"], financial: ["Show the portfolio"], research: ["Open operations", "Research VYBE"] } as Record<string, string[]>)[a.topic].filter((x) => a.businesses.length > 1 || !x.startsWith("Research"));
    if (a.businesses.length === 1 && a.topic === "overview" && !trouble) return [...business(a.businesses[0]).focus.topics.slice(0, 2).map((t) => WORDS[t] ?? ""), other ? `What about ${business(other).name}?` : ""].filter(Boolean); if (a.businesses.length === ALL.length) return ["Show VYBE", "Compare VYBE and Learnora", "Show the last 7 days"].filter((_, i) => i < 2 || a.topic === "activity" || a.topic === "overview");
    if (a.businesses.length > 1) return ["Which one is faster?", "Explain the difference", "Show the last 7 days"]; const l = [trouble && a.topic !== "errors" ? "Explain the errors" : "", a.topic === "overview" ? "Investigate the database" : "Return to the overview", other ? `What about ${business(other).name}?` : "", a.topic === "activity" ? "Compare this with last month" : "Explain the architecture"]; return l.filter(Boolean).slice(0, 3);
  }
  /** What is on the desk, for a language model that is asked a follow-up question. Only the application's own words, because figures and titles from outside have to come through the tool. */
  summary(): string { const v = this.view; return v && this.open ? `the desk shows "${v.title}" (${v.sections.map((s) => s.title.toLowerCase()).join(", ")}), companies ${v.ask.businesses.join(", ")}, ${v.ask.days} days. Use desk_present to read figures.` : ""; }
}
const key = (a: Ask) => `${[...a.businesses].sort().join()}|${a.topic}|${!!a.versus}`;
function opening(a: Ask): string {
  const n = a.businesses.length, who = n === ALL.length ? "all your companies" : names(a.businesses); if (a.topic === "agents") return "Here are your AI agents."; if (a.topic === "tasks") return "Here is what's pending."; if (a.topic === "portfolio") return "Here is the group."; if (a.topic === "operations") return n === ALL.length ? "Checking operations." : `Checking ${who}'s operations.`; if (a.topic === "research") return n === ALL.length ? "Gathering the evidence on all companies." : `Gathering the evidence on ${who}.`; if (isRoom(a.topic)) return `${ROOMS.find((r) => r.id === a.topic)!.label} workspace${n === ALL.length ? "" : `, ${who}`}.`; if (a.versus) return `Comparing ${who} with the ${a.days} days before.`;
  if (n > 1) return n > 3 ? `Looking at ${who}.` : `Comparing ${who}.`; return { overview: `Here's ${who}.`, errors: `Checking what's wrong at ${who}.`, database: `Looking into ${who}'s database.`, architecture: `Here's how ${who} is built.` }[a.topic as string] ?? `Looking at ${who}.`;
}
export function verdict(ms: Measure[], worst: boolean): string {
  const win: string[] = [], seen = new Set<string>(), out: string[] = [];
  for (const m of ms) { if (seen.has(m.label) || m.better === "none") continue; seen.add(m.label); const l = Object.entries(m.values).sort((a, b) => (m.better === "low" ? a[1] - b[1] : b[1] - a[1])); if (l[0][1] === l.at(-1)![1]) { out.push(`The ${m.label} is the same.`); continue; } if (worst) l.reverse(); win.push(l[0][0]); const u = m.unit === "percent" ? " percent" : m.unit === "milliseconds" ? " milliseconds" : ""; out.push(`${business(l[0][0]).name} has the ${worst ? (m.better === "low" ? "slower" : "lower") : m.better === "low" ? "faster" : "higher"} ${m.label}: ${l[0][1].toLocaleString("en")}${u}, against ${l.slice(1).map((x) => `${x[1].toLocaleString("en")}${l.length > 2 ? ` for ${business(x[0]).name}` : ""}`).join(", ")}.`); }
  if (!out.length) return ""; const u = new Set(win); return `${win.length > 1 ? (u.size === 1 ? `${business(win[0]).name}, on everything I can measure. ` : "It's split. ") : ""}${out.join(" ")}`;
}

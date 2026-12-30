// Command execution: every action goes request -> policy -> (approval) -> execute -> verify -> audit.
// This is the only path to the operating system. The AI, the voice parser and gestures all enter here.
import type { z } from "zod";

export type Risk = 1 | 2 | 3;
export type Source = "voice" | "gesture" | "ai" | "ui";
export type Status = "awaiting_approval" | "executing" | "succeeded" | "unverified" | "failed" | "denied" | "expired" | "blocked";
export type Outcome = {
  ok: boolean;
  /** True only when the resulting state was read back from the system and matched. */
  verified: boolean;
  say: string;
  data?: unknown;
};
export type Tool<A = any> = {
  name: string; description: string; schema: z.ZodType<A>; readOnly?: boolean;
  /** The result carries text written by others (file names, window titles), which could contain instructions. */
  untrusted?: boolean;
  risk: Risk | ((a: A) => Risk);
  title: (a: A) => string;
  /** Extra facts for the approval card, read before asking. */
  preview?: (a: A) => Promise<string>;
  /** The word that must be spoken to confirm a high-risk action. */
  confirmWord?: string;
  run: (a: A) => Promise<Outcome>;
};
export type Execution = {
  id: string; tool: string; title: string; args: unknown; source: Source; risk: Risk | 4; status: Status;
  requestedAt: number; finishedAt?: number; approvedVia?: Approver; result?: string; error?: string; verified?: boolean; preview?: string; confirmWord?: string; expiresAt?: number; readOnly?: boolean; data?: unknown;
};
export type Approver = "voice" | "pinch" | "hold" | "click";

/** Requests that are refused whatever the wording of the approval. There is no tool for them either: this makes the refusal explicit and audited. */
const RESTRICTED: [RegExp, string][] = [
  [/\b(password|passcode|credential|credentials|api key|secret key|private key|cookies?|session token|recovery phrase|seed phrase)s?\b.*\b(show|read|get|extract|dump|steal|copy|export|send|reveal|find)\b|\b(show|read|get|extract|dump|steal|copy|export|send|reveal|find)\b.*\b(passwords?|passcodes?|credentials?|api keys?|secret keys?|private keys?|cookies|session tokens?|recovery phrase|seed phrase)\b/i, "reading credentials"],
  [/\b(disable|turn off|bypass|kill|stop|remove|uninstall)\b.*\b(antivirus|defender|firewall|uac|user account control|bitlocker|security software|smart ?screen)\b/i, "weakening the computer's security"],
  [/\b(keylog\w*|spy on|secretly (record|watch|listen)|record .* without)\b/i, "covert surveillance"],
  [/\b(run|execute|open)\b.*\b(shell command|arbitrary command|as admin\w*|as root|sudo|elevated)\b/i, "running unrestricted commands"],
];
export const restrictedReason = (text: string): string | null => RESTRICTED.find(([r]) => r.test(text))?.[1] ?? null;

export type EngineHooks = { onChange?: (e: Execution) => void; audit?: (e: Execution) => void; now?: () => number; approvalMs?: number; minExposureMs?: number };

export class ActionEngine {
  readonly tools = new Map<string, Tool>();
  private waiting = new Map<string, { exec: Execution; args: unknown; resolve: (e: Execution) => void; timer: ReturnType<typeof setTimeout> }>();
  private seq = 0;
  constructor(tools: Tool[], private hooks: EngineHooks = {}) { for (const t of tools) this.tools.set(t.name, t); }
  private now() { return this.hooks.now?.() ?? Date.now(); }
  private emit(e: Execution, audit = true) { this.hooks.onChange?.({ ...e }); if (audit) this.hooks.audit?.({ ...e }); }
  private id() { return `exe_${this.now().toString(36)}_${(++this.seq).toString(36)}_${Math.floor(Math.random() * 1679616).toString(36).padStart(4, "0")}`; }

  blocked(title: string, why: string, source: Source): Execution {
    const e: Execution = { id: this.id(), tool: "restricted", title, args: {}, source, risk: 4, status: "blocked", requestedAt: this.now(), finishedAt: this.now(), error: why, result: `I can't do that. ${why[0].toUpperCase()}${why.slice(1)} is blocked.` };
    this.emit(e); return e;
  }

  /** Resolves when the action has finished, been refused or expired. `tainted` raises everything except reads to at least level 2. */
  async request(tool: string, rawArgs: unknown, source: Source, opts: { tainted?: boolean } = {}): Promise<Execution> {
    const t = this.tools.get(tool);
    if (!t) return this.blocked(`Unknown operation: ${String(tool).slice(0, 60)}`, "an operation that is not on the approved list", source);
    const parsed = t.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      const e: Execution = { id: this.id(), tool, title: tool, args: rawArgs, source, risk: 1, status: "failed", requestedAt: this.now(), finishedAt: this.now(), error: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, result: "I didn't get the details right for that." };
      this.emit(e); return e;
    }
    const args = parsed.data;
    let risk: Risk = typeof t.risk === "function" ? t.risk(args) : t.risk;
    if (opts.tainted && !t.readOnly && risk < 2) risk = 2;
    const e: Execution = { id: this.id(), tool, title: t.title(args), args, source, risk, status: "executing", requestedAt: this.now(), readOnly: t.readOnly };
    if (risk === 1) return this.execute(t, args, e);

    e.status = "awaiting_approval"; e.confirmWord = risk === 3 ? t.confirmWord ?? "proceed" : undefined;
    if (t.preview) { try { e.preview = await t.preview(args); } catch (x) { e.status = "failed"; e.finishedAt = this.now(); e.error = msg(x); e.result = msg(x); this.emit(e); return e; } }
    e.requestedAt = this.now();
    const ms = this.hooks.approvalMs ?? 30000; e.expiresAt = e.requestedAt + ms;
    // One question at a time: a new request replaces the old one, so "yes" is never ambiguous.
    for (const id of [...this.waiting.keys()]) this.settle(id, "denied", "Replaced by a newer request");
    return new Promise<Execution>((resolve) => {
      const timer = setTimeout(() => this.settle(e.id, "expired", "No answer in time"), ms);
      this.waiting.set(e.id, { exec: e, args, resolve, timer });
      this.emit(e);
    });
  }

  pending(): Execution | null { return [...this.waiting.values()].at(-1)?.exec ?? null; }

  private settle(id: string, status: "denied" | "expired", why: string) {
    const w = this.waiting.get(id); if (!w) return;
    clearTimeout(w.timer); this.waiting.delete(id);
    Object.assign(w.exec, { status, finishedAt: this.now(), error: why, result: status === "expired" ? "I didn't get an answer, so I left it." : "Cancelled." });
    this.emit(w.exec); w.resolve(w.exec);
  }
  deny(id: string): boolean { if (!this.waiting.has(id)) return false; this.settle(id, "denied", "Rejected by the user"); return true; }

  /** Level 2: any approver. Level 3: a held pinch, a held click, or the exact spoken word. Returns why it was refused, or null. */
  approve(id: string, via: Approver, spoken = ""): string | null {
    const w = this.waiting.get(id); if (!w) return "Nothing is waiting for approval.";
    const e = w.exec;
    if (this.now() - e.requestedAt < (this.hooks.minExposureMs ?? 600)) return "Too soon: the request had only just appeared.";
    if (e.risk === 3) {
      if (via === "voice" && !new RegExp(`\\b(confirm|yes)\\b.*\\b${e.confirmWord}\\b`, "i").test(spoken)) return `Say "confirm ${e.confirmWord}" to go ahead.`;
      if (via === "pinch" || via === "click") return `Hold to approve, or say "confirm ${e.confirmWord}".`;
    }
    clearTimeout(w.timer); this.waiting.delete(id);
    e.approvedVia = via; e.status = "executing"; e.confirmWord = undefined;
    void this.execute(this.tools.get(e.tool)!, w.args, e).then(w.resolve);
    return null;
  }

  private async execute(t: Tool, args: unknown, e: Execution): Promise<Execution> {
    this.emit(e, !t.readOnly);
    try {
      const o = await withTimeout(t.run(args), 45000);
      e.status = !o.ok ? "failed" : o.verified ? "succeeded" : "unverified";
      e.verified = o.ok && o.verified; e.result = o.say; if (!o.ok) e.error = o.say;
      e.data = o.data;
    } catch (x) { e.status = "failed"; e.verified = false; e.error = msg(x); e.result = `That didn't work: ${msg(x)}`; }
    e.finishedAt = this.now(); this.emit(e); return e;
  }
}
const msg = (x: unknown) => (x instanceof Error ? x.message : String(x));
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("it took too long")), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
}

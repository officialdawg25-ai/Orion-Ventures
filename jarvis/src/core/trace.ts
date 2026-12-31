// What JARVIS is doing with a request, step by step. Every step is added by something that really happened: a request sent, an answer received, a part drawn, a sentence begun.
import type { Execution } from "./engine";
import type { DeskEvent, View } from "./desk/types";
import type { Reading, Service } from "./desk/watch";

export type Step = { id: string; label: string; detail?: string; state: "now" | "done" | "partial" | "failed"; at: number; ms?: number };
export type End = { word: "Completed" | "Partially completed" | "Failed" | "Stopped" | "Answered"; detail: string; at: number };
export type Trace = { ask: string; at: number; steps: Step[]; view: string | null; open: Record<number, Service>; tally: Partial<Record<Service, { all: number; ok: number; bad: number; ms: number; first?: number }>>; end: End | null };

export const NAME: Record<Service, string> = { github: "GitHub", sites: "Websites", databases: "Databases", orion: "Orion", model: "AI model" };
export const begin = (ask: string, at: number): Trace => ({ ask, at, steps: [{ id: "heard", label: "Request received", detail: ask, state: "done", at }], view: null, open: {}, tally: {}, end: null });
const put = (t: Trace, s: Step): Trace => { const i = t.steps.findIndex((x) => x.id === s.id); return { ...t, steps: i < 0 ? [...t.steps, s] : t.steps.map((x, k) => (k === i ? { ...s, at: x.at } : x)) }; };
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function onReading(t: Trace, r: Reading): Trace {
  // An answer to something asked before this request belongs to nobody any more.
  if (r.state !== "open" && !(r.id in t.open)) return t;
  const was = t.tally[r.to] ?? { all: 0, ok: 0, bad: 0, ms: 0 }, open = { ...t.open }; if (r.state === "open") open[r.id] = r.to; else delete open[r.id];
  const n = r.state === "open" ? { ...was, all: was.all + 1 } : { ...was, ok: was.ok + (r.state === "ok" ? 1 : 0), bad: was.bad + (r.state === "ok" ? 0 : 1), ms: Math.max(was.ms, r.ms ?? 0), ...(r.first !== undefined && was.first === undefined ? { first: r.first } : {}) }, left = n.all - n.ok - n.bad;
  return put({ ...t, open, tally: { ...t.tally, [r.to]: n } }, { id: r.to, label: r.to === "model" ? (left ? "Asking the AI model" : "The AI model answered") : left ? `Retrieving from ${NAME[r.to]}` : `${NAME[r.to]} answered`, detail: r.to === "model" ? (n.first !== undefined ? `First words after ${n.first} ms` : undefined) : `${n.ok} of ${s(n.all, "request")}${n.bad ? `, ${n.bad} without a usable answer` : ""}`, state: left ? "now" : !n.bad ? "done" : n.ok ? "partial" : "failed", at: r.at, ...(left ? {} : { ms: n.ms }) });
}
export function onExecution(t: Trace, e: Execution, at: number): Trace {
  if (e.readOnly) return t; const w: Record<string, [string, Step["state"]]> = { awaiting_approval: ["Awaiting your approval", "now"], executing: ["Executing", "now"], succeeded: ["Done and checked", "done"], unverified: ["Sent, not confirmed", "partial"], failed: ["Failed", "failed"], denied: ["Rejected", "failed"], expired: ["No answer in time", "failed"], blocked: ["Refused", "failed"] };
  const [detail, state] = w[e.status] ?? [e.status, "now"]; return put(t, { id: `x${e.id}`, label: e.title, detail, state, at });
}
/** Which parts of a presentation got nothing from anywhere. */
const empty = (v: View) => v.sections.filter((x) => x.state === "failed" || (x.section && !!x.section.sources.length && x.section.sources.every((q) => q.state === "unavailable"))), stale = (v: View) => v.sections.filter((x) => x.section?.sources.some((q) => q.state === "cached" && q.note));
export function onDesk(t: Trace, e: DeskEvent, views: View[], at: number, /** Is the voice switched on? */ aloud = true): Trace {
  if (e.t === "view") { const v = e.view; return put({ ...t, view: v.id, end: null }, { id: "draw", label: v.ask.compare && v.ask.businesses.length <= 4 ? "Comparing" : "Analysing", detail: `0 of ${s(v.sections.length, "part")} ready`, state: "now", at }); }
  const v = "view" in e && e.view === t.view ? views.find((x) => x.id === t.view) : undefined; if (!v || t.end) return t;
  if (e.t === "section") { const n = v.sections.filter((x) => x.state !== "loading").length, all = n === v.sections.length; return put(t, { id: "draw", label: all ? "Analysed and drawn" : t.steps.find((x) => x.id === "draw")?.label ?? "Analysing", detail: `${n} of ${s(v.sections.length, "part")} ready`, state: all ? (empty(v).length ? "partial" : "done") : "now", at }); }
  if (e.t === "speak" && e.seq !== null) return put(t, { id: "say", label: aloud ? "Explaining aloud" : "Explaining in words", detail: v.sections.find((x) => x.seq === e.seq)?.title, state: "now", at });
  if (e.t === "done") {
    const no = empty(v), old = stale(v), stop = e.state === "interrupted", word: End["word"] = stop ? "Stopped" : no.length === v.sections.length ? "Failed" : no.length || old.length ? "Partially completed" : "Completed";
    return finish(t, word, stop ? "What was already read stays on the desk" : no.length ? `Nothing could be read for ${no.map((x) => x.title.toLowerCase()).join(", ")}` : old.length ? "Some sources didn't answer, so earlier readings are shown" : `${s(v.sections.length, "part")} on the desk`, at);
  }
  return t;
}
export function finish(t: Trace, word: End["word"], detail: string, at: number): Trace {
  if (t.end) return t; return { ...t, open: {}, end: { word, detail, at }, steps: t.steps.map((x) => (x.state === "now" ? { ...x, state: word === "Stopped" ? "partial" : word === "Failed" ? "failed" : "done", ...(x.id === "say" ? { label: word === "Stopped" ? "Explanation stopped" : x.label.replace("Explaining", "Explained") } : {}) } : x)) };
}
/** A request that ended without a presentation: an action, or a plain answer. */
export function settle(t: Trace, at: number): Trace {
  if (t.end || t.view) return t; const x = t.steps.filter((q) => q.id.startsWith("x")), bad = x.filter((q) => q.state === "failed"), half = x.filter((q) => q.state === "partial");
  return finish(t, bad.length ? (bad.length < x.length ? "Partially completed" : "Failed") : half.length ? "Partially completed" : x.length ? "Completed" : "Answered", bad[0] ? `${bad[0].label}: ${bad[0].detail?.toLowerCase()}` : half[0] ? `${half[0].label}: sent, but nothing confirms it` : x.length ? `${x.at(-1)!.label}, checked` : "In words, below the core", at);
}

// The course of one request, as a short list of things that really happened: received, read, prepared, done or said. No reasoning is in it, because none is recorded.
import type { Execution } from "../engine";
import { business } from "./businesses";
import { SERVICE, type Service, type Trace } from "./trace";
import type { DeskEvent, Desk } from "./types";

export type TrailStep = { key: string; label: string; state: "running" | "done" | "failed"; from: number; to?: number; detail?: string };
export type End = "completed" | "partial" | "failed" | "stopped";
export type Trail = { text: string; at: number; steps: TrailStep[]; end: End | null; endedAt?: number; /** Why it failed or is incomplete, in the words that were given. */ why?: string; /** Reads that have begun and not ended. */ open: Trace[]; counts: Partial<Record<Service, { n: number; done: number; failed: number; who: string[] }>> };
export const begin = (text: string, at: number): Trail => ({ text, at, steps: [{ key: "request", label: "Request received", state: "done", from: at, to: at }], end: null, open: [], counts: {} });
const put = (t: Trail, s: TrailStep): Trail => { const i = t.steps.findIndex((x) => x.key === s.key); return { ...t, steps: i < 0 ? [...t.steps, s] : t.steps.map((x, k) => (k === i ? { ...s, from: x.from } : x)) }; };

export function onTrace(t: Trail, e: Trace): Trail {
  const c = t.counts[e.service] ?? { n: 0, done: 0, failed: 0, who: [] }; if (e.state !== "start" && !t.open.some((o) => o.id === e.id)) return t; // belongs to an earlier request
  const n = e.state === "start" ? { ...c, n: c.n + 1, who: e.business && !c.who.includes(e.business) ? [...c.who, e.business] : c.who } : { ...c, done: c.done + 1, failed: c.failed + (e.state === "failed" ? 1 : 0) }, open = e.state === "start" ? [...t.open, e] : t.open.filter((o) => o.id !== e.id), busy = n.done < n.n;
  const who = n.who.length && n.who.length <= 2 ? `${n.who.map((b) => business(b).name).join(" and ")}, ` : n.who.length ? `${n.who.length} companies, ` : "";
  return put({ ...t, open, counts: { ...t.counts, [e.service]: n } }, { key: `read.${e.service}`, label: `${busy ? "Reading" : n.failed === n.n ? "No answer from" : "Read"} ${SERVICE[e.service]}`, state: busy ? "running" : n.failed === n.n ? "failed" : "done", from: e.at, ...(busy ? {} : { to: e.at }), detail: `${who}${n.done} of ${n.n} answered${n.failed ? `, ${n.failed} failed` : ""}`.replace(`${n.done} of ${n.n} answered`, busy ? `${n.done} of ${n.n}` : `${n.n - n.failed} of ${n.n} answered`).replace(/, \d+ failed$/, n.failed && busy ? `, ${n.failed} without an answer` : "") });
}
/** `desk` is the desk after the event. */
export function onDesk(t: Trail, e: DeskEvent, desk: Desk, now: number): Trail {
  if (e.t !== "view" && e.t !== "section" && e.t !== "done") return t; const v = desk.views.find((x) => x.id === (e.t === "view" ? e.view.id : e.view)); if (!v) return t;
  const ready = v.sections.filter((s) => s.state === "ready"), none = ready.filter((s) => s.section?.sources.every((q) => q.state === "unavailable")), all = v.sections.length, over = e.t === "done" || ready.length === all, several = v.ask.businesses.length > 1 && v.ask.compare && v.ask.businesses.length < 4;
  const t2 = put(t, { key: "build", label: over ? (none.length === all ? "Nothing to show" : several ? "Compared" : "Pictures ready") : several ? `Comparing ${v.ask.businesses.map((b) => business(b).name).join(" and ")}` : "Preparing pictures", state: over ? (none.length === all ? "failed" : "done") : "running", from: now, ...(over ? { to: now } : {}), detail: `${ready.length - none.length} of ${all}${none.length ? `, ${none.length} without a source` : ""}` });
  return none.length && over ? { ...t2, why: none[0].section!.say } : t2;
}
export function onExec(t: Trail, e: Execution, now: number): Trail {
  if (e.readOnly && e.source === "ui") return t; const bad = ["failed", "blocked", "denied", "expired"].includes(e.status), going = e.status === "executing" || e.status === "awaiting_approval";
  const t2 = put(t, { key: `do.${e.id}`, label: e.title, state: going ? "running" : bad ? "failed" : "done", from: now, ...(going ? {} : { to: now }), detail: { awaiting_approval: "Waiting for your answer", executing: "Under way", succeeded: "Done and checked", unverified: "Sent, not confirmed", failed: "Failed", denied: "You said no", expired: "No answer in time", blocked: "Not allowed" }[e.status] });
  return bad ? { ...t2, why: e.result ?? e.error } : t2;
}
export const onSpeak = (t: Trail, on: boolean, now: number): Trail => (on ? put(t, { key: "say", label: "Telling you", state: "running", from: now }) : t.steps.some((s) => s.key === "say" && s.state === "running") ? put(t, { key: "say", label: "Told you", state: "done", from: now, to: now }) : t);
/** Called when nothing is going on any more. The verdict follows from the steps. */
export function finish(t: Trail, now: number, stopped = false): Trail {
  if (t.end) return t; const real = t.steps.filter((s) => s.key !== "request" && s.key !== "say"), bad = real.filter((s) => s.state === "failed").length, part = real.some((s) => /without a source/.test(s.detail ?? "") && s.state !== "failed"), build = real.find((s) => s.key === "build"), acts = real.filter((s) => s.key.startsWith("do."));
  const deciding = acts.length ? acts : build ? [build] : real, end: End = stopped ? "stopped" : deciding.length && deciding.every((s) => s.state === "failed") ? "failed" : bad || part ? "partial" : "completed";
  return { ...t, end, endedAt: now, open: [], steps: t.steps.map((s) => (s.state === "running" ? { ...s, state: "done", to: now, ...(stopped ? { detail: "Stopped" } : {}) } : s)) };
}
export const ENDED: Record<End, string> = { completed: "Completed", partial: "Partly completed", failed: "Failed", stopped: "Stopped" };

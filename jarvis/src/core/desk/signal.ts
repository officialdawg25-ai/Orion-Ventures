// Which state JARVIS is in, decided from what the application reports. The picture of the core, the status line and the small mark all ask here, so they can never disagree.
import type { Phase } from "../../main/assistant";
import type { Execution } from "../engine";
import { SERVICE, SERVICES, type Service } from "./trace";
import type { Trail } from "./trail";

export type Mode = "idle" | "listening" | "thinking" | "investigating" | "executing" | "speaking" | "approval" | "warning" | "offline";
export type Facts = { phase: Phase; speaking: boolean; mic: "off" | "starting" | "on" | "error"; listening: boolean; hearing: boolean; speechReady: boolean; speechError: string | null; micError: string; online: boolean; trail: Trail | null; exec: Execution | null; now: number; /** Words for a microphone that is off, and for one that waits. */ off: string; waiting: string; /** What works without a connection here. */ alone: string; ai: boolean };
export type Link = { service: Service; label: string; state: "quiet" | "busy" | "ok" | "failed"; done: number; of: number };
export type Signal = { mode: Mode; word: string; detail: string; links: Link[]; /** 0 to 1 when the amount of work is known, otherwise null. */ progress: number | null };
/** How long a failure stays on show after it happened. */
export const SHOWN_MS = 9000;
const list = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] ?? "");

export function signal(f: Facts): Signal {
  const t = f.trail, on = t && (!t.end || f.now - (t.endedAt ?? 0) < SHOWN_MS) ? t : null, doing = f.exec && f.exec.status === "executing" ? f.exec : null;
  const links = SERVICES.filter((s) => s !== "ai" || f.ai).map((service): Link => { const c = on?.counts[service], acts = service === "device" ? on?.steps.filter((s) => s.key.startsWith("do.")) ?? [] : []; if (acts.length) return { service, label: SERVICE[service], state: acts.some((a) => a.state === "running") ? "busy" : acts.some((a) => a.state === "failed") ? "failed" : "ok", done: acts.filter((a) => a.state !== "running").length, of: acts.length }; return { service, label: SERVICE[service], state: !c ? "quiet" : c.done < c.n ? "busy" : c.failed === c.n ? "failed" : "ok", done: c?.done ?? 0, of: c?.n ?? 0 }; });
  const busy = links.filter((l) => l.state === "busy"), sum = links.reduce((a, l) => ({ d: a.d + l.done, n: a.n + l.of }), { d: 0, n: 0 }), build = on?.steps.find((s) => s.key === "build"), out = (mode: Mode, word: string, detail = "", progress: number | null = null): Signal => ({ mode, word, detail, links, progress });
  if (f.phase === "approval") return out("approval", "Waiting for your answer", f.exec?.title ?? "");
  if (f.speaking) return out("speaking", "Speaking", busy.length ? `Still reading ${list(busy.map((b) => b.label))}` : "");
  if (f.phase === "executing" || doing) return out("executing", "Working", doing?.title ?? f.exec?.title ?? "");
  if (f.phase === "thinking" || f.phase === "presenting") {
    if (busy.length) return out("investigating", build && build.state === "running" && /^Comparing/.test(build.label) ? build.label : `Reading ${list(busy.map((b) => b.label))}`, `${sum.d} of ${sum.n} answered`, sum.n ? sum.d / sum.n : null);
    return f.phase === "presenting" ? out("thinking", build?.state === "running" ? build.label : "Presenting", build?.state === "running" ? build.detail : "") : out("thinking", "Understanding");
  }
  if (t?.end === "failed" && f.now - (t.endedAt ?? 0) < SHOWN_MS) return out("warning", "That didn't work", t.why ?? "");
  if (f.speechError) return out("warning", f.speechError); if (f.mic === "error") return out("warning", f.micError);
  if (!f.online) return out("offline", "Offline", f.alone);
  if (f.mic !== "on") return out("idle", f.off); if (!f.speechReady) return out("idle", "Loading speech recognition");
  if (f.listening || f.phase === "listening") return out("listening", f.hearing ? "Hearing you" : "Listening");
  return out("idle", f.waiting);
}

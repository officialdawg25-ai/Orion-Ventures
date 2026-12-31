// One reading of what JARVIS is doing, for the words, the core and the small mark alike. Everything here comes from an event or a sensor.
import type { Tone } from "./core3d";
import { NAME } from "../core/trace";
import { SERVICES, type Service } from "../core/desk/watch";
import { phone } from "./device";
import { live, pending, type State } from "./store";

export type Being = "idle" | "listening" | "thinking" | "investigating" | "executing" | "speaking" | "presenting" | "warning" | "error" | "offline";
/** How long an outcome stays in view. */
const SHOWN = 6000;
const asking = (s: State): Service[] => { const o = new Set(Object.values(s.trace?.open ?? {})); return SERVICES.filter((x) => o.has(x)); };
const ended = (s: State) => { const e = s.trace?.end; return e && Date.now() - e.at < SHOWN ? e : null; };

export function being(s: State): Being {
  if (pending(s) || s.phase === "approval") return "warning"; if (s.speaking) return "speaking"; const q = asking(s);
  if (q.some((x) => x !== "model")) return "investigating"; if (s.phase === "thinking" || q.length) return "thinking"; if (s.phase === "executing") return "executing"; if (s.phase === "presenting") return "presenting";
  if (ended(s)?.word === "Failed") return "error"; if (s.speech.error || s.mic === "error") return "error"; if (s.offline) return "offline";
  return s.mic === "on" && (s.speech.listening || s.phase === "listening") ? "listening" : "idle";
}
export function status(s: State): string {
  const b = being(s), q = asking(s), e = ended(s);
  switch (b) {
    case "warning": return "Awaiting your approval"; case "speaking": return "Speaking"; case "investigating": return `Retrieving from ${q.filter((x) => x !== "model").slice(0, 2).map((x) => NAME[x]).join(" and ")}`;
    case "thinking": return q.length ? "Thinking" : "Understanding"; case "executing": { const x = s.execs.find((y) => y.status === "executing"); return x ? `Executing: ${x.title}` : "Executing"; }
    case "presenting": { const v = s.desk.views.find((x) => x.state === "presenting"); return !v?.sections.some((x) => x.state === "loading") ? "Presenting" : v.ask.compare && v.ask.businesses.length <= 4 ? "Comparing" : "Preparing the visualization"; }
  }
  if (e && e.word !== "Answered" && (e.word !== "Completed" || !s.speech.listening)) return e.word === "Completed" ? "Completed" : `${e.word}. ${e.detail}`;
  if (s.speech.error) return s.speech.error; if (s.mic === "error") return s.sensorError.mic; if (s.offline) return "Offline";
  if (s.mic !== "on") return phone?.kind === "web" ? "Tap Talk, then speak" : "Microphone is off"; if (!s.speech.ready) return "Loading speech recognition";
  if (b === "listening") return s.speech.vad ? "Hearing you" : "Listening"; return phone?.kind === "web" ? "Microphone is on" : "Say “Jarvis”";
}
/** The colour says one thing only: normal, waiting for you, failed, or cut off. */
export const tone = (b: Being): Tone => (b === "warning" ? "warn" : b === "error" ? "bad" : b === "offline" ? "off" : "live");
/** What still works without a connection, and what doesn't. Asked of this very device. */
export function offline(s: State): { works: string[]; stops: string[] } {
  const web = phone?.kind === "web", saved = s.desk.views.some((v) => v.sections.some((x) => x.section)) || !!s.desk.suggest.length;
  return { works: ["Commands you type", ...(web ? [] : ["Speech recognition, on this device"]), ...(phone?.kind === "web" ? [] : [phone ? "Controlling the phone" : "Controlling the computer"]), "Hand control", saved ? "Earlier public readings, marked as saved" : "The activity log"], stops: ["New readings from GitHub, websites and databases", "Orion's records and signing in", ...(web ? ["Speech recognition, in most browsers"] : s.boot?.aiReady ? ["AI conversation"] : [])] };
}
export const busyServices = () => SERVICES.map((x) => live.service[x]);

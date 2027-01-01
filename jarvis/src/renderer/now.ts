// What JARVIS is doing at this moment, for every part of the interface that shows it. One answer, worked out once.
import { signal, type Signal } from "../core/desk/signal";
import { here, phone } from "./device";
import { useStore, type State } from "./store";
const web = phone?.kind === "web", ALONE = web ? "Simple commands and saved readings still work. Speech and live figures need a connection." : `Voice, this ${here}'s own controls and saved readings still work. Live figures need a connection.`;
let from: State | null = null, at = 0, key = "", last: Signal;
export function now(s: State): Signal {
  const t = Date.now(); if (s === from && t - at < 400) return last; from = s; at = t;
  const n = signal({ phase: s.phase, speaking: s.speaking, mic: s.mic, listening: s.speech.listening, hearing: s.speech.vad, speechReady: s.speech.ready, speechError: s.speech.error, micError: s.sensorError.mic, online: s.online, trail: s.trail, exec: s.execs.find((e) => e.status === "awaiting_approval" || e.status === "executing") ?? null, now: t, off: web ? "Tap Talk, then speak" : "Microphone is off", waiting: web ? "Microphone is on" : "Say “Jarvis”", alone: ALONE, ai: !!s.boot?.aiReady });
  const k = JSON.stringify(n); if (k !== key) { key = k; last = n; } return last;
}
export const useSignal = () => useStore(now);
/** Places of the services around the core, as a fraction of the picture, starting at the upper left. The pathways and their labels both use them. */
export const spot = (i: number, n: number) => { const a = Math.PI * (1.25 - (2 * i) / n); return { x: 0.5 + Math.cos(a) * 0.39, y: 0.5 - Math.sin(a) * 0.39 }; };

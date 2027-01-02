// JARVIS in a phone's web browser: hand tracking, voice and conversation. No control of the phone, because web pages have none.
import type { Bridge, MicPort } from "../core/ipc";
import type { Settings } from "../core/settings";
import type { Stats } from "../main/telemetry";
import { check, createBridge, type Speech, type SpeechEvent } from "./brain";
import type { Device } from "./device";
import { fetchNet } from "../core/desk/net";
import { listenMs } from "../core/settings";

type Battery = { level: number; charging: boolean }; type Nav = Navigator & { getBattery?: () => Promise<Battery>; connection?: { type?: string } };
type Rec = { lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number; start(): void; abort(): void; onstart: () => void; onspeechstart: () => void; onspeechend: () => void; onresult: (e: { results: { [i: number]: { [j: number]: { transcript: string }; isFinal: boolean }; length: number } }) => void; onerror: (e: { error: string }) => void; onend: () => void };
const Recognition = () => { const w = window as unknown as Record<string, new () => Rec>; return w.SpeechRecognition ?? w.webkitSpeechRecognition; };
const started = Date.now(), r1 = (n: number) => Math.round(n * 10) / 10;

const device: Device = {
  kind: "web",
  async stats(): Promise<Stats> {
    const n = navigator as Nav, b = await n.getBattery?.().catch(() => null), e = await navigator.storage?.estimate?.().catch(() => null), m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory; void e;
    return { at: Date.now(), cpuPct: null, cores: navigator.hardwareConcurrency ?? 0, memUsedGB: 0, memTotalGB: 0, memPct: 0, disk: null, network: { connected: navigator.onLine, interfaces: n.connection?.type && n.connection.type !== "unknown" ? [n.connection.type === "wifi" ? "Wi-Fi" : n.connection.type] : [] }, uptimeH: r1((Date.now() - started) / 3.6e6), power: b ? { battery: { percent: Math.round(b.level * 100), charging: b.charging }, tempC: null } : null, selfMemMB: m ? Math.round(m.usedJSHeapSize / 1048576) : 0, selfCpuPct: 0 };
  },
  async openUrl(u) { const w = window.open(u, "_blank"); if (!w) return false; w.opener = null; return true; },
};

/** The browser's own speech recognition. It listens in turns: while a conversation goes on, then stops by itself after a silence. */
class BrowserSpeech implements Speech {
  level = 0; on = false; private rec: Rec | null = null; private talking = false; private ended: (why: string) => void = () => {}; private fails = 0; emit: (e: SpeechEvent) => void = () => {};
  port(ended: (why: string) => void): MicPort { this.ended = ended; const me = this; return { get level() { return me.level; }, set level(v) { me.level = v; }, get on() { return me.on; }, start: () => me.start(), stop: () => me.stop() }; }
  private async start() { if (!Recognition()) throw new Error("This browser has no speech recognition. Type to JARVIS instead, or use Chrome."); this.stop(); this.on = true; this.fails = 0; this.turn(); }
  private stop() { const was = this.on; this.on = false; this.level = 0; const r = this.rec; this.rec = null; r?.abort(); if (was) { this.emit({ t: "listening", on: false }); this.emit({ t: "vad", active: false }); } }
  private turn() {
    if (!this.on || this.rec || this.talking) return; const r = (this.rec = new (Recognition())()); r.lang = navigator.language.startsWith("en") ? navigator.language : "en-US"; r.continuous = false; r.interimResults = false; r.maxAlternatives = 1; let why = "", heard = "";
    r.onstart = () => this.rec === r && this.emit({ t: "listening", on: true }); r.onspeechstart = () => this.rec === r && this.emit({ t: "vad", active: true }); r.onspeechend = () => this.emit({ t: "vad", active: false });
    r.onresult = (e) => { for (let i = 0; i < e.results.length; i++) if (e.results[i].isFinal) heard = e.results[i][0].transcript.trim(); }; r.onerror = (e) => { why = e.error; };
    r.onend = () => {
      if (this.rec !== r) return; this.rec = null; this.emit({ t: "vad", active: false });
      if (why === "not-allowed" || why === "service-not-allowed") { this.quit("The browser is blocking the microphone. Allow it for this site."); return; } if (why === "network") { this.quit("Speech recognition needs the internet, and the browser couldn't reach it."); return; } if (why === "audio-capture") { this.quit("No microphone was found."); return; }
      if (heard) { this.fails = 0; this.emit({ t: "text", text: heard }); setTimeout(() => this.turn(), 500); } else if (++this.fails < this.patience) this.turn(); else this.quit("");
    };
    try { r.start(); } catch (e) { this.rec = null; this.quit(e instanceof Error ? e.message : String(e)); }
  }
  private quit(why: string) { this.stop(); this.ended(why); }
  /** Silent turns before the microphone goes off by itself. Each turn is a few seconds. */
  private patience = 2; configure(v: Settings["voice"]) { this.patience = v.mode === "open" ? Math.round(listenMs(v) / 15000) : 2; }
  listen() { this.fails = 0; this.turn(); }
  speaking(on: boolean) { this.talking = on; if (on) { const r = this.rec; this.rec = null; r?.abort(); } else setTimeout(() => this.turn(), 250); }
  /** The conversation is over: back to off, since a page has no wake word. */
  reset() { if (this.on) this.quit(""); }
}

const SESSION = "sb-blbtppjqbpcuoivvqqhe-auth-token";
export function web(version: string): Bridge {
  const speech = new BrowserSpeech();
  // iPhones only speak after a touch has allowed it once.
  addEventListener("pointerup", () => { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); }, { once: true });
  return createBridge({
    device, version, store: localStorage, phone: { kind: "web", panels: ["system", "conversation", "activity", "tracking", "clock", "memory", "settings"], mic: (ended) => speech.port(ended) },
    net: fetchNet({ opaque: true }),
    // The Orion site in this browser keeps its sign-in under the same name, so one sign-in serves both.
    vault: { load: () => localStorage.getItem(SESSION), save: (v) => { if (v === null) localStorage.removeItem(SESSION); else localStorage.setItem(SESSION, v); } },
    save: async (name, html) => { const u = URL.createObjectURL(new Blob([html], { type: "text/html" })), a = document.createElement("a"); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); return { ok: true, where: "your downloads", verified: false }; }, // a page can't look whether it arrived
    speech: (on, v: Settings["voice"]) => { speech.emit = on; speech.configure(v); queueMicrotask(() => on(Recognition() ? { t: "ready", ms: 0 } : { t: "error", message: "This browser can't recognise speech. You can type instead." })); return speech; },
    checks: () => [
      check("Hand tracking", async () => { if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser gives no access to the camera"); const r = await fetch(new URL("vision/hand_landmarker.task", document.baseURI), { method: "HEAD" }); if (!r.ok || r.headers.get("content-type")?.includes("html")) throw new Error("The hand model is missing"); return "Runs on this phone"; }),
      check("Speech recognition", async () => { if (!Recognition()) throw new Error("Not in this browser. Typing works"); return "Provided by your browser"; }),
      check("Spoken replies", async () => { for (let i = 0; i < 8 && !speechSynthesis.getVoices().length; i++) await new Promise((r) => setTimeout(r, 150)); const v = speechSynthesis.getVoices().length; if (!v) throw new Error("No voices reported yet"); return `${v} voices`; }),
    ],
  });
}

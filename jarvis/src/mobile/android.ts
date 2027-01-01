// The Android app: the same page, with a native side that recognises speech offline and controls the phone.
import Anthropic from "@anthropic-ai/sdk";
import type { Bridge, VoicePort } from "../core/ipc";
import type { Settings } from "../core/settings";
import { Ai } from "../main/ai";
import { check, createBridge, type SpeechEvent } from "./brain";
import type { Device } from "./device";

export interface Native { call(id: number, name: string, json: string): void; audio(pcm16: string): void }
type Event = SpeechEvent | { t: "ai"; id: number; head?: { status: number; headers: Record<string, string> }; text?: string; end?: boolean } | { t: "tts"; id: number; on: boolean; word?: boolean };
export function android(n: Native): Bridge {
  const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>(); let seq = 0; const early: Event[] = []; let onSpeech: ((e: SpeechEvent) => void) | null = null, onTts: (id: number, on: boolean, word?: boolean) => void = () => {}; const talks = new Map<number, (e: Extract<Event, { t: "ai" }>) => void>();
  const call = <T,>(name: string, args: object = {}) => new Promise<T>((ok, no) => { waiting.set(++seq, { ok, no }); n.call(seq, name, JSON.stringify(args)); });
  (window as unknown as { __jarvis: object }).__jarvis = {
    done(id: number, ok: boolean, v: unknown) { const w = waiting.get(id); waiting.delete(id); if (ok) w?.ok(v); else w?.no(new Error(String(v))); },
    /** Android's back gesture: closes what is open. False means there was nothing to close. */
    back() { const open = !!document.querySelector(".modal, .holo, .card, .sheet"); dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return open; },
    strained(on: boolean) { dispatchEvent(new CustomEvent("jarvis-strained", { detail: on })); },
    covered(on: boolean) { dispatchEvent(new CustomEvent("jarvis-covered", { detail: on })); },
    away(on: boolean) { dispatchEvent(new CustomEvent("jarvis-away", { detail: on })); },
    event(e: Event) { if (e.t === "ai") talks.get(e.id)?.(e); else if (e.t === "tts") onTts(e.id, e.on, e.word); else if (onSpeech) onSpeech(e); else early.push(e); },
  };
  const device: Device = {
    kind: "android", stats: () => call("stats"), openUrl: (url) => call("openUrl", { url }),
    native: {
      getVolume: () => call("getVolume"), setVolume: (level) => call("setVolume", { level }), setMuted: (muted) => call("setMuted", { muted }), getBrightness: () => call("getBrightness"), setBrightness: (level) => call("setBrightness", { level }), askBrightness: () => call("askBrightness"),
      getTorch: () => call("getTorch"), setTorch: (on) => call("setTorch", { on }), apps: () => call("apps"), launch: (id) => call("launch", { id }), playing: () => call("playing"), media: (action) => call("media", { action }),
      timer: (seconds) => call("timer", { seconds }), alarm: (hour, minute) => call("alarm", { hour, minute }), settings: (page) => call("settings", { page }),
    },
  };
  let voices: { name: string }[] = [];
  const voice = (cfg: () => Settings["voice"], onSpeaking: (on: boolean) => void, onSpoken: (id: number) => void, onWord: () => void): VoicePort => {
    let last = 0, mine = 0, began = false; const over = () => { set(false); onSpoken(mine); };
    // Without a voice the words are still shown, for about as long as reading them takes.
    const silent = (t: string, id: number) => setTimeout(() => { if (id === last) over(); }, 700 + t.length * 50);
    const v: VoicePort = { speaking: false, voices: () => voices, say(t, n) { const id = ++last; mine = n; began = false; if (!cfg().speak || !t) { silent(t, id); return; } void call<boolean>("speak", { id, text: t.replace(/[*_`#]/g, ""), rate: cfg().rate, voice: cfg().voiceName }).catch(() => { if (id === last && !began) { set(false); silent(t, id); } }); }, hush() { last++; void call("hush").catch(() => {}); set(false); } };
    const set = (on: boolean) => { if (on !== v.speaking) { v.speaking = on; onSpeaking(on); } }; onTts = (id, on, word) => { if (id !== last) return; if (word) { onWord(); return; } if (on) { began = true; set(true); } else over(); }; return v;
  };
  // The key stays on the native side, encrypted by the phone. The page only ever sends the question; Android adds the key and talks to Anthropic itself.
  let talk = 0; const viaAndroid = async (_u: unknown, init?: RequestInit) => {
    const h = new Headers(init?.headers), id = ++talk; let out!: ReadableStreamDefaultController<Uint8Array>, over = false; const enc = new TextEncoder(), body = new ReadableStream<Uint8Array>({ start(c) { out = c; } });
    const close = (e?: Error) => { if (over) return; over = true; talks.delete(id); if (e) out.error(e); else out.close(); };
    // The answer arrives in pieces while it is being written. Android sends the first piece with the status.
    return new Promise<Response>((ok, no) => {
      talks.set(id, (e) => { if (over) return; if (e.head) ok(new Response(body, { status: e.head.status, headers: e.head.headers })); if (e.text) out.enqueue(enc.encode(e.text)); if (e.end) close(); });
      const stop = () => { const e = new DOMException("Aborted", "AbortError"); void call("aiStop", { id }).catch(() => {}); close(e); no(e); }; if (init?.signal?.aborted) { stop(); return; } init?.signal?.addEventListener("abort", stop);
      call("ai", { id, body: String(init?.body ?? ""), version: h.get("anthropic-version") ?? "2023-06-01", beta: h.get("anthropic-beta") ?? "" }).catch((e: Error) => { close(e); no(new TypeError(e.message)); });
    });
  };
  let hasKey = false; const info = call<{ version: string; hasKey: boolean; model: string; android: string; voices: string[] }>("info").then((i) => { hasKey = i.hasKey; voices = i.voices.map((name) => ({ name })); return i; });
  const bridge = createBridge({
    device, version: __VERSION__, store: localStorage, hide: () => void call("hide"), sensors: (on) => void call("awake", { on }).catch(() => {}), phone: { kind: "android", panels: ["system", "apps", "controls", "conversation", "activity", "tracking", "clock", "memory", "settings"], voice },
    // The page itself can't reach the internet. Android asks for it, and only at the addresses on its own list.
    net: { request: (url, o) => call("reach", { url, method: o?.method ?? "GET", headers: o?.headers ?? {}, ...(o?.body ? { body: o.body } : {}) }), probe: (url) => call("probe", { url }) },
    vault: { load: () => call<string | null>("vaultLoad"), save: (v) => call<void>("vaultSave", { v }) }, save: (name, html) => call("saveReport", { name, html }),
    speech: (on, v) => { onSpeech = on; for (const e of early.splice(0)) if (e.t !== "tts" && e.t !== "ai") on(e); let wake = v.wakeSensitivity; void call("speechStart", { wake }).catch((e) => on({ t: "error", message: e.message }));
      return { audio: (s) => { const b = new Uint8Array(s.length * 2), d = new DataView(b.buffer); for (let i = 0; i < s.length; i++) d.setInt16(i * 2, Math.max(-1, Math.min(1, s[i])) * 32767, true); let t = ""; for (let i = 0; i < b.length; i += 4096) t += String.fromCharCode(...b.subarray(i, i + 4096)); n.audio(btoa(t)); },
        listen: (ms) => void call("listen", { ms }), speaking: (o, barge) => void call("speaking", { on: o, barge }), reset: () => void call("speechReset"), configure: (x) => { if (x.wakeSensitivity !== wake) { wake = x.wakeSensitivity; void call("speechStart", { wake }).catch((e) => on({ t: "error", message: e.message })); } } }; },
    checks: (sp) => [
      check("Phone control", async () => { const [i, v] = await Promise.all([info, device.native!.getVolume()]); return `${i.model}, Android ${i.android}, volume ${v.level}%`; }),
      check("Phone sensors", async () => { const s = await device.stats(), b = s.power?.battery; return `${b ? `Battery ${b.percent}%, ` : ""}memory ${Math.round(s.memPct)}%`; }),
      check("Speech recognition", async () => { for (let i = 0; i < 260 && !sp.ready && !sp.error; i++) await new Promise((r) => setTimeout(r, 150)); if (!sp.ready) throw new Error(sp.error ?? "Still loading"); return `On this phone, loaded in ${((sp.loadMs ?? 0) / 1000).toFixed(1)} s`; }),
      check("Spoken replies", async () => { const i = await info; if (!i.voices.length) throw new Error("No English voice is installed"); return `${i.voices.length} voices`; }),
    ],
    ai: { get ready() { return hasKey; }, setKey: (k) => call("setKey", { key: k }), make: async (e, o) => { const a = new Ai(e, o, "phone"); a.setClient(new Anthropic({ apiKey: "kept-by-android", dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 60000, fetch: viaAndroid as typeof fetch })); return a; } },
  });
  const boot = bridge.boot; bridge.boot = async () => { await info.catch(() => {}); return boot(); };
  return bridge;
}

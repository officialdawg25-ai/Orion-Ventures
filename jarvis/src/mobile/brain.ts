// On a phone, the interface and the assistant share one page. This joins the same engine, assistant and gesture code the computer uses to a phone.
import { ClapDetector, DEFAULT_CLAP } from "../core/clap";
import { ActionEngine } from "../core/engine";
import type { UiCommand } from "../core/intents";
import { best } from "../core/match";
import type { Boot, Bridge, Phone, Push, SelfTest, SpeechState } from "../core/ipc";
import { listenMs, loadSettings, Settings } from "../core/settings";
import { Budget } from "../core/budget";
import type { Reading } from "../core/desk/watch";
import type { Net } from "../core/desk/net";
import type { Vault } from "../core/desk/orion";
import type { Save } from "../core/desk/tools";
import { createDesk } from "../main/desk";
import type { Ai } from "../main/ai";
import { Assistant } from "../main/assistant";
import { PhoneAudit } from "./audit";
import type { Device } from "./device";
import { buildPhoneTools, unavailable } from "./tools";

/** Speech recognition, wherever it runs. */
export interface Speech { audio?(s: Float32Array): void; listen(ms: number): void; /** `barge`: somebody may speak over JARVIS without saying his name. */ speaking(on: boolean, barge: boolean): void; reset(): void; configure?(v: Settings["voice"]): void }
export type SpeechEvent = { t: "loading" } | { t: "ready"; ms: number } | { t: "error"; message: string } | { t: "wake" } | { t: "vad"; active: boolean } | { t: "listening"; on: boolean } | { t: "text"; text: string };
export type Parts = {
  device: Device; phone: Phone; version: string; store: Pick<Storage, "getItem" | "setItem">; speech: (on: (e: SpeechEvent) => void, voice: Settings["voice"]) => Speech;
  net: Net; vault: Vault; save: Save;
  checks: (sp: SpeechState) => Promise<SelfTest>[]; hide?: () => void; sensors?: (on: boolean) => void;
  ai?: { ready: boolean; make: (e: ActionEngine, o: () => Settings["ai"], w: ConstructorParameters<typeof Ai>[3]) => Promise<Ai>; setKey: (k: string | null) => Promise<{ ok: boolean; message: string }> };
};
const KEY = "jarvis.settings";
export const check = async (name: string, f: () => Promise<string>): Promise<SelfTest> => { try { return { name, ok: true, detail: await f() }; } catch (e) { return { name, ok: false, detail: e instanceof Error ? e.message : String(e) }; } };

export function createBridge(p: Parts): Bridge {
  let settings = loadSettings((() => { try { return JSON.parse(p.store.getItem(KEY) ?? "{}"); } catch { return {}; } })());
  const subs = new Set<(x: Push) => void>(), push = (x: Push) => { for (const f of subs) f(x); };
  const sp: SpeechState = { ready: false, error: null, listening: false, vad: false, loadMs: null }, state = (x: Partial<SpeechState>) => { Object.assign(sp, x); push({ ch: "speech", v: { ...sp } }); };
  const audit = new PhoneAudit(p.store), kept = (k: string) => ({ load: () => p.store.getItem(k), save: (v: string) => p.store.setItem(k, v) }), clap = new ClapDetector({ ...DEFAULT_CLAP, ...settings.clap }); let talking = false, seq = 0, away = false;
  const waits = new Map<number, (s: string | null) => void>();
  const ui = (command: UiCommand) => new Promise<string | null>((r) => {
    if (command.type === "hide") { if (p.hide) p.hide(); r(p.hide ? null : "A web page can't put itself away. Use your phone's home button."); return; }
    if (command.type === "desktop_pointer") { r("On a phone, hand control works inside JARVIS. Android and iPhones don't let an app move a pointer over other apps."); return; }
    const id = ++seq, t = setTimeout(() => { waits.delete(id); r("The interface didn't respond."); }, 15000); waits.set(id, (s) => { clearTimeout(t); waits.delete(id); r(s); }); push({ ch: "ui", v: { id, command } });
  });
  let ai: Ai | null = null, assistant: Assistant;
  const desk = createDesk({ net: p.net, readings: kept("jarvis.readings"), memory: kept("jarvis.desk"), vault: p.vault, save: p.save, settings: () => settings, assistant: () => assistant, emit: (v) => push({ ch: "desk", v }), reading: (v) => push({ ch: "read", v }), ui }), tools = [...buildPhoneTools(p.device), ...desk.tools];
  const budget = new Budget(kept("jarvis.budget"), () => settings.ai.dailyTokens), eye = { budget, tell: (v: Reading) => push({ ch: "read", v }) };
  const engine: ActionEngine = new ActionEngine(tools, { audit: (e) => void audit.write(e), onChange: (e) => { push({ ch: "exec", v: e }); assistant?.onExecution(e); } });
  const speech = p.speech((e) => {
    if (e.t === "loading") state({ ready: false, listening: false, vad: false }); else if (e.t === "ready") state({ ready: true, error: null, loadMs: e.ms }); else if (e.t === "error") state({ error: e.message }); else if (e.t === "vad") state({ vad: e.active }); else if (e.t === "listening") state({ listening: e.on });
    else if (away) return; else if (e.t === "wake") assistant.wake(); else void assistant.hear(e.text);
  }, settings.voice);
  assistant = new Assistant({
    engine, get ai() { return ai; }, knowsApp: async (n) => !p.device.native || !!best(n, await p.device.native.apps(), (a) => a.name, 0.72), aiEnabled: () => settings.ai.enabled, honorific: () => settings.voice.honorific, say: (text, id) => push({ ch: "say", v: { id, text } }), hush: () => push({ ch: "hush", v: null }), ui, activate: () => {},
    onPhase: (v) => push({ ch: "phase", v }), onTurn: (v) => push({ ch: "turn", v }), listenFor: (ms) => speech.listen(ms), followUpMs: () => listenMs(settings.voice), open: () => settings.voice.mode === "open", rest: () => speech.reset(), desk: desk.presenter, voiceActive: () => sp.vad, phone: { unavailable: unavailable(tools, p.device.kind) },
  });
  const stats = () => p.device.stats().then((v) => push({ ch: "stats", v }), () => {});
  // Out of sight means off: a phone in a pocket neither watches, listens nor acts.
  const leave = (gone: boolean) => { if (gone === away) return; away = gone; if (away) { if (engine.pending()) assistant.reject(); assistant.interrupt(); speech.reset(); push({ ch: "sensors_off", v: "lock" }); } else { push({ ch: "sensors_on", v: null }); void stats(); } };
  document.addEventListener("visibilitychange", () => leave(document.hidden)); addEventListener("jarvis-away", (e) => leave((e as CustomEvent<boolean>).detail)); // Android says so itself; its page view does not always
  setInterval(() => { if (!document.hidden) void stats(); }, 3000);

  return {
    phone: p.phone,
    async boot(): Promise<Boot> {
      if (p.ai?.ready) ai = await p.ai.make(engine, () => settings.ai, eye); void stats(); void desk.orion.start();
      const checks = await Promise.all([...p.checks(sp), check("Activity log", async () => { const v = await audit.verify(); if (!v.ok) throw new Error(`Altered at entry ${v.brokenAt}`); return `${v.entries} entries, intact`; }), ...(p.ai ? [check("AI conversation", async () => { if (!ai?.ready) throw new Error("Not connected (optional)"); return settings.ai.model; })] : [])]);
      return { platform: p.device.kind, version: p.version, settings, checks, aiReady: !!ai?.ready, canStoreKey: !!p.ai, firstRun: !settings.onboarded, aiUsed: budget.spent };
    },
    async saveSettings(x) { settings = Settings.parse({ ...settings, ...x }); p.store.setItem(KEY, JSON.stringify(settings)); clap.cfg = { ...clap.cfg, ...settings.clap }; speech.configure?.(settings.voice); push({ ch: "settings", v: settings }); return settings; },
    async setAiKey(k) {
      if (!p.ai) return { ok: false, message: "AI conversation isn't available here." }; if (k !== null && !/^sk-ant-[\w-]{20,}$/.test(k.trim())) return { ok: false, message: "That doesn't look like a Claude API key. It starts with sk-ant-." };
      const r = await p.ai.setKey(k?.trim() ?? null); if (r.ok) ai = k === null ? null : await p.ai.make(engine, () => settings.ai, eye); return r;
    },
    setKey: async () => ({ ok: false, message: "That is for the Windows version." }), arrived: async () => assistant.arrived(),
    run: (t, a, s) => assistant.run(t, a, s === "gesture" ? "gesture" : "ui"), hear: (t) => assistant.hear(t, "ui"), approve: async (v) => assistant.approve(v), reject: async () => assistant.reject(), interrupt: async () => assistant.interrupt(),
    desk: (r) => desk.request(r), signIn: (e, x) => desk.orion.signIn(e, x), signOut: () => desk.orion.signOut(), spoke: (id) => assistant.spoke(id),
    audit: async () => ({ verify: await audit.verify(), entries: audit.recent(120) }), hide: async () => p.hide?.(), desktopPointer: async () => false, pickFolder: async () => null, appIcons: async () => (await p.device.native?.apps()) ?? [],
    audio(s) { if (away) return; if (settings.clap.enabled && clap.push(s) && !talking) push({ ch: "clap", v: null }); speech.audio?.(s); },
    speaking(on) { talking = on; speech.speaking(on, settings.voice.mode === "open" && !engine.pending()); }, uiDone: (id, say) => waits.get(id)?.(say), pointer: () => {}, overlay: () => {}, sensors: (s) => { p.sensors?.((s.camera || s.mic) && s.awake !== false); if (!s.mic) speech.reset(); },
    on: (f) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}

// Connects the desktop process, the sensors and the interface state.
import { calibrate } from "../core/filter";
import type { UiCommand } from "../core/intents";
import type { MicPort, Overlay, VoicePort } from "../core/ipc";
import type { Settings } from "../core/settings";
import { Interaction } from "./interact";
import { Camera } from "./sensors/camera";
import { plan, type Condition } from "../core/care";
import { Presence } from "../core/presence";
import { compact, phone } from "./device";
import { Mic } from "./sensors/mic";
import { Voice } from "./sensors/voice";
import { ALL } from "../core/desk/businesses";
import { MODES, type Mode } from "../core/desk/types";
import { begin, finish, onDesk, onExecution, onReading, settle, type Trace } from "../core/trace";
import { closePanel, deskEvent, get, lastOpen, live, openPanel, PANELS, pending, putExec, set, stage, viewId, type PanelName } from "./store";

const J = window.jarvis;
export const ui = new Interaction({ pointer: (p) => J.pointer(p), clear: () => clearDesk(), holo: () => void openHolo(), size: () => ({ w: innerWidth, h: innerHeight }) });
const spoken = [() => get().settings!.voice, (on: boolean) => { J.speaking(on); set({ speaking: on }); if (on && asked && live.firstWords === null) live.firstWords = Math.round(performance.now() - asked); }, (id: number) => { linger(); J.spoke(id); }, () => { live.word = performance.now(); }] as const;
export const voice: VoicePort = phone?.voice?.(...spoken) ?? new Voice(...spoken);

export const camera = new Camera((m) => {
  if (m.t === "hands") { live.at = performance.now(); live.latencyMs = live.latencyMs * 0.9 + (performance.timeOrigin + live.at - m.at) * 0.1; if (get().hidden && !get().desktop && !pending(get())) { watching(m.hands.length); return; } ui.frame(m.hands, m.aspect, performance.now()); if (get().hidden) { ui.moveDesktop(); sendOverlay(); } }
  else if (m.t === "stats") { set({ vision: m }); if (get().settings?.camera.presence) presence(m.motion, get().hands.length + inView > 0); inView = 0; }
  else if (m.t === "ready") set({ camera: "on" });
  else if (m.t === "error") stopCamera(`Hand tracking stopped: ${m.message}`);
}, (why) => stopCamera(why));
export const mic: MicPort = phone?.mic?.((why) => stopMic(why)) ?? new Mic((s) => J.audio(s), (why) => stopMic(why));
live.micLevel = () => mic.level;
// Development builds only: the desktop process never loads "#test" in a packaged app.
if (location.hash === "#test" && !phone || import.meta.env.MODE === "e2e") (window as unknown as { __t: object }).__t = { ui, live, get };

const sync = () => J.sensors({ camera: !!camera.stream, mic: mic.on, awake: rested.awake });
const why = (e: unknown, dev: string) => { const n = (e as DOMException)?.name; return n === "NotAllowedError" ? (phone?.kind === "android" ? `Android is blocking the ${dev}. Allow it in Settings > Apps > Orion JARVIS > Permissions.` : phone ? `The ${dev} is blocked. Allow it for this site in your browser, then try again.` : `Windows is blocking the ${dev}. Allow it in Settings > Privacy & security.`) : n === "NotFoundError" ? `No ${dev} was found.` : n === "NotReadableError" ? `The ${dev} is in use by another ${phone ? "app" : "program"}.` : e instanceof Error ? e.message : String(e); };
export async function startCamera(): Promise<string | null> {
  if (camera.stream) return null; if (phone && (condition?.heat ?? 0) >= 3) return "The phone is too hot for the camera. Let it cool down first."; used(); set((s) => ({ camera: "starting", sensorError: { ...s.sensorError, camera: "" } }));
  who = new Presence(); try { await camera.start(get().settings!.camera); sync(); return null; } catch (e) { const m = why(e, "camera"); stopCamera(m); return m; }
}
export function stopCamera(error = "") { camera.stop(); ui.lostAll(); set((s) => ({ camera: error ? "error" : "off", vision: null, present: null, sensorError: { ...s.sensorError, camera: error } })); sync(); }
export async function startMic(): Promise<string | null> {
  if (mic.on) return null; set((s) => ({ mic: "starting", sensorError: { ...s.sensorError, mic: "" } }));
  try { await mic.start(get().settings!.voice); set({ mic: "on" }); sync(); return null; } catch (e) { const m = why(e, "microphone"); stopMic(m); return m; }
}
export function stopMic(error = "") { mic.stop(); set((s) => ({ mic: error ? "error" : "off", sensorError: { ...s.sensorError, mic: error } })); sync(); }

// Presence is judged from movement alone. No face is looked for and nothing is kept.
let who = new Presence(), inView = 0; const watching = (hands: number) => { inView = hands; if (get().hands.length) ui.lostAll(); };
function presence(motion: number, hand: boolean) { const e = who.push(motion, hand, performance.now()); if (who.state !== get().present) set({ present: who.state }); if (e === "arrived" && get().settings!.camera.welcome) void J.arrived(); }
/** With "greet me" on, the camera stays on while the assistant is hidden, at a walking pace. The camera mark stays on the screen the whole time. */
const guards = () => { const c = get().settings?.camera; return !phone && !!c?.presence && c.welcome; };
const pace = () => { if (camera.stream) camera.config({ ...get().settings!.camera, maxFps: get().hidden && !get().desktop ? 5 : Math.min(get().settings!.camera.maxFps, rested.maxFps) }); };

// Phones only: less work when hot or low on battery, and rest when nobody is using it.
let condition: Condition | null = null, lastUse = performance.now(), rested = plan(null, 0, 0); const used = () => { lastUse = performance.now(); live.unused = false; document.body.classList.remove("still"); if (phone && !rested.awake) look(); };
function look() {
  const old = rested, s = get().settings; if (!s) return; if (get().hands.length || pending(get()) || get().speaking) lastUse = performance.now();
  rested = plan(condition, performance.now() - lastUse, s.care.restMin); live.calm = rested.calm; live.unused = performance.now() - lastUse > 15000; document.body.classList.toggle("still", live.unused);
  if (rested.cameraOff && camera.stream) { stopCamera(); caption(rested.cameraOff === "hot" ? "The phone is getting hot, so I switched the camera off." : "Nobody used the camera for a while, so I switched it off."); }
  if (rested.maxFps !== old.maxFps) pace(); if (rested.awake !== old.awake) sync();
}
if (phone) { setInterval(look, 2000); for (const e of ["pointerdown", "keydown"]) addEventListener(e, used, true); }

export async function save(p: Partial<Settings>) {
  const old = get().settings!, next = await J.saveSettings(p); set({ settings: next });
  if (camera.stream) { if (old.camera.deviceId !== next.camera.deviceId || old.camera.delegate !== next.camera.delegate) { camera.stop(); await startCamera(); } else pace(); }
  if (mic.on && old.voice.deviceId !== next.voice.deviceId) { stopMic(); await startMic(); }
}
export function clearDesk() { if (get().panels.length) set((s) => ({ panels: s.panels.filter((p) => p.pin && !viewId(p.name)), focus: null, full: null, ws: null, ripple: s.ripple + 1 })); void J.desk({ t: "clear" }); }
/** Goes to a workspace. One that is already on the desk comes back as it was left; a new one is read. Null is the open desk. */
export function goWorkspace(m: Mode | null) {
  showDesk(); set({ full: null, sheet: null }); if (!m) { set({ ws: null }); return; }
  const v = get().desk.views.findLast((x) => x.ask.mode === m); if (!v) { void J.desk({ t: "show", businesses: ALL, topic: "overview", mode: m }); return; }
  set({ ws: m }); openPanel(`view:${v.id}`); void J.desk({ t: "select", id: v.id });
}
/** The next or the previous of the places that are in use, or of all five when none is. */
export function stepWorkspace(by: 1 | -1) { const s = get(), used = MODES.filter((m) => s.panels.some((p) => p.ws === m)), l: (Mode | null)[] = used.length ? [null, ...used] : [null, ...MODES], i = l.indexOf(s.ws); goWorkspace(l[(i + by + l.length) % l.length]); }
/** Shows the desk. The camera is a separate matter: a presentation doesn't need it. */
export function showDesk() {
  if (get().view === "holo") return; set((s) => ({ view: "holo", settingsOpen: false, ripple: s.ripple + 1 })); void J.desk({ t: "visible", on: true });
}
export async function openHolo(): Promise<string | null> {
  if (get().view === "holo") return null; showDesk();
  if (!get().panels.length) { const l = lastOpen(); if (l.length) for (const n of compact() ? l.slice(-1) : l) openPanel(n); else if (!compact()) { const a = stage(), at = (x: number, y: number) => ({ x: (a.x + a.w * x) / innerWidth, y: (a.y + a.h * y) / innerHeight }); openPanel("system", at(0.3, 0.32), "default"); openPanel("clock", at(0.78, 0.24), "default"); } }
  return get().settings!.camera.allowed ? startCamera() : "The holo desk is open, but the camera isn't allowed yet, so I can't see your hands.";
}
export function closeHolo() { set({ view: "hud", menus: {}, drag: null, full: null, sheet: null }); void J.desk({ t: "visible", on: false }); if (!get().settings!.camera.autoStart && !guards()) stopCamera(); }

async function command(c: UiCommand): Promise<string | null> {
  const s = get(), sir = s.settings!.voice.honorific ? `, ${s.settings!.voice.honorific}` : "";
  switch (c.type) {
    case "holo": if (c.open) { if (s.view === "holo") return `The holo desk is already open${sir}.`; return (await openHolo()) ?? `The holo desk is open${sir}.`; } if (s.view !== "holo") return "The holo desk isn't open."; closeHolo(); return "Holo desk closed.";
    case "desk": showDesk(); return null;
    case "camera": if (!c.on) { stopCamera(); return "Camera off."; } if (!s.settings!.camera.allowed) return "You haven't allowed the camera yet. You can allow it in settings."; return (await startCamera()) ?? "Camera on.";
    case "mic": if (!c.on) { stopMic(); return "Microphone off. Use the screen to turn it back on."; } return (await startMic()) ?? "Microphone on.";
    case "panel": { const n = ({ performance: "system", processes: "system", applications: "apps", launcher: "apps", history: "activity", audit: "activity", voice: "conversation", chat: "conversation", camera: "tracking", media: "controls" } as Record<string, PanelName>)[c.name] ?? (c.name as PanelName);
      if (phone && !PANELS.some((x) => x.name === n)) return "There's nothing like that to show on a phone. That one is for the Windows version.";
      if (n === "settings" && s.view !== "holo") { set({ settingsOpen: c.open }); return c.open ? "Settings are open." : null; }
      if (!c.open) { closePanel(n); return null; } if (s.view !== "holo") await openHolo(); openPanel(n); return null; }
    case "clear": clearDesk(); return null;
    case "calibrate": if (!camera.stream) return "Turn the camera on first."; set({ calibrating: true }); return "Move your hand around the whole area you want to use.";
    default: return null;
  }
}

/** Samples a sweep of the user's comfortable reach, then maps it to the whole screen. */
export async function runCalibration(ms: number, onProgress: (p: number, n: number) => void): Promise<boolean> {
  const pts: { x: number; y: number }[] = []; ui.onSample = (p) => pts.push(p); const t0 = performance.now();
  while (performance.now() - t0 < ms && camera.stream) { onProgress((performance.now() - t0) / ms, pts.length); await new Promise((r) => setTimeout(r, 60)); }
  ui.onSample = null; const r = calibrate(pts); if (r) await save({ region: r }); return !!r;
}

function sendOverlay() {
  const s = get(), p = ui.lead();
  J.overlay({ cursor: (s.desktop || pending(s)) && p ? p : null, approval: pending(s), hold: s.approveHold, cam: !!camera.stream, mic: mic.on, desktop: s.desktop, engaged: s.engaged, caption: s.caption, phase: s.speech.listening && s.phase === "idle" ? "listening" : s.phase } satisfies Overlay);
}
/** The sentence being said stays until it has been said, and a little longer. */
function linger(ms = 2500) { clearTimeout(capTimer); capTimer = window.setTimeout(() => set({ caption: "" }), ms); }
let capTimer = 0; function caption(text: string) { set({ caption: text }); clearTimeout(capTimer); capTimer = window.setTimeout(() => set({ caption: "" }), 3500 + text.length * 70); }

/** Keeps the activity trace in step with what really happens. */
const trace = (f: (t: Trace, now: number) => Trace) => { const t = get().trace; if (t) { const n = f(t, Date.now()); if (n !== t) set({ trace: n }); } };
let asked = 0; // when the latest request came in

export async function boot() {
  let resume = { camera: false, mic: false };
  J.on((p) => {
    switch (p.ch) {
      case "phase": set({ phase: p.v }); if (p.v === "idle") trace(settle); break;
      case "read": { const r = p.v, o = live.service[r.to] ?? { busy: 0, at: 0, state: "ok" as const }; live.service[r.to] = r.state === "open" ? { ...o, busy: o.busy + 1, at: performance.now() } : { busy: Math.max(0, o.busy - 1), at: performance.now(), state: r.state }; if (r.used !== undefined) set({ aiUsed: r.used }); trace((t) => onReading(t, r)); break; }
      case "turn": if (p.v.role === "user") { used(); asked = performance.now(); live.firstWords = null; const v = p.v; set({ trace: begin(v.text, v.at) }); } set((s) => ({ turns: (s.turns.some((t) => t.id === p.v.id) ? s.turns.map((t) => (t.id === p.v.id ? p.v : t)) : [...s.turns, p.v]).slice(-60) })); break;
      case "exec": { const isNew = p.v.status === "awaiting_approval" && pending(get())?.id !== p.v.id; if (isNew) ui.approvalAppeared(); if (!(p.v.readOnly && p.v.source === "ui")) putExec(p.v); if (p.v.source !== "ui" || get().trace?.end === null) trace((t, n) => (t.end ? t : onExecution(t, p.v, n))); if (p.v.status !== "awaiting_approval" && get().approveHold) set({ approveHold: 0 }); break; }
      case "stats": if (p.v.care) condition = p.v.care; set((s) => ({ stats: [...s.stats, p.v].slice(-60) })); break;
      case "speech": set({ speech: p.v }); break;
      case "say": caption(p.v.text); clearTimeout(capTimer); voice.say(p.v.text, p.v.id); break; case "hush": voice.hush(); linger(0); break;
      case "desk": { const v = p.v; if (v.t === "view" && (!get().trace || get().trace!.end)) set({ trace: begin(v.view.title, Date.now()) }); deskEvent(v); trace((t, n) => onDesk(t, v, get().desk.views, n, get().settings?.voice.speak !== false)); break; }
      case "ui": void command(p.v.command).catch((e) => String(e?.message ?? e)).then((r) => J.uiDone(p.v.id, r)); break;
      case "activate": set({ hidden: false }); pace(); if (resume.camera && get().view === "holo") void startCamera(); resume.camera = false; break;
      case "clap": if (get().view === "holo") clearDesk(); else void openHolo(); break;
      case "hidden": set({ hidden: true, desktop: p.v.desktop, menus: {}, drag: null }); if (!p.v.desktop && camera.stream && !guards()) { resume.camera = true; stopCamera(); } pace(); break;
      case "desktop": set({ desktop: p.v }); ui.engine.setEngaged(false); break;
      case "sensors_off": resume = p.v === "lock" ? { camera: !!camera.stream, mic: mic.on } : { camera: false, mic: false }; stopCamera(); stopMic(); voice.hush(); break;
      case "sensors_on": used(); if (resume.camera) void startCamera(); if (resume.mic) void startMic(); resume = { camera: false, mic: false }; break;
      case "settings": set({ settings: p.v }); break; case "update": set({ update: p.v }); break;
    }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) set({ hidden: false }); });
  setInterval(() => { if (get().hidden) sendOverlay(); }, 250);
  for (const e of ["online", "offline"]) addEventListener(e, () => { set({ offline: !navigator.onLine }); if (!navigator.onLine) trace((t, n) => (Object.keys(t.open).length ? finish(t, "Failed", "The connection was lost", n) : t)); });
  void J.desk({ t: "sync" });
  const b = await J.boot(); set({ boot: b, aiUsed: b.aiUsed ?? 0, settings: b.settings, onboarding: b.firstRun });
  if (!b.firstRun) { if (b.settings.voice.allowed && b.settings.voice.listenOnStart) void startMic(); if (b.settings.camera.allowed && b.settings.camera.autoStart) void startCamera(); }
}

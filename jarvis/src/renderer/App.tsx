import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Execution } from "../core/engine";
import { HOLD_MS } from "../core/card";
import { closeHolo, openHolo, runCalibration, startCamera, startMic, stopCamera, stopMic, save, voice } from "./app-core";
import { here, phone } from "./device";
import { MENU, slot } from "./interact";
import { PanelBody } from "./panels";
import { Holo, Sheet, useMedia } from "./desk";
import { COMPACT } from "./device";
import { Core, Offline, Rail, Timeline } from "./shell";
import { status } from "./state";
import { Settings } from "./Settings";
import { get, live, PANELS, pending, set, useStore, type PanelName } from "./store";
import type { Side } from "../core/hand";

const J = window.jarvis;
export function App() {
  const view = useStore((s) => s.view), settings = useStore((s) => s.settingsOpen), onboarding = useStore((s) => s.onboarding), calibrating = useStore((s) => s.calibrating), sheet = useStore((s) => s.sheet);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key !== "Escape") return; const s = get(); if (s.calibrating) return; if (pending(s)) void J.reject(); else if (s.settingsOpen) set({ settingsOpen: false }); else if (s.sheet) set({ sheet: null }); else if (s.full) set({ full: null }); else if (s.view === "holo") closeHolo(); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, []);
  return <>
    {view === "boot" ? <Boot /> : view === "holo" ? <Holo /> : <Hud />}
    {sheet && view !== "boot" && <Sheet />}
    {settings && view !== "boot" && <div className="modal" role="dialog" aria-label="Settings" data-solid><header><h2>Settings</h2><button className="quiet" onClick={() => set({ settingsOpen: false })}>Close</button></header><Settings /></div>}
    {onboarding && view !== "boot" && <Onboarding />}
    {calibrating && <Calibration />}
    <Approval /><Cursors />
  </>;
}

// ---- start-up: each line is the result of a real check ----------------------------------------------------------------------
function Boot() {
  const b = useStore((s) => s.boot), bad = b?.checks.filter((c) => !c.ok && c.name !== "AI conversation") ?? [], n = bad.length;
  // Long enough to read what is missing, and no longer than a glance when nothing is.
  useEffect(() => { if (!b) return; const t = setTimeout(() => set({ view: "hud" }), n ? 1600 : 450); return () => clearTimeout(t); }, [b, n]);
  return <main className="boot" onClick={() => b && set({ view: "hud" })}>
    <div className="boot-mark"><h1>J.A.R.V.I.S.</h1><p>{b ? `Orion Ventures, version ${b.version}` : `Checking this ${here}`}</p></div>
    <ul>{b?.checks.map((c) => <li key={c.name} className={c.ok ? "ok" : "bad"}><b>{c.name}</b><span>{c.detail}</span></li>)}</ul>
    {b && <p className="boot-end" role="status">{bad.length ? `Ready, without ${bad.map((c) => c.name.toLowerCase()).join(" and ")}.` : "All systems online."}</p>}
  </main>;
}

// ---- command centre -----------------------------------------------------------------------------------------------------------------
export function Sensors() {
  const s = useStore((x) => x.settings), cam = useStore((x) => x.camera), mic = useStore((x) => x.mic), err = useStore((x) => x.sensorError);
  const allow = async (k: "camera" | "voice") => { const c = s![k]; if (!c.allowed) await save({ [k]: { ...c, allowed: true } } as never); };
  const word = { off: "off", starting: "starting", on: "on", error: "unavailable" };
  return <div className="sensors">
    <button className={`sensor ${cam}`} aria-pressed={cam === "on"} title={err.camera || undefined} onClick={async () => { if (cam === "on" || cam === "starting") stopCamera(); else { await allow("camera"); await startCamera(); } }}><i />Camera {word[cam]}</button>
    <button className={`sensor ${mic}`} aria-pressed={mic === "on"} title={err.mic || undefined} onClick={async () => { if (mic === "on" || mic === "starting") stopMic(); else { await allow("voice"); await startMic(); } }}><i /><span>Mic<span className="long">rophone</span> {word[mic]}</span></button>
  </div>;
}
export function Clock({ big }: { big?: boolean }) { const [t, setT] = useState(() => new Date()); useEffect(() => { const i = setInterval(() => setT(new Date()), 1000); return () => clearInterval(i); }, []); return <div className={big ? "clock big" : "clock"}><b>{t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b><span>{t.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</span></div>; }

/** The home of the assistant. On a phone only the core, what was said and the way to answer. The rest is one tap away. */
function Hud() {
  const st = useStore(status), heard = useStore((s) => s.turns.findLast((t) => t.role === "user")?.text), said = useStore((s) => s.turns.findLast((t) => t.role === "assistant")?.text), camErr = useStore((s) => s.sensorError.camera), present = useStore((s) => s.present), update = useStore((s) => s.update), cam = useStore((s) => s.camera), small = useMedia(COMPACT), chips = useStore((s) => s.desk.suggest), rail = !phone || !small;
  return <main className="hud">
    <header className="bar"><strong>J.A.R.V.I.S.</strong><Sensors />{present === false && <span className="note">Nobody {phone ? "in view" : "at the desk"}</span>}{update && <button className="quiet" onClick={() => { set({ update: null }); void J.run("app.update", {}, "ui"); }}>Version {update.version} is out</button>}<Clock /><button className="ib quiet" aria-label="More" title="More" onClick={() => set({ sheet: "more" })}><svg className="icon" viewBox="0 0 20 20" aria-hidden><path d="M4 6h12M4 10h12M4 14h12" /></svg></button></header>
    {rail && <Rail />}
    <section className="centre">
      <Core /><p className="state" role="status">{st}</p>
      <div className="talk" aria-live="polite">{heard && <p className="heard">{heard}</p>}{said && <p className="said">{said}</p>}</div>
      <Offline />{phone && <Timeline last={2} />}
    </section>
    {!phone && <aside className="right"><section aria-label="Latest request"><h2>Latest request</h2><Timeline /></section><section aria-label="System"><h2>System</h2><PanelBody name="system" /></section><section aria-label="Activity"><h2>Activity</h2><PanelBody name="activity" /></section></aside>}
    <footer className="dock">
      {phone && !heard && <div className="suggest" aria-label="Suggestions">{(chips.length ? chips.slice(0, 3) : ["Show all businesses", "What needs my attention?", "Review recent deployments"]).map((c) => <button key={c} onClick={() => void J.hear(c)}>{c}</button>)}</div>}
      {phone && <Talk />}<button className={phone ? "quiet" : "primary"} onClick={() => void openHolo()}>Open holo desk</button>
      {!phone && <><button disabled={cam !== "on"} title={cam !== "on" ? "Turn the camera on first" : undefined} onClick={() => void J.desktopPointer(true)}>Control the desktop by hand</button>
      <button onClick={() => void J.run("screen.screenshot", {}, "ui")}>Screenshot</button></>}
      <Ask />
      {!phone && <button className="quiet" onClick={() => set({ settingsOpen: true })}>Settings</button>}{phone?.kind !== "web" && <button className="quiet" onClick={() => void J.hide()}>Hide</button>}
      {camErr && <p className="error" role="alert">{camErr}</p>}
    </footer>
  </main>;
}
/** The one thing a phone user reaches for, under the thumb. */
function Talk() {
  const mic = useStore((s) => s.mic), talking = useStore((s) => s.speaking), on = mic === "on" || mic === "starting";
  return <button className={`primary talkkey ${on ? "live" : ""}`} aria-pressed={on} onClick={async () => { if (talking) { voice.hush(); void J.interrupt(); if (on) return; } if (on) { stopMic(); return; } const v = get().settings!.voice; if (!v.allowed) await save({ voice: { ...v, allowed: true } }); await startMic(); }}>{talking && on ? "Stop talking" : on ? "Stop listening" : "Talk"}</button>;
}
const EXAMPLE = phone?.kind === "android" ? "flashlight on" : phone ? "show VYBE" : "open my browser";
export function Ask({ hint }: { hint?: string }) { const [t, setT] = useState(""); return <form className="ask" onSubmit={(e) => { e.preventDefault(); if (t.trim()) { void J.hear(t.trim()); setT(""); } }}><input aria-label="Command" placeholder={hint ?? (phone ? `Type, or try “${EXAMPLE}”` : `Type a command, for example “${EXAMPLE}”`)} value={t} onChange={(e) => setT(e.target.value)} /></form>; }
// ---- approval -----------------------------------------------------------------------------------------------------------------------
function Approval() {
  const e = useStore(pending); return e ? <Card key={e.id} e={e} /> : null;
}
function Card({ e }: { e: Execution }) {
  const hold = useStore((s) => s.approveHold), [left, setLeft] = useState(30), timer = useRef(0);
  useEffect(() => { const f = () => setLeft(Math.max(0, Math.ceil(((e.expiresAt ?? 0) - Date.now()) / 1000))); f(); const t = setInterval(f, 500); return () => { clearInterval(t); clearInterval(timer.current); }; }, [e]);
  const high = e.risk === 3, stop = () => { clearInterval(timer.current); timer.current = 0; set({ approveHold: 0 }); };
  const start = () => { if (!high || timer.current) return; const t0 = performance.now(); timer.current = window.setInterval(() => { const p = (performance.now() - t0) / HOLD_MS; set({ approveHold: Math.min(1, p) }); if (p >= 1) { stop(); void J.approve("hold"); } }, 30); };
  return <aside className={`card ${high ? "high" : ""}`} role="alertdialog" aria-label={e.title} data-solid>
    <p className="risk">{high ? "High risk" : "Needs your approval"}<span>{left} s</span></p><h2>{e.title}</h2>{e.preview && <p>{e.preview}</p>}
    <div className="answers">
      <button className="approve" data-approve style={{ "--hold": hold } as CSSProperties} onClick={() => !high && void J.approve("click")} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onKeyDown={(k) => (k.key === " " || k.key === "Enter") && !k.repeat && start()} onKeyUp={stop}>{high ? "Hold to approve" : "Approve"}</button>
      <button className="reject" data-reject onClick={() => void J.reject()}>Reject</button>
    </div>
    <p className="hint">{high ? `Pinch and hold, or say “confirm ${e.confirmWord}”.` : `${phone ? "Tap or pinch it" : "Pinch it"}, pinch twice anywhere, or say “go ahead”.`}</p>
  </aside>;
}

// ---- hands --------------------------------------------------------------------------------------------------------------------------
function Cursors() {
  const l = useRef<HTMLDivElement>(null), r = useRef<HTMLDivElement>(null), shown = useRef<Record<Side, { x: number; y: number } | null>>({ Left: null, Right: null });
  useEffect(() => { let raf = 0, t = 0; const f = () => { if (live.pointers.length) raf = requestAnimationFrame(f); else t = window.setTimeout(f, live.unused ? 500 : 60); if (get().hidden) return; const on = get().engaged; for (const [side, el] of [["Left", l.current], ["Right", r.current]] as const) { const p = live.pointers.find((q) => q.side === side); if (!el) continue; if (!p) { el.hidden = true; shown.current[side] = null; continue; } const o = shown.current[side], n = o ? { x: o.x + (p.x - o.x) * 0.6, y: o.y + (p.y - o.y) * 0.6 } : { x: p.x, y: p.y }; shown.current[side] = n; el.hidden = false; el.style.transform = `translate(${n.x * innerWidth}px,${n.y * innerHeight}px)`; el.className = `cursor ${p.pinching ? "pinch" : ""} ${on ? "" : "idle"}`; el.style.setProperty("--p", String(p.pinchAmount)); } }; f(); return () => { cancelAnimationFrame(raf); clearTimeout(t); }; }, []);
  const drag = useStore((s) => s.drag), menus = useStore((s) => s.menus);
  return <div id="cursors" aria-hidden>
    {(Object.entries(menus) as [Side, import("./store").Menu][]).map(([side, m]) => <div key={side} className="radial" style={{ left: m.x, top: m.y }}>{MENU.map((n, i) => { const p = slot(i); return <span key={n} className={i === m.hot ? "hot" : ""} style={{ transform: `translate(-50%,-50%) translate(${p.x}px,${p.y}px)` }}>{PANELS.find((x) => x.name === n)!.label}</span>; })}</div>)}
    <div ref={l} className="cursor" hidden><i />{drag?.side === "Left" && <em>{drag.item.label}</em>}</div><div ref={r} className="cursor" hidden><i />{drag?.side === "Right" && <em>{drag.item.label}</em>}</div>
  </div>;
}

// ---- drop targets ---------------------------------------------------------------------------------------------------------------------
/** Dropping something on a target runs the matching action, as in the recording where a model is dropped on the printer. */
export function Drops() {
  const it = useStore((s) => s.drag!.item);
  const z: [string, () => Promise<unknown>, string?][] = it.kind === "file" ? [["Open", () => J.run("files.open_result", { index: it.index }, "gesture")], ["Move to Documents", () => J.run("files.move", { index: it.index, folder: "documents" }, "gesture")], ["Move to Desktop", () => J.run("files.move", { index: it.index, folder: "desktop" }, "gesture")], ["Recycle Bin", () => J.run("files.delete", { index: it.index }, "gesture"), "danger"]]
    : [["Open in editor", () => J.run("project.open", { name: it.name }, "gesture")], ["Run tests", () => J.run("project.run", { project: it.name, workflow: "test" }, "gesture")], ["Open on GitHub", () => J.run("github.open", { repo: it.name }, "gesture")]];
  return <footer className="drops">{z.map(([l, f, c]) => <Drop key={l} label={l} run={f} cls={c} />)}</footer>;
}
function Drop({ label, run, cls }: { label: string; run: () => Promise<unknown>; cls?: string }) { const r = useRef<HTMLDivElement>(null); useEffect(() => { const e = r.current!, f = () => void run(); e.addEventListener("jarvis-drop", f); return () => e.removeEventListener("jarvis-drop", f); }, []); return <div ref={r} data-drop className={cls}>{label}</div>; }

// ---- first run and calibration -----------------------------------------------------------------------------------------------------------
function Onboarding() {
  const s = useStore((x) => x.settings)!, mic = useStore((x) => x.mic), cam = useStore((x) => x.camera), err = useStore((x) => x.sensorError);
  const row = (t: string, d: string, on: boolean, st: string, e: string, go: () => void): ReactNode => <li><div><h3>{t}</h3><p>{e || d}</p></div><button className={on ? "done" : "primary"} disabled={on || st === "starting"} onClick={go}>{on ? "Allowed" : st === "starting" ? "Starting" : e ? "Try again" : "Allow"}</button></li>;
  return <div className="modal onboarding" role="dialog" aria-label="Set up" data-solid>
    <header><h2>Set up</h2></header><p>Nothing is switched on until you allow it here. Both can be turned off at any time from the top bar{phone ? "" : ", the tray,"} or by voice.</p>
    <ul>{row("Microphone", phone?.kind === "web" ? "Listens after you tap Talk. Your browser recognises the speech, and most browsers send the sound to their maker to do that. The Android app does it on the phone." : `Listens for “Jarvis” and a double clap. Speech is recognised on this ${here} and never recorded.`, mic === "on", mic, err.mic, async () => { await save({ voice: { ...s.voice, allowed: true, listenOnStart: phone?.kind !== "web" } }); void startMic(); })}
      {row("Camera", `Sees your hands while the holo desk ${phone ? "is open" : "or desktop control is in use"}. Pictures are never saved or sent.`, cam === "on", cam, err.camera, async () => { await save({ camera: { ...get().settings!.camera, allowed: true } }); void startCamera(); })}</ul>
    <div className="answers"><button className="primary" onClick={async () => { await save({ onboarded: true }); set({ onboarding: false }); voice.say(`At your service${s.voice.honorific ? `, ${s.voice.honorific}` : ""}.`, 0); }}>{mic === "on" || cam === "on" ? "Finish" : "Continue without them"}</button></div>
  </div>;
}
function Calibration() {
  const [p, setP] = useState(0), [r, setR] = useState<boolean | null>(null), n = useStore((s) => s.hands.length);
  const go = () => { setR(null); void runCalibration(8000, (x) => setP(x)).then((ok) => { setR(ok); if (ok) setTimeout(() => set({ calibrating: false }), 1400); }); }; useEffect(go, []);
  return <div className="calibration" role="dialog" aria-label="Calibration" data-solid><h2>{r === null ? "Point, and trace the edges of the area you want to use" : r ? "Saved. That area now covers the whole screen." : "I didn't see enough movement."}</h2><progress value={r === null ? p : 1} />{r === null && !n && p > 0.2 && <p>I can't see a hand yet.</p>}{r === false && <div className="answers"><button className="primary" onClick={go}>Try again</button><button onClick={() => set({ calibrating: false })}>Cancel</button></div>}</div>;
}
export type { PanelName };

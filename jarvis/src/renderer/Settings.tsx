import { useEffect, useRef, useState, type ReactNode } from "react";
import { ACTIONS, DEFAULT_GESTURES, GESTURES, type GestureName } from "../core/gestures";
import { DEFAULT_REGION } from "../core/filter";
import { BUSINESSES } from "../core/desk/businesses";
import type { KeyName } from "../core/ipc";
import type { Settings as S } from "../core/settings";
import { save, voice } from "./app-core";
import { here, phone } from "./device";
import { Account } from "./desk";
import { get, set, useStore } from "./store";

const J = window.jarvis, web = phone?.kind === "web";
const G: Record<GestureName, string> = { palm_hold: "Hold an open palm", fist_hold: "Hold a fist", pinch: "Pinch", double_pinch: "Pinch twice", two_scroll: "Move two fingers", three_adjust: "Move three fingers up or down", three_swipe_left: "Swipe three fingers left", three_swipe_right: "Swipe three fingers right", thumb_up_hold: "Hold a thumb up", thumb_down_hold: "Hold a thumb down" };
const A: Record<string, string> = { engage: "Start hand control", pause: "Pause hand control", select: "Select", confirm: "Approve a request", scroll: "Scroll", volume: "Change volume", window_prev: "Previous window or panel", window_next: "Next window or panel", approve: "Approve a request", reject: "Reject a request", menu: "Clear the desk", none: "Nothing" };
/** Pinching must stay a selection, and scrolling only makes sense for a movement. */
const choices = (g: GestureName) => g === "pinch" ? ["select"] : g === "two_scroll" ? ["scroll", "none"] : g === "three_adjust" ? ["volume", "none"] : ACTIONS.filter((a) => a !== "select" && a !== "scroll" && (a !== "confirm" || g === "double_pinch") && (g === "double_pinch" ? ["confirm", "none"].includes(a) : true));

const Row = ({ label, help, children }: { label: string; help?: string; children: ReactNode }) => <label className="row"><span>{label}{help && <small>{help}</small>}</span>{children}</label>;
const Check = ({ label, help, v, on }: { label: string; help?: string; v: boolean; on: (b: boolean) => void }) => <Row label={label} help={help}><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} /></Row>;
function Range({ label, help, v, min, max, step = 0.05, on, show }: { label: string; help?: string; v: number; min: number; max: number; step?: number; on: (n: number) => void; show?: (n: number) => string }) {
  // The slider works in 0..100 so that pinching and the mouse behave the same.
  const [n, setN] = useState(v); useEffect(() => setN(v), [v]); const ref = useRef<HTMLInputElement>(null), done = useRef(() => {}); done.current = () => { if (n !== v) on(n); };
  useEffect(() => { const e = ref.current!, f = () => done.current(); e.addEventListener("change", f); return () => e.removeEventListener("change", f); }, []); const k = Math.round(((n - min) / (max - min)) * 100), snap = (p: number) => Math.round((min + (p / 100) * (max - min)) / step) * step;
  return <Row label={label} help={help}><span className="ranged"><input type="range" min={0} max={100} value={k} onChange={(e) => setN(snap(Number(e.target.value)))} ref={ref} /><b>{show ? show(n) : `${k}%`}</b></span></Row>;
}

export function Settings() {
  const aiUsed = useStore((x) => x.aiUsed);
  const s = useStore((x) => x.settings)!, boot = useStore((x) => x.boot), [dev, setDev] = useState<MediaDeviceInfo[]>([]), cam = useStore((x) => x.camera), mic = useStore((x) => x.mic);
  useEffect(() => { void navigator.mediaDevices.enumerateDevices().then(setDev); }, [cam, mic]);
  const up = <K extends keyof S>(k: K, p: Partial<S[K]>) => void save({ [k]: { ...(s[k] as object), ...p } } as Partial<S>), g = s.gestures as S["gestures"] & typeof DEFAULT_GESTURES;
  const pick = (kind: MediaDeviceKind, v: string, on: (id: string) => void) => <select value={v} onChange={(e) => on(e.target.value)}><option value="">System default</option>{dev.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== "default").map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Unnamed device"}</option>)}</select>;
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  return <div className="settings">
    <h3>Voice</h3>
    {!web && <Check label="Listen when the app starts" v={s.voice.listenOnStart} on={(v) => up("voice", { listenOnStart: v, ...(v ? { allowed: true } : {}) })} />}
    {!phone && <Row label="Microphone">{pick("audioinput", s.voice.deviceId, (d) => up("voice", { deviceId: d }))}</Row>}
    <Row label="Conversation" help={s.voice.mode === "open" ? (web ? "After you tap Talk, it keeps listening from one request to the next. It switches off after a few quiet minutes." : "Say “Jarvis” once, then keep talking. It listens for about three minutes after each exchange. Say “that's all” to end it.") : web ? "Tap Talk again when it has gone quiet." : "Every request starts with “Jarvis”."}><select value={s.voice.mode} onChange={(e) => up("voice", { mode: e.target.value as "open" })}><option value="open">Continuous</option><option value="wake">{web ? "One request at a time" : "Wake word each time"}</option></select></Row>
    {!web && <><Range label="Wake word sensitivity" help="Lower it if “Jarvis” is heard when nobody said it." v={s.voice.wakeSensitivity} min={0} max={1} on={(v) => up("voice", { wakeSensitivity: v })} />
    {s.voice.mode === "wake" && <Range label="Keep listening after a reply" v={s.voice.followUpMs} min={0} max={20000} step={500} show={sec} on={(v) => up("voice", { followUpMs: v })} />}</>}
    <Check label="Speak replies" v={s.voice.speak} on={(v) => up("voice", { speak: v })} />
    <Row label="Voice"><select value={s.voice.voiceName} onChange={(e) => up("voice", { voiceName: e.target.value })}><option value="">Automatic</option>{voice.voices().map((v) => <option key={v.name}>{v.name}</option>)}</select></Row>
    <Row label="Address me as"><input defaultValue={s.voice.honorific} maxLength={20} placeholder="Nothing" onBlur={(e) => e.target.value !== s.voice.honorific && up("voice", { honorific: e.target.value.trim() })} /></Row>
    <h3>Presentations</h3>
    <Check label="Keep it short" help="Say only the most important part. Everything is still shown." v={s.desk.brief} on={(v) => up("desk", { brief: v })} />
    <Check label="Don't say company figures aloud" help="Money and customer numbers are shown, not spoken, for when others can hear." v={s.desk.quietFigures} on={(v) => up("desk", { quietFigures: v })} />
    <h3>Orion account</h3><Account />
    {!web && <><h3>Clapping</h3>
    <Check label="Clap to activate" help="Opens the assistant. On the holo desk, clears it." v={s.clap.enabled} on={(v) => up("clap", { enabled: v })} />
    <Row label="Pattern"><select value={s.clap.count} onChange={(e) => up("clap", { count: Number(e.target.value) as 1 | 2 | 3 })}><option value={1}>One clap</option><option value={2}>Two claps</option><option value={3}>Three claps</option></select></Row>
    <Range label="Clap sensitivity" v={s.clap.sensitivity} min={0} max={1} on={(v) => up("clap", { sensitivity: v })} /></>}
    <h3>Camera and hands</h3>
    <Check label="Turn on when the app starts" v={s.camera.autoStart} on={(v) => up("camera", { autoStart: v, ...(v ? { allowed: true } : {}) })} />
    {!phone && <Row label="Camera">{pick("videoinput", s.camera.deviceId, (d) => up("camera", { deviceId: d }))}</Row>}
    <Row label="Track hands with"><select value={s.camera.delegate} onChange={(e) => up("camera", { delegate: e.target.value as "auto" })}><option value="auto">Automatic</option><option value="GPU">{phone ? "Graphics chip" : "Graphics card"}</option><option value="CPU">Processor</option></select></Row>
    <Range label="Frames a second" v={s.camera.maxFps} min={10} max={60} step={5} show={(n) => String(n)} on={(v) => up("camera", { maxFps: v })} />
    <Range label="Darken the camera picture" v={s.camera.mirrorDim} min={0} max={1} on={(v) => up("camera", { mirrorDim: v })} />
    <Check label="Notice when nobody is there" help="Uses movement only. It cannot recognise anyone." v={s.camera.presence} on={(v) => up("camera", { presence: v, ...(v ? {} : { welcome: false }) })} />
    {!phone && <Check label="Greet me when I arrive" help="The camera then stays on while JARVIS is hidden, and its mark stays on your screen. It reacts to anyone who comes in." v={s.camera.welcome} on={(v) => up("camera", { welcome: v, ...(v ? { presence: true, allowed: true } : {}) })} />}
    {phone && <Range label="Rest when unused" help="Without a hand, a touch or a command for this long, the camera stops and the screen may switch off." v={s.care.restMin} min={0} max={30} step={1} show={(n) => (n ? `${n} min` : "Never")} on={(v) => up("care", { restMin: v })} />}
    <Row label="Hand that moves the pointer"><select value={g.dominant} onChange={(e) => up("gestures", { dominant: e.target.value as "Left" })}><option value="Either">Either</option><option>Left</option><option>Right</option></select></Row>
    <Check label="Ask for an open palm first" help="Stops everyday hand movement from doing anything." v={g.requireEngage} on={(v) => up("gestures", { requireEngage: v })} />
    <Range label="Smoothing" v={g.smoothing} min={0} max={1} on={(v) => up("gestures", { smoothing: v })} />
    <Range label="Pinch sensitivity" help="Higher accepts a looser pinch." v={g.pinchOn} min={0.15} max={0.45} step={0.01} on={(v) => up("gestures", { pinchOn: v, pinchOff: Math.max(g.pinchOff, Math.round((v + 0.1) * 100) / 100) })} />
    <Range label="Farthest hand" v={g.maxDistanceM} min={0.5} max={4} step={0.1} show={(n) => `${n.toFixed(1)} m`} on={(v) => up("gestures", { maxDistanceM: v })} />
    <Range label="Certainty needed" v={g.minScore} min={0.3} max={0.95} on={(v) => up("gestures", { minScore: v })} />
    <Range label="Pause between gestures" v={g.cooldownMs} min={0} max={2000} step={100} show={sec} on={(v) => up("gestures", { cooldownMs: v })} />
    <div className="buttons"><button disabled={cam !== "on"} onClick={() => set({ calibrating: true })}>Calibrate reach</button><button onClick={() => void save({ region: DEFAULT_REGION, gestures: DEFAULT_GESTURES as never })}>Restore defaults</button></div>
    <h3>What each gesture does</h3>
    {GESTURES.map((n) => { const c = choices(n); return <Row key={n} label={G[n]}>{c.length === 1 ? <em>{A[c[0]]}</em> : <select value={g.map[n]} onChange={(e) => up("gestures", { map: { ...g.map, [n]: e.target.value } } as never)}>{c.map((a) => <option key={a} value={a}>{A[a]}</option>)}</select>}</Row>; })}
    {web ? <><h3>AI conversation</h3><p>Not offered in a browser, because a web page can't keep a key safe. The Android and Windows apps can.</p></> : <><h3>AI conversation</h3><AiKey ready={boot?.aiReady ?? false} can={boot?.canStoreKey ?? false} />
    <Check label="Use AI for open questions" help={`What you say, and the results of actions, are then sent to Anthropic. Everyday commands stay on this ${here}.`} v={s.ai.enabled} on={(v) => up("ai", { enabled: v })} />
    <Check label="AI may see company figures" help="Money and member counts from your Orion account. Learnora's member figures are never sent, whatever is set here." v={s.ai.figures} on={(v) => up("ai", { figures: v })} />
    <Row label="Daily AI limit" help={`Used today: ${aiUsed.toLocaleString()} tokens. Counted on this ${here}.`}><select value={s.ai.dailyTokens} onChange={(e) => up("ai", { dailyTokens: Number(e.target.value) })}>{[...new Set([200_000, 1_000_000, 5_000_000, 0, s.ai.dailyTokens])].map((n) => <option key={n} value={n}>{n ? `${n.toLocaleString()} tokens` : "No limit"}</option>)}</select></Row>
    <div className="row"><span>AI may read about<small>A company that is off is never described to the AI model. Direct commands still show it to you.</small></span><div className="chips">{BUSINESSES.map((b) => { const on = !s.ai.hidden.includes(b.code); return <button key={b.code} aria-pressed={on} onClick={() => up("ai", { hidden: on ? [...s.ai.hidden, b.code] : s.ai.hidden.filter((x) => x !== b.code) })}>{b.name}</button>; })}</div></div>
    <Row label="Thinking"><select value={s.ai.effort} onChange={(e) => up("ai", { effort: e.target.value as "low" })}><option value="low">Quick</option><option value="medium">Balanced</option><option value="high">Thorough</option></select></Row></>}
    {!phone && <><h3>Projects and workspaces</h3>
    <ul className="rows">{s.projectRoots.map((p) => <li key={p}><span>{p}</span><button className="quiet" onClick={() => void save({ projectRoots: s.projectRoots.filter((x) => x !== p) })}>Remove</button></li>)}</ul>
    <div className="buttons"><button onClick={() => void J.pickFolder().then((p) => { if (p) void save({ projectRoots: [...new Set([...s.projectRoots, p])] }); })}>Add a project folder</button></div>
    <Row label="GitHub account name"><input defaultValue={s.githubOwner} pattern="[A-Za-z0-9-]*" onBlur={(e) => e.target.validity.valid && e.target.value !== s.githubOwner && void save({ githubOwner: e.target.value })} /></Row>
    <Key which="github" label="GitHub access key" ready={boot?.keys?.github ?? false} can={boot?.canStoreKey ?? false} help="Only for private repositories and creating issues." />
    <Workspaces />
    <h3>Music</h3>
    <Row label="My music" help="A song or playlist file, or a link that starts with https://"><input defaultValue={s.music} maxLength={500} onBlur={(e) => e.target.value.trim() !== s.music && void save({ music: e.target.value.trim() })} /></Row>
    <h3>Connected devices</h3>
    <p>Lights, plugs, players and 3D printers, through your own Home Assistant. JARVIS never uses locks or alarms itself. A scene or script of yours that contains one asks first.</p>
    <HomeUrl v={s.homeUrl} />
    <Key which="home" label="Home Assistant access key" ready={boot?.keys?.home ?? false} can={boot?.canStoreKey ?? false} help="In Home Assistant: your profile, Security, Long-lived access tokens." />
    <h3>Start-up</h3>
    <Check label="Start with Windows, in the background" v={s.desktop.openAtLogin} on={(v) => up("desktop", { openAtLogin: v })} />
    <Check label="Tell me about new versions" help="Asks GitHub once a day. Nothing installs by itself." v={s.desktop.checkUpdates} on={(v) => up("desktop", { checkUpdates: v })} /></>}
  </div>;
}
function AiKey({ ready, can }: { ready: boolean; can: boolean }) {
  const [k, setK] = useState(""), [on, setOn] = useState(ready), [msg, setMsg] = useState("");
  const go = async (v: string | null) => { const r = await J.setAiKey(v); setMsg(r.message); if (r.ok) { setOn(v !== null); setK(""); } };
  if (on) return <div className="row"><span>Claude API key<small role="status">{msg || "Saved, encrypted. It is never shown again."}</small></span><button onClick={() => void go(null)}>Remove key</button></div>;
  return <form className="row" onSubmit={(e) => { e.preventDefault(); void go(k); }}><span>Claude API key<small role="status">{msg || (can ? `Stored encrypted by ${phone ? "Android" : "Windows"}, outside this screen.` : "This computer can't encrypt keys, so one can't be saved.")}</small></span><input type="password" autoComplete="off" aria-label="Claude API key" value={k} onChange={(e) => setK(e.target.value)} /><button disabled={!can || !k}>Save key</button></form>;
}
function HomeUrl({ v }: { v: string }) {
  const [bad, setBad] = useState(false);
  return <Row label="Home Assistant address" help={bad ? "That address can't be used. Outside your home network it must start with https://" : "Such as http://homeassistant.local:8123"}><input defaultValue={v} maxLength={200} aria-invalid={bad} onBlur={(e) => { const x = e.target.value.trim(); if (x !== v) void save({ homeUrl: x }).then(() => setBad(get().settings!.homeUrl !== x)); }} /></Row>;
}
function Key({ which, label, ready, can, help }: { which: KeyName; label: string; ready: boolean; can: boolean; help: string }) {
  const [k, setK] = useState(""), [on, setOn] = useState(ready), [msg, setMsg] = useState("");
  const go = async (v: string | null) => { const r = await J.setKey(which, v); setMsg(r.message); if (r.ok) { setOn(v !== null); setK(""); const b = get().boot; if (b?.keys) set({ boot: { ...b, keys: { ...b.keys, [which]: v !== null } } }); } };
  if (on) return <div className="row"><span>{label}<small role="status">{msg || "Saved, encrypted. It is never shown again."}</small></span><button aria-label={`Remove ${label}`} onClick={() => void go(null)}>Remove key</button></div>;
  return <form className="row" onSubmit={(e) => { e.preventDefault(); void go(k); }}><span>{label}<small role="status">{msg || (can ? help : "This computer can't encrypt keys, so one can't be saved.")}</small></span><input type="password" autoComplete="off" aria-label={label} value={k} onChange={(e) => setK(e.target.value)} /><button aria-label={`Save ${label}`} disabled={!can || !k}>Save key</button></form>;
}
function Workspaces() {
  const s = useStore((x) => x.settings)!, [n, setN] = useState(""), [apps, setApps] = useState(""), [pr, setPr] = useState(""); const list = (t: string) => t.split(",").map((x) => x.trim()).filter(Boolean);
  return <><ul className="rows">{s.workspaces.map((w) => <li key={w.name}><span><b>{w.name}</b> {[...w.apps, ...w.projects].join(", ")}</span><button className="quiet" onClick={() => void save({ workspaces: s.workspaces.filter((x) => x.name !== w.name) })}>Remove</button></li>)}</ul>
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save({ workspaces: [...s.workspaces.filter((w) => w.name !== n.trim()), { name: n.trim(), apps: list(apps), projects: list(pr) }] }).then(() => { setN(""); setApps(""); setPr(""); }); }}><input aria-label="Workspace name" placeholder="Workspace name, such as development" value={n} onChange={(e) => setN(e.target.value)} /><input aria-label="Applications" placeholder="Applications, separated by commas" value={apps} onChange={(e) => setApps(e.target.value)} /><input aria-label="Projects" placeholder="Projects, separated by commas" value={pr} onChange={(e) => setPr(e.target.value)} /><button disabled={!n.trim() || !(apps.trim() || pr.trim())}>Add workspace</button></form></>;
}

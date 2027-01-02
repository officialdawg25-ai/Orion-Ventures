import { useEffect, useRef, useState } from "react";
import type { Execution } from "../core/engine";
import type { WindowInfo } from "../core/host";
import type { FileHit, Project } from "../main/files";
import { here, phone } from "./device";
import { Settings } from "./Settings";
import { ALL, names } from "../core/desk/businesses";
import { get, live, openPanel, set, useStore, type Item, type PanelName } from "./store";

const J = window.jarvis;
async function read<T>(tool: string, args: object = {}): Promise<{ data: T | null; error: string }> { const e = await J.run(tool, args, "ui"); return e.status === "succeeded" ? { data: e.data as T, error: "" } : { data: null, error: e.result ?? e.error ?? "Not available" }; }
/** Reads now and then every `ms`. */
function useRead<T>(tool: string, args: object = {}, ms = 0) { const [v, set] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: "", loading: true }); const key = JSON.stringify(args); const load = () => read<T>(tool, JSON.parse(key)).then((r) => set({ ...r, loading: false })); useEffect(() => { let on = true; void load(); const t = ms ? setInterval(() => on && !get().hidden && void load(), ms) : 0; return () => { on = false; clearInterval(t); }; }, [tool, key]); return { ...v, reload: load }; }

export function PanelBody({ name }: { name: PanelName }) {
  switch (name) { case "system": return <System />; case "apps": return <Apps />; case "windows": return <Windows />; case "files": return <FilesPanel />; case "projects": return <Projects />; case "controls": return <Controls />; case "conversation": return <Conversation />; case "activity": return <Activity />; case "tracking": return <Tracking />; case "clock": return <ClockPanel />; case "memory": return <MemoryPanel />; case "settings": return <Settings />; }
}

function Spark({ k }: { k: "cpuPct" | "memPct" }) { const s = useStore((x) => x.stats); if (s.length < 2) return <svg className="spark" />; const d = s.map((v, i) => `${i ? "L" : "M"}${((i / 59) * 100).toFixed(1)} ${(24 - ((v[k] ?? 0) / 100) * 22).toFixed(1)}`).join(""); return <svg className="spark" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden><path d={d} /></svg>; }
function System() {
  const s = useStore((x) => x.stats.at(-1)); if (!s) return <p className="empty">Reading sensors</p>; const b = s.power?.battery;
  const m = (l: string, v: string, pct?: number | null, k?: "cpuPct" | "memPct") => phone?.kind === "web" && v === "Not reported" ? null : <li key={l}><span>{l}</span><b>{v}</b>{k ? <Spark k={k} /> : pct != null ? <meter min={0} max={100} high={l === "Battery" ? 100 : 90} value={pct} /> : null}</li>;
  return <><ul className="metrics">{!phone && m("Processor", s.cpuPct == null ? "Not available" : `${Math.round(s.cpuPct)}% of ${s.cores} cores`, s.cpuPct, "cpuPct")}{m("Memory", s.memTotalGB ? `${s.memUsedGB} of ${s.memTotalGB} GB` : "Not reported", s.memTotalGB ? s.memPct : null, s.memTotalGB ? "memPct" : undefined)}{m(phone ? "Storage" : "Disk", s.disk ? `${Math.round(s.disk.freeGB)} GB free` : phone ? "Not reported" : "Not available", s.disk?.usedPct)}{m("Battery", b ? `${b.percent}%${b.charging ? ", charging" : ""}` : phone ? "Not reported" : "None", b?.percent)}{m("Temperature", s.power?.tempC != null ? `${Math.round(s.power.tempC)} °C` : "Not reported")}{m("Network", s.network.connected ? s.network.interfaces[0] ?? "Connected" : "Not connected")}{m(phone?.kind === "web" ? "Page open for" : "Running for", s.uptimeH < 1 ? `${Math.round(s.uptimeH * 60)} min` : s.uptimeH < 48 ? `${Math.round(s.uptimeH)} h` : `${Math.round(s.uptimeH / 24)} days`)}{m("This assistant", s.selfMemMB ? `${s.selfMemMB} MB${phone ? "" : `, ${s.selfCpuPct}%`}` : "Not reported")}</ul>
    <button onClick={() => void J.hear(`What happened to my ${here}?`)}>Diagnose</button>
    <h3>Senses and record</h3><div className="chips">{([["tracking", "Hand tracking"], ["activity", "Record of actions"], ["settings", "Settings"]] as const).map(([n, l]) => <button key={n} onClick={() => openPanel(n)}>{l}</button>)}</div><Picture /></>;
}
/** How the picture of the core is really being drawn on this device. */
function Picture() { const [c, setC] = useState(live.core); useEffect(() => { const t = setInterval(() => setC(live.core && { ...live.core }), 2000); return () => clearInterval(t); }, []); return <p className="foot">{c ? `The core was last drawn at ${c.fps} pictures a second, in ${["light", "medium", "full"][c.tier]} detail, ${c.size} points.` : "The core's drawing speed hasn't been measured yet."}</p>; }
/** Everything that is kept, and how to make it go away. */
function MemoryPanel() {
  const m = useStore((s) => s.desk.memory), turns = useStore((s) => s.turns.length), [sure, setSure] = useState(false), [msg, setMsg] = useState(""), ago = (t: number) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const forget = (what: "subjects" | "readings" | "all") => { setSure(false); void J.desk({ t: "forget", what }).then(() => { if (what === "all") set({ turns: [], trail: null }); setMsg(what === "subjects" ? "The subjects are forgotten." : what === "readings" ? "The saved readings are gone. They are read again when you ask." : "Everything listed here is forgotten."); }); };
  if (!m) return <p className="empty">Reading what is remembered</p>; const n = m.readings.reduce((a, r) => a + r.n, 0);
  return <><h3>What you talked about</h3>{m.asked.length ? <ul className="rows">{m.asked.map((a) => <li key={`${a.title}${a.at}`}><button className="main" onClick={() => void J.desk({ t: "show", businesses: a.ask.businesses, topic: a.ask.topic, days: a.ask.days })}><b>{a.title}</b><span>{ago(a.at)}</span></button></li>)}</ul> : <p className="empty">Nothing since JARVIS was opened.</p>}
    <p>{m.recent.length ? `If you say “it” or “compare them”, JARVIS thinks of ${names(m.recent.slice(-2))}. It looks back ${m.days} days unless you say otherwise. Both are kept for next time.` : "No company is remembered from before."}</p>
    <h3>Saved readings</h3>{n ? <ul className="metrics">{m.readings.map((r) => <li key={r.name}><span>{r.name}</span><b>{r.n}, newest {ago(r.newest)}</b></li>)}</ul> : <p className="empty">None.</p>}<p className="foot">They are shown, marked as saved earlier, when a source doesn't answer.{m.secret ? ` ${m.secret} readings from your Orion account are held only until JARVIS closes or you sign out.` : ""} This conversation ({turns} {turns === 1 ? "line" : "lines"}) is never stored.</p>
    <div className="chips"><button onClick={() => forget("subjects")}>Forget the subjects</button><button onClick={() => forget("readings")}>Forget the readings</button>{sure ? <button className="reject" onClick={() => forget("all")}>Yes, forget everything</button> : <button onClick={() => setSure(true)}>Forget everything</button>}</div>{msg && <p role="status" className="good">{msg}</p>}<p className="foot">The record of actions is not part of this. It exists so that what JARVIS did can be checked.</p></>;
}
function Apps() {
  const [all, setAll] = useState<{ name: string; id: string }[] | null>(null), [q, setQ] = useState(""); useEffect(() => { void J.appIcons().then(setAll, () => setAll([])); }, []);
  const l = all?.filter((a) => a.name.toLowerCase().includes(q.toLowerCase())) ?? [];
  return <><input aria-label="Filter applications" placeholder="Filter applications" value={q} onChange={(e) => setQ(e.target.value)} /><div className="tiles">{l.map((a) => <button key={a.id} onClick={() => void J.run("app.launch", { name: a.name }, "gesture")}>{a.name}</button>)}</div>{all && !l.length && <p className="empty">{q ? "No application has that name." : "No applications found."}</p>}{!all && <p className="empty">Reading applications</p>}</>;
}
function Windows() {
  const { data, error, reload } = useRead<WindowInfo[]>("window.list", {}, 3000); const act = async (t: string, a: object) => { await J.run(t, a, "gesture"); void reload(); };
  if (!data) return <p className="empty">{error || "Reading windows"}</p>;
  return data.length ? <ul className="rows">{data.map((w) => <li key={w.id}><button className="main" aria-current={w.active} onClick={() => void act("window.focus", { name: w.title || w.app })}><b>{w.app}</b><span>{w.title}</span></button><button className="quiet" onClick={() => void act("app.close", { name: w.title || w.app })}>Close</button></li>)}</ul> : <p className="empty">No windows are open.</p>;
}
const drag = (i: Item) => ({ "data-item": JSON.stringify(i) });
function FilesPanel() {
  const said = useStore((s) => s.execs.find((e) => e.tool === "files.search" && e.status === "succeeded")), [mine, setMine] = useState<{ at: number; l: FileHit[] } | null>(null), [q, setQ] = useState(""), [busy, setBusy] = useState(false);
  const find = async (query: string, when?: string) => { setBusy(true); const r = await read<FileHit[]>("files.search", { query, ...(when ? { when } : {}) }); setMine({ at: Date.now(), l: r.data ?? [] }); setBusy(false); };
  useEffect(() => { if (!said) void find("", "recently"); }, []);
  const l = said && (said.finishedAt ?? 0) > (mine?.at ?? 0) ? (said.data as FileHit[]) : mine?.l;
  return <><form onSubmit={(e) => { e.preventDefault(); void find(q); }}><input aria-label="Search files" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} /></form><div className="chips">{[["Today", "today"], ["Yesterday", "yesterday"], ["This week", "this_week"]].map(([t, w]) => <button key={w} onClick={() => void find("", w)}>{t}</button>)}</div>
    {busy ? <p className="empty">Searching</p> : l?.length ? <ul className="rows">{l.map((f, i) => <li key={f.path}><button className="main" {...drag({ kind: "file", index: i + 1, label: f.name })} onClick={() => void J.run("files.open_result", { index: i + 1 }, "gesture")}><b>{f.name}</b><span>{new Date(f.modified).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></button></li>)}</ul> : l && <p className="empty">No files matched.</p>}<p className="foot">Pinch to open. Drag to move or delete.</p></>;
}
function Projects() {
  const { data, error } = useRead<Project[]>("project.list"); if (!data) return <p className="empty">{error || "Reading projects"}</p>;
  if (!data.length) return <p className="empty">No projects found. Add a project folder in Settings.</p>;
  return <><ul className="rows">{data.map((p) => <li key={p.path}><button className="main" {...drag({ kind: "project", name: p.name, label: p.name })} onClick={() => void J.run("project.open", { name: p.name }, "gesture")}><b>{p.name}</b><span>{p.remote ?? p.path}</span></button></li>)}</ul><p className="foot">Pinch to open. Drag to run tests or open GitHub.</p></>;
}
function Level({ label, tool, get: g, set: s }: { label: string; tool: string; get: string; set: string }) {
  const { data, error, reload } = useRead<{ level: number; muted?: boolean }>(g, {}, 2000), ref = useRef<HTMLInputElement>(null), last = useStore((x) => x.execs.find((e) => e.tool.startsWith(tool))?.finishedAt), [v, setV] = useState<number | null>(null), busy = useRef(false), want = useRef<number | null>(null);
  useEffect(() => { void reload(); }, [last]); useEffect(() => { if (data && ref.current && !busy.current) { ref.current.value = String(data.level); setV(null); } }, [data]);
  // Only the newest position is sent, and only after the previous one has been applied.
  const send = async (n: number) => { setV(n); want.current = n; if (busy.current) return; busy.current = true; while (want.current !== null) { const x = want.current; want.current = null; await J.run(s, { level: x }, "gesture"); } busy.current = false; void reload(); };
  return <div className="level"><label>{label}<b>{data ? `${v ?? data.level}%${data.muted ? ", muted" : ""}` : ""}</b></label>{data ? <input ref={ref} type="range" min={0} max={100} aria-label={label} defaultValue={data.level} onInput={(e) => void send(Number(e.currentTarget.value))} /> : <p className="empty">{error || "Reading"}</p>}</div>;
}
function Controls() {
  const muted = useRead<{ muted: boolean }>("volume.get", {}, 2000);
  return <><Level label="Volume" tool="volume" get="volume.get" set="volume.set" /><Level label="Brightness" tool="brightness" get="brightness.get" set="brightness.set" /><div className="chips">{muted.data && <button onClick={async () => { await J.run("volume.mute", { muted: !muted.data!.muted }, "gesture"); void muted.reload(); }}>{muted.data.muted ? "Unmute" : "Mute"}</button>}{([["Previous", "previous"], ["Play or pause", "play_pause"], ["Next", "next"]] as const).map(([l, a]) => <button key={a} onClick={() => void J.run("media.control", { action: a }, "gesture")}>{l}</button>)}</div></>;
}
function Conversation() { const t = useStore((s) => s.turns), end = useRef<HTMLDivElement>(null); useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [t]); const room = <div className="chips"><button onClick={() => void J.desk({ t: "show", businesses: ALL, topic: "communication" })}>Approvals and agents</button></div>; return t.length ? <>{room}<div className="turns">{t.map((x) => <p key={x.id} className={x.role}>{x.text}{x.ms != null && <small>{(x.ms / 1000).toFixed(1)} s</small>}</p>)}<div ref={end} /></div></> : <>{room}<p className="empty">{phone?.kind === "web" ? "Tap Talk or type, and ask for what you need." : "Say “Jarvis”, then what you need."}</p></>; }

export const WORD: Record<Execution["status"], string> = { awaiting_approval: "Waiting for you", executing: "Running", succeeded: "Done, checked", unverified: "Sent, not confirmed", failed: "Failed", denied: "Rejected", expired: "No answer", blocked: "Blocked" };
function Activity() {
  const l = useStore((s) => s.execs), [full, setFull] = useState<Awaited<ReturnType<typeof J.audit>> | null>(null);
  return <>{l.length ? <ul className="acts">{l.slice(0, 30).map((e) => <li key={e.id} className={e.status}><b>{e.title}</b><span>{WORD[e.status]}</span><small>{e.result && e.status !== "succeeded" ? e.result : e.source === "ai" ? "AI" : e.source === "ui" ? "screen" : e.source}<time title={e.id}>{new Date(e.requestedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time></small></li>)}</ul> : <p className="empty">Nothing has been done yet. Every action will be listed here with its result.</p>}
    <button onClick={() => void J.audit().then(setFull)}>Check audit log</button>{full && <p className={full.verify.ok ? "good" : "error"} role="status">{full.verify.ok ? `${full.verify.entries} entries, none altered.` : `Entry ${full.verify.brokenAt} was altered.`}</p>}</>;
}
function ClockPanel() { const [t, setT] = useState(() => new Date()); useEffect(() => { const i = setInterval(() => setT(new Date()), 1000); return () => clearInterval(i); }, []); return <div className="clock big"><b>{t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b><span>{t.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</span></div>; }

const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
/** What the tracker sees: the 21 measured points of each hand, and the numbers derived from them. */
function Tracking() {
  const c = useRef<HTMLCanvasElement>(null), n = useRef<HTMLDivElement>(null), v = useStore((s) => s.vision), cam = useStore((s) => s.camera);
  useEffect(() => { let empty = 0; const t = setInterval(() => { const el = c.current; if (!el || get().hidden) return; empty = live.hands.length ? 0 : empty + 1; if (empty > 2 && empty % 16) return; const g = el.getContext("2d")!, W = (el.width = el.clientWidth * 2), H = (el.height = el.clientHeight * 2); g.lineWidth = 3;
    for (const h of live.hands) { g.strokeStyle = h.side === "Left" ? "#00e879" : "#00cdb5"; g.fillStyle = "#edf4f1"; g.beginPath(); for (const [a, b] of BONES) { g.moveTo(h.image[a].x * W, h.image[a].y * H); g.lineTo(h.image[b].x * W, h.image[b].y * H); } g.stroke(); for (const p of h.image) g.fillRect(p.x * W - 3, p.y * H - 3, 6, 6); }
    if (n.current) n.current.textContent = live.pointers.map((p) => `${p.side}: ${p.pose.replace("_", " ")}, ${p.distanceM.toFixed(2)} m, turned ${Math.round(p.rollDeg)}°, confidence ${Math.round(p.score * 100)}%`).join("\n") || (get().camera === "on" ? "No hands in view" : ""); }, 60); return () => clearInterval(t); }, []);
  return <><canvas ref={c} className="hands" /><div ref={n} className="readout" /><p className="foot">{v ? `${v.fps} frames a second, ${v.inferMs} ms each on the ${phone ? "phone's " : ""}${v.delegate === "GPU" ? "graphics card" : "processor"}` : cam === "on" ? "Measuring" : "The camera is off."}</p></>;
}

// The frame around everything: the core with what it is connected to, the eight places to go, and what is being done with the latest request.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ALL } from "../core/desk/businesses";
import { MODES, type Mode, type Topic } from "../core/desk/types";
import { SERVICES } from "../core/desk/watch";
import { NAME, type Step } from "../core/trace";
import { closeHolo, goWorkspace, showDesk } from "./app-core";
import type { CoreInput } from "./core3d";
import { phone } from "./device";
import { being, offline, tone, type Being } from "./state";
import { get, live, openPanel, set, useStore, viewId, type State } from "./store";

const J = window.jarvis;
/** A phone doesn't tell apps how busy its processor is. Its gauge appears only when the battery is something to know about. */
const LOW = 20;
export const coreInput = (): CoreInput => {
  const s = get(), x = s.stats.at(-1), b = being(s), bat = x?.power?.battery, cpu = phone ? (bat && !bat.charging && bat.percent <= LOW ? bat.percent / 100 : null) : x?.cpuPct == null ? null : x.cpuPct / 100;
  return { being: b, tone: tone(b), level: s.speaking ? 0 : live.micLevel(), word: live.word, cpu, mem: cpu === null || !x?.memTotalGB ? null : x.memPct / 100, hold: s.approveHold, services: SERVICES.map((k) => live.service[k]), paused: s.hidden };
};
const SPOKEN: Record<Being, string> = { idle: "Ready", listening: "Listening", thinking: "Understanding the request", investigating: "Asking services", executing: "Carrying out an action", speaking: "Speaking", presenting: "Presenting", warning: "Waiting for your approval", error: "Something failed", offline: "No connection" };

/** Drawn when the device can't draw the living core: the same rings, with the state in their colour and movement. */
function FlatCore({ b }: { b: Being }) { return <svg className={`flat ${b}`} viewBox="-120 -120 240 240" aria-hidden><circle r="103" className="gauge" pathLength={120} /><circle r="76" className="ring" /><circle r="67" className="dots" pathLength={72} /><circle r="84" className="turn" pathLength={100} /><circle r="44" className="ball" /><circle r="17" className="seed" /></svg>; }
/** The angles of core3d's service lines, in turns clockwise from the top. */
const AROUND = [0.13, 0.3, 0.5, 0.7, 0.87];
/** The names at the ends of the lines. A name is there only while its service is being asked, and just after. */
function Links() {
  const [l, setL] = useState<(string | null)[]>([]);
  useEffect(() => { let was = ""; const t = setInterval(() => { const now = performance.now(), n = SERVICES.map((k) => { const s = live.service[k]; return s && (s.busy > 0 || now - s.at < 2600) ? (s.busy ? "busy" : s.state) : null; }), k = n.join(); if (k !== was) { was = k; setL(n); } }, 200); return () => clearInterval(t); }, []);
  return <>{l.map((s, i) => { if (!s) return null; const a = AROUND[i] * Math.PI * 2, x = Math.sin(a), y = -Math.cos(a); return <span key={SERVICES[i]} className={`link ${s}`} aria-hidden style={{ left: `calc(50% + ${(x * 41).toFixed(1)}cqmin)`, top: `calc(50% + ${(y * 41).toFixed(1)}cqmin)`, translate: `${(-50 - x * 30).toFixed(0)}% ${y > 0.9 ? 60 : -160}%` }}>{NAME[SERVICES[i]]}{s === "failed" ? ": no answer" : s === "denied" ? ": refused" : ""}</span>; })}</>;
}
export function Core() {
  const ref = useRef<HTMLCanvasElement>(null), [flat, setFlat] = useState(false), b = useStore(being), x = useStore((s) => s.stats.at(-1)), low = phone && x?.power?.battery && !x.power.battery.charging && x.power.battery.percent <= LOW;
  // The 3D library is large, so the rest of the interface doesn't wait for it.
  useEffect(() => { let stop: (() => void) | null = null, gone = false; void import("./core3d").then((m) => { if (gone) return; stop = m.startCore(ref.current!, coreInput); if (!stop) setFlat(true); }, () => setFlat(true)); return () => { gone = true; stop?.(); }; }, []);
  return <div className="core" role="img" aria-label={`JARVIS: ${SPOKEN[b]}`}>{flat ? <FlatCore b={b} /> : <canvas ref={ref} />}<Links />
    {!phone && x?.cpuPct != null && <span className="key cpu">Processor {Math.round(x.cpuPct)}%</span>}{!phone && !!x?.memTotalGB && <span className="key mem">Memory {Math.round(x.memPct)}%</span>}{low && <span className="key cpu">Battery {x!.power!.battery!.percent}%</span>}</div>;
}

// ---- places ----------------------------------------------------------------------------------------------------------------------------
const plain = (topic: Topic) => () => { set({ ws: null, full: null }); showDesk(); void J.desk({ t: "show", businesses: ALL, topic }); };
const view = (s: State) => (s.view === "holo" ? s.desk.views.find((v) => v.id === viewId(s.focus ?? "clock")) : undefined);
const group = (t: Topic) => (s: State) => { const v = view(s); return !!v && !v.ask.mode && v.ask.topic === t && v.ask.businesses.length === ALL.length; };
export const PLACES: { name: string; about: string; d: string; go: () => void; on: (s: State) => boolean }[] = [
  { name: "Intelligence", about: "Talk to JARVIS", d: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", go: () => { if (get().view === "holo") closeHolo(); }, on: (s) => s.view === "hud" },
  { name: "Portfolio", about: "Orion and its seven companies", d: "M10 3v4M10 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM8.5 10.5L5 14M11.5 10.5L15 14M4 14.5a1.5 1.5 0 1 0 .01 0M16 14.5a1.5 1.5 0 1 0 .01 0", go: plain("overview"), on: group("overview") },
  { name: "Workspaces", about: "Executive, engineering, financial and more", d: "M3 4h6v5H3zM11 4h6v8h-6zM3 11h6v5H3zM11 14h6v2h-6z", go: () => { showDesk(); set({ sheet: "workspaces" }); }, on: (s) => s.view === "holo" && !!s.ws && s.ws !== "research" && s.ws !== "communication" },
  { name: "Operations", about: "What needs attention, deployments and tasks", d: "M3 12h3l2-6 3 9 2-5h4", go: plain("operations"), on: group("operations") },
  { name: "Research", about: "Evidence, and how certain it is", d: "M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM13 13l4 4M9 6.5v5M6.5 9h5", go: () => goWorkspace("research"), on: (s) => s.view === "holo" && s.ws === "research" },
  { name: "Memory", about: "What Orion and this device remember", d: "M4 5c0-2.6 12-2.6 12 0v10c0 2.6-12 2.6-12 0zM4 5c0 2.6 12 2.6 12 0M4 10c0 2.6 12 2.6 12 0", go: plain("memory"), on: group("memory") },
  { name: "Communications", about: "Mail drafts, calendar and meetings", d: "M3 5h14v10H3zM3 5.5l7 5.5 7-5.5", go: () => goWorkspace("communication"), on: (s) => s.view === "holo" && s.ws === "communication" },
  { name: "System", about: "This device, its load and its settings", d: "M5 5h10v10H5zM8 8h4v4H8zM8 2.5V5M12 2.5V5M8 15v2.5M12 15v2.5M2.5 8H5M2.5 12H5M15 8h2.5M15 12h2.5", go: () => { set({ full: null }); showDesk(); openPanel("system"); }, on: (s) => s.view === "holo" && s.focus === "system" },
];
export const Glyph = ({ d }: { d: string }) => <svg className="icon" viewBox="0 0 20 20" aria-hidden><path d={d} /></svg>;
export function Rail() { const on = useStore((s) => PLACES.findIndex((p) => p.on(s))); return <nav className="rail" aria-label="Places">{PLACES.map((p, i) => <button key={p.name} aria-current={i === on ? "page" : undefined} title={p.about} onClick={p.go}><Glyph d={p.d} /><span>{p.name}</span></button>)}</nav>; }

export const WORKSPACE: Record<Mode, { name: string; about: string }> = {
  executive: { name: "Executive", about: "The companies, what needs you, and money" }, engineering: { name: "Engineering", about: "Dependencies, deployments and failing checks" }, financial: { name: "Financial", about: "Money received and spent. Only what really happened" },
  research: { name: "Research", about: "What is certain, what is interpretation, and what disagrees" }, communication: { name: "Communication", about: "Mail drafts, calendar, meetings and approvals" },
};
export function Workspaces({ then }: { then: () => void }) { const ws = useStore((s) => s.ws), used = useStore((s) => MODES.filter((m) => s.panels.some((p) => p.ws === m)).join()); return <div className="places">{MODES.map((m) => <button key={m} aria-pressed={ws === m} onClick={() => { then(); goWorkspace(m); }}><b>{WORKSPACE[m].name}{used.split(",").includes(m) && <em>Open</em>}</b><small>{WORKSPACE[m].about}</small></button>)}<button aria-pressed={ws === null} onClick={() => { then(); goWorkspace(null); }}><b>Open desk</b><small>Windows that belong to no workspace</small></button></div>; }

// ---- what is being done with the latest request --------------------------------------------------------------------------------------------
const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const Line = ({ x }: { x: Step }) => <li className={x.state}><i /><div><b>{x.label}</b>{x.detail && <small>{x.detail}</small>}</div>{x.ms !== undefined && <time>{took(x.ms)}</time>}</li>;
/** `last`: only the newest steps, for a small screen, and only while something is going on. */
export function Timeline({ last }: { last?: number }) {
  const t = useStore((s) => s.trace), box = useRef<HTMLOListElement>(null), n = t?.steps.length, over = !!t?.end; useEffect(() => { const e = box.current; if (e) e.scrollTop = e.scrollHeight; }, [n, over]);
  if (!t) return last ? null : <p className="empty">Ask for something, and every step will be listed here as it happens.</p>; if (last && t.end) return null;
  const l = last ? t.steps.slice(-last) : t.steps; return <ol ref={box} className="trace" aria-label="What is being done">{l.map((x) => <Line key={x.id} x={x} />)}{t.end && <li className={{ Completed: "done", "Partially completed": "partial", Failed: "failed", Stopped: "partial", Answered: "done" }[t.end.word]}><i /><div><b>{t.end.word}</b><small>{t.end.detail}</small></div><time>{took(Math.max(0, t.end.at - t.at))}</time></li>}</ol>;
}
export function Offline() { const off = useStore((s) => s.offline); if (!off) return null; const o = offline(get()); return <div className="offline" role="status"><div><h3>Still works</h3><ul>{o.works.map((x) => <li key={x}>{x}</li>)}</ul></div><div><h3>Needs a connection</h3><ul>{o.stops.map((x) => <li key={x}>{x}</li>)}</ul></div></div>; }
export const own = (slot: number) => ({ "--own": `var(--s${slot % 8})` }) as CSSProperties;

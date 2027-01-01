// The holo desk: who is listening, what is being said, and what is being shown. The windows, the conversation and the presence mark are three layers over the camera picture.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as Press, type ReactNode } from "react";
import { ALL, business } from "../core/desk/businesses";
import { GROUP, isRoom, ROOMS, SHORT } from "../core/desk/places";
import type { Row, Shown, Source, Topic, View } from "../core/desk/types";
import { Ask, Clock, Drops, Sensors } from "./App";
import { Core } from "./core";
import { Icon, IconButton } from "./icons";
import { Rail, Trail, useHold } from "./nav";
import { now, useSignal } from "./now";
import { camera, closeHolo, save, startCamera, startMic, stopMic, voice } from "./app-core";
import { Bodies, State, type Acts } from "./charts";
import { COMPACT, here, phone } from "./device";
import { PanelBody } from "./panels";
import { closePanel, docked, get, live, minimise, openPanel, PANELS, area, beside, patchPanel, pending, set, top, useStore, viewId, type PanelName, type PanelState, type WindowName } from "./store";

const J = window.jarvis;
export function useMedia(q: string) { const [m, setM] = useState(() => matchMedia(q).matches); useEffect(() => { const l = matchMedia(q), f = () => setM(l.matches); f(); l.addEventListener("change", f); return () => l.removeEventListener("change", f); }, [q]); return m; }

// ---- presence -------------------------------------------------------------------------------------------------------------------------
type Being = "idle" | "listening" | "thinking" | "speaking" | "presenting" | "executing" | "warning" | "error" | "offline";
const being = (s: ReturnType<typeof get>): Being => { const m = now(s).mode; return m === "approval" ? "warning" : m === "warning" ? "error" : m === "investigating" ? "thinking" : m === "thinking" && s.phase === "presenting" ? "presenting" : m; };
/** One small mark that shows the real state: the microphone's level while listening, a beat for each spoken word while speaking. */
function Presence({ size }: { size: number }) {
  const b = useStore(being), ref = useRef<HTMLCanvasElement>(null), wave = b === "listening" || b === "speaking";
  useEffect(() => {
    if (!wave) return; const c = ref.current!, g = c.getContext("2d")!, n = 7, h = new Float32Array(n);
    const draw = () => { if (get().hidden) return; const now = performance.now(), beat = Math.exp(-(now - live.word) / 170), W = (c.width = c.clientWidth * 2), H = (c.height = c.clientHeight * 2); g.fillStyle = b === "speaking" ? "#c9ffe6" : "#00e879";
      for (let i = 0; i < n; i++) { const mid = 1 - Math.abs(i - 3) / 4.5, to = b === "speaking" ? 0.16 + beat * mid * (0.55 + 0.45 * Math.sin(live.word * 0.013 + i * 2.1)) : 0.1 + Math.min(1, live.micLevel() * 1.4) * mid; h[i] += (to - h[i]) * 0.45; const y = Math.max(3, h[i] * H * 0.62); g.fillRect(W * 0.24 + (i * W * 0.52) / n, (H - y) / 2, (W * 0.52) / n - 3, y); } };
    draw(); const t = setInterval(draw, 50); return () => clearInterval(t);
  }, [b, wave]);
  // On a phone an endless CSS animation makes Android draw the whole screen again sixty times a second. Here the mark turns in eight steps a second instead.
  const ring = useRef<SVGCircleElement>(null), turning = phone && (b === "thinking" || b === "executing");
  useEffect(() => { const e = ring.current; if (!turning || !e || matchMedia("(prefers-reduced-motion: reduce)").matches) return; let a = 0; const t = setInterval(() => { if (!live.covered && !live.strained && !document.hidden) e.style.transform = `rotate(${(a = (a + 30) % 360)}deg)`; }, 125); return () => { clearInterval(t); e.style.transform = ""; }; }, [turning]);
  return <div className={`presence ${b}`} style={{ width: size, height: size }} aria-hidden><svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" className="ringline" /><circle ref={ring} cx="24" cy="24" r="21" className="turn" pathLength={100} />{!wave && <circle cx="24" cy="24" r="8" className="seed" />}</svg>{wave && <canvas ref={ref} />}</div>;
}

// ---- windows ---------------------------------------------------------------------------------------------------------------------------
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const title = (n: WindowName) => { const v = viewId(n); return v ? get().desk.views.find((x) => x.id === v)?.title ?? "Presentation" : PANELS.find((p) => p.name === n)!.label; };
const shut = (n: WindowName) => { const v = viewId(n); if (v) void J.desk({ t: "close", id: v }); else closePanel(n); };
function Window({ p, small, dock, full }: { p: PanelState; small: boolean; dock: boolean; full: boolean }) {
  const focus = useStore((s) => s.focus === p.name), view = useStore((s) => s.desk.views.find((v) => v.id === viewId(p.name))), el = useRef<HTMLElement>(null), id = viewId(p.name), name = view?.title ?? (id ? "Presentation" : title(p.name)), d = PANELS.find((x) => x.name === p.name);
  const still = dock || full, held = useRef(false), hold = useHold(() => { held.current = true; set({ sheet: `actions:${p.name}` }); }), size = { w: p.w ?? (id ? 620 : d!.w), h: p.h ?? (id ? 640 : d!.h) };
  const front = () => { if (!focus || p.z < get().panels.reduce((a, x) => Math.max(a, x.z), 0)) { patchPanel(p.name, { z: top() }); set({ focus: p.name }); } if (id && get().desk.views.at(-1)?.id !== id) void J.desk({ t: "select", id }); };
  /** The header moves the window and its corner resizes it. Everything else in the window keeps its own meaning, so scrolling never competes with moving. */
  const drag = (e: Press<HTMLElement>, how: "move" | "size") => {
    held.current = false; if (e.button || !e.isPrimary || full || (how === "move" && (e.target as HTMLElement).closest("button"))) return; const h = e.currentTarget, r = el.current!.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, k = p.scale; let on = false, w = r.width / k, ht = r.height / k, cx = r.left + r.width / 2, cy = r.top + r.height / 2; h.setPointerCapture(e.pointerId);
    const move = (q: PointerEvent) => {
      if (q.pointerId !== e.pointerId || held.current) return; const dx = q.clientX - x0, dy = q.clientY - y0;
      if (!on) { if (Math.hypot(dx, dy) < (dock ? 14 : 4)) return; on = true; if (dock) { const nw = Math.min(r.width, 420) * 0.9, nh = Math.min(r.height, innerHeight * 0.5); cx = x0 - ((x0 - r.left) / r.width - 0.5) * nw; cy = r.top + nh / 2; w = nw; ht = nh; } patchPanel(p.name, { grabbed: true, moved: true, w, h: ht, ...(small ? { free: true } : {}), z: top() }); }
      if (how === "move") patchPanel(p.name, { x: clamp((cx + dx) / innerWidth, 0.05, 0.95), y: clamp((cy + dy) / innerHeight, ((ht * k) / 2 + area().top - 4) / innerHeight, 1 + ((ht * k) / 2 - 90) / innerHeight) });
      else { const nw = clamp(w + dx / k, 230, innerWidth / k), nh = clamp(ht + dy / k, 150, innerHeight / k); patchPanel(p.name, { w: nw, h: nh, x: (r.left + (nw * k) / 2) / innerWidth, y: (r.top + (nh * k) / 2) / innerHeight }); }
    };
    const up = (q: PointerEvent) => { if (q.pointerId !== e.pointerId) return; h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); if (on) patchPanel(p.name, { grabbed: false }); };
    h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
  };
  const keys = (e: React.KeyboardEvent) => { const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!v || still) return; e.preventDefault(); if (e.shiftKey) patchPanel(p.name, { moved: true, w: clamp(size.w + v[0] * 24, 230, innerWidth), h: clamp(size.h + v[1] * 24, 150, innerHeight) }); else patchPanel(p.name, { moved: true, x: clamp(p.x + v[0] * 0.02, 0.05, 0.95), y: clamp(p.y + v[1] * 0.02, 0.12, 0.95) }); };
  const style: CSSProperties = still ? { zIndex: full ? 940 : 1 } : { left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `min(${size.w}px, 96vw)`, height: `min(${size.h}px, ${phone && small && !p.h ? 46 : 90}vh)`, zIndex: 10 + p.z, transform: `translate(-50%,-50%) scale(${p.scale})` };
  return <section ref={el} className={`panel ${id ? "view" : ""} ${dock && !full ? "docked" : ""} ${full ? "fullscreen" : ""} ${p.grabbed ? "grabbed" : ""} ${focus && !still ? "focus" : ""}`} data-panel={p.name} aria-label={name} style={style} onPointerDownCapture={front}>
    <header {...hold} onPointerDown={(e) => { hold.onPointerDown(e); drag(e, "move"); }} onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button")) set({ full: full ? null : p.name }); }}><h2 tabIndex={still ? undefined : 0} onKeyDown={keys} title={still ? undefined : "Drag to move. With the keyboard: arrows move it, Shift and arrows resize it."}>{p.pinned && <Icon n="pin" />}{name}</h2>{full && <Sensors />}
      {small && p.free && !full && <IconButton n="put" label={`Fit ${name} to the screen`} on={() => { patchPanel(p.name, { free: false, w: undefined, h: undefined, scale: 1, z: top() }); }} />}
      {!full && <IconButton n="min" label={`Minimise ${name}`} on={() => minimise(p.name)} />}
      <IconButton n={full ? "small" : "full"} label={full ? "Leave full screen" : `Show ${name} full screen`} on={() => set({ full: full ? null : p.name })} />
      <IconButton n="close" label={`Close ${name}`} cls="shut" on={() => shut(p.name)} /></header>
    {view ? <Presentation v={view} /> : id ? null : <div className="body"><PanelBody name={p.name as PanelName} /></div>}
    {!still && <i className="corner" aria-hidden onPointerDown={(e) => drag(e, "size")} />}
  </section>;
}

// ---- a presentation ----------------------------------------------------------------------------------------------------------------------
const TIMED: Topic[] = ["performance", "activity", "timeline", "agents", "costs", "overview"];
const WORD: Record<Source["state"], string> = { live: "Live", cached: "Saved earlier", historical: "From the record", unavailable: "Not available" };
/** Where a figure came from, when it was read, and whether that was just now. */
function From({ s }: { s: Source }) { return <li className={s.state}><i /><span>{s.name}</span><b>{WORD[s.state]}</b>{s.at && <time>{s.state === "live" ? "read" : "from"} {new Date(s.at).toLocaleString([], { ...(new Date(s.at).toDateString() === new Date().toDateString() ? {} : { day: "numeric", month: "short" }), hour: "2-digit", minute: "2-digit", second: s.state === "live" ? "2-digit" : undefined })}</time>}{s.note && <em>{s.note}</em>}</li>; }
function Part({ v, s, big }: { v: View; s: Shown; big: boolean }) {
  const ref = useRef<HTMLElement>(null), said = v.speaking === s.seq, x = s.section, large = (on: boolean) => set((q) => { const l = { ...q.large }; if (on) l[v.id] = s.id; else delete l[v.id]; return { large: l }; });
  // What is being explained comes into view, unless a finger is moving the page.
  useEffect(() => { const e = ref.current, b = e?.closest(".body"); if (said && e && b && Date.now() - Number((b as HTMLElement).dataset.touched ?? 0) > 5000) b.scrollTo({ top: s.seq === v.sections[0]?.seq ? 0 : e.offsetTop - 8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [said]);
  const act: Acts = { open: (r: Row) => void J.desk({ t: "show", businesses: r.business ? [r.business] : v.ask.businesses, topic: r.more!, days: v.ask.days }), link: (url) => void J.run("web.open", { url }, "ui"), signIn: () => set({ sheet: "account" }), settings: () => set({ settingsOpen: true }) };
  return <article ref={ref} className={`part ${said ? "said" : ""} ${s.state}`} data-section={s.id} aria-busy={s.state === "loading"}>
    <header onDoubleClick={(e) => { if (x && !(e.target as HTMLElement).closest("button")) large(!big); }}><h3>{s.title}</h3>{x && !big && <IconButton n="full" label={`Expand ${s.title}`} on={() => large(true)} />}{big && <><button className="quiet" onClick={() => void J.hear(`Explain the ${s.topic === "overview" ? "overview" : s.topic}`)}>Explain</button><button onClick={() => large(false)}>Show all</button></>}</header>
    {s.state === "loading" ? <div className="load"><i /><i /><i /><p>Reading {s.title.toLowerCase()}</p></div> : x ? <><Bodies bodies={x.bodies} big={big} act={act} />{!!x.attention?.length && <ul className="attention">{x.attention.map((a) => <li key={a}><State s="warn" />{a}</li>)}</ul>}<ul className="sources" aria-label="Sources">{x.sources.map((q, i) => <From key={i} s={q} />)}</ul></> : <p className="error">{s.error ?? "This part couldn't be read."}</p>}
  </article>;
}
/** What belongs together: the rooms, or the subjects that matter most in one company. A swipe to the side goes to the next one. */
function tabsOf(v: View): { id: Topic; label: string; businesses: string[] }[] {
  if (isRoom(v.ask.topic) && v.ask.topic !== "research") return ROOMS.map((r) => ({ id: r.id, label: r.label, businesses: v.ask.businesses })); if (v.ask.businesses.length !== 1 || v.ask.versus) return []; const c = v.ask.businesses, l: Topic[] = ["overview", ...business(c[0]).focus.topics]; if (!l.includes(v.ask.topic)) l.push(v.ask.topic);
  return l.map((t) => ({ id: t, label: SHORT[t] ?? ROOMS.find((r) => r.id === t)?.label ?? t, businesses: GROUP.includes(t) || (c[0] === "orion" && t === "operations") ? ALL : c }));
}
function Presentation({ v }: { v: View }) {
  const tabs = tabsOf(v), go = (t: (typeof tabs)[number]) => void J.desk({ t: "show", businesses: t.businesses, topic: t.id, days: v.ask.days }), row = useRef<HTMLDivElement>(null), from = useRef<[number, number] | null>(null), c = v.ask.businesses.length === 1 ? business(v.ask.businesses[0]) : null;
  useEffect(() => { const r = row.current, on = r?.querySelector<HTMLElement>("[aria-current]"); if (r && on) r.scrollLeft = on.offsetLeft - (r.clientWidth - on.offsetWidth) / 2; }, [v.ask.topic]);
  // Only a clear sideways stroke counts, away from the edges, which belong to the phone's own gestures, and not on anything that scrolls or zooms sideways itself.
  const swipe = { onTouchStart: (e: React.TouchEvent) => { const t = e.touches[0]; from.current = e.touches.length === 1 && t.clientX > 28 && t.clientX < innerWidth - 28 && !(e.target as HTMLElement).closest(".table,.tabs,.zoom,.plot,select,input") ? [t.clientX, t.clientY] : null; }, onTouchEnd: (e: React.TouchEvent) => { const a = from.current, t = e.changedTouches[0]; from.current = null; if (!a || !tabs.length) return; const dx = t.clientX - a[0], dy = Math.abs(t.clientY - a[1]), i = tabs.findIndex((x) => x.id === v.ask.topic), n = tabs[i + (dx < 0 ? 1 : -1)]; if (Math.abs(dx) > 70 && dy < Math.abs(dx) * 0.5 && n) go(n); } };
  const large = useStore((s) => s.large[v.id]), one = v.sections.find((s) => s.id === large && s.section), mark = (e: { currentTarget: HTMLElement }) => { e.currentTarget.dataset.touched = String(Date.now()); };
  return <div className="body" onPointerDown={mark} onWheel={mark} {...swipe}>
    {c && <p className="lead" style={{ "--c": `var(--s${c.slot})` } as CSSProperties}>{c.about}<small>{c.focus.lead}</small></p>}
    {!!tabs.length && <div ref={row} className="tabs" role="navigation" aria-label={isRoom(v.ask.topic) ? "Workspaces" : "Subjects"}>{tabs.map((t) => <button key={t.id} className="quiet" aria-current={t.id === v.ask.topic ? "page" : undefined} onClick={() => go(t)}>{t.label}</button>)}</div>}
    <div className="viewbar"><div className="steps" role="img" aria-label={`${v.sections.filter((s) => s.state !== "loading").length} of ${v.sections.length} parts ready`}>{v.sections.map((s) => <i key={s.seq} className={`${s.state} ${v.speaking === s.seq ? "now" : ""}`} />)}</div>
      {TIMED.includes(v.ask.topic) && <select aria-label="Period" value={v.ask.days} onChange={(e) => void J.desk({ t: "show", businesses: v.ask.businesses, topic: v.ask.topic, days: Number(e.target.value) })}>{[...new Set([7, 30, 90, v.ask.days])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d === 1 ? "Today" : `Last ${d} days`}</option>)}</select>}<IconButton n="dots" label={`Actions for ${v.title}`} on={() => set({ sheet: `actions:view:${v.id}` })} /></div>
    {one ? <Part v={v} s={one} big /> : v.sections.map((s) => <Part key={s.seq} v={v} s={s} big={false} />)}
    {v.state === "interrupted" && <p className="stopped">Stopped here. <button onClick={() => void J.hear("continue")}>Continue</button></p>}
  </div>;
}

// ---- the desk --------------------------------------------------------------------------------------------------------------------------------
const FIRST = ["Show all Orion businesses", "Open engineering workspace", "Compare VYBE and Learnora"];
function MicButton() {
  const mic = useStore((s) => s.mic), on = mic === "on" || mic === "starting";
  return <button className={`ib micbtn ${on ? "live" : ""}`} aria-pressed={on} aria-label={on ? "Stop listening" : "Talk"} title={on ? "Stop listening" : "Talk"} onClick={async () => { if (on) { stopMic(); return; } const v = get().settings!.voice; if (!v.allowed) await save({ voice: { ...v, allowed: true } }); await startMic(); }}><Icon n="mic" /></button>;
}
export function Holo() {
  const v = useRef<HTMLVideoElement>(null), small = useMedia(COMPACT), cam = useStore((s) => s.camera), err = useStore((s) => s.sensorError.camera), dim = useStore((s) => s.settings?.camera.mirrorDim ?? 0.45), panels = useStore((s) => s.panels), engaged = useStore((s) => s.engaged), hands = useStore((s) => s.hands), caption = useStore((s) => s.caption), sig = useSignal(), st = sig.word, trail = useStore((s) => s.trail), [steps, setSteps] = useState(false), dark = useStore((s) => s.vision?.dark), dragging = useStore((s) => s.drag), rip = useStore((s) => s.ripple), allowed = useStore((s) => s.settings?.camera.allowed), stats = useStore((s) => !!s.vision), asking = useStore((s) => !!pending(s)), full = useStore((s) => s.full), suggest = useStore((s) => s.desk.suggest), heard = useStore((s) => s.turns.findLast((t) => t.role === "user")?.text), busy = useStore((s) => s.speaking || s.phase === "presenting" || s.phase === "thinking"), mic = useStore((s) => s.mic);
  useEffect(() => { if (v.current) v.current.srcObject = cam === "on" || cam === "starting" ? camera.stream : null; }, [cam, stats]);
  const hint = cam === "error" ? err : cam === "starting" ? "Starting hand tracking" : cam === "off" ? "" : dark ? "It's too dark to see your hands well. Turn on a light." : !hands.length ? "Raise a hand" : !engaged ? "Hold an open palm to begin" : !panels.some((p) => !p.min) ? "Pinch and hold to open the menu" : "";
  const fills = small ? docked(panels) : undefined, away = panels.filter((p) => p !== fills && (p.min || (small && !p.free))), chips = suggest.length ? suggest.slice(0, 3) : panels.some((p) => viewId(p.name)) ? [] : FIRST, empty = !fills && !panels.some((p) => !p.min), show = full && panels.find((p) => p.name === full && !p.min), open = panels.filter((p) => !p.min), aside = !small && open.length === 1 && !open[0].moved && !!viewId(open[0].name) && beside();
  const stop = () => { voice.hush(); void J.interrupt(); };
  const camOn = async () => { const c = get().settings!.camera; if (!c.allowed) await save({ camera: { ...c, allowed: true } }); void startCamera(); };
  const line = <div className="caption"><Presence size={show ? 34 : 44} /><div aria-live="polite">{caption ? <p className="saying" tabIndex={0}>{caption}</p> : <p>{busy || !hint || sig.mode === "offline" || sig.mode === "warning" ? (st === "Tap Talk, then speak" ? "Microphone is off" : st) : hint}{sig.detail && (busy || sig.mode !== "idle") && <small>{sig.detail}</small>}</p>}{!show && caption && heard && <small className="heard">{heard}</small>}</div>{!show && trail && trail.steps.length > 1 && <IconButton n="steps" label={steps ? "Hide the steps" : "Show the steps"} pressed={steps} on={() => setSteps(!steps)} />}{busy && <button className="stopbtn" onClick={stop}><Icon n="stop" />Stop</button>}</div>;
  const start: ReactNode = <div className="start">{small && <Core />}<p>{mic === "on" ? (phone?.kind === "web" ? "Say “show VYBE”, or tap a suggestion." : "Say “Jarvis, show VYBE”, or tap a suggestion.") : "Tap the microphone and say “show VYBE”, or tap a suggestion."}</p>{cam !== "on" && cam !== "starting" && <button onClick={() => void camOn()}>Use my hands</button>}{cam === "off" && !allowed && <small>That needs the camera. The picture stays on this {here}.</small>}</div>;
  return <main className={`holo ${small ? "small" : "large"} ${show ? "presenting" : ""}`}>
    <video ref={v} autoPlay muted playsInline style={{ opacity: cam === "on" ? 1 - dim * 0.75 : 0 }} /><div className="ripple" key={rip} />
    {!small && !show && <><div className={`anchor ${aside ? "aside" : ""}`}><Core quiet={!empty && !aside} /></div><Rail /></>}
    {!show && <header className="bar"><strong>Holo desk</strong><Sensors /><Clock /><IconButton n="menu" label="Menu" on={() => set({ sheet: "menu" })} cls="morebtn" /><IconButton n="close" label="Close desk" on={closeHolo} /></header>}
    {!!away.length && !show && <nav className="away" aria-label="Other windows">{away.map((p) => <button key={p.name} onClick={() => openPanel(p.name)}>{title(p.name)}</button>)}</nav>}
    {empty && start}
    {panels.map((p) => (p.min || (small && !p.free && p !== fills) || (show && show !== p) ? null : <Window key={p.name} p={p} small={small} dock={p === fills} full={show === p} />))}
    {dragging ? <Drops /> : !asking && <footer className={`holo-dock ${show ? "slim" : ""}`} data-solid>{steps && trail && !show && <Trail t={trail} />}{line}
      {!show && !!chips.length && !busy && <div className="suggest" aria-label="Suggestions">{chips.map((c) => <button key={c} onClick={() => void J.hear(c)}>{c}</button>)}</div>}
      {show ? <MicButton /> : <div className="say"><Ask hint="Type a question or command" /><MicButton /></div>}</footer>}
  </main>;
}

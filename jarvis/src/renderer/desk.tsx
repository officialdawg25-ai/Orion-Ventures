// The holo desk: who is listening, what is being said, and what is being shown. The windows, the conversation and the presence mark are three layers over the camera picture.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as Press, type ReactNode } from "react";
import { BUSINESSES } from "../core/desk/businesses";
import { type Mode, type Row, type Shown, type Source, type Topic, type View } from "../core/desk/types";
import { Ask, Clock, Drops, Sensors } from "./App";
import { Core, Offline, own, PLACES, Glyph, Rail, Timeline, WORKSPACE, Workspaces } from "./shell";
import { being, status } from "./state";
import { camera, clearDesk, closeHolo, save, showDesk, stepWorkspace, startCamera, startMic, stopMic, voice } from "./app-core";
import { Bodies, Monogram, State, type Acts } from "./charts";
import { COMPACT, here, phone, ROOMY } from "./device";
import { PanelBody } from "./panels";
import { closePanel, docked, get, live, minimise, openPanel, PANELS, patchPanel, pending, rest, set, stage, top, useStore, viewId, type PanelName, type PanelState, type WindowName } from "./store";

const J = window.jarvis;
const ICON = { close: "M5 5l10 10M15 5L5 15", min: "M5 14h10", full: "M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4", small: "M8 4v4H4M16 8h-4V4M12 16v-4h4M4 12h4v4", more: "M4 6h12M4 10h12M4 14h12", mic: "M10 3a2.4 2.4 0 0 1 2.4 2.4v4.2a2.4 2.4 0 0 1-4.8 0V5.4A2.4 2.4 0 0 1 10 3zM5.4 9.6a4.6 4.6 0 0 0 9.2 0M10 14.2V17", stop: "M6 6h8v8H6z", back: "M12 4l-6 6 6 6", prev: "M12 4l-6 6 6 6", next: "M8 4l6 6-6 6", acts: "M4 10h.01M10 10h.01M16 10h.01", put: "M4 13h12v3H4zM10 3v7M7 7.5l3 3 3-3" };
const Icon = ({ n }: { n: keyof typeof ICON }) => <svg className="icon" viewBox="0 0 20 20" aria-hidden><path d={ICON[n]} /></svg>;
const IconButton = ({ n, label, on, cls }: { n: keyof typeof ICON; label: string; on: () => void; cls?: string }) => <button className={`ib quiet ${cls ?? ""}`} aria-label={label} title={label} onClick={on}><Icon n={n} /></button>;
export function useMedia(q: string) { const [m, setM] = useState(() => matchMedia(q).matches); useEffect(() => { const l = matchMedia(q), f = () => setM(l.matches); f(); l.addEventListener("change", f); return () => l.removeEventListener("change", f); }, [q]); return m; }

// ---- presence -------------------------------------------------------------------------------------------------------------------------
/** One small mark that shows the real state: the microphone's level while listening, a beat for each spoken word while speaking. */
function Presence({ size }: { size: number }) {
  const b = useStore(being), ref = useRef<HTMLCanvasElement>(null), wave = b === "listening" || b === "speaking";
  useEffect(() => {
    if (!wave) return; const c = ref.current!, g = c.getContext("2d")!, n = 7, h = new Float32Array(n);
    const draw = () => { if (get().hidden) return; const now = performance.now(), beat = Math.exp(-(now - live.word) / 170), W = (c.width = c.clientWidth * 2), H = (c.height = c.clientHeight * 2); g.fillStyle = b === "speaking" ? "#edf4f1" : "#00e879";
      for (let i = 0; i < n; i++) { const mid = 1 - Math.abs(i - 3) / 4.5, to = b === "speaking" ? 0.16 + beat * mid * (0.55 + 0.45 * Math.sin(live.word * 0.013 + i * 2.1)) : 0.1 + Math.min(1, live.micLevel() * 1.4) * mid; h[i] += (to - h[i]) * 0.45; const y = Math.max(3, h[i] * H * 0.62); g.fillRect(W * 0.24 + (i * W * 0.52) / n, (H - y) / 2, (W * 0.52) / n - 3, y); } };
    draw(); const t = setInterval(draw, 50); return () => clearInterval(t);
  }, [b, wave]);
  return <div className={`presence ${b}`} style={{ width: size, height: size }} aria-hidden><svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" className="ringline" /><circle cx="24" cy="24" r="21" className="turn" pathLength={100} />{!wave && <circle cx="24" cy="24" r="8" className="seed" />}</svg>{wave && <canvas ref={ref} />}</div>;
}

// ---- windows ---------------------------------------------------------------------------------------------------------------------------
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const title = (n: WindowName) => { const v = viewId(n); return v ? get().desk.views.find((x) => x.id === v)?.title ?? "Presentation" : PANELS.find((p) => p.name === n)!.label; };
const shut = (n: WindowName) => { const v = viewId(n); if (v) void J.desk({ t: "close", id: v }); else closePanel(n); };
function Window({ p, small, dock, full }: { p: PanelState; small: boolean; dock: boolean; full: boolean }) {
  const focus = useStore((s) => s.focus === p.name), view = useStore((s) => s.desk.views.find((v) => v.id === viewId(p.name))), el = useRef<HTMLElement>(null), id = viewId(p.name), name = view?.title ?? (id ? "Presentation" : title(p.name)), d = PANELS.find((x) => x.name === p.name);
  const still = dock || full, size = { w: p.w ?? (id ? 620 : d!.w), h: p.h ?? (id ? 640 : d!.h) };
  const front = () => { if (!focus || p.z < get().panels.reduce((a, x) => Math.max(a, x.z), 0)) { patchPanel(p.name, { z: top() }); set({ focus: p.name }); } if (id && get().desk.views.at(-1)?.id !== id) void J.desk({ t: "select", id }); };
  /** The header moves the window and its corner resizes it. Everything else in the window keeps its own meaning, so scrolling never competes with moving. */
  const drag = (e: Press<HTMLElement>, how: "move" | "size") => {
    if (e.button || !e.isPrimary || full || (how === "move" && (e.target as HTMLElement).closest("button"))) return;
    const held = how === "move" ? window.setTimeout(() => { if (!on) { over(); set({ focus: p.name, sheet: "window" }); } }, 550) : 0; const h = e.currentTarget, r = el.current!.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, k = p.scale; let on = false, w = r.width / k, ht = r.height / k, cx = r.left + r.width / 2, cy = r.top + r.height / 2; h.setPointerCapture(e.pointerId);
    const move = (q: PointerEvent) => {
      if (q.pointerId !== e.pointerId) return; const dx = q.clientX - x0, dy = q.clientY - y0;
      if (!on) { if (Math.hypot(dx, dy) < (dock ? 14 : 4)) return; clearTimeout(held); if (p.pin) { over(); return; } on = true; if (dock) { const nw = Math.min(r.width, 420) * 0.9, nh = Math.min(r.height, innerHeight * 0.5); cx = x0 - ((x0 - r.left) / r.width - 0.5) * nw; cy = r.top + nh / 2; w = nw; ht = nh; } patchPanel(p.name, { grabbed: true, moved: true, w, h: ht, ...(small ? { free: true } : {}), z: top() }); }
      if (how === "move") patchPanel(p.name, { x: clamp((cx + dx) / innerWidth, 0.05, 0.95), y: clamp((cy + dy) / innerHeight, ((ht * k) / 2 + 4) / innerHeight, 1 + ((ht * k) / 2 - 90) / innerHeight) });
      else { const nw = clamp(w + dx / k, 230, innerWidth / k), nh = clamp(ht + dy / k, 150, innerHeight / k); patchPanel(p.name, { w: nw, h: nh, x: (r.left + (nw * k) / 2) / innerWidth, y: (r.top + (nh * k) / 2) / innerHeight }); }
    };
    const over = () => { clearTimeout(held); h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); }, up = (q: PointerEvent) => { if (q.pointerId !== e.pointerId) return; over(); if (on) { patchPanel(p.name, { grabbed: false }); rest(p.name); } };
    h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
  };
  const keys = (e: React.KeyboardEvent) => { const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!v || still || p.pin) return; e.preventDefault(); requestAnimationFrame(() => rest(p.name)); if (e.shiftKey) patchPanel(p.name, { moved: true, w: clamp(size.w + v[0] * 24, 230, innerWidth), h: clamp(size.h + v[1] * 24, 150, innerHeight) }); else patchPanel(p.name, { moved: true, x: clamp(p.x + v[0] * 0.02, 0.05, 0.95), y: clamp(p.y + v[1] * 0.02, 0.12, 0.95) }); };
  const style: CSSProperties = still ? { zIndex: full ? 940 : 1 } : { left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `min(${size.w}px, 96vw)`, height: p.fold ? "auto" : `min(${size.h}px, ${phone && small && !p.h ? 46 : 90}vh)`, zIndex: 10 + p.z, transform: `translate(-50%,-50%) scale(${p.scale})` };
  return <section ref={el} className={`panel ${id ? "view" : ""} ${dock && !full ? "docked" : ""} ${full ? "fullscreen" : ""} ${p.grabbed ? "grabbed" : ""} ${p.pin ? "pinned" : ""} ${p.fold && !still ? "folded" : ""} ${focus && !still ? "focus" : ""}`} data-panel={p.name} aria-label={name} style={style} onPointerDownCapture={front}>
    <header onPointerDown={(e) => drag(e, "move")}><h2 tabIndex={still ? undefined : 0} onKeyDown={keys} title={still ? undefined : "Drag to move. With the keyboard: arrows move it, Shift and arrows resize it."}>{name}</h2>{full && <Sensors />}
      {small && p.free && !full && <IconButton n="put" label={`Fit ${name} to the screen`} on={() => { patchPanel(p.name, { free: false, w: undefined, h: undefined, scale: 1, z: top() }); }} />}
      {!small && !full && <IconButton n="acts" label={`Actions for ${name}`} on={() => set({ focus: p.name, sheet: "window" })} />}
      {!full && <IconButton n="min" label={`Minimise ${name}`} on={() => minimise(p.name)} />}
      <IconButton n={full ? "small" : "full"} label={full ? "Leave full screen" : `Show ${name} full screen`} on={() => set({ full: full ? null : p.name })} />
      <IconButton n="close" label={`Close ${name}`} cls="shut" on={() => shut(p.name)} /></header>
    {p.fold && !still ? null : view ? <Presentation v={view} /> : id ? null : <div className="body"><PanelBody name={p.name as PanelName} /></div>}
    {!still && !p.fold && !p.pin && <i className="corner" aria-hidden onPointerDown={(e) => drag(e, "size")} />}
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
  return <article ref={ref} onDoubleClick={(e) => { if (x && (e.target as HTMLElement).closest("h3")) large(!big); }} className={`part ${said ? "said" : ""} ${s.state}`} data-section={s.id} aria-busy={s.state === "loading"}>
    <header><h3>{s.title}</h3>{x && !big && <IconButton n="full" label={`Expand ${s.title}`} on={() => large(true)} />}{big && <><button className="quiet" onClick={() => void J.hear(`Explain the ${s.topic === "overview" ? "overview" : s.topic}`)}>Explain</button><button onClick={() => large(false)}>Show all</button></>}</header>
    {s.state === "loading" ? <div className="load"><i /><i /><i /><p>Reading {s.title.toLowerCase()}</p></div> : x ? <><Bodies bodies={x.bodies} big={big} act={act} />{!!x.attention?.length && <ul className="attention">{x.attention.map((a) => <li key={a}><State s="warn" />{a}</li>)}</ul>}<ul className="sources" aria-label="Sources">{x.sources.map((q, i) => <From key={i} s={q} />)}</ul></> : <p className="error">{s.error ?? "This part couldn't be read."}</p>}
  </article>;
}
function Presentation({ v }: { v: View }) {
  const large = useStore((s) => s.large[v.id]), one = v.sections.find((s) => s.id === large && s.section), mark = (e: { currentTarget: HTMLElement }) => { e.currentTarget.dataset.touched = String(Date.now()); };
  const b = v.ask.businesses.length === 1 ? BUSINESSES.find((x) => x.code === v.ask.businesses[0]) : undefined, facet = (m?: Mode) => void J.desk({ t: "show", businesses: v.ask.businesses, topic: "overview", days: v.ask.days, ...(m ? { mode: m } : {}) });
  return <div className={`body ${v.ask.mode && !one ? `mode ${v.ask.mode}` : ""}`} style={b && own(b.slot)} onPointerDown={mark} onWheel={mark}>
    {b && <div className="company"><Monogram name={b.name} /><div><b>{b.name}</b><small>{b.about}</small></div><div className="facets" role="group" aria-label={`Views of ${b.name}`}>{([undefined, "engineering", "financial", "research"] as const).map((m) => <button key={m ?? "all"} aria-pressed={v.ask.mode === m && (!!m || v.ask.topic === "overview")} onClick={() => facet(m)}>{m ? WORKSPACE[m].name : "Overview"}</button>)}</div></div>}
    <div className="viewbar"><div className="steps" role="img" aria-label={`${v.sections.filter((s) => s.state !== "loading").length} of ${v.sections.length} parts ready`}>{v.sections.map((s) => <i key={s.seq} className={`${s.state} ${v.speaking === s.seq ? "now" : ""}`} />)}</div>
      {TIMED.includes(v.ask.topic) && v.ask.mode !== "communication" && <select aria-label="Period" value={v.ask.days} onChange={(e) => void J.desk({ t: "show", businesses: v.ask.businesses, topic: v.ask.topic, days: Number(e.target.value), ...(v.ask.mode ? { mode: v.ask.mode } : {}) })}>{[...new Set([7, 30, 90, v.ask.days])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d === 1 ? "Today" : `Last ${d} days`}</option>)}</select>}</div>
    {one ? <Part v={v} s={one} big /> : v.sections.map((s) => <Part key={s.seq} v={v} s={s} big={false} />)}
    {v.state === "interrupted" && <p className="stopped">Stopped here. <button onClick={() => void J.hear("continue")}>Continue</button></p>}
  </div>;
}

// ---- the sheet: everything that isn't needed all the time -----------------------------------------------------------------------------------
export function Sheet() {
  const kind = useStore((s) => s.sheet)!, view = useStore((s) => s.view), focus = useStore((s) => s.focus), trace = useStore((s) => !!s.trace), panels = useStore((s) => s.panels), ref = useRef<HTMLElement>(null), close = () => set({ sheet: null }); useEffect(() => { const back = document.activeElement as HTMLElement | null; ref.current?.focus(); return () => back?.focus?.(); }, []);
  const trap = (e: React.KeyboardEvent) => { if (e.key !== "Tab") return; const l = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled),input")], a = l[0], z = l.at(-1); if (e.shiftKey && (document.activeElement === a || document.activeElement === ref.current)) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); } };
  const go = (f: () => unknown) => () => { close(); void f(); };
  const NAME = { more: "More", account: "Orion account", workspaces: "Workspaces", window: "Window" }[kind], pull = useRef<{ y: number; id: number } | null>(null), desk = (f: () => unknown) => go(() => { showDesk(); return f(); });
  const slide = (y: number) => { if (ref.current) ref.current.style.translate = y ? `0 ${y}px` : ""; };
  return <div className="sheet-back" data-solid onClick={(e) => e.target === e.currentTarget && close()}><section ref={ref} className="sheet" role="dialog" aria-modal aria-label={NAME} tabIndex={-1} onKeyDown={trap}>
    <header onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button")) return; pull.current = { y: e.clientY, id: e.pointerId }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={(e) => { if (pull.current?.id === e.pointerId) slide(Math.max(0, e.clientY - pull.current.y)); }} onPointerUp={(e) => { const p = pull.current; pull.current = null; if (p && e.clientY - p.y > 70) close(); else slide(0); }} onPointerCancel={() => { pull.current = null; slide(0); }}><h2>{NAME}</h2><IconButton n="close" label="Close this list" on={close} /></header>
    {kind === "account" ? <Account done={close} /> : kind === "workspaces" ? <Workspaces then={close} /> : kind === "window" ? <WindowActs then={close} /> : <>
      <div className="places two">{PLACES.map((p) => <button key={p.name} onClick={go(p.go)}><Glyph d={p.d} /><span><b>{p.name}</b><small>{p.about}</small></span></button>)}</div>
      <h3>One company</h3><div className="chips">{BUSINESSES.map((b) => <button key={b.code} onClick={desk(() => J.desk({ t: "show", businesses: [b.code], topic: "overview" }))}>{b.name}</button>)}</div>
      <h3>Panels</h3><div className="chips tools">{PANELS.filter((p) => p.name !== "settings").map((p) => { const on = view === "holo" && panels.some((x) => x.name === p.name && !x.min); return <button key={p.name} aria-pressed={on} onClick={desk(() => (on ? closePanel(p.name) : openPanel(p.name)))}>{p.label}</button>; })}</div>
      {trace && <><h3>Latest request</h3><Timeline /></>}
      <h3>Orion account</h3><Account done={close} brief />
      <div className="chips"><button onClick={go(() => set({ settingsOpen: true }))}>Settings</button>{view === "holo" && <>{focus && <button onClick={() => set({ sheet: "window" })}>Window actions</button>}<button onClick={go(clearDesk)}>Clear the desk</button><button onClick={go(closeHolo)}>Close the desk</button></>}</div></>}
  </section></div>;
}
/** Everything that can be done to one window. A long press on its title opens the same list. */
function WindowActs({ then }: { then: () => void }) {
  const p = useStore((s) => s.panels.find((x) => x.name === s.focus)), small = useMedia(COMPACT); if (!p) return <p className="empty">Choose a window first.</p>;
  const n = p.name, act = (f: () => void) => () => { then(); f(); }, a = stage(), b = (label: string, help: string, f: () => void) => <button key={label} onClick={act(f)}><b>{label}</b><small>{help}</small></button>;
  return <><p className="foot">{title(n)}</p><div className="places two">
    {!small && [b(p.fold ? "Unfold" : "Fold", p.fold ? "Show its contents again" : "Leave only the title", () => { patchPanel(n, { fold: !p.fold }); rest(n); }), b("Fill the stage", "As large as the space beside the core", () => patchPanel(n, { fold: false, moved: true, scale: 1, w: a.w, h: a.h, x: (a.x + a.w / 2) / innerWidth, y: (a.y + a.h / 2) / innerHeight, z: top() })), b("Usual size", "Undo resizing", () => { patchPanel(n, { fold: false, w: undefined, h: undefined, scale: 1, free: false }); rest(n); })]}
    {b(p.pin ? "Unpin" : "Pin", p.pin ? "Keep it in this workspace only" : "Keep it in place, in every workspace", () => patchPanel(n, p.pin ? { pin: false, ws: get().ws ?? undefined } : { pin: true }))}
    {b("Full screen", "Nothing else in view", () => set({ full: n }))}{b("Minimise", "Keep it as a button", () => minimise(n))}{b("Close", "Take it off the desk", () => shut(n))}</div></>;
}
/** Where you are, and the way to the next place. On a phone a sideways swipe does the same. */
function WorkspaceBar() { const ws = useStore((s) => s.ws); return <nav className="wsbar" aria-label="Workspaces"><IconButton n="prev" label="Previous workspace" on={() => stepWorkspace(-1)} /><button className="quiet" aria-label={`Workspace: ${ws ? WORKSPACE[ws].name : "Open desk"}. Change`} onClick={() => set({ sheet: "workspaces" })}>{ws ? WORKSPACE[ws].name : "Open desk"}</button><IconButton n="next" label="Next workspace" on={() => stepWorkspace(1)} /></nav>; }
/** Signing in to the owner's own Orion account, for the figures only the owner may see. */
export function Account({ done, brief }: { done?: () => void; brief?: boolean }) {
  const a = useStore((s) => s.desk.account), [email, setEmail] = useState(""), [pw, setPw] = useState(""), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [open, setOpen] = useState(!brief);
  if (a.state === "in") return <div className="account"><p>Signed in as {a.email}.{a.portfolio && ` Portfolio: ${a.portfolio}.`}{a.note && ` ${a.note}`}</p><button onClick={() => void J.signOut()}>Sign out</button></div>;
  if (!open) return <div className="account"><p>{a.state === "expired" ? "Your sign-in has ended." : "Not signed in. Health history, alerts, tasks, agents and money come from your Orion account."}</p><button onClick={() => setOpen(true)}>Sign in</button></div>;
  return <form className="account" onSubmit={(e) => { e.preventDefault(); setBusy(true); setMsg(""); void J.signIn(email.trim(), pw).then((r) => { setBusy(false); setMsg(r.message); if (r.ok) { setPw(""); done?.(); } }, (x) => { setBusy(false); setMsg(String(x?.message ?? x)); }); }}>
    <p>{a.state === "expired" ? "Your sign-in has ended. Sign in again to see your figures." : `Use the email and password of your Orion Ventures account. The password goes only to Orion's sign-in service and isn't kept. The sign-in ${phone?.kind === "web" ? "stays in this browser, shared with the Orion site" : `is kept encrypted on this ${here}`}.`}</p>
    <label>Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label><label>Password<input type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
    {msg && <p role="alert" className="error">{msg}</p>}<button className="primary" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button></form>;
}

// ---- the desk --------------------------------------------------------------------------------------------------------------------------------
const FIRST = ["Show all Orion businesses", "Show VYBE", "Compare VYBE and Learnora"];
function MicButton() {
  const mic = useStore((s) => s.mic), on = mic === "on" || mic === "starting";
  return <button className={`ib micbtn ${on ? "live" : ""}`} aria-pressed={on} aria-label={on ? "Stop listening" : "Talk"} title={on ? "Stop listening" : "Talk"} onClick={async () => { if (on) { stopMic(); return; } const v = get().settings!.voice; if (!v.allowed) await save({ voice: { ...v, allowed: true } }); await startMic(); }}><Icon n="mic" /></button>;
}
export function Holo() {
  const v = useRef<HTMLVideoElement>(null), small = useMedia(COMPACT), cam = useStore((s) => s.camera), err = useStore((s) => s.sensorError.camera), dim = useStore((s) => s.settings?.camera.mirrorDim ?? 0.45), all = useStore((s) => s.panels), ws = useStore((s) => s.ws), roomy = useMedia(ROOMY), panels = all.filter((p) => p.pin || p.ws === (ws ?? undefined)), engaged = useStore((s) => s.engaged), hands = useStore((s) => s.hands), caption = useStore((s) => s.caption), st = useStore(status), dark = useStore((s) => s.vision?.dark), dragging = useStore((s) => s.drag), rip = useStore((s) => s.ripple), allowed = useStore((s) => s.settings?.camera.allowed), stats = useStore((s) => !!s.vision), asking = useStore((s) => !!pending(s)), full = useStore((s) => s.full); const suggest = useStore((s) => s.desk.suggest), heard = useStore((s) => s.trace?.ask), busy = useStore((s) => s.speaking || s.phase === "presenting" || s.phase === "thinking"), mic = useStore((s) => s.mic);
  useEffect(() => { if (v.current) v.current.srcObject = cam === "on" || cam === "starting" ? camera.stream : null; }, [cam, stats]);
  const hint = cam === "error" ? err : cam === "starting" ? "Starting hand tracking" : cam === "off" ? "" : dark ? "It's too dark to see your hands well. Turn on a light." : !hands.length ? "Raise a hand" : !engaged ? "Hold an open palm to begin" : !panels.some((p) => !p.min) ? "Pinch and hold to open the menu" : "";
  const fills = small ? docked(panels) : undefined, away = panels.filter((p) => p !== fills && (p.min || (small && !p.free))), chips = suggest.length ? suggest.slice(0, 3) : panels.some((p) => viewId(p.name)) ? [] : FIRST, empty = !fills && !panels.some((p) => !p.min), show = full && panels.find((p) => p.name === full && !p.min);
  const stop = () => { voice.hush(); void J.interrupt(); };
  const camOn = async () => { const c = get().settings!.camera; if (!c.allowed) await save({ camera: { ...c, allowed: true } }); void startCamera(); };
  const line = <div className="caption"><Presence size={show ? 34 : 44} /><div aria-live="polite">{caption ? <p className="saying">{caption}</p> : <p>{busy || !hint ? (st === "Tap Talk, then speak" ? "Microphone is off" : st) : hint}</p>}{!show && caption && heard && <small className="heard">{heard}</small>}</div>{busy && <button className="stopbtn" onClick={stop}><Icon n="stop" />Stop</button>}</div>;
  const start: ReactNode = <div className="start">{!roomy && <Core />}<p>{mic === "on" ? (phone?.kind === "web" ? "Say “show VYBE”, or tap a suggestion." : "Say “Jarvis, show VYBE”, or tap a suggestion.") : "Tap the microphone and say “show VYBE”, or tap a suggestion."}</p>{cam !== "on" && cam !== "starting" && <button onClick={() => void camOn()}>Use my hands</button>}{cam === "off" && !allowed && <small>That needs the camera. The picture stays on this {here}.</small>}</div>;
  // Sideways on the desk: the next or the previous workspace. Never from the very edge, which belongs to Android, and never on something that scrolls sideways itself.
  const swipe = (e: Press<HTMLElement>) => {
    if (!small || !e.isPrimary || e.pointerType === "mouse" || e.clientX < 28 || e.clientX > innerWidth - 28 || !panels.length || (e.target as HTMLElement).closest(".panel > header, .table, .graph, .canvas, input, select, .suggest, .away, .holo-dock, .panel:not(.docked)")) return;
    const x = e.clientX, y = e.clientY, id = e.pointerId, t = performance.now(), end = (q: PointerEvent) => { if (q.pointerId !== id) return; removeEventListener("pointerup", end); removeEventListener("pointercancel", end); const dx = q.clientX - x; if (q.type === "pointerup" && Math.abs(dx) > 80 && Math.abs(dx) > 2.2 * Math.abs(q.clientY - y) && performance.now() - t < 700) stepWorkspace(dx < 0 ? 1 : -1); };
    addEventListener("pointerup", end); addEventListener("pointercancel", end);
  };
  const others = !!away.length && !show && <nav className="away" aria-label="Other windows">{away.map((p) => <button key={p.name} onClick={() => openPanel(p.name)}>{title(p.name)}</button>)}</nav>;
  const dock = dragging ? <Drops /> : !asking && <footer className={`holo-dock ${show ? "slim" : ""}`} data-solid>{line}
      {!show && !!chips.length && !busy && <div className="suggest" aria-label="Suggestions">{chips.map((c) => <button key={c} onClick={() => void J.hear(c)}>{c}</button>)}</div>}
      {show ? <MicButton /> : <div className="say"><Ask hint="Type a question or command" /><MicButton /></div>}</footer>, spine = roomy && !show;
  return <main className={`holo ${small ? "small" : "large"} ${roomy ? "roomy" : ""} ${empty ? "empty-desk" : ""} ${show ? "presenting" : ""}`} onPointerDown={swipe}>
    <video ref={v} autoPlay muted playsInline style={{ opacity: cam === "on" ? 1 - dim * 0.75 : 0 }} /><div className="ripple" key={rip} />
    {!show && <header className="bar"><strong>Holo desk</strong>{!small && <WorkspaceBar />}<Sensors /><Clock /><IconButton n="more" label="More" on={() => set({ sheet: "more" })} cls="morebtn" /><IconButton n="close" label="Close desk" on={closeHolo} /></header>}
    {small && !show && !!all.length && <WorkspaceBar />}
    {spine ? <><Rail /><aside className="spine"><Core />{empty && start}<Offline />{!empty && <Timeline />}{others}{!dragging && dock}</aside>{dragging && dock}</> : <>{others}{empty && start}</>}
    {panels.map((p) => (p.min || (small && !p.free && p !== fills) || (show && show !== p) ? null : <Window key={p.name} p={p} small={small} dock={p === fills} full={show === p} />))}
    {!spine && dock}
  </main>;
}

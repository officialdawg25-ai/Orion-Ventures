// Getting around: the eight places, the rooms for each kind of work, and what can be done with a window. Everything here can also be said aloud.
import { useEffect, useRef, type PointerEvent as Press, type ReactNode } from "react";
import { ALL, business, BUSINESSES } from "../core/desk/businesses";
import { PLACES, ROOMS, type Place } from "../core/desk/places";
import { ENDED, type Trail as T } from "../core/desk/trail";
import { clearDesk, closeHolo, go } from "./app-core";
import { closePanel, get, minimise, openPanel, PANELS, placeOf, set, useStore, type WindowName } from "./store";
import { Account } from "./account";
import { Icon, IconButton, type IconName } from "./icons";

const J = window.jarvis;
const Mark = ({ id }: { id: Place }) => <Icon n={id as IconName} />;
/** The menu of a large screen: always there, so nothing is more than one step away. */
export function Rail() {
  const at = useStore(placeOf), open = useStore((s) => s.settingsOpen);
  return <nav className="rail" aria-label="Places">{PLACES.map((p) => <button key={p.id} className="quiet" aria-current={at === p.id ? "page" : undefined} title={p.about} onClick={() => go(p.id)}><Mark id={p.id} /><span>{p.label}</span></button>)}<button className="quiet end" aria-pressed={open} onClick={settings}><Icon n="settings" /><span>Settings</span></button></nav>;
}
/** Settings open where the user is: over the home page, or as a window on the desk. */
export function settings() { set({ sheet: null }); if (get().view === "holo") openPanel("settings"); else set({ settingsOpen: true }); }

/** A list that comes up from the bottom. Its bar pulls it down again; so do the button, the Escape key and a tap beside it. */
function Frame({ name, children }: { name: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null), beside = useRef(false), close = () => set({ sheet: null });
  useEffect(() => { const back = document.activeElement as HTMLElement | null; ref.current?.focus(); return () => back?.focus?.(); }, []);
  const trap = (e: React.KeyboardEvent) => { if (e.key !== "Tab") return; const l = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled),input,select")], a = l[0], z = l.at(-1); if (e.shiftKey && (document.activeElement === a || document.activeElement === ref.current)) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); } };
  const pull = (e: Press<HTMLElement>) => { if (e.button || (e.target as HTMLElement).closest("button")) return; const h = e.currentTarget, el = ref.current!, y = e.clientY, id = e.pointerId, t = performance.now(); h.setPointerCapture(id); let d = 0; const move = (q: PointerEvent) => { if (q.pointerId !== id) return; d = Math.max(0, q.clientY - y); el.style.transform = `translateY(${d}px)`; }, up = (q: PointerEvent) => { if (q.pointerId !== id) return; h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); if (d > 110 || (d > 40 && d / (performance.now() - t) > 0.5)) close(); else el.style.transform = ""; }; h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up); };
  return <div className="sheet-back" data-solid onPointerDown={(e) => { beside.current = e.target === e.currentTarget; }} onClick={(e) => e.target === e.currentTarget && beside.current && close() /* not the finger that is still down from a long press */}><section ref={ref} className="sheet" role="dialog" aria-modal aria-label={name} tabIndex={-1} onKeyDown={trap}><header onPointerDown={pull}><i className="grip" aria-hidden /><h2>{name}</h2><IconButton n="close" label="Close this list" on={close} /></header>{children}</section></div>;
}
const then = (f: () => unknown) => () => { set({ sheet: null }); void f(); };
export function Sheet() {
  const kind = useStore((s) => s.sheet)!; if (kind === "account") return <Frame name="Orion account"><Account done={() => set({ sheet: null })} /></Frame>; if (kind === "rooms") return <Rooms />; if (kind.startsWith("actions:")) return <Actions name={kind.slice(8) as WindowName} />; return <Menu />;
}
function Menu() {
  const panels = useStore((s) => s.panels), at = useStore(placeOf), desk = useStore((s) => s.view === "holo");
  return <Frame name="Menu">
    <ul className="places">{PLACES.map((p) => <li key={p.id}><button className="quiet" aria-current={at === p.id ? "page" : undefined} onClick={() => go(p.id)}><Mark id={p.id} /><b>{p.label}</b><small>{p.about}</small></button></li>)}</ul>
    <h3>Open a company</h3><div className="chips"><button onClick={then(() => show(ALL))}>All together</button>{BUSINESSES.map((b) => <button key={b.code} onClick={then(() => show([b.code]))}>{b.name}</button>)}</div>
    <h3>Panels</h3><div className="chips tools">{PANELS.map((p) => { const on = desk && panels.some((x) => x.name === p.name && !x.min); return <button key={p.name} aria-pressed={on} onClick={then(() => (p.name === "settings" ? settings() : on ? closePanel(p.name) : (desk ? 0 : go("system"), openPanel(p.name))))}>{p.label}</button>; })}</div>
    <h3>Orion account</h3><Account done={() => set({ sheet: null })} brief />
    {desk && <><h3>Desk</h3><div className="chips"><button onClick={then(clearDesk)}>Clear the desk</button><button onClick={then(closeHolo)}>Close the desk</button></div></>}
  </Frame>;
}
const show = (businesses: string[], topic: "overview" = "overview") => J.desk({ t: "show", businesses, topic });
function Rooms() {
  const v = useStore((s) => s.desk.views.at(-1)?.ask.businesses), one = v && v.length < 4 ? v : null, who = useRef<HTMLSelectElement>(null), open = (topic: (typeof ROOMS)[number]["id"]) => { const w = who.current!.value; set({ sheet: null }); void J.desk({ t: "show", businesses: w === "all" ? ALL : w.split(","), topic }); };
  return <Frame name="Workspaces"><label className="field">For<select ref={who} defaultValue={one ? one.join(",") : "all"}><option value="all">All companies</option>{one && one.length > 1 && <option value={one.join(",")}>{one.map((c) => business(c).name).join(" and ")}</option>}{BUSINESSES.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></label>
    <ul className="places rooms">{ROOMS.map((r) => <li key={r.id}><button className="quiet" onClick={() => open(r.id)}><Icon n={r.id === "communication" ? "communications" : r.id as IconName} /><b>{r.label}</b><small>{r.about}</small></button></li>)}</ul></Frame>;
}
/** What can be done with one window. Opened by its button, or by pressing and holding its title. */
function Actions({ name }: { name: WindowName }) {
  const v = useStore((s) => s.desk.views.find((x) => `view:${x.id}` === name)), p = useStore((s) => s.panels.find((x) => x.name === name)); if (!p) return null; const label = v?.title ?? PANELS.find((x) => x.name === name)?.label ?? "Window", c = v && v.ask.businesses.length === 1 ? v.ask.businesses[0] : null;
  return <Frame name={label}><ul className="menu">
    {v && <li><button className="quiet" onClick={then(() => J.desk({ t: p.pinned ? "unpin" : "pin", id: v.id }))}>{p.pinned ? "Unpin" : "Pin"}<small>{p.pinned ? "New answers may take its place again" : "Keeps this answer here when you ask for something else"}</small></button></li>}
    {v && <li><button className="quiet" onClick={then(() => J.hear("refresh this"))}>Read again<small>Asks every source once more</small></button></li>}
    {v && <li><button className="quiet" onClick={then(() => J.run("desk.export", {}, "ui"))}>Save as a report<small>One file, with the sources and times</small></button></li>}
    {c && <><li><button className="quiet" onClick={then(() => J.desk({ t: "show", businesses: [c], topic: "engineering" }))}>Engineering for {business(c).name}</button></li><li><button className="quiet" onClick={then(() => J.desk({ t: "show", businesses: [c], topic: "research" }))}>Evidence for {business(c).name}</button></li></>}
    <li><button className="quiet" onClick={then(() => set({ full: name }))}>Full screen</button></li><li><button className="quiet" onClick={then(() => minimise(name))}>Put aside</button></li>
    <li><button className="quiet" onClick={then(() => (v ? J.desk({ t: "close", id: v.id }) : closePanel(name)))}>Close</button></li></ul></Frame>;
}

/** What has really happened for the latest request, step by step. */
export function Trail({ t }: { t: T }) {
  const took = (a: number, b?: number) => (b ? (b - a < 950 ? `${Math.max(1, b - a)} ms` : `${((b - a) / 1000).toFixed(1)} s`) : "");
  return <ol className="trail" tabIndex={0} aria-label="What has happened for this request">{t.steps.map((s) => <li key={s.key} className={s.state}><i aria-hidden /><span>{s.label}{s.detail && <small>{s.detail}</small>}</span><time>{s.key === "request" ? "" : s.state === "running" ? "now" : took(s.from, s.to)}</time></li>)}{t.end && <li className={`end ${t.end}`}><i aria-hidden /><span>{ENDED[t.end]}{t.why && t.end !== "completed" && <small>{t.why}</small>}</span><time>{took(t.at, t.endedAt)}</time></li>}</ol>;
}
/** Press and hold, without moving. */
export function useHold(f: () => void) {
  const t = useRef(0), from = useRef([0, 0]), stop = () => clearTimeout(t.current); useEffect(() => stop, []);
  return { onPointerDown: (e: Press) => { if (e.button || (e.target as HTMLElement).closest("button,select,input")) return; from.current = [e.clientX, e.clientY]; stop(); t.current = window.setTimeout(f, 520); }, onPointerMove: (e: Press) => { if (Math.hypot(e.clientX - from.current[0], e.clientY - from.current[1]) > 9) stop(); }, onPointerUp: stop, onPointerCancel: stop };
}

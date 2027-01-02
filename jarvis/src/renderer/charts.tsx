// Draws what the presentation engine sends: small SVG charts, lists and diagrams. Nothing here makes up or smooths a number.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Body, MapItem, Mark, Node, Row, Series } from "../core/desk/types";

export const ink = (slot: number) => (slot < 0 ? "var(--s-none)" : `var(--s${slot % 8})`);
const MARK: Record<Mark, { word: string; d: string }> = {
  good: { word: "Fine", d: "M4 10.5l4 4 8-9" }, warn: { word: "Needs attention", d: "M10 3v9M10 15.6v.8" }, bad: { word: "Problem", d: "M5 5l10 10M15 5L5 15" }, unknown: { word: "No judgement", d: "M5 10h10" },
};
/** A state is a shape and a word as well as a colour. */
export const State = ({ s, word }: { s: Mark; word?: boolean }) => <span className={`st ${s}`}><svg viewBox="0 0 20 20" role="img" aria-label={MARK[s].word}><path d={MARK[s].d} /></svg>{word && MARK[s].word}</span>;

const num = (v: number) => (Number.isInteger(v) ? v.toLocaleString() : v.toLocaleString([], { maximumFractionDigits: v < 10 ? 2 : 1 }));
const withUnit = (v: number, u: string) => (u === "%" ? `${num(v)}%` : `${num(v)}${u ? ` ${v === 1 && u.endsWith("s") ? u.slice(0, -1) : u}` : ""}`);
/** Round numbers for the axis, at most four of them, always from zero. */
export function ticks(max: number): number[] {
  if (!(max > 0)) return [0, 1]; const raw = max / 3, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw && (max < 3 || Number.isInteger(s))) ?? Math.ceil(raw);
  const s = Number.isInteger(max) ? Math.max(1, step) : step, out: number[] = []; for (let v = 0; v < max + s * 0.999; v += s) out.push(Math.round(v * 1000) / 1000); return out;
}
const day = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short" });
function useWidth() { const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(0); useEffect(() => { const e = ref.current!; setW(e.clientWidth); const o = new ResizeObserver(() => setW(e.clientWidth)); o.observe(e); return () => o.disconnect(); }, []); return [ref, w] as const; }

export function Bodies({ bodies, big, act }: { bodies: Body[]; big?: boolean; act: Acts }) { return <>{bodies.map((b, i) => <One key={i} b={b} big={big} act={act} />)}</>; }
export type Acts = { open: (r: Row) => void; link: (url: string) => void; signIn: () => void; settings: () => void };
function One({ b, big, act }: { b: Body; big?: boolean; act: Acts }) {
  switch (b.k) {
    case "stats": return <dl className="stats">{b.items.map((x) => <div key={x.label}><dt>{x.label}</dt><dd>{x.value}{x.state && x.state !== "unknown" && <State s={x.state} />}</dd>{x.detail && <dd className="more">{x.detail}</dd>}</div>)}</dl>;
    case "columns": return <Plot unit={b.unit} x="date" big={big} bars series={[{ name: b.unit, slot: -2, points: b.points }]} />;
    case "lines": return <Plot unit={b.unit} x={b.x} big={big} series={b.series} />;
    case "bars": { const max = Math.max(...b.items.map((x) => x.v), 0); return <ul className="bars">{b.items.map((x) => <li key={x.label}><span>{x.label}{x.detail && <small>{x.detail}</small>}</span><i style={{ "--w": max ? x.v / max : 0, "--c": ink(x.slot) } as CSSProperties} /><b>{withUnit(x.v, b.unit)}</b></li>)}</ul>; }
    case "status": return <ul className="states">{b.rows.map((r, i) => <li key={i}><State s={r.state} /><div><b>{r.label}</b><span>{r.value}</span>{r.detail && <small>{r.detail}</small>}{r.at && <small>{when(r.at)}</small>}</div>{r.more ? <button className="quiet" aria-label={`More about ${r.label}`} onClick={() => act.open(r)}>More</button> : r.url ? <button className="quiet" aria-label={`Open ${r.label} in the browser`} onClick={() => act.link(r.url!)}>Open</button> : null}</li>)}</ul>;
    case "table": return <div className="table" tabIndex={0} role="region" aria-label="Table"><table><thead><tr><td />{b.cols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead><tbody>{b.rows.map((r) => <tr key={r.label}><th scope="row">{r.label}</th>{r.cells.map((c, i) => <td key={i}><span>{c.state && c.state !== "unknown" && <State s={c.state} />}{c.text}</span></td>)}</tr>)}</tbody></table></div>;
    case "events": return <ol className="events">{b.items.map((x, i) => <li key={i}><State s={x.state} /><div><b>{x.title}</b><small>{when(x.at)}{x.detail ? `. ${x.detail}` : ""}</small></div>{x.url && <button className="quiet" aria-label={`Open “${x.title}” in the browser`} onClick={() => act.link(x.url!)}>Open</button>}</li>)}</ol>;
    case "graph": return <Zoom><Graph nodes={b.nodes} edges={b.edges} /></Zoom>;
    case "map": return <Zoom><Group centre={b.centre} items={b.items} act={act} /></Zoom>;
    case "note": return <div className={`note-body ${b.tone ?? ""}`}>{b.title && <h4>{b.title}</h4>}<p>{b.text}</p>{b.connect && <p className="foot">{b.connect}</p>}{b.signIn && <button className="primary" onClick={act.signIn}>Sign in to Orion</button>}</div>;
  }
}
const when = (t: number) => { const d = new Date(t), today = new Date().toDateString() === d.toDateString(), h = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); return today ? `Today, ${h}` : `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${h}`; };

/** Columns for one thing counted per day, lines for several. One axis, from zero. A finger, a mouse or the arrow keys read exact values. */
function Plot({ series, unit, x, bars, big }: { series: Series[]; unit: string; x: "date" | "day"; bars?: boolean; big?: boolean }) {
  const [ref, W] = useWidth(), [at, setAt] = useState<number | null>(null), [tab, setTab] = useState(false), id = useId();
  const xs = useMemo(() => [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b), [series]), val = useMemo(() => series.map((s) => new Map(s.points.map((p) => [p.x, p.v]))), [series]);
  const top = Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.v))), tk = ticks(top), max = tk.at(-1)!, H = big ? 280 : 168, L = 12 + Math.max(...tk.map((t) => num(t).length)) * 7.5, R = 10, T = 10, B = 24, w = Math.max(1, W - L - R), h = H - T - B;
  const x0 = xs[0] ?? 0, x1 = xs.at(-1) ?? 1, band = w / Math.max(1, xs.length), X = (v: number, i: number) => (bars ? L + band * (i + 0.5) : L + (x1 === x0 ? w / 2 : ((v - x0) / (x1 - x0)) * w)), Y = (v: number) => T + h - (v / max) * h, name = (v: number) => (x === "date" ? day(v) : `Day ${v}`);
  const pick = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W; let b = 0; xs.forEach((v, i) => { if (Math.abs(X(v, i) - px) < Math.abs(X(xs[b], b) - px)) b = i; }); setAt(b); };
  const key = (e: React.KeyboardEvent) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (d) { e.preventDefault(); setAt((n) => Math.max(0, Math.min(xs.length - 1, (n ?? (d > 0 ? -1 : xs.length)) + d))); } };
  const shown = xs.length ? [...new Set([0, Math.floor((xs.length - 1) / 2), xs.length - 1])] : [], bw = Math.max(1.5, Math.min(24, band - 2)), col = (v: number, i: number) => { const x = X(xs[i], i) - bw / 2, y = Y(v), r = Math.min(4, bw / 2, T + h - y); return `M${x} ${T + h}V${y + r}q0 ${-r} ${r} ${-r}H${x + bw - r}q${r} 0 ${r} ${r}V${T + h}Z`; };
  if (!xs.length) return <p className="empty">Nothing was recorded in this period.</p>;
  return <figure className="plot">
    {series.length > 1 && <figcaption>{series.map((s) => <span key={s.name}><i style={{ background: ink(s.slot) }} />{s.name}</span>)}</figcaption>}
    {tab ? <div className="table" id={id} tabIndex={0} role="region" aria-label="Values"><table><thead><tr><th scope="col">{x === "date" ? "Date" : "Day"}</th>{series.map((s) => <th key={s.name} scope="col">{series.length > 1 ? s.name : cap(unit)}</th>)}</tr></thead><tbody>{xs.map((v) => <tr key={v}><th scope="row">{name(v)}</th>{val.map((m, i) => <td key={i}>{m.has(v) ? num(m.get(v)!) : "No reading"}</td>)}</tr>)}</tbody></table></div>
      : <div ref={ref} className="canvas" id={id} style={{ height: H }}>{W > 0 && <svg width={W} height={H} tabIndex={0} role="img" aria-label={`${bars ? "Columns" : "Lines"}: ${series.map((s) => `${series.length > 1 ? `${s.name}, ` : ""}highest ${withUnit(Math.max(...s.points.map((p) => p.v)), unit)}, latest ${withUnit(s.points.at(-1)?.v ?? 0, unit)}`).join("; ")}. Use the arrow keys to read values.`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
        {tk.map((t) => <g key={t}><line className="grid" x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} /><text className="tick" x={L - 7} y={Y(t) + 4} textAnchor="end">{num(t)}</text></g>)}
        {shown.map((i, k) => <text key={i} className="tick" x={X(xs[i], i)} y={H - 6} textAnchor={shown.length === 1 ? "middle" : k === 0 ? "start" : k === shown.length - 1 ? "end" : "middle"}>{name(xs[i])}</text>)}
        {at !== null && !bars && <line className="cross" x1={X(xs[at], at)} x2={X(xs[at], at)} y1={T} y2={T + h} />}
        {bars ? xs.map((v, i) => { const n = val[0].get(v)!; return n > 0 && <path key={v} d={col(n, i)} fill="var(--mark)" opacity={at === null || at === i ? 1 : 0.5} />; })
          : series.map((s) => { const p = s.points.map((q, i) => [X(q.x, i), Y(q.v)] as const), e = p.at(-1); return <g key={s.name}><path d={p.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)} ${b.toFixed(1)}`).join("")} fill="none" stroke={ink(s.slot)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />{e && <circle cx={e[0]} cy={e[1]} r={4} fill={ink(s.slot)} className="ring" />}{at !== null && val[series.indexOf(s)].has(xs[at]) && <circle cx={X(xs[at], at)} cy={Y(val[series.indexOf(s)].get(xs[at])!)} r={4.5} fill={ink(s.slot)} className="ring" />}</g>; })}
      </svg>}
        {at !== null && W > 0 && <div className="tip" style={{ left: Math.max(4, Math.min(W - 164, X(xs[at], at) - 80)) }} role="status"><small>{name(xs[at])}</small>{series.map((s, i) => <p key={s.name}>{series.length > 1 && <i style={{ background: ink(s.slot) }} />}<b>{val[i].has(xs[at]) ? withUnit(val[i].get(xs[at])!, unit) : "No reading"}</b>{series.length > 1 && <span>{s.name}</span>}</p>)}</div>}</div>}
    <button className="quiet flip" aria-expanded={tab} onClick={() => setTab(!tab)}>{tab ? "Show chart" : "Show table"}</button>
  </figure>;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Two fingers, a double tap or the buttons make a drawing larger; one finger then moves it. At its normal size a finger scrolls the page as usual. */
function Zoom({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [z, setZ] = useState({ k: 1, x: 0, y: 0 }), touch = useRef(new Map<number, { x: number; y: number }>()), start = useRef({ d: 0, cx: 0, cy: 0, z }), tap = useRef({ t: 0, x: 0, y: 0 }), cur = useRef(z); cur.current = z;
  const keep = (k: number, x: number, y: number) => { const e = box.current!, K = Math.max(1, Math.min(3, k)); return { k: K, x: Math.max(e.clientWidth * (1 - K), Math.min(0, x)), y: Math.max(e.clientHeight * (1 - K), Math.min(0, y)) }; };
  const at = (k: number, px?: number, py?: number) => { const e = box.current!, a = cur.current, x = px ?? e.clientWidth / 2, y = py ?? e.clientHeight / 2, K = Math.max(1, Math.min(3, k)); setZ(keep(K, x - ((x - a.x) / a.k) * K, y - ((y - a.y) / a.k) * K)); };
  const mark = () => { const p = [...touch.current.values()], r = box.current!.getBoundingClientRect(), two = p.length > 1; start.current = { d: two ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0, cx: (two ? (p[0].x + p[1].x) / 2 : p[0]?.x ?? 0) - r.left, cy: (two ? (p[0].y + p[1].y) / 2 : p[0]?.y ?? 0) - r.top, z: cur.current }; };
  const move = (e: React.PointerEvent) => { if (!touch.current.has(e.pointerId)) return; touch.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); const p = [...touch.current.values()], s = start.current, r = box.current!.getBoundingClientRect(); if (p.length > 1 && s.d) { const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), K = Math.max(1, Math.min(3, (s.z.k * d) / s.d)), cx = (p[0].x + p[1].x) / 2 - r.left, cy = (p[0].y + p[1].y) / 2 - r.top; setZ(keep(K, cx - ((s.cx - s.z.x) / s.z.k) * K, cy - ((s.cy - s.z.y) / s.z.k) * K)); } else if (p.length === 1 && cur.current.k > 1) setZ(keep(s.z.k, s.z.x + p[0].x - r.left - s.cx, s.z.y + p[0].y - r.top - s.cy)); };
  const off = (e: React.PointerEvent) => { touch.current.delete(e.pointerId); if (touch.current.size) mark(); };
  return <div className={`zoom ${z.k > 1 ? "in" : ""}`}><div ref={box} className="pane" onPointerDown={(e) => { touch.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); mark(); const r = box.current!.getBoundingClientRect(), n = performance.now(); if (touch.current.size === 1 && !(e.target as HTMLElement).closest("button") && n - tap.current.t < 320 && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) < 26) { at(cur.current.k > 1 ? 1 : 2, e.clientX - r.left, e.clientY - r.top); tap.current.t = 0; } else tap.current = { t: n, x: e.clientX, y: e.clientY }; }} onPointerMove={move} onPointerUp={off} onPointerCancel={off} onPointerLeave={off}><div style={{ transform: `translate(${z.x}px,${z.y}px) scale(${z.k})`, transformOrigin: "0 0" }}>{children}</div></div>
    <div className="zoomkeys"><button className="ib quiet" aria-label="Make the drawing larger" disabled={z.k >= 3} onClick={() => at(z.k * 1.5)}>+</button><button className="ib quiet" aria-label="Make the drawing smaller" disabled={z.k <= 1} onClick={() => at(z.k / 1.5)}>−</button></div></div>;
}
/** The group: who belongs to whom, and how each company stands. The lines are ownership; a broken line means that nothing answers at the other end. */
function Group({ centre, items, act }: { centre: MapItem; items: MapItem[]; act: Acts }) {
  const [ref, W] = useWidth(), [sel, setSel] = useState<string | null>(null), wide = W >= 620, all = [centre, ...items], s = all.find((i) => i.business === sel), bw = wide ? Math.min(178, W * 0.26) : W / 2 - 10, bh = 58, pos = new Map<string, { x: number; y: number }>(), H = wide ? 430 : 92 + Math.ceil(items.length / 2) * (bh + 20);
  if (W) { if (wide) { pos.set(centre.business, { x: W / 2, y: H / 2 }); items.forEach((n, i) => { const a = -Math.PI / 2 + (i / items.length) * Math.PI * 2; pos.set(n.business, { x: W / 2 + Math.cos(a) * (W / 2 - bw / 2 - 4), y: H / 2 + Math.sin(a) * (H / 2 - bh / 2 - 4) }); }); } else { pos.set(centre.business, { x: W / 2, y: bh / 2 + 2 }); items.forEach((n, i) => pos.set(n.business, { x: items.length % 2 && i === items.length - 1 ? W / 2 : i % 2 ? W - bw / 2 - 2 : bw / 2 + 2, y: 92 + Math.floor(i / 2) * (bh + 20) + bh / 2 })); } }
  const c = pos.get(centre.business), up = (i: MapItem) => i.state !== "bad" && i.state !== "unknown";
  return <div className="graph group"><div ref={ref} style={{ height: H, position: "relative" }}>
    {c && <svg width={W} height={H} aria-hidden>{items.map((n) => { const p = pos.get(n.business)!; return <path key={n.business} className={`${up(n) ? "" : "cut"} ${sel === n.business ? "on" : ""}`} d={wide ? `M${c.x} ${c.y}L${p.x} ${p.y}` : `M${c.x} ${c.y}V${p.y}H${p.x}`} />; })}</svg>}
    {W > 0 && all.map((n) => { const p = pos.get(n.business)!; return <button key={n.business} className={n === centre ? "hub" : ""} aria-pressed={sel === n.business} style={{ left: p.x - bw / 2, top: p.y - bh / 2, width: bw, height: bh }} onClick={() => setSel(sel === n.business ? null : n.business)} onDoubleClick={() => act.open({ label: n.label, value: "", state: n.state, business: n.business, more: "overview" })}><State s={n.state} /><span>{n.label}<small>{n.value}</small></span></button>; })}
  </div><div className="detail" role="status">{s ? <><p><b>{s.label}.</b> {s.about}. {s.detail}. <small>Runs on {s.services.join(", ")}</small></p><div className="chips"><button className="primary" onClick={() => act.open({ label: s.label, value: "", state: s.state, business: s.business, more: "overview" })}>Open {s.label}</button><button onClick={() => act.open({ label: s.label, value: "", state: s.state, business: s.business, more: "engineering" })}>Engineering</button><button onClick={() => act.open({ label: s.label, value: "", state: s.state, business: s.business, more: "research" })}>Evidence</button></div></> : <p>Tap a company to see how it stands.</p>}</div></div>;
}

/** Parts of a system and what talks to what. Side by side where there is room, one layer under the other on a phone. */
function Graph({ nodes, edges }: { nodes: Node[]; edges: [string, string][] }) {
  const [ref, W] = useWidth(), [sel, setSel] = useState<string | null>(null), wide = W >= 620, cols = [...new Set(nodes.map((n) => n.col))].sort((a, b) => a - b), pos = new Map<string, { x: number; y: number; w: number }>(), nh = 54; let H = 0;
  if (W) {
    if (wide) { const cw = W / cols.length, most = Math.max(...cols.map((c) => nodes.filter((n) => n.col === c).length)); H = most * (nh + 18); cols.forEach((c, i) => { const l = nodes.filter((n) => n.col === c), g = H / l.length; l.forEach((n, k) => pos.set(n.id, { x: cw * i + 14, y: g * (k + 0.5) - nh / 2, w: cw - 44 })); }); }
    else { for (const c of cols) { const l = nodes.filter((n) => n.col === c), per = Math.min(2, l.length), cw = W / per; for (let i = 0; i < l.length; i += per) { const row = l.slice(i, i + per), rw = W / row.length; row.forEach((n, k) => pos.set(n.id, { x: row.length < per ? (W - cw) / 2 + 5 : rw * k + 5, y: H, w: cw - 10 })); H += nh + 12; } H += 18; } H -= 30; }
  }
  const near = new Set(sel ? edges.flatMap(([a, b]) => (a === sel || b === sel ? [a, b] : [])) : []), s = nodes.find((n) => n.id === sel);
  return <div className="graph"><div ref={ref} style={{ height: H || 200, position: "relative" }}>
    {W > 0 && <svg width={W} height={H} aria-hidden>{edges.map(([a, b]) => { const p = pos.get(a), q = pos.get(b); if (!p || !q) return null; const on = sel && (a === sel || b === sel), d = wide ? `M${p.x + p.w} ${p.y + nh / 2}C${p.x + p.w + 24} ${p.y + nh / 2} ${q.x - 24} ${q.y + nh / 2} ${q.x} ${q.y + nh / 2}` : `M${p.x + p.w / 2} ${p.y + nh}C${p.x + p.w / 2} ${p.y + nh + 16} ${q.x + q.w / 2} ${q.y - 16} ${q.x + q.w / 2} ${q.y}`; return <path key={`${a}-${b}`} d={d} className={on ? "on" : ""} />; })}</svg>}
    {nodes.map((n) => { const p = pos.get(n.id); return p && <button key={n.id} aria-pressed={sel === n.id} className={sel && !near.has(n.id) && sel !== n.id ? "dim" : ""} style={{ left: p.x, top: p.y, width: p.w, height: nh }} onClick={() => setSel(sel === n.id ? null : n.id)}><State s={n.state} /><span>{n.label}</span></button>; })}
  </div><p className="detail" role="status">{s ? <><b>{s.label}.</b> {s.detail} <small>From: {s.from}</small></> : "Tap a part to see what it is and how it was found."}</p></div>;
}

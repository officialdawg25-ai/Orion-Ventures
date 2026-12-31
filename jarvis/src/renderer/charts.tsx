// Draws what the presentation engine sends: small SVG charts, lists and diagrams. Nothing here makes up or smooths a number.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Body, Company, Finding, Mark, Node, Row, Series } from "../core/desk/types";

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
    case "graph": return <Graph nodes={b.nodes} edges={b.edges} />;
    case "evidence": return <Evidence items={b.items} />;
    case "portfolio": return <Portfolio parent={b.parent} items={b.items} act={act} />;
    case "note": return <div className="note-body"><p>{b.text}</p>{b.connect && <p className="foot">{b.connect}</p>}{b.signIn && <button className="primary" onClick={act.signIn}>Sign in to Orion</button>}</div>;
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

/** Parts of a system and what talks to what. Side by side where there is room, one layer under the other on a phone. */
function Graph({ nodes, edges }: { nodes: Node[]; edges: [string, string][] }) {
  const [ref, W] = useWidth(), [sel, setSel] = useState<string | null>(null), wide = W >= 620, cols = [...new Set(nodes.map((n) => n.col))].sort((a, b) => a - b), pos = new Map<string, { x: number; y: number; w: number }>(), nh = 54; let H = 0;
  if (W) {
    if (wide) { const cw = W / cols.length, most = Math.max(...cols.map((c) => nodes.filter((n) => n.col === c).length)); H = most * (nh + 18); cols.forEach((c, i) => { const l = nodes.filter((n) => n.col === c), g = H / l.length; l.forEach((n, k) => pos.set(n.id, { x: cw * i + 14, y: g * (k + 0.5) - nh / 2, w: cw - 44 })); }); }
    else { for (const c of cols) { const l = nodes.filter((n) => n.col === c), per = Math.min(2, l.length), cw = W / per; for (let i = 0; i < l.length; i += per) { const row = l.slice(i, i + per), rw = W / row.length; row.forEach((n, k) => pos.set(n.id, { x: row.length < per ? (W - cw) / 2 + 5 : rw * k + 5, y: H, w: cw - 10 })); H += nh + 12; } H += 18; } H -= 30; }
  }
  const near = new Set(sel ? edges.flatMap(([a, b]) => (a === sel || b === sel ? [a, b] : [])) : []), s = nodes.find((n) => n.id === sel);
  const [k, setK] = useState(1), box = useRef<HTMLDivElement>(null), pts = useRef(new Map<number, { x: number; y: number }>()), from = useRef<{ d: number; k: number } | null>(null), zoom = (n: number) => setK(Math.max(1, Math.min(3, Math.round(n * 100) / 100)));
  const span = () => { const [a, b] = [...pts.current.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; }, lift = (e: React.PointerEvent) => { pts.current.delete(e.pointerId); if (pts.current.size < 2) from.current = null; };
  return <div className="graph"><div ref={ref} className="field" style={{ height: H || 200 }}><div ref={box} className={`scroll ${k > 1 ? "zoomed" : ""}`} onPointerDown={(e) => { pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.current.size === 2) from.current = { d: span(), k }; }} onPointerMove={(e) => { if (!pts.current.has(e.pointerId)) return; pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (from.current?.d) zoom((from.current.k * span()) / from.current.d); }} onPointerUp={lift} onPointerCancel={lift} onPointerLeave={lift}><div style={{ width: W * k, height: H * k, position: "relative", overflow: "hidden" }}><div style={{ width: W, height: H, transform: `scale(${k})`, transformOrigin: "0 0" }}>
    {W > 0 && <svg width={W} height={H} aria-hidden>{edges.map(([a, b]) => { const p = pos.get(a), q = pos.get(b); if (!p || !q) return null; const on = sel && (a === sel || b === sel), d = wide ? `M${p.x + p.w} ${p.y + nh / 2}C${p.x + p.w + 24} ${p.y + nh / 2} ${q.x - 24} ${q.y + nh / 2} ${q.x} ${q.y + nh / 2}` : `M${p.x + p.w / 2} ${p.y + nh}C${p.x + p.w / 2} ${p.y + nh + 16} ${q.x + q.w / 2} ${q.y - 16} ${q.x + q.w / 2} ${q.y}`; return <path key={`${a}-${b}`} d={d} className={on ? "on" : ""} />; })}</svg>}
    {nodes.map((n) => { const p = pos.get(n.id); return p && <button key={n.id} aria-pressed={sel === n.id} className={sel && !near.has(n.id) && sel !== n.id ? "dim" : ""} style={{ left: p.x, top: p.y, width: p.w, height: nh }} onClick={() => setSel(sel === n.id ? null : n.id)}><State s={n.state} /><span>{n.label}</span></button>; })}
  </div></div></div></div><div className="zoom" role="group" aria-label="Size of the diagram"><button className="quiet" aria-label="Make the diagram larger" disabled={k >= 3} onClick={() => zoom(k + 0.5)}>+</button><button className="quiet" aria-label="Make the diagram smaller" disabled={k <= 1} onClick={() => zoom(k - 0.5)}>−</button></div><p className="detail" role="status">{s ? <><b>{s.label}.</b> {s.detail} <small>From: {s.from}</small></> : "Tap a part to see what it is and how it was found."}</p></div>;
}

// ---- companies ----------------------------------------------------------------------------------------------------------------------------
/** A company's own mark: its colour and its initials. Used until a company supplies a logo. */
export const Monogram = ({ name }: { name: string }) => <span className="mono" aria-hidden>{name.replace(/[^A-Za-z ]/g, "").split(" ").filter(Boolean).map((w) => w[0]).join("").slice(0, 2)}</span>;
const Tile = ({ c, act, cls }: { c: Company; act: Acts; cls?: string }) => <button className={`tile ${cls ?? ""}`} style={{ "--own": ink(c.slot) } as CSSProperties} aria-label={`Open ${c.name}: ${c.value}`} onClick={() => act.open({ label: c.name, value: c.value, state: c.state, business: c.code, more: "overview" })}><Monogram name={c.name} /><span><b>{c.name}</b><small>{c.about}</small><span className="now"><State s={c.state} />{c.value}</span>{c.detail && <small>{c.detail}</small>}</span></button>;
/** Orion in the middle and the companies it owns around it. On a narrow screen they hang from one line below it. */
function Portfolio({ parent, items, act }: { parent: Company; items: Company[]; act: Acts }) {
  const [ref, W] = useWidth(), wide = W >= 700, left = items.slice(0, Math.ceil(items.length / 2)), right = items.slice(left.length), rows = left.length, h = 128, H = rows * h, cw = Math.min(300, W * 0.33);
  const curve = (i: number, n: number, side: -1 | 1) => { const y = (H / n) * (i + 0.5), x = side < 0 ? cw : W - cw, m = W / 2 + side * 92; return `M${m} ${H / 2}C${m + side * 40} ${H / 2} ${x - side * 44} ${y} ${x} ${y}`; };
  return <div ref={ref} className={`portfolio ${wide ? "wide" : ""}`} style={wide ? { height: H } : undefined}>{W > 0 && (wide ? <><svg width={W} height={H} aria-hidden>{left.map((c, i) => <path key={c.code} d={curve(i, left.length, -1)} />)}{right.map((c, i) => <path key={c.code} d={curve(i, right.length, 1)} />)}</svg><ul style={{ width: cw }}>{left.map((c) => <li key={c.code}><Tile c={c} act={act} /></li>)}</ul><Tile c={parent} act={act} cls="parent" /><ul style={{ width: cw }}>{right.map((c) => <li key={c.code}><Tile c={c} act={act} /></li>)}</ul></> : <><Tile c={parent} act={act} cls="parent" /><ul className="hang">{items.map((c) => <li key={c.code}><Tile c={c} act={act} /></li>)}</ul></>)}</div>;
}

// ---- evidence ------------------------------------------------------------------------------------------------------------------------------
const KINDS: [Finding["kind"], string, Mark][] = [["conflict", "Sources disagree", "bad"], ["checked", "Checked", "good"], ["reading", "Interpretation, not fact", "warn"], ["gap", "Not known", "unknown"]];
const SURE = { high: 3, medium: 2, low: 1, none: 0 };
/** What a source said and what I conclude from it are never in the same list. */
function Evidence({ items }: { items: Finding[] }) { return <div className="evidence">{KINDS.map(([k, head, m]) => { const l = items.filter((x) => x.kind === k); return l.length ? <section key={k} className={k}><h4><State s={m} />{head}</h4><ul>{l.map((x, i) => <li key={i}><b>{x.claim}</b>{x.why && <small>{x.why}</small>}{(x.sure !== "none" || !!x.basis.length) && <small className="basis">{x.sure !== "none" && <span className="sure"><i className={SURE[x.sure] > 0 ? "on" : ""} /><i className={SURE[x.sure] > 1 ? "on" : ""} /><i className={SURE[x.sure] > 2 ? "on" : ""} />{cap(x.sure)} confidence</span>}{!!x.basis.length && <span>{x.basis.join(", ")}</span>}</small>}</li>)}</ul></section> : null; })}</div>; }

// What the presentation engine shows and says. Plain data, so it can cross from the desktop process to the interface and be tested without either.
export const TOPICS = ["overview", "performance", "infrastructure", "database", "deployment", "activity", "architecture", "errors", "agents", "tasks", "finance", "users", "costs", "timeline", "workflows", "portfolio", "operations", "research", "executive", "engineering", "financial", "communication"] as const;
export type Topic = (typeof TOPICS)[number];
/** live: read just now. cached: read earlier, shown again. historical: a record of the past. unavailable: no source answers this. */
export type Freshness = "live" | "cached" | "historical" | "unavailable";
export type Source = { name: string; at: number | null; state: Freshness; note?: string; url?: string };
export type Mark = "good" | "warn" | "bad" | "unknown";
export type Row = { label: string; value: string; state: Mark; detail?: string; at?: number; url?: string; more?: Topic; business?: string };
export type Series = { name: string; slot: number; points: { x: number; v: number }[] };
export type Node = { id: string; label: string; detail: string; state: Mark; col: number; from: string };
export type Body =
  | { k: "stats"; items: { label: string; value: string; detail?: string; state?: Mark }[] }
  | { k: "columns"; unit: string; points: { x: number; v: number }[] }
  | { k: "lines"; unit: string; x: "date" | "day"; series: Series[] }
  | { k: "bars"; unit: string; items: { label: string; v: number; slot: number; detail?: string }[] }
  | { k: "status"; rows: Row[] }
  | { k: "table"; cols: string[]; rows: { label: string; cells: { text: string; state?: Mark }[] }[] }
  | { k: "events"; items: { at: number; title: string; detail?: string; state: Mark; url?: string }[] }
  | { k: "graph"; nodes: Node[]; edges: [string, string][] }
  /** The group: the parent in the middle, its companies around it. */
  | { k: "map"; centre: MapItem; items: MapItem[] }
  | { k: "note"; title?: string; /** A conclusion, as opposed to something a source said. */ tone?: "view"; text: string; connect?: string; signIn?: boolean };
export type MapItem = { business: string; label: string; about: string; state: Mark; value: string; detail: string; services: string[] };
/** Numbers the assistant may compare. `better` says which way is good. */
export type Measure = { label: string; unit: string; better: "low" | "high" | "none"; topic: Topic; values: Record<string, number> };
export type Section = {
  id: string; title: string; topic: Topic; bodies: Body[]; sources: Source[];
  /** What JARVIS offered to look into. "Yes" opens it. */
  offer?: { business: string; topic: Topic };
  /** Said while the section is on show. */
  say: string;
  /** Said when asked to explain it: how it was measured and what it means. */
  explain: string;
  /** Company figures (money, customers), which can be kept from being said aloud. */
  privateFigures?: boolean; measures?: Measure[]; attention?: string[];
};
export type Shown = { seq: number; id: string; title: string; topic: Topic; state: "loading" | "ready" | "failed" | "stopped"; section?: Section; error?: string };
export type Ask = { businesses: string[]; topic: Topic; days: number; compare?: boolean; versus?: boolean };
export type View = { id: string; ask: Ask; title: string; sections: Shown[]; state: "presenting" | "complete" | "interrupted"; speaking: number | null; at: number; /** Kept as it is: a new answer never takes its place. */ pinned?: boolean };
export type Act = "expand" | "full" | "close" | "minimise" | "restore" | "select" | "present" | "pin" | "unpin";
export type DeskEvent = { n: number } & (
  | { t: "view"; view: View }
  | { t: "section"; view: string; shown: Shown }
  | { t: "speak"; view: string; seq: number | null }
  | { t: "done"; view: string; state: View["state"] }
  | { t: "act"; view: string; do: Act; section?: string }
  | { t: "suggest"; items: string[] }
  | { t: "account"; account: Account }
  | { t: "memory"; memory: Memory }
  | { t: "all"; views: View[]; suggest: string[]; account: Account; memory?: Memory });
export type Account = { state: "out" | "in" | "expired"; email: string; portfolio: string; note?: string };
/** Everything that is kept. `asked` lasts until JARVIS closes, the rest longer. */
export type Memory = { recent: string[]; days: number; last: string[]; asked: { title: string; ask: Ask; at: number }[]; readings: { name: string; n: number; newest: number }[]; /** Figures from the signed-in account: in memory only. */ secret: number };
export type Desk = { memory?: Memory; n: number; views: View[]; suggest: string[]; account: Account };
export const emptyDesk = (): Desk => ({ n: 0, views: [], suggest: [], account: { state: "out", email: "", portfolio: "" } });

/** Applies one event. Repeated or late events change nothing, so a reconnected interface never shows anything twice. */
export function applyDesk(d: Desk, e: DeskEvent): Desk {
  if (e.t === "all") return { n: e.n, views: e.views, suggest: e.suggest, account: e.account, ...(e.memory ?? d.memory ? { memory: e.memory ?? d.memory } : {}) };
  if (e.n <= d.n) return d;
  const next = { ...d, n: e.n }, on = (id: string, f: (v: View) => View) => ({ ...next, views: d.views.map((v) => (v.id === id ? f(v) : v)) });
  switch (e.t) {
    case "view": { const pinned = d.views.find((v) => v.id === e.view.id)?.pinned, all = [...d.views.filter((v) => v.id !== e.view.id), { ...e.view, ...(pinned ? { pinned } : {}) }]; while (all.length > 8) { const i = all.findIndex((v) => !v.pinned && v.id !== e.view.id); all.splice(Math.max(0, i), 1); } return { ...next, views: all }; }
    case "section": return on(e.view, (v) => (v.state === "interrupted" ? v : { ...v, sections: [...v.sections.filter((s) => s.seq !== e.shown.seq), e.shown].sort((a, b) => a.seq - b.seq) }));
    case "speak": return on(e.view, (v) => ({ ...v, speaking: e.seq }));
    case "done": return on(e.view, (v) => ({ ...v, state: e.state, speaking: null, sections: e.state === "interrupted" ? v.sections.filter((s) => s.state !== "loading") : v.sections }));
    case "act": return e.do === "close" ? { ...next, views: d.views.filter((v) => v.id !== e.view) } : e.do === "pin" || e.do === "unpin" ? on(e.view, (v) => ({ ...v, pinned: e.do === "pin" })) : next;
    case "suggest": return { ...next, suggest: e.items };
    case "memory": return { ...next, memory: e.memory };
    case "account": return { ...next, account: e.account };
  }
}

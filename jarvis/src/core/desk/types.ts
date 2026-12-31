// What the presentation engine shows and says. Plain data, so it can cross from the desktop process to the interface and be tested without either.
export const TOPICS = ["overview", "performance", "infrastructure", "database", "deployment", "activity", "architecture", "errors", "agents", "tasks", "finance", "users", "costs", "timeline", "research", "dependencies", "operations", "memory", "communications", "workflows"] as const;
export type Topic = (typeof TOPICS)[number];
/** Five ways to look at the group. Each has its own parts in its own order, not the same page in another colour. */
export const MODES = ["executive", "engineering", "financial", "research", "communication"] as const;
export type Mode = (typeof MODES)[number];
/** live: read just now. cached: read earlier, shown again. historical: a record of the past. unavailable: no source answers this. */
export type Freshness = "live" | "cached" | "historical" | "unavailable";
export type Source = { name: string; at: number | null; state: Freshness; note?: string; url?: string };
export type Mark = "good" | "warn" | "bad" | "unknown";
export type Row = { label: string; value: string; state: Mark; detail?: string; at?: number; url?: string; more?: Topic; business?: string };
export type Series = { name: string; slot: number; points: { x: number; v: number }[] };
/** checked: a source says so. reading: my interpretation of what was checked. conflict: two sources disagree. gap: nobody could tell me. */
export type Finding = { claim: string; kind: "checked" | "reading" | "conflict" | "gap"; sure: "high" | "medium" | "low" | "none"; why: string; basis: string[]; business?: string };
export type Company = { code: string; name: string; about: string; slot: number; value: string; state: Mark; detail: string };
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
  | { k: "evidence"; items: Finding[] }
  | { k: "portfolio"; parent: Company; items: Company[] }
  | { k: "note"; text: string; connect?: string; signIn?: boolean };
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
export type Ask = { businesses: string[]; topic: Topic; days: number; compare?: boolean; versus?: boolean; mode?: Mode };
export type View = { id: string; ask: Ask; title: string; sections: Shown[]; state: "presenting" | "complete" | "interrupted"; speaking: number | null; at: number };
export type Act = "expand" | "full" | "close" | "minimise" | "restore" | "select" | "present";
export type DeskEvent = { n: number } & (
  | { t: "view"; view: View }
  | { t: "section"; view: string; shown: Shown }
  | { t: "speak"; view: string; seq: number | null }
  | { t: "done"; view: string; state: View["state"] }
  | { t: "act"; view: string; do: Act; section?: string }
  | { t: "suggest"; items: string[] }
  | { t: "account"; account: Account }
  | { t: "all"; views: View[]; suggest: string[]; account: Account });
export type Account = { state: "out" | "in" | "expired"; email: string; portfolio: string; note?: string; /** What Orion lets this person do: owner, admin, editor or viewer. */ role?: string };
export type Desk = { n: number; views: View[]; suggest: string[]; account: Account };
export const emptyDesk = (): Desk => ({ n: 0, views: [], suggest: [], account: { state: "out", email: "", portfolio: "" } });

/** Applies one event. Repeated or late events change nothing, so a reconnected interface never shows anything twice. */
export function applyDesk(d: Desk, e: DeskEvent): Desk {
  if (e.t === "all") return { n: e.n, views: e.views, suggest: e.suggest, account: e.account };
  if (e.n <= d.n) return d;
  const next = { ...d, n: e.n }, on = (id: string, f: (v: View) => View) => ({ ...next, views: d.views.map((v) => (v.id === id ? f(v) : v)) });
  switch (e.t) {
    case "view": return { ...next, views: [...d.views.filter((v) => v.id !== e.view.id), e.view].slice(-8) };
    case "section": return on(e.view, (v) => (v.state === "interrupted" ? v : { ...v, sections: [...v.sections.filter((s) => s.seq !== e.shown.seq), e.shown].sort((a, b) => a.seq - b.seq) }));
    case "speak": return on(e.view, (v) => ({ ...v, speaking: e.seq }));
    case "done": return on(e.view, (v) => ({ ...v, state: e.state, speaking: null, sections: e.state === "interrupted" ? v.sections.filter((s) => s.state !== "loading") : v.sections }));
    case "act": return e.do === "close" ? { ...next, views: d.views.filter((v) => v.id !== e.view) } : next;
    case "suggest": return { ...next, suggest: e.items };
    case "account": return { ...next, account: e.account };
  }
}

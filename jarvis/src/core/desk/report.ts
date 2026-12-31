// A presentation as a file that opens anywhere: the same figures, with where each came from and when.
import { aboutLearners } from "./access";
import type { Body, View } from "./types";
const e = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }), when = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const table = (head: string[], rows: unknown[][]) => `<table><thead><tr>${head.map((h) => `<th>${e(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${e(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const MARK = { good: "Fine", warn: "Look at this", bad: "Problem", unknown: "" };
const KIND = { checked: "Checked", reading: "Interpretation", conflict: "Sources disagree", gap: "Not known" };
function body(b: Body): string {
  switch (b.k) {
    case "stats": return table(["Figure", "Value", "Detail"], b.items.map((i) => [i.label, i.value, i.detail])); case "columns": return table(["Day", b.unit], b.points.map((p) => [day(p.x), p.v]));
    case "lines": return b.series.map((s) => `<h3>${e(s.name)}</h3>${table([b.x === "date" ? "When" : "Day", b.unit], s.points.map((p) => [b.x === "date" ? when(p.x) : p.x, p.v]))}`).join("");
    case "bars": return table(["", b.unit], b.items.map((i) => [i.label, i.v])); case "status": return table(["Item", "Now", "", "Detail"], b.rows.map((r) => [r.label, r.value, MARK[r.state], [r.detail, r.at ? when(r.at) : ""].filter(Boolean).join(", ")]));
    case "table": return table(["", ...b.cols], b.rows.map((r) => [r.label, ...r.cells.map((c) => c.text)])); case "events": return table(["When", "What", "Result"], b.items.map((i) => [when(i.at), i.title, MARK[i.state]]));
    case "graph": return table(["Part", "What was found", "Found in"], b.nodes.slice(1).map((n) => [n.label, n.detail, n.from])); case "note": return `<p>${e(b.text)}</p>`;
    case "evidence": return table(["Finding", "Kind", "Confidence", "Why", "Sources"], b.items.map((i) => [i.claim, KIND[i.kind], i.sure, i.why, i.basis.join("; ")]));
    case "portfolio": return table(["Company", "Now", "", "Detail"], [b.parent, ...b.items].map((i) => [i.name, i.value, MARK[i.state], i.detail]));
  }
}
export const fileName = (v: View) => `JARVIS ${v.title.replace(/[^\w -]+/g, "").slice(0, 60).trim()} ${new Date(v.at).toISOString().slice(0, 16).replace("T", " ").replace(":", "")}.html`;
export function report(v: View): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(v.title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:820px;margin:32px auto;padding:0 18px;color:#17212b}h2{margin:34px 0 4px}table{border-collapse:collapse;width:100%;margin:10px 0}th,td{text-align:left;padding:6px 10px 6px 0;border-bottom:1px solid #d7dee4;vertical-align:top}small{color:#52626f}</style><h1>${e(v.title)}</h1><p><small>Made by JARVIS on ${e(when(v.at))}</small></p>${v.sections.filter((s) => s.section).map((s) => { const x = s.section!; if (aboutLearners(x, v.ask.businesses)) return `<h2>${e(x.title)}</h2><p>Figures about learners are not written to files. They can be seen in JARVIS after signing in.</p>`; return `<h2>${e(x.title)}</h2><p>${e(x.say)}</p>${x.bodies.map(body).join("")}<p><small>${x.sources.map((q) => `${e(q.name)}: ${q.state === "unavailable" ? "not available" : `${q.state}, read ${e(q.at ? when(q.at) : "")}`}${q.note ? `. ${e(q.note)}` : ""}`).join("<br>")}</small></p>`; }).join("")}</html>`;
}

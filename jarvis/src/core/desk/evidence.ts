// Research, from the sources JARVIS can really read: each finding with its source and how directly it is known, then where two sources don't fit together, then what JARVIS makes of it.
// The three are kept apart on purpose. A finding is somebody's measurement. The last part is a conclusion, and it says so.
import { business } from "./businesses";
import { ago, count } from "./build";
import type { Facts } from "./facts";
import { why } from "./net";
import type { Orion } from "./orion";
import type { Mark, Row, Section, Source } from "./types";

type Got<T> = { v: T; source: Source; no: "" } | { v: null; source: null; no: string };
const get = async <T>(p: Promise<{ value: T; source: Source }>): Promise<Got<T>> => { try { const r = await p; return { v: r.value, source: r.source, no: "" }; } catch (e) { return { v: null, source: null, no: why(e) }; } };
export type Finding = { claim: string; state: Mark; source: Source; how: string };
export type Clash = { business: string; text: string; why: string };
/** How directly something is known. It follows from who measured it and when, never from a feeling. */
const sure = (s: Source, own: boolean) => s.state === "cached" ? "Less sure: read earlier, may have changed" : s.state === "historical" ? "From the record: true when it was written down" : own ? "Measured by this device just now" : "Reported by the service itself";

export async function collect(c: string, f: Facts, o: Orion, now: () => number, quick = false): Promise<{ found: Finding[]; clash: Clash[]; missing: string[] }> {
  const b = business(c), [site, dep, act, bu, db, health] = await Promise.all([get(f.site(c, quick ? 1 : 5)), get(f.deploy(c)), get(f.activity(c, 30)), get(f.builds(c)), get(f.database(c)), get(o.health(c, 7))]), found: Finding[] = [], clash: Clash[] = [], missing: string[] = [];
  const up = site.v && (site.v.status === null || site.v.status < 500), put = (g: Got<unknown>, what: string, claim: () => [string, Mark], own = false) => { if (!g.source) { missing.push(`${what}: ${g.no}`); return; } const [t, state] = claim(); found.push({ claim: t, state, source: g.source, how: sure(g.source, own) }); };
  if (b.site) put(site, "Website", () => [up ? `The website answers in ${site.v!.median} ms` : `The website answers with error ${site.v!.status}`, up ? "good" : "bad"], true);
  put(dep, "Publishing", () => [dep.v!.ok === null ? "A new version is being published" : `The last publish ${dep.v!.ok ? "worked" : "failed"}, ${ago(dep.v!.at, now())}`, dep.v!.ok === null ? "warn" : dep.v!.ok ? "good" : "bad"]);
  const failing = bu.v?.latest.filter((r) => r.ok === false) ?? []; put(bu, "Automated checks", () => [failing.length ? `${count(failing.length, "automated check")} failing: ${failing.slice(0, 3).map((r) => r.name).join(", ")}` : bu.v!.latest.length ? `All ${bu.v!.latest.length} automated checks passed on their last run` : "There are no automated checks", failing.length ? "bad" : bu.v!.latest.length ? "good" : "unknown"]);
  put(act, "Code", () => [`${count(act.v!.total, "change")} to the code in 30 days${act.v!.latest[0] ? `, the newest ${ago(act.v!.latest[0].at, now())}` : ""}`, "unknown"]);
  if (b.db) put(db, "Database", () => { const ok = db.v!.status === null || db.v!.status < 500; return [ok ? `The database answers in ${db.v!.ms} ms` : `The database answers with error ${db.v!.status}`, ok ? "good" : "bad"]; }, true);
  const last = health.v?.[0]; if (last) put(health, "Orion's health checks", () => [`Orion's own check found it ${last.outcome === "up" ? "up" : last.outcome}, ${ago(Date.parse(last.checked_at), now())}`, last.outcome === "up" ? "good" : "bad"]); else missing.push(`Orion's health checks: ${health.no || "none recorded in the last 7 days"}`);

  const say = (text: string, w: string) => clash.push({ business: c, text, why: w });
  if (up && dep.v?.ok === false) say("The website answers, but its last publish failed.", "Visitors most likely still see the version before it.");
  if (dep.v?.ok && failing.length) say("The last publish worked, but automated checks are failing.", "A fault the checks found may be live.");
  if (dep.v?.ok && act.v?.latest[0] && act.v.latest[0].at - dep.v.at > 3_600_000) say("The newest code change is later than the last publish.", "That change may not be live yet, or it doesn't touch the site.");
  if (last && up !== null && site.v && (last.outcome === "up") !== !!up) say(`This device finds the website ${up ? "answering" : "not answering"}, and Orion's last check found the opposite.`, `Orion's check is from ${ago(Date.parse(last.checked_at), now())}, so the newer answer counts.`);
  if (up && db.v && db.v.status !== null && db.v.status >= 500) say("The website answers, but its database doesn't.", "Pages may open while anything that needs data fails.");
  return { found, clash, missing };
}
export async function evidence(bs: string[], f: Facts, o: Orion, now: () => number): Promise<Partial<Section> & Pick<Section, "bodies" | "sources" | "say">> {
  const all = await Promise.all(bs.map(async (c) => ({ c, ...(await collect(c, f, o, now, bs.length > 3)) }))), many = bs.length > 1, who = (c: string, t: string) => (many ? `${business(c).name}: ${t[0].toLowerCase()}${t.slice(1)}` : t);
  const rows: Row[] = many && bs.length > 3 ? all.map((a): Row => { const bad = a.found.filter((x) => x.state === "bad"); return { label: business(a.c).name, business: a.c, more: "research", state: !a.found.length ? "unknown" : bad.length ? "bad" : a.clash.length ? "warn" : "good", value: `${count(a.found.length, "finding")}${a.missing.length ? `, ${a.missing.length} missing` : ""}`, detail: (bad.length ? bad : a.found).slice(0, 2).map((x) => x.claim).join(". ") || a.missing[0] }; }) : all.flatMap((a) => a.found.map((x): Row => ({ label: who(a.c, x.claim), value: x.source.name, state: x.state, detail: x.how, ...(x.source.at ? { at: x.source.at } : {}) })));
  const clash = all.flatMap((a) => a.clash), missing = all.flatMap((a) => a.missing.map((m) => who(a.c, m))), n = all.reduce((k, a) => k + a.found.length, 0), bad = all.flatMap((a) => a.found.filter((x) => x.state === "bad").map((x) => who(a.c, x.claim)));
  if (!n) return { bodies: [{ k: "note", text: `No source answered. ${missing.slice(0, 4).join(". ")}.` }], sources: [{ name: "No source", at: null, state: "unavailable" }], say: "None of my sources answered, so I have no evidence to show." };
  const view = clash.length ? clash.slice(0, 4).map((x) => who(x.business, x.why)).join(" ") : bad.length ? "The sources agree with each other. What needs work is in the findings marked as a problem." : "The sources I could read agree with each other, and none reports a fault.", seen = new Map<string, Source>(); for (const a of all) for (const x of a.found) { const k = x.source.name; if (!seen.has(k) || (x.source.at ?? 0) < (seen.get(k)!.at ?? 0)) seen.set(k, x.source); }
  return { bodies: [{ k: "status", rows }, { k: "note", title: "Where sources don't fit together", text: clash.length ? clash.map((x) => who(x.business, x.text)).join(" ") : "Nowhere that I can find." }, { k: "note", title: "What I make of it", tone: "view", text: view }, ...(missing.length ? [{ k: "note" as const, title: "What I couldn't read", text: `${missing.slice(0, 8).join(". ")}${missing.length > 8 ? `, and ${missing.length - 8} more` : ""}.` }] : [])], sources: [...seen.values()],
    say: `I have ${count(n, "finding")} from ${count(seen.size, "source")}. ${clash.length ? `${clash.length === 1 ? "One thing doesn't" : `${clash.length} things don't`} fit together: ${who(clash[0].business, clash[0].text)} ${clash[0].why}` : "They agree with each other."}${missing.length ? ` ${count(missing.length, "thing")} I couldn't read.` : ""}`,
    explain: "Each line is one finding, with who reported it and how directly it is known. Below it is where two sources don't fit together, which is worked out with fixed rules, not guessed. The part called what I make of it is my conclusion from those rules. Nothing here comes from the open internet, because JARVIS has no search service connected." };
}

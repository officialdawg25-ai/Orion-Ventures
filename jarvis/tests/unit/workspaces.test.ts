// The five workspaces, what counts as evidence, who may be given what, and the pieces that keep the interface honest about what is going on.
import { describe, expect, it } from "vitest";
import { Budget } from "../../src/core/budget";
import { withheld, openRule } from "../../src/core/desk/access";
import { ALL } from "../../src/core/desk/businesses";
import { Facts } from "../../src/core/desk/facts";
import { fetchNet, Reader } from "../../src/core/desk/net";
import { Orion } from "../../src/core/desk/orion";
import { Presenter } from "../../src/core/desk/presenter";
import { report } from "../../src/core/desk/report";
import { Talk } from "../../src/core/desk/talk";
import { deskTools } from "../../src/core/desk/tools";
import { applyDesk, emptyDesk, MODES, type Desk, type Finding, type Section, type View } from "../../src/core/desk/types";
import { emptyContext, understand } from "../../src/core/desk/understand";
import { place, reading, watched, type Reading } from "../../src/core/desk/watch";
import { grid, hits, inside, settle } from "../../src/core/layout";
import { begin, onDesk, onExecution, onReading, settle as finishPlain, finish } from "../../src/core/trace";
import { world, worldFetch, type World } from "../fixtures/world";

function rig(o: Partial<World> = {}) {
  const w = world(o), seen: Reading[] = []; let disk = "", vault: string | null = null, p: Presenter, desk: Desk = emptyDesk();
  const reader = new Reader(watched(fetchNet({ fetch: worldFetch(w) }), (r) => seen.push(r)), { load: () => disk || null, save: (s) => { disk = s; } }, () => w.at()), orion = new Orion(reader, { load: () => vault, save: (v) => { vault = v; } }, (a) => p?.setAccount(a), () => w.at());
  const talk = new Talk({ say: (_t, id) => { setTimeout(() => talk.ended(id), 1); }, hush: () => {} });
  p = new Presenter({ cx: { f: new Facts(reader, () => w.at()), o: orion, now: () => w.at() }, reader, emit: (e) => { desk = applyDesk(desk, e); }, speak: (t) => talk.say(t), hush: () => talk.hush(), open: async () => {}, brief: () => false, quiet: () => false, onActive: () => {} });
  const ask = async (t: string) => { const c = p.understand(t); expect(c, t).not.toBeNull(); await p.handle(c!, t); return p.view!; };
  return { w, p, orion, seen, ask, signIn: () => orion.signIn("founder@example.com", "right-password") };
}
const evidence = (v: View) => v.sections.flatMap((s) => s.section?.bodies.flatMap((b) => (b.k === "evidence" ? b.items : [])) ?? []) as Finding[];
const text = (v: View) => JSON.stringify(v.sections.map((s) => s.section));

describe("places, by voice", () => {
  it.each<[string, object]>([
    ["Open engineering workspace.", { t: "workspace", ask: { mode: "engineering", businesses: ALL } }], ["open the financial workspace for VYBE", { t: "workspace", ask: { mode: "financial", businesses: ["vybe"] } }],
    ["Show all businesses.", { t: "show", ask: { businesses: ALL, topic: "overview" } }], ["Investigate VYBE performance.", { t: "show", ask: { businesses: ["vybe"], topic: "performance" } }], ["Compare infrastructure costs.", { ask: { businesses: ALL, topic: "costs" } }],
    ["Review recent deployments.", { ask: { businesses: ALL, topic: "deployment" } }], ["Show outstanding operational issues.", { ask: { businesses: ALL, topic: "operations" } }], ["show memory", { ask: { topic: "memory" } }],
  ])("%s", (t, want) => { expect(understand(t, emptyContext(), false)).toMatchObject(want); });
  it.each(["open my calendar app", "search the web for research on tea", "clear memory", "research the best phones", "how much memory is free"])("leaves “%s” alone", (t) => { expect(understand(t, emptyContext(), false)).toBeNull(); });
});

describe("workspaces", () => {
  it("each has its own parts, and none is a copy of another", async () => {
    const r = rig(); await r.signIn(); const sets: string[] = []; for (const m of MODES) { const v = await r.ask(`open the ${m} workspace`); expect(v.ask.mode).toBe(m); expect(v.state).toBe("complete"); expect(v.sections.length).toBeGreaterThan(1); for (const s of v.sections) expect(s.state, `${m}: ${s.title}: ${s.error}`).toBe("ready"); sets.push(v.sections.map((s) => s.title).join()); }
    expect(new Set(sets).size).toBe(5);
  });
  it("money is marked as actual, and no forecast is invented", async () => { const r = rig(); await r.signIn(); const v = await r.ask("open the financial workspace"); expect(text(v)).toMatch(/No forecast is connected/); expect(text(v)).toMatch(/18,?250/); });
  it("without a sign-in, private parts ask for one and show nothing", async () => { const r = rig(), v = await r.ask("open the communication workspace"); expect(text(v)).toMatch(/"signIn":true/); expect(text(v)).not.toMatch(/partner@/); });
  it("shows Orion's memory and mail as they are", async () => { const r = rig(); await r.signIn(); expect(text(await r.ask("show memory"))).toMatch(/Every app keeps its own database/); expect(text(await r.ask("open the communication workspace"))).toMatch(/The mailbox refused it/); });
  it("only ever reads", async () => { const r = rig(); await r.signIn(); for (const m of MODES) await r.ask(`open the ${m} workspace`); expect(r.w.asked.filter((x) => !/^GET /.test(x) && !/\/auth\/v1\/token/.test(x) && !/^HEAD /.test(x))).toEqual([]); });
});

describe("evidence", () => {
  it("keeps what was checked apart from what is concluded", async () => { const r = rig(); await r.signIn(); const e = evidence(await r.ask("show the evidence for vybe")); expect(e.some((x) => x.kind === "checked" && x.sure === "high")).toBe(true); for (const x of e) { if (x.kind === "reading") expect(x.sure).not.toBe("high"); if (x.kind !== "gap") expect(x.basis.length).toBeGreaterThan(0); if (x.kind === "gap") expect(x.sure).toBe("none"); } expect(e.find((x) => /failing/.test(x.claim))).toBeTruthy(); });
  it("says so when two sources disagree", async () => { const r = rig(); await r.signIn(); r.w.down.add("vybe.officialdawg25.workers.dev"); const v = await r.ask("show the evidence for vybe"), c = evidence(v).filter((x) => x.kind === "conflict"); expect(c.map((x) => x.claim).join()).toMatch(/monitor says it is up/); expect(c.every((x) => x.basis.length >= 1)).toBe(true); });
  it("invents nothing when nothing answers", async () => { const r = rig(); r.w.down.add("*"); const v = await r.ask("show the evidence for vybe"), e = evidence(v); expect(e.filter((x) => x.kind !== "gap")).toEqual([]); });
});

describe("who may be given what", () => {
  const s = (topic: Section["topic"], privateFigures = true) => ({ topic, privateFigures }) as Section, all = openRule();
  it("never gives an AI model figures about learners", () => { expect(withheld(s("users"), ["learnora"], all)).toMatch(/learners/); expect(withheld(s("overview"), ALL, all)).toMatch(/learners/); expect(withheld(s("users"), ["vybe"], all)).toBeNull(); expect(withheld(s("finance"), ["learnora"], all)).toBeNull(); });
  it("keeps group records back when a company is off limits", () => { expect(withheld(s("memory"), ALL, all)).toBeNull(); expect(withheld(s("memory"), ["vybe"], { companies: ["vybe"], figures: true })).toMatch(/every company/); expect(withheld(s("finance"), ["vybe"], { companies: ["vybe"], figures: false })).toMatch(/doesn't share/); });
  it("refuses the AI a company that is off, before anything is read", async () => { const r = rig(), t = deskTools(() => r.p, undefined, () => ({ companies: ["vybe"], figures: true })).find((x) => x.name === "desk.present")!; const n = r.w.asked.length, a = await t.run({ businesses: ["learnora"], topic: "overview" } as never); expect(a.ok).toBe(false); expect(a.say).toMatch(/isn't allowed to read about Learnora/); expect(r.w.asked.length).toBe(n); });
  it("leaves learner figures out of a saved report", async () => { const r = rig(); await r.ask("show learnora"); const v = structuredClone(r.p.view!); v.sections[0].section = { ...v.sections[0].section!, privateFigures: true, topic: "users", bodies: [{ k: "stats", items: [{ label: "Pupils", value: "731" }] }] }; expect(report(v)).not.toMatch(/731/); });
});

describe("the AI budget", () => {
  it("stops at the day's limit, starts again tomorrow, and survives a restart", () => { let disk: string | null = null, now = Date.parse("2026-12-31T10:00:00"); const kept = { load: () => disk, save: (x: string) => { disk = x; } }, b = new Budget(kept, () => 100, () => now); b.check(); b.add({ input_tokens: 60, output_tokens: 20, cache_read_input_tokens: 30 }); expect(b.spent).toBe(110); expect(() => b.check()).toThrow(/today's limit/); expect(() => new Budget(kept, () => 100, () => now).check()).toThrow(); now += 86_400_000; expect(() => b.check()).not.toThrow(); expect(b.spent).toBe(0); });
  it("holds back a runaway", () => { const b = new Budget({ load: () => "nonsense", save: () => { throw new Error("full"); } }, () => 0, () => 1); for (let i = 0; i < 20; i++) b.check(); expect(() => b.check()).toThrow(/in a minute/); b.add(undefined); });
});

describe("requests, as they happen", () => {
  it("names the service without giving away the address", async () => {
    expect(place("https://api.github.com/repos/officialdawg25-ai/Vybe/commits")).toEqual({ to: "github", what: "VYBE" }); expect(place("https://blbtppjqbpcuoivvqqhe.supabase.co/rest/v1/core_alerts?x=secret")).toEqual({ to: "orion", what: "Records" }); expect(place("https://ukgtcungmisthtmknxni.supabase.co/auth/v1/health")).toEqual({ to: "databases", what: "VYBE" });
    const r = rig(); await r.ask("show vybe"); const open = r.seen.filter((x) => x.state === "open").map((x) => x.id), end = r.seen.filter((x) => x.state !== "open").map((x) => x.id); expect(open.length).toBeGreaterThan(3); expect(end.sort()).toEqual(open.sort());
  });
  it("tells an answer that arrives from one that doesn't, once", () => { const l: Reading[] = [], r = reading("model", "m", (x) => l.push(x)); r.first(); r.end("ok"); r.end("failed"); expect(l.map((x) => x.state)).toEqual(["open", "ok"]); expect(l[1].first).toBeGreaterThanOrEqual(0); });
});

describe("the activity trace", () => {
  const rd = (id: number, state: Reading["state"]): Reading => ({ id, to: "github", what: "", state, at: 1, ms: 5 });
  it("counts only answers to this request", () => { let t = begin("x", 0); t = onReading(t, rd(9, "ok")); expect(t.steps).toHaveLength(1); t = onReading(t, rd(1, "open")); t = onReading(t, rd(2, "open")); t = onReading(t, rd(1, "ok")); expect(t.steps[1]).toMatchObject({ state: "now", detail: "1 of 2 requests" }); t = onReading(t, rd(2, "denied")); expect(t.steps[1].state).toBe("partial"); });
  it("never says completed for a part that got nothing", () => {
    const sec = (state: string, src: string) => ({ seq: 1, id: "a", title: "A", topic: "overview", state, section: { sources: [{ name: "s", at: 1, state: src }] } }), v = (...s: object[]) => ({ id: "v", ask: { businesses: ["vybe"], topic: "overview", days: 30 }, title: "V", sections: s, state: "complete", speaking: null, at: 0 }) as unknown as View;
    const run = (x: View) => onDesk(onDesk(begin("x", 0), { n: 1, t: "view", view: x }, [x], 1), { n: 2, t: "done", view: "v", state: "complete" } as never, [x], 2).end!.word;
    expect(run(v(sec("ready", "live")))).toBe("Completed"); expect(run(v(sec("ready", "live"), sec("ready", "unavailable")))).toBe("Partially completed"); expect(run(v(sec("ready", "unavailable")))).toBe("Failed");
  });
  it("an action is done only when it was checked", () => { const e = (status: string) => ({ id: "1", title: "Do it", status, readOnly: false }) as never; expect(finishPlain(onExecution(begin("x", 0), e("unverified"), 1), 2).end!.word).toBe("Partially completed"); expect(finishPlain(onExecution(begin("x", 0), e("succeeded"), 1), 2).end!.word).toBe("Completed"); expect(finishPlain(onExecution(begin("x", 0), e("denied"), 1), 2).end!.word).toBe("Failed"); expect(finishPlain(begin("x", 0), 2).end!.word).toBe("Answered"); expect(finish(finish(begin("x", 0), "Stopped", "", 1), "Completed", "", 2).end!.word).toBe("Stopped"); });
});

describe("where windows may lie", () => {
  const area = { x: 100, y: 60, w: 1000, h: 700 };
  it("moves a window beside another instead of over it", () => { const other = { x: 100, y: 60, w: 400, h: 400 }, b = settle({ x: 300, y: 100, w: 400, h: 300 }, [other], area); expect(hits(b, other)).toBe(false); expect(inside(b, area)).toEqual(b); });
  it("stays inside when there is no room beside", () => { const b = settle({ x: -500, y: 9000, w: 5000, h: 300 }, [{ x: 100, y: 60, w: 1000, h: 700 }], area); expect(b).toEqual({ x: 100, y: 460, w: 1000, h: 300 }); });
  it("shares the stage without overlap", () => { for (const n of [1, 2, 3, 4, 5]) { const g = grid(n, area); expect(g).toHaveLength(n); for (const a of g) { expect(inside(a, area)).toEqual(a); for (const b of g) if (a !== b) expect(hits(a, b)).toBe(false); } } });
});

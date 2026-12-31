import { beforeEach, describe, expect, it } from "vitest";
import { ALL, BUSINESSES, HOSTS } from "../../src/core/desk/businesses";
import { Facts } from "../../src/core/desk/facts";
import { allowed, fetchNet, Reader } from "../../src/core/desk/net";
import { Orion } from "../../src/core/desk/orion";
import { Presenter } from "../../src/core/desk/presenter";
import { report } from "../../src/core/desk/report";
import { sentences, Talk, withoutEcho } from "../../src/core/desk/talk";
import { applyDesk, emptyDesk, type Desk, type DeskEvent } from "../../src/core/desk/types";
import { emptyContext, follow, understand } from "../../src/core/desk/understand";
import { NOW, world, worldFetch, type World } from "../fixtures/world";
import { readFileSync } from "node:fs";

function rig(o: Partial<World> = {}, opt: { brief?: boolean; quiet?: boolean; auto?: boolean } = {}) {
  const w = world(o); let disk = "", vault: string | null = null; const events: DeskEvent[] = [], said: string[] = [];
  const reader = new Reader(fetchNet({ fetch: worldFetch(w) }), { load: () => disk || null, save: (s) => { disk = s; } }, () => w.at());
  let p: Presenter; const orion = new Orion(reader, { load: () => vault, save: (v) => { vault = v; } }, (a) => p?.setAccount(a), () => w.at());
  const talk = new Talk({ say: (t, id) => { said.push(t); if (opt.auto !== false) setTimeout(() => talk.ended(id), 1); }, hush: () => {} });
  let desk: Desk = emptyDesk(); p = new Presenter({ cx: { f: new Facts(reader, () => w.at()), o: orion, now: () => w.at() }, reader, emit: (e) => { events.push(e); desk = applyDesk(desk, e); }, speak: (t) => talk.say(t), hush: () => talk.hush(), open: async () => {}, brief: () => !!opt.brief, quiet: () => !!opt.quiet, onActive: () => {} });
  const ask = async (t: string) => { const c = p.understand(t); expect(c, t).not.toBeNull(); await p.handle(c!, t); return p.view!; };
  return { w, p, orion, reader, talk, events, said, ask, disk: () => disk, vault: () => vault, get desk() { return desk; } };
}
const section = (v: { sections: { id: string; section?: any }[] }, id: string) => v.sections.find((s) => s.id === id)!.section;

describe("understanding what to show", () => {
  const cx = () => follow(emptyContext(), { businesses: ["vybe"], topic: "overview", days: 30 }, "show vybe"), two = () => follow(cx(), { businesses: ["vybe", "learnora"], topic: "infrastructure", days: 30, compare: true }, "compare");
  it.each<[string, string[], string]>([
    ["Show VYBE.", ["vybe"], "overview"], ["show me the vibe", ["vybe"], "overview"], ["Jarvis, how is VYBE doing?", ["vybe"], "overview"], ["show me how vybe is performing", ["vybe"], "overview"], ["Show me VYBE's performance", ["vybe"], "performance"], ["investigate the vybe database", ["vybe"], "database"], ["show learn aura", ["learnora"], "overview"], ["what about noctra hours", ["noctra"], "overview"],
    ["Compare VYBE and Learnora", ["vybe", "learnora"], "overview"], ["Show all Orion businesses", ALL, "overview"], ["show all my companies", ALL, "overview"], ["Show AI agents", ALL, "agents"], ["explain the architecture of vybe", ["vybe"], "architecture"], ["show me the latest deployment for cozy wash", ["cozywash"], "deployment"], ["show the revenue for vybe", ["vybe"], "finance"], ["how many users does learnora have", ["learnora"], "users"], ["dawg clothing", ["dawg"], "overview"], ["show ocean breeze errors", ["ocean_breeze"], "errors"],
  ])("%s", (t, b, topic) => { expect(understand(t, emptyContext(), false)).toMatchObject({ t: "show", ask: { businesses: b, topic } }); });
  it.each([["open whatsapp"], ["show me my system performance"], ["what time is it"], ["turn up the volume"], ["open the noctra website"], ["show files"], ["play some vibes music"], ["show the clock"], ["how is my phone"], ["what's the weather"], ["go back"], ["expand that"], ["show my activity"]])("leaves “%s” to the rest of JARVIS", (t) => { expect(understand(t, emptyContext(), false)).toBeNull(); });
  it("carries the conversation on", () => {
    expect(understand("Now show Learnora.", cx(), true)).toMatchObject({ t: "show", ask: { businesses: ["learnora"], topic: "overview" } });
    expect(understand("Compare their infrastructure.", follow(cx(), { businesses: ["learnora"], topic: "overview", days: 30 }, ""), true)).toMatchObject({ ask: { businesses: ["vybe", "learnora"], topic: "infrastructure", compare: true } });
    expect(understand("What about Learnora?", cx(), true)).toMatchObject({ ask: { businesses: ["vybe", "learnora"], topic: "overview" } });
    expect(understand("Expand the database section.", cx(), true)).toEqual({ t: "act", do: "expand", topic: "database" });
    expect(understand("Explain the errors.", cx(), true)).toEqual({ t: "explain", topic: "errors" }); expect(understand("Explain the difference.", two(), true)).toEqual({ t: "explain", difference: true });
    expect(understand("Return to the original overview.", cx(), true)).toEqual({ t: "back" }); expect(understand("Which one has better infrastructure performance?", two(), true)).toMatchObject({ t: "which", worst: false });
    expect(understand("Show me the infrastructure expenditure", cx(), true)).toMatchObject({ ask: { businesses: ["vybe"], topic: "costs" } }); expect(understand("Show the last 7 days.", cx(), true)).toMatchObject({ ask: { businesses: ["vybe"], days: 7, topic: "overview" } });
    expect(understand("Compare this with last month.", cx(), true)).toMatchObject({ ask: { versus: true, businesses: ["vybe"] } }); expect(understand("Hide that panel.", cx(), true)).toEqual({ t: "act", do: "close" }); expect(understand("Expand this chart", cx(), true)).toEqual({ t: "act", do: "full" }); expect(understand("Open the detailed view.", cx(), true)).toMatchObject({ t: "act" });
    expect(understand("Explain this section.", cx(), true)).toEqual({ t: "explain" }); expect(understand("Export this report.", cx(), true)).toEqual({ t: "export" }); expect(understand("continue", cx(), true)).toEqual({ t: "continue" }); expect(understand("refresh", cx(), true)).toEqual({ t: "refresh" }); expect(understand("show me the errors", cx(), true)).toMatchObject({ ask: { topic: "errors", businesses: ["vybe"] } });
  });
  it.each([["close chrome"], ["open youtube"], ["open settings"], ["turn on the flashlight"], ["set a timer for five minutes"], ["mute the sound"], ["next song"], ["show the clock"], ["stop"], ["take a screenshot"], ["clear"], ["close the holo desk"]])("still leaves “%s” alone while something is on the desk", (t) => { expect(understand(t, cx(), true)).toBeNull(); });
});

describe("a presentation", () => {
  it("shows real readings piece by piece, in step with speech, and says where they came from", async () => {
    const r = rig(), v = await r.ask("Show VYBE");
    expect(v.state).toBe("complete"); expect(v.sections.map((s) => s.id)).toEqual(["speed", "infrastructure", "activity", "figures", "next"]); expect(r.said[0]).toBe("Here's VYBE.");
    const seq = r.events.map((e) => (e.t === "section" ? `ready ${e.shown.seq}` : e.t === "speak" ? `say ${e.seq}` : e.t)); for (let i = 0; i < 5; i++) expect(seq.indexOf(`ready ${i}`)).toBeLessThan(seq.indexOf(`say ${i}`)); expect(seq.indexOf("view")).toBe(0);
    for (const s of v.sections) for (const q of s.section!.sources) if (q.state !== "unavailable") { expect(q.at).toBe(NOW); expect(q.name.length).toBeGreaterThan(5); }
    expect(section(v, "activity").bodies[0].points.reduce((a: number, p: { v: number }) => a + p.v, 0)).toBe(Number(section(v, "activity").bodies[1].items[0].value)); expect(section(v, "infrastructure").say).toMatch(/Automated checks need attention: 1 of 2 failing/); expect(r.said.at(-1)).toMatch(/repair “Booking deadlines”.*Run the sweep/);
  });
  it("never makes up company figures: without a sign-in it says so", async () => {
    const r = rig(), v = await r.ask("show the revenue for vybe"), s = section(v, "revenue"); expect(s.bodies).toEqual([{ k: "note", text: "You're not signed in to Orion.", signIn: true }]); expect(s.sources[0].state).toBe("unavailable"); expect(r.said.join(" ")).toMatch(/not signed in/); expect(JSON.stringify(v)).not.toMatch(/ZAR|R\s?\d/);
  });
  it("says a private repository and an unreachable site are exactly that", async () => {
    const r = rig({ down: new Set(["cozywash.officialdawg25.workers.dev"]) }), v = await r.ask("show cozy wash"); expect(section(v, "activity").bodies[0].text).toMatch(/private/); expect(section(v, "infrastructure").bodies[0].rows[0]).toMatchObject({ value: "Didn't answer", state: "bad" }); expect(section(v, "speed").bodies[0].k).toBe("note");
  });
  it("stops at once when interrupted, and late results change nothing", async () => {
    const r = rig({ delay: 30 }, { auto: false }), run = r.p.handle(r.p.understand("show vybe")!, "show vybe"); await new Promise((q) => setTimeout(q, 5)); expect(r.talk.speaking).toBe(true); const before = r.events.length;
    expect(r.p.interrupt()).toBe(true); expect(r.talk.speaking).toBe(false); await run; const after = r.events.length; await new Promise((q) => setTimeout(q, 400)); expect(r.events.length).toBe(after); expect(after - before).toBeLessThanOrEqual(2); expect(r.desk.views[0].state).toBe("interrupted"); expect(r.desk.views[0].sections.some((s) => s.state === "loading")).toBe(false); expect(r.said).toHaveLength(1);
  });
  it("goes on where it was stopped", async () => {
    const r = rig({}, { auto: false }), run = r.p.handle(r.p.understand("show vybe")!, "show vybe"), tick = () => new Promise((q) => setTimeout(q, 15)); await tick(); r.talk.ended(1); await tick(); r.talk.ended(2); await tick(); expect(r.p.view!.speaking).toBe(1); r.p.interrupt(); await run; const n = r.said.length;
    void r.p.handle({ t: "continue" }, "continue"); await tick(); expect(r.said[n]).toBe(r.said[n - 1]); expect(r.p.view!.speaking).toBe(1); r.p.interrupt();
  });
  it("a new question replaces the old one while it is still talking", async () => {
    const r = rig({}, { auto: false }); void r.p.handle(r.p.understand("show vybe")!, "show vybe"); await new Promise((q) => setTimeout(q, 5)); void r.p.handle(r.p.understand("now show learnora")!, ""); await new Promise((q) => setTimeout(q, 30)); expect(r.desk.views.map((v) => [v.title, v.state])).toEqual([["VYBE", "interrupted"], ["Learnora", "presenting"]]); expect(r.said).toEqual(["Here's VYBE.", "Here's Learnora."]); r.p.interrupt();
  });
  it("keeps the thread: compare, expand, explain, which is better, back", async () => {
    const r = rig(); await r.ask("show vybe"); const first = r.p.view!.id; await r.ask("what about learnora"); expect(r.p.view).toMatchObject({ id: first, title: "VYBE and Learnora compared" }); // the same window changes, it doesn't start again
    await r.ask("compare their infrastructure"); expect(r.p.view!.sections[0].section!.bodies[0]).toMatchObject({ k: "table", cols: ["VYBE", "Learnora"] }); await r.ask("which one has better infrastructure performance"); expect(r.said.at(-1)).toMatch(/Learnora has the higher share of recent checks passed: 100 percent, against 50/);
    await r.ask("explain the difference"); expect(r.said.at(-1)).toMatch(/Share of recent checks passed: Learnora 100 percent, VYBE 50 percent/); await r.ask("return to the original overview"); expect(r.p.view!.ask).toMatchObject({ topic: "overview" });
    await r.ask("show vybe"); await r.ask("expand the database section"); expect(r.p.view!.ask).toMatchObject({ businesses: ["vybe"], topic: "database" }); await r.ask("explain the errors"); expect(r.said.at(-1)).toMatch(/Booking deadlines: failed 2 times in a row\. Stopped at “Run the sweep”/);
    await r.ask("show the last 7 days"); expect(r.p.view!.ask).toMatchObject({ days: 7, topic: "errors" });
  });
  it("compares a period with the one before", async () => { const r = rig(); await r.ask("show vybe"); const v = await r.ask("compare this with last month"), s = section(v, "versus"); expect(s.bodies[0].series).toHaveLength(2); expect(s.bodies[0].series.map((x: any) => x.points.length)).toEqual([30, 30]); expect(s.sources[1].state).toBe("historical"); });
  it("says everything it can about the group", async () => { const r = rig(), v = await r.ask("show all my companies"); expect(v.sections[0].section!.bodies[0]).toMatchObject({ k: "portfolio", parent: { code: "orion" } }); expect((v.sections[0].section!.bodies[0] as any).items.map((x: any) => x.code)).toEqual(ALL.filter((c) => c !== "orion")); expect(v.sections[1].section!.bodies[0].k).toBe("bars"); });
  it("draws the architecture only from files that exist", async () => { const r = rig(), a = section(await r.ask("explain the architecture of vybe"), "architecture").bodies[0]; expect(a.nodes.map((n: any) => n.id)).toEqual(["people", "web", "android", "functions", "db", "checks"]); expect(a.nodes.find((n: any) => n.id === "functions").detail).toMatch(/2 functions: checkout, orion-status/); const b = section(await r.ask("explain the architecture of learnora"), "architecture").bodies[0]; expect(b.nodes.map((n: any) => n.id)).toEqual(["people", "web", "db"]); for (const [x, y] of a.edges) expect([x, y].every((q) => a.nodes.some((n: any) => n.id === q))).toBe(true); });
  it("keeps company figures quiet when asked, and short when asked", async () => {
    const r = rig({}, { quiet: true }); await r.orion.signIn("founder@example.com", "right-password"); await r.ask("show the revenue for vybe"); expect(r.said.join(" ")).not.toMatch(/18/); expect(JSON.stringify(r.p.view)).toMatch(/18,250/); const b = rig({}, { brief: true }); await b.ask("show vybe"); expect(b.said.length).toBeLessThanOrEqual(5);
  });
  it("an interface that reconnects gets the same picture, and repeats change nothing", async () => { const r = rig(); await r.ask("show vybe"); r.p.snapshot(); const all = r.events.at(-1)!; let d = applyDesk(emptyDesk(), all); expect(d).toEqual(r.desk); for (const e of r.events.slice(0, -1)) d = applyDesk(d, e); expect(d).toEqual(r.desk); });
});

describe("where figures come from", () => {
  beforeEach(() => {});
  it("calls an old reading cached, never live", async () => {
    let t = NOW; const r = rig({ at: () => t }), f = new Facts(r.reader, () => t); expect((await f.builds("vybe")).source.state).toBe("live"); t += 90_000; expect((await f.builds("vybe")).source.state).toBe("cached"); t += 600_000; r.w.down.add("api.github.com"); const c = await f.builds("vybe"); expect(c.source).toMatchObject({ state: "cached", at: NOW }); expect(c.source.note).toMatch(/no connection/); r.w.down.clear(); expect((await f.builds("vybe")).source).toMatchObject({ state: "live", at: t });
  });
  it("explains GitHub's limit", async () => { const r = rig({ limit: true }), v = await r.ask("show vybe errors"); expect(JSON.stringify(v)).toMatch(/hourly limit is used up/); });
  it("tells a private repository from one that can't be read right now, and spells names right", async () => {
    const v = JSON.stringify(await rig().ask("show all Orion businesses")); expect(v).toMatch(/ode is private/); expect(v).toMatch(/CozyWash, DAWG Clothing and Ocean Breeze: their code repositories are private/); expect(v).not.toMatch(/dAWG|cozyWash|vYBE/);
    const l = JSON.stringify(section((await rig({ limit: true }).ask("show all Orion businesses")) as any, "portfolio")); expect(l).toMatch(/hecks can't be read now/); expect(l).not.toMatch(/ode is private|checks passing/);
  });
  it("only ever asks the listed addresses", async () => { expect(allowed("https://evil.example/")).toBe(false); expect(allowed("http://api.github.com/")).toBe(false); expect(allowed("https://api.github.com.evil.example/")).toBe(false); expect(allowed("https://x@api.github.com/")).toBe(false); await expect(fetchNet({ fetch: worldFetch(world()) }).request("https://evil.example/")).rejects.toThrow(/not on the list/); });
  it("the web page's policy and the Android app list the same addresses", () => { const h = readFileSync("../public/_headers", "utf8").split("/jarvis/*")[1], k = readFileSync("android/app/src/main/kotlin/ventures/orion/jarvis/Reach.kt", "utf8"); const csp = [...h.match(/connect-src ([^;]+)/)![1].matchAll(/https:\/\/(\S+)/g)].map((m) => m[1]).sort(), and = [...k.matchAll(/"([\w.-]+\.(?:com|co|dev))"/g)].map((m) => m[1]).sort(); expect(csp).toEqual([...HOSTS].sort()); expect(and).toEqual([...HOSTS].sort()); });
  it("has one chart colour per company", () => { expect(new Set(BUSINESSES.map((b) => b.slot)).size).toBe(8); });
});

describe("Orion's records", () => {
  it("signs in, shows what the account may see, and forgets it on sign-out", async () => {
    const r = rig(); expect(await r.orion.signIn("founder@example.com", "wrong")).toEqual({ ok: false, message: "That email and password don't match an Orion account." }); expect(r.vault()).toBeNull(); expect(await r.orion.signIn("founder@example.com", "right-password")).toMatchObject({ ok: true }); expect(r.vault()).not.toMatch(/right-password/); expect(r.desk.account).toEqual({ state: "in", email: "founder@example.com", portfolio: "Orion portfolio", role: "owner" });
    const v = await r.ask("show vybe"); expect(section(v, "figures").bodies[0].items.map((i: any) => i.label)).toEqual(["Members", "Ticket sales, 30 days"]); expect(section(v, "speed").bodies[1].k).toBe("lines"); expect(r.disk()).not.toMatch(/Members|18250|database errors/); // company records are never written to storage
    await r.orion.signOut(); expect(r.vault()).toBeNull(); expect(r.desk.views).toHaveLength(0); expect(JSON.stringify(await r.ask("show vybe"))).not.toMatch(/Members|18,250/);
  });
  it("shows agents, pending work and AI spending", async () => { const r = rig(); await r.orion.signIn("f@example.com", "right-password"); expect(section(await r.ask("show ai agents"), "agents").say).toBe("1 of 2 agents are ready. They did 2 pieces of work in the last 30 days, and 1 failed."); expect(section(await r.ask("show pending tasks"), "tasks").say).toBe("1 open task, 1 overdue, and 1 approval waiting for you."); expect(section(await r.ask("show infrastructure expenditure"), "costs").say).toMatch(/\$3\.40 of \$20 this month\. Hosting and database bills aren't connected/); });
  it("renews a sign-in once, and says when it has ended", async () => { const r = rig({ tokenDies: true }); await r.orion.signIn("f@example.com", "right-password"); expect(r.w.refreshes).toBe(1); expect(r.desk.account.state).toBe("in"); const x = rig(); await x.orion.signIn("f@example.com", "right-password"); x.w.signed = false; let t = NOW + 2 * 3_600_000; x.w.at = () => t; const v = await x.ask("show the revenue for vybe"); expect(section(v, "revenue").bodies[0].text).toMatch(/sign-in has ended/); expect(x.desk.account.state).toBe("expired"); expect(x.vault()).toBeNull(); });
  it("a stranger's account sees nothing", async () => { const r = rig({ role: "stranger" }); expect((await r.orion.signIn("s@example.com", "right-password")).message).toMatch(/no portfolio/); expect(section(await r.ask("show the revenue for vybe"), "revenue").bodies[0].text).toMatch(/no portfolio/); });
});

describe("the sentences of the request", () => {
  const u = (t: string, open = false) => understand(t, { ...emptyContext(), ...(open ? { businesses: ["vybe"], recent: ["vybe"] } : {}) }, open);
  it("shows the whole group for Orion's position, and Orion alone when asked", () => { expect(u("show me Orion's current operational position")).toMatchObject({ ask: { businesses: ALL } }); expect(u("show orion ventures")).toMatchObject({ ask: { businesses: ["orion"] } }); });
  it("takes technical health as infrastructure", () => { expect(u("Show me VYBE's current technical health")).toMatchObject({ ask: { businesses: ["vybe"], topic: "infrastructure" } }); expect(u("show the database health", true)).toMatchObject({ ask: { topic: "database" } }); });
  it("shows workflows with their real results", async () => { const v: any = await rig().ask("show vybe's workflows"), s = section(v, "workflows"); expect(s.bodies[0].rows.map((r: any) => [r.label, r.value])).toEqual([["Booking deadlines", "Failed"], ["Smoke test", "Worked"]]); expect(s.say).toMatch(/Shall I look into it/); });
  it("offers to investigate, and yes does it", async () => { const r = rig(); await r.ask("show vybe"); expect(r.p.understand("yes")).toEqual({ t: "offer" }); const v: any = await r.ask("yes"); expect(v.ask).toMatchObject({ businesses: ["vybe"], topic: "errors" }); expect(r.p.understand("yes")).toBeNull(); });
  it.each([["show it on a map", "map"], ["show me screenshots of the app", "screenshot"], ["show me the financial forecast", "forecast"]])("says why it can't: %s", (t, what) => expect(u(t, true)).toEqual({ t: "cannot", what }));
  it("leaves the phone's own things alone", () => { for (const t of ["take a screenshot", "open google maps", "open maps"]) for (const o of [true, false]) expect(u(t, o)).toBeNull(); expect(u("yes")).toBeNull(); });
});
describe("what isn't for the desk", () => {
  it.each(["run the tests for vybe", "open the vybe project", "create an issue in vybe", "deploy vybe", "build vybe", "search for vybe", "close vybe", "call vybe", "send vybe an email"])("%s", (t) => { for (const open of [false, true]) expect(understand(t, { ...emptyContext(), businesses: ["learnora"], recent: ["learnora"] }, open)).toBeNull(); });
  it.each(["is vybe up", "how is vybe doing", "open vybe", "what is the latest build of vybe"])("but this is: %s", (t) => expect(understand(t, emptyContext(), false)).toMatchObject({ t: "show", ask: { businesses: ["vybe"] } }));
});
describe("speaking", () => {
  it("knows its own voice", () => {
    const s = "VYBE's site answers in 210 milliseconds, typically, from here."; expect(withoutEcho("vybe's site answers in 210 milliseconds", s)).toBe(""); expect(withoutEcho("site answers and milliseconds typically from", s)).toBe(""); expect(withoutEcho("show me learnora", s)).toBe("show me learnora"); expect(withoutEcho("stop", s)).toBe("stop"); expect(withoutEcho("answers in 210 milliseconds typically stop", s)).toBe("stop"); expect(withoutEcho("answers in 210 milliseconds show the database section", s)).toMatch(/show the database section/);
  });
  it("says things in order, and stops them all", async () => { const out: number[] = [], t = new Talk({ say: (_, id) => out.push(id), hush: () => {} }), a = t.say("one", true), b = t.say("two", true); expect(out).toEqual([1]); t.ended(1); expect(await a).toBe(true); expect(out).toEqual([1, 2]); t.hush(); t.ended(2); expect(await b).toBe(false); });
  it("splits a growing answer into sentences", () => { expect(sentences("Learnora is up. It answers in 2.5 seconds. And th")).toEqual({ said: ["Learnora is up.", "It answers in 2.5 seconds."], rest: " And th" }); expect(sentences("One last thing", true)).toEqual({ said: ["One last thing"], rest: "" }); });
});
it("a report holds the figures and their sources, and no markup from outside", async () => { const r = rig(); await r.ask("show vybe"); const v = structuredClone(r.p.view!); v.title = "<script>x</script>"; const h = report(v); expect(h).not.toMatch(/<script>/); expect(h).toMatch(/Measured from this device: live, read/); expect(h).toMatch(/Booking deadlines/); });

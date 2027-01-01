// The parts behind the intelligence interface: what is being read, the course of a request, the state that follows from both, the places, and the evidence.
import { more, pacer } from "../../src/renderer/core3d";
import { describe, expect, it } from "vitest";
import { ALL } from "../../src/core/desk/businesses";
import { Facts } from "../../src/core/desk/facts";
import { fetchNet, Reader, type Net } from "../../src/core/desk/net";
import { Orion } from "../../src/core/desk/orion";
import { Presenter } from "../../src/core/desk/presenter";
import { signal, SHOWN_MS, type Facts as Now } from "../../src/core/desk/signal";
import { Talk } from "../../src/core/desk/talk";
import { serviceOf, traced, tracer, type Trace } from "../../src/core/desk/trace";
import { begin, finish, onDesk, onExec, onSpeak, onTrace } from "../../src/core/desk/trail";
import { applyDesk, emptyDesk, type Desk, type DeskEvent } from "../../src/core/desk/types";
import { emptyContext, follow, understand } from "../../src/core/desk/understand";
import { parse } from "../../src/core/intents";
import { freeSpot, type Box } from "../../src/renderer/place";
import { world, worldFetch, type World } from "../fixtures/world";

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


describe("the commands of the interface", () => {
  it.each<[string, string[], string]>([["Open engineering workspace", ALL, "engineering"], ["open the financial workspace", ALL, "financial"], ["Jarvis, open the executive room for VYBE", ["vybe"], "executive"], ["Show all businesses", ALL, "overview"], ["Investigate VYBE performance", ["vybe"], "performance"], ["Compare infrastructure costs", ALL, "costs"], ["Review recent deployments", ALL, "deployment"], ["Show outstanding operational issues", ALL, "operations"], ["open the portfolio", ALL, "portfolio"], ["research Learnora", ["learnora"], "research"]])("%s", (t, businesses, topic) => { expect(understand(t, emptyContext(), false)).toMatchObject({ t: "show", ask: { businesses, topic } }); });
  it("goes to the places that are not presentations", () => { for (const [t, name] of [["go home", "intelligence"], ["open workspaces", "workspaces"], ["what do you remember", "memory"], ["open memory", "memory"]]) expect(parse(t), t).toMatchObject({ kind: "ui", command: { type: "place", name } }); });
  it("carries on: expand, compare with another, pin and forget", () => {
    const cx = follow(emptyContext(), { businesses: ["vybe"], topic: "overview", days: 30 }, ""); expect(understand("expand the development activity", cx, true)).toMatchObject({ t: "act", do: "expand", topic: "activity" }); expect(understand("compare that with Learnora", cx, true)).toMatchObject({ ask: { businesses: ["vybe", "learnora"], compare: true } });
    expect(understand("what do you remember", cx, true)).toBeNull(); expect(understand("pin this", cx, true)).toMatchObject({ t: "act", do: "pin" }); expect(understand("unpin that", cx, true)).toMatchObject({ t: "act", do: "unpin" }); expect(understand("forget everything you know", cx, true)).toEqual({ t: "forget", what: "all" }); expect(understand("clear everything", cx, true)?.t).not.toBe("forget");
  });
});

describe("what is being read", () => {
  it("knows each service and company by its address", () => { expect(serviceOf("https://api.github.com/repos/officialdawg25-ai/Vybe/actions/runs")).toEqual({ service: "github", business: "vybe" }); expect(serviceOf("https://vybe.officialdawg25.workers.dev/")).toEqual({ service: "sites", business: "vybe" }); });
  it("reports the start and the end of every question, and asks a second time only when the connection failed", async () => {
    const seen: Trace[] = []; let n = 0; const net: Net = { request: async () => { n++; if (n === 1) throw new TypeError("Failed to fetch"); return { status: 200, text: "{}", headers: {} } as never; }, probe: async () => ({ status: 200, ms: 5 }) as never }, t = traced(net, tracer((e) => seen.push(e)), 1);
    await t.request("https://api.github.com/repos/officialdawg25-ai/Vybe"); expect(n).toBe(2); expect(seen.map((e) => e.state)).toEqual(["start", "ok"]);
    n = 0; await expect(t.request("https://api.github.com/repos/officialdawg25-ai/Vybe", { method: "POST" } as never)).rejects.toThrow(); expect(n).toBe(1); expect(seen.at(-1)!.state).toBe("failed"); // a write is never sent twice
  });
});

const T = (id: number, state: Trace["state"], service: Trace["service"] = "github", business = "vybe"): Trace => ({ id, service, business, state, at: 100 + id });
const base: Now = { phase: "idle", speaking: false, mic: "off", listening: false, hearing: false, speechReady: true, speechError: null, micError: "", online: true, trail: null, exec: null, now: 1000, off: "Microphone is off", waiting: "Say Jarvis", alone: "Saved readings still work.", ai: false };
const exec = (status: string, o = {}) => ({ id: "x", tool: "volume.set", title: "Set the volume to 40", args: {}, source: "voice", risk: 1, status, requestedAt: 1, ...o }) as never;
describe("the course of a request and the state of the core", () => {
  it("counts only answers that came, and a service lights up only while it is asked", () => {
    let t = begin("show vybe", 90); for (const e of [T(1, "start"), T(2, "start"), T(3, "start", "sites")]) t = onTrace(t, e); let s = signal({ ...base, phase: "thinking", trail: t }); expect(s).toMatchObject({ mode: "investigating", progress: 0, detail: "0 of 3 answered" }); expect(s.links.filter((l) => l.state === "busy").map((l) => l.service)).toEqual(["github", "sites"]);
    t = onTrace(onTrace(t, T(1, "ok")), T(3, "failed", "sites")); s = signal({ ...base, phase: "thinking", trail: t }); expect(s.progress).toBeCloseTo(2 / 3); expect(s.links.find((l) => l.service === "sites")!.state).toBe("failed"); expect(s.links.find((l) => l.service === "orion")!.state).toBe("quiet"); expect(onTrace(t, T(99, "ok"))).toBe(t); // an answer to somebody else's question
  });
  it("shows the action under way, the one that waits for a yes, and what went wrong", () => {
    expect(signal({ ...base, phase: "executing", exec: exec("executing") })).toMatchObject({ mode: "executing", detail: "Set the volume to 40", progress: null }); expect(signal({ ...base, phase: "approval", exec: exec("awaiting_approval") }).mode).toBe("approval");
    const t = finish(onExec(begin("volume", 1), exec("failed", { result: "The sound device didn't answer." }), 500), 900), s = signal({ ...base, trail: t }); expect(t.end).toBe("failed"); expect(s).toMatchObject({ mode: "warning", detail: "The sound device didn't answer." }); expect(signal({ ...base, trail: t, now: 901 + SHOWN_MS }).mode).toBe("idle");
  });
  it("tells listening, speaking, waiting and being offline apart, and says what still works", () => {
    expect(signal({ ...base, mic: "on", listening: true, hearing: true })).toMatchObject({ mode: "listening", word: "Hearing you" }); expect(signal({ ...base, mic: "on" })).toMatchObject({ mode: "idle", word: "Say Jarvis" }); expect(signal({ ...base, speaking: true }).mode).toBe("speaking"); expect(signal({ ...base, online: false })).toMatchObject({ mode: "offline", detail: "Saved readings still work." }); expect(signal({ ...base, mic: "error", micError: "Blocked" })).toMatchObject({ mode: "warning", word: "Blocked" });
  });
  it("ends completed, partly completed, failed or stopped, by what happened", async () => {
    const run = async (q: string) => { const r = rig(); let t = begin(q, 1); const from = r.events.length; await r.ask(q); let d: Desk = emptyDesk(); for (const e of r.events) { d = applyDesk(d, e); } for (const e of r.events.slice(from)) t = onDesk(t, e, d, 5); return finish(onSpeak(onSpeak(t, true, 6), false, 7), 9); };
    expect((await run("show the development activity of vybe")).end).toBe("completed"); const p = await run("show vybe"); expect(p.end).toBe("partial"); expect(p.why).toMatch(/not signed in/); expect((await run("show the revenue for vybe")).end).toBe("failed"); expect(finish(begin("x", 1), 2, true).end).toBe("stopped"); expect(JSON.stringify(p)).not.toMatch(/reason|think/i);
  });
});

describe("the portfolio, the rooms and the evidence", () => {
  it("draws Orion with all seven companies, each with its own state and what it runs on", async () => { const r = rig(), v = await r.ask("open the portfolio"), m = section(v, "map").bodies[0]; expect(m.k).toBe("map"); expect(m.centre.business).toBe("orion"); expect(m.items.map((i: { business: string }) => i.business).sort()).toEqual(ALL.filter((b) => b !== "orion").sort()); for (const i of m.items) expect(i.services.length).toBeGreaterThan(0); });
  it("opens every room, for one company and for all, without an empty or made-up part", async () => { for (const room of ["executive", "engineering", "financial", "research", "communication"]) for (const who of ["", " for VYBE"]) { const r = rig(), v = await r.ask(`open the ${room} workspace${who}`); expect(v.state, room).toBe("complete"); expect(v.sections.length).toBeGreaterThan(0); for (const s of v.sections) { expect(s.section!.bodies.length, `${room} ${s.id}`).toBeGreaterThan(0); expect(s.section!.sources.length).toBeGreaterThan(0); } } });
  it("keeps findings, contradictions and its own conclusion apart", async () => {
    const r = rig(), v = await r.ask("research vybe"), s = section(v, "evidence"), notes = s.bodies.filter((b: { k: string }) => b.k === "note"); expect(s.bodies[0].k).toBe("status"); for (const row of s.bodies[0].rows) { expect(row.value.length).toBeGreaterThan(3); expect(row.detail).toMatch(/Measured|Reported|record|Less sure/); }
    expect(notes.find((n: { title?: string }) => n.title === "Where sources don't fit together").text).toMatch(/last publish worked, but automated checks are failing/); expect(notes.filter((n: { tone?: string }) => n.tone === "view")).toHaveLength(1); expect(notes.at(-1).title).toBe("What I couldn't read");
  });
  it("says so when no source answers, and concludes nothing", async () => { const r = rig({ down: new Set(["api.github.com", "vybe.officialdawg25.workers.dev"]) }), s = section(await r.ask("research vybe"), "evidence"); if (s.bodies[0].k === "status") for (const row of s.bodies[0].rows) expect(row.value).not.toMatch(/GitHub/); expect(JSON.stringify(s.bodies)).toMatch(/couldn't read|No source answered/); });
});

describe("memory and windows", () => {
  it("lists what it remembers and really forgets it, on the disk too", async () => { const r = rig(); await r.ask("show vybe"); expect(r.desk.memory!.asked.length).toBe(1); expect(r.desk.memory!.readings.reduce((a, x) => a + x.n, 0)).toBeGreaterThan(0); expect(r.disk()).toMatch(/vybe/i); r.p.forget("all"); expect(r.desk.memory!.asked).toEqual([]); expect(r.desk.memory!.recent).toEqual([]); expect(r.desk.memory!.readings.reduce((a, x) => a + x.n, 0)).toBe(0); expect(r.disk()).not.toMatch(/vybe/i); });
  it("leaves a pinned answer alone when the next one comes", async () => { const r = rig(), v = await r.ask("show vybe"); r.p.pin(v.id, true); await r.ask("show learnora"); expect(r.desk.views.find((x) => x.id === v.id)?.pinned).toBe(true); expect(r.desk.views).toHaveLength(2); });
  it("puts a new window where nothing is, and never outside", () => {
    const a = { left: 92, top: 64, right: 1426, bottom: 690 }, used: Box[] = [], hit = (p: Box, q: Box) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h; for (let i = 0; i < 6; i++) { const b = freeSpot(380, 300, used, a); for (const u of used) expect(hit(b, u), `${i}`).toBe(false); used.push(b); } for (const b of [...used, freeSpot(380, 300, used, a), freeSpot(5000, 5000, used, a)]) { expect(b.x).toBeGreaterThanOrEqual(a.left); expect(b.y).toBeGreaterThanOrEqual(a.top); expect(b.x + b.w).toBeLessThanOrEqual(a.right + 1); expect(b.y + b.h).toBeLessThanOrEqual(a.bottom + 1); }
  });
});
describe("the core never draws more than the device can", () => {
  /** A device that needs `ms` for each picture, one after another, and a screen that asks 60 times a second. */
  const device = (ms: (t: number) => number, until: number) => { const p = pacer(), ends: number[] = []; let free = 0, busy = 0, most = 0, drawn = 0; for (let t = 0; t < until; t += 16.7) { while (ends.length && p.settle(t, ends[0] <= t, true)) ends.shift(); if (p.may(t)) { const a = Math.max(t, free); free = a + ms(t); busy += ms(t); ends.push(free); p.sent(t); drawn++; } most = Math.max(most, ends.length); } return { fps: (drawn * 1000) / until, share: busy / until, most }; };
  it("runs at full speed on a device that keeps up", () => { expect(device(() => 5, 5000).fps).toBeGreaterThan(50); });
  it("lets go when drawing is slow: one picture at a time, and less than half of the time", () => { for (const ms of [90, 200, 300]) { const r = device(() => ms, 20000); expect(r.most).toBe(1); expect(r.share, `${ms} ms`).toBeLessThan(0.5); expect(r.fps).toBeGreaterThan(1); } });
  it("adds detail only on a device with time to spare", () => { expect(more(30, 20, false)).toBe(true); expect(more(30, 20, true)).toBe(false); expect(more(18, 20, false)).toBe(false); expect(more(30, 90, false)).toBe(false); });
  it("speeds up again when the device is free again", () => { const p = device((t) => (t < 5000 ? 250 : 5), 15000); expect(p.fps).toBeGreaterThan(30); });
});

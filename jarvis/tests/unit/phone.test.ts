// The phone version: its commands, its tools against a stand-in phone, and the log it keeps.
import { describe, expect, it, vi } from "vitest";
import { ActionEngine, type Execution } from "../../src/core/engine";
import { clockTime, parse, seconds } from "../../src/core/intents";
import { Assistant } from "../../src/main/assistant";
import { PhoneAudit } from "../../src/mobile/audit";
import type { Device } from "../../src/mobile/device";
import { at, buildPhoneTools, span, unavailable } from "../../src/mobile/tools";

const p = (t: string) => { const r = parse(t, { phone: true }); return r.kind === "tools" ? r.intents.map((i) => [i.tool, i.args]) : r; };
const one = (t: string) => (p(t) as [string, object][])[0];

describe("phone commands", () => {
  it.each([
    ["turn on the flashlight", "torch.set", { on: true }], ["flashlight off", "torch.set", { on: false }], ["torch on please", "torch.set", { on: true }],
    ["set a timer for ten minutes", "timer.set", { seconds: 600 }], ["set a 5 minute timer", "timer.set", { seconds: 300 }], ["timer for one and a half hours", "timer.set", { seconds: 5400 }], ["wake me up in half an hour", "timer.set", { seconds: 1800 }], ["start a timer for 1 hour and 20 minutes", "timer.set", { seconds: 4800 }],
    ["set an alarm for 7:30 am", "alarm.set", { hour: 7, minute: 30 }], ["wake me up at half past six in the morning", "alarm.set", { hour: 6, minute: 30 }], ["set an alarm for quarter to eight tonight", "alarm.set", { hour: 19, minute: 45 }],
    ["turn on wifi", "settings.open", { page: "wifi" }], ["turn bluetooth off", "settings.open", { page: "bluetooth" }], ["open battery settings", "settings.open", { page: "battery" }], ["open phone settings", "settings.open", { page: "all" }],
    ["What time is it?", "clock.read", { what: "time" }], ["what's today's date", "clock.read", { what: "date" }], ["what happened to my phone?", "system.status", {}], ["set the volume to 40 percent", "volume.set", { level: 40 }], ["search for weather in lagos", "web.search", { query: "weather in lagos" }], ["open whatsapp", "app.launch", { name: "whatsapp" }],
  ])("%s", (t, tool, args) => expect(one(t)).toEqual([tool, args]));
  it("keeps a second command after a timer", () => expect((p("set a timer for 5 minutes and turn the volume up") as [string, object][]).map((x) => x[0])).toEqual(["timer.set", "volume.change"]));
  it("leaves the computer's grammar alone", () => { const r = parse("set a timer for ten minutes"); expect(r.kind === "tools" && r.intents.some((i) => i.tool === "timer.set")).toBe(false); });
  it("reads durations", () => { expect(seconds("ninety seconds")).toBe(90); expect(seconds("two and a half minutes")).toBe(150); expect(seconds("an hour and a half")).toBe(5400); expect(seconds("soon")).toBeNull(); });
  it("picks the next time a clock shows an unqualified hour", () => { expect(clockTime("seven", new Date(2026, 0, 1, 9))).toEqual({ hour: 19, minute: 0 }); expect(clockTime("seven", new Date(2026, 0, 1, 21))).toEqual({ hour: 7, minute: 0 }); expect(clockTime("six thirty pm")).toEqual({ hour: 18, minute: 30 }); expect(clockTime("later")).toBeNull(); });
  it("says times plainly", () => { expect(span(5400)).toBe("1 hour and 30 minutes"); expect(at(0, 5)).toBe("12:05 AM"); expect(at(19, 45)).toBe("7:45 PM"); });
});

function fake() {
  const s = { vol: 7, steps: 15, muted: false, bright: 40, auto: true, allowed: true, torch: false, deaf: false, playing: false, asked: 0, opened: "", launches: true, calls: [] as string[] };
  const d: Device = {
    kind: "android", stats: async () => ({ at: 0, cpuPct: null, cores: 8, memUsedGB: 3, memTotalGB: 6, memPct: 50, disk: { freeGB: 20, usedPct: 60 } as never, network: { connected: true, interfaces: ["Wi-Fi"] }, uptimeH: 5, power: { battery: { percent: 71, charging: false }, tempC: 30 } as never, selfMemMB: 90, selfCpuPct: 0 }),
    openUrl: async (u) => { s.opened = u; return true; },
    native: {
      getVolume: async () => ({ level: Math.round((s.vol / s.steps) * 100), muted: s.muted, steps: s.steps }), setVolume: async (l) => { if (!s.deaf) s.vol = Math.round((l / 100) * s.steps); }, setMuted: async (m) => { s.muted = m; },
      getBrightness: async () => ({ level: s.bright, auto: s.auto, allowed: s.allowed }), setBrightness: async (l) => { s.bright = l; s.auto = false; }, askBrightness: async () => { s.asked++; },
      getTorch: async () => ({ available: true, on: s.torch }), setTorch: async (on) => { s.torch = on; }, apps: async () => [{ id: "com.whatsapp", name: "WhatsApp" }, { id: "x.y", name: "YouTube" }], launch: async (id) => { s.calls.push(id); return s.launches; },
      playing: async () => s.playing, media: async () => { s.playing = !s.playing; }, timer: async (n) => { s.calls.push(`timer ${n}`); }, alarm: async (h, m) => { s.calls.push(`alarm ${h}:${m}`); }, settings: async (g) => { s.calls.push(`settings ${g}`); },
    },
  };
  return { s, d };
}
describe("phone tools", () => {
  const run = async (d: Device, t: string, a: object = {}): Promise<Execution> => new ActionEngine(buildPhoneTools(d), {}).request(t, a, "voice");
  it("changes volume, then reads it back", async () => { const { s, d } = fake(); const e = await run(d, "volume.set", { level: 80 }); expect(e.status).toBe("succeeded"); expect(e.result).toBe("Volume is at 80 percent."); expect(s.vol).toBe(12); });
  it("accepts the nearest of the phone's few volume steps", async () => { const { d } = fake(); expect((await run(d, "volume.set", { level: 50 })).status).toBe("succeeded"); });
  it("moves at least one step for a small request", async () => { const { s, d } = fake(); await run(d, "volume.change", { delta: 2 }); expect(s.vol).toBe(8); });
  it("admits when the volume did not change", async () => { const { s, d } = fake(); s.deaf = true; const e = await run(d, "volume.set", { level: 100 }); expect(e.status).toBe("failed"); expect(e.result).toMatch(/phone reports 47/); });
  it("asks for Android's permission before changing brightness", async () => { const { s, d } = fake(); s.allowed = false; const e = await run(d, "brightness.set", { level: 90 }); expect(e.status).toBe("failed"); expect(s.asked).toBe(1); expect(s.bright).toBe(40); });
  it("says that it turned automatic brightness off", async () => { const { d } = fake(); expect((await run(d, "brightness.set", { level: 90 })).result).toMatch(/automatic brightness off/); });
  it("opens an app by name, and is honest when it can't see it open", async () => { const { s, d } = fake(); expect((await run(d, "app.launch", { name: "whats app" })).status).toBe("succeeded"); s.launches = false; expect((await run(d, "app.launch", { name: "youtube" })).status).toBe("unverified"); expect((await run(d, "app.launch", { name: "photoshop" })).status).toBe("failed"); });
  it("never claims a timer was checked", async () => { const { s, d } = fake(); expect((await run(d, "timer.set", { seconds: 60 })).status).toBe("unverified"); expect(s.calls).toEqual(["timer 60"]); });
  it("refuses anything that is not on the list, and only opens https", async () => { const { s, d } = fake(); expect((await run(d, "shell.run", { cmd: "ls" })).status).toBe("blocked"); expect((await run(d, "web.open", { url: "javascript:alert(1)" })).status).toMatch(/blocked|failed/); expect((await run(d, "web.open", { url: "intent://x" })).status).toMatch(/blocked|failed/); expect(s.opened).toBe(""); });
  it("gives a web page only what a web page can do", () => { const d = { ...fake().d, kind: "web" as const, native: undefined }; const t = buildPhoneTools(d); expect(t.map((x) => x.name).sort()).toEqual(["clock.read", "system.status", "web.open", "web.open_browser", "web.search"]); const u = unavailable(t, "web"); expect(u("volume.set")).toMatch(/web page isn't allowed/); expect(u("web.search")).toBeNull(); expect(u("files.search")).toMatch(/Windows/); });
  it("explains instead of trying when Android forbids something", async () => {
    const { d } = fake(), tools = buildPhoneTools(d), said: string[] = [], engine = new ActionEngine(tools, {}), req = vi.spyOn(engine, "request");
    const a = new Assistant({ engine, ai: null, aiEnabled: () => false, honorific: () => "", say: (t) => said.push(t), hush: () => {}, ui: async () => null, activate: () => {}, onPhase: () => {}, onTurn: () => {}, listenFor: () => {}, followUpMs: () => 0, voiceActive: () => false, phone: { unavailable: unavailable(tools, "android") } });
    await a.hear("take a screenshot", "ui"); await a.hear("lock my phone", "ui"); expect(req).not.toHaveBeenCalled(); expect(said[0]).toMatch(/power and volume down/); expect(said[1]).toMatch(/power button/);
  });
});
describe("phone activity log", () => {
  const store = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  const ex = (n: number) => ({ id: `e${n}`, tool: "volume.set", title: `Set volume ${n}`, args: { level: n }, source: "voice", risk: 1, status: "succeeded" }) as unknown as Execution;
  it("links entries, survives a restart and notices a change", async () => {
    const s = store(), a = new PhoneAudit(s); for (let i = 0; i < 4; i++) await a.write(ex(i)); expect(await a.verify()).toEqual({ ok: true, entries: 4, brokenAt: null });
    const b = new PhoneAudit(s); await b.write(ex(4)); expect((await b.verify()).ok).toBe(true); expect(b.recent(1)[0].id).toBe("e4");
    s.setItem("jarvis.audit", s.getItem("jarvis.audit")!.replace("Set volume 2", "Set volume 9")); expect(await new PhoneAudit(s).verify()).toMatchObject({ ok: false, brokenAt: 3 });
    const l = s.getItem("jarvis.audit")!.split("\n"); s.setItem("jarvis.audit", l.slice(1).join("\n")); expect((await new PhoneAudit(s).verify()).ok).toBe(false);
  });
});

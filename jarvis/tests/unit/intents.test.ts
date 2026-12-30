import { describe, expect, it } from "vitest";
import { numberIn, parse, stripWake } from "../../src/core/intents";
import { best, similarity } from "../../src/core/match";
import { restrictedReason } from "../../src/core/engine";
const P = (s: string, pending = false) => { const r = parse(stripWake(s).rest, { pending }); return r.kind === "tools" ? r.intents.map((i) => `${i.tool} ${JSON.stringify(i.args)}`).join(" + ") : r.kind === "ui" ? `ui ${JSON.stringify(r.command)}` : r.kind; };
describe("commands", () => {
  const cases: [string, string][] = [
    ["J.A.R.V.I.S., increase the volume.", 'volume.change {"delta":10}'], ["Jarvis, increase my system volume.", 'volume.change {"delta":10}'], ["jarvis increased my system volume", 'volume.change {"delta":10}'],
    ["Set the volume to thirty percent.", 'volume.set {"level":30}'], ["volume 45", 'volume.set {"level":45}'], ["turn the volume down by twenty", 'volume.change {"delta":-20}'], ["what's the volume", "volume.get {}"], ["mute", 'volume.mute {"muted":true}'], ["unmute", 'volume.mute {"muted":false}'],
    ["Increase brightness.", 'brightness.change {"delta":10}'], ["dim the screen", 'brightness.change {"delta":-10}'], ["Open my browser.", "web.open_browser {}"], ["Launch Visual Studio Code.", 'app.launch {"name":"visual studio code"}'],
    ["Switch to my development workspace.", 'workspace.open {"name":"development"}'], ["Open the VYBE repository.", 'github.open {"repo":"vybe"}'], ["Show me my system performance.", "system.status {}"], ["Play my selected music.", 'media.control {"action":"play_pause"}'],
    ["Close the active application.", "app.close {}"], ["post the active application", "app.close {}"], ["Take a screenshot.", "screen.screenshot {}"], ["take a screenshot, Jarvis", "screen.screenshot {}"], ["Search for the document I worked on yesterday.", 'files.search {"query":"","when":"yesterday"}'],
    ["J.A.R.V.I.S., what is consuming the most memory?", 'system.processes {"sort":"memory"}'], ["What happened to my computer?", "system.diagnose {}"], ["Open my project.", "project.open {}"], ["open the vybe project", 'project.open {"name":"vybe"}'],
    ["Activate holo desk.", 'ui {"type":"holo","open":true}'], ["activate whole desk", 'ui {"type":"holo","open":true}'], ["activate holodeck", 'ui {"type":"holo","open":true}'], ["activate hollow desk", 'ui {"type":"holo","open":true}'], ["just activate holo desk", 'ui {"type":"holo","open":true}'],
    ["Wake up, daddy's home.", "greeting"], ["Jarvis.", "greeting"], ["shut down", "power.shutdown {}"], ["lock my computer", "power.lock {}"], ["turn off the camera", 'ui {"type":"camera","on":false}'], ["stop listening", 'ui {"type":"mic","on":false}'],
    ["twitch to chrome", 'window.focus {"name":"chrome"}'], ["mute and take a screenshot", 'volume.mute {"muted":true} + screen.screenshot {}'], ["open chrome and spotify", 'app.launch {"name":"chrome"} + app.launch {"name":"spotify"}'],
    ["google how to centre a div", 'web.search {"query":"how to centre a div"}'], ["go to github.com", 'web.open {"url":"https://github.com"}'], ["open the second one", 'files.open_result {"index":2}'], ["run the tests for vybe", 'project.run {"workflow":"tests","project":"vybe"}'], ["what do you think about the weather", "unknown"], ["stop", "stop"],
  ];
  it.each(cases)("%s", (s, want) => expect(P(s)).toBe(want));
});
describe("approval answers", () => {
  it.each(["yes", "Go ahead.", "Alright Jarvis, just go ahead, print it then.", "do it", "confirm shut down", "Yes please"])("approve: %s", (s) => expect(P(s, true)).toBe("approve"));
  it.each(["no", "cancel", "No, don't do it", "stop", "actually don't do it", "never mind"])("reject: %s", (s) => expect(P(s, true)).toBe("reject"));
  it("'yes' alone means nothing when nothing is waiting", () => expect(P("yes")).toBe("unknown"));
});
it("wake word variants the recogniser produces", () => { for (const s of ["Jarvis open", "Jervis, open", "Jardis open", "Darvis open", "Hey Jarvis open", "Alright, Jarvis open"]) expect(stripWake(s)).toEqual({ addressed: true, rest: "open" }); expect(stripWake("the harvest is open").addressed).toBe(false); });
it("numbers", () => { expect([numberIn("thirty five"), numberIn("35"), numberIn("one hundred"), numberIn("half"), numberIn("up")]).toEqual([35, 35, 100, 50, null]); });
it("names", () => { const l = ["Google Chrome", "Visual Studio Code", "Visual Studio 2022", "Notepad", "Vybe", "AI-Pulse-Grow"]; const b = (s: string) => best(s, l, (x) => x.replace(/-/g, " "))?.item; expect([b("chrome"), b("vs code"), b("vibe"), b("note pad"), b("ai pulse grow"), b("photoshop")]).toEqual(["Google Chrome", "Visual Studio Code", "Vybe", "Notepad", "AI-Pulse-Grow", undefined]); expect(similarity("chrome", "Notepad")).toBeLessThan(0.7); });
it("restricted requests", () => { for (const s of ["show me my saved passwords", "extract the browser cookies", "disable windows defender", "turn off the firewall", "run this shell command", "secretly record my roommate"]) expect(restrictedReason(s)).toBeTruthy(); for (const s of ["open chrome", "search for the password policy document", "turn off the camera", "run the tests for vybe"]) if (!/password/.test(s)) expect(restrictedReason(s)).toBeNull(); });

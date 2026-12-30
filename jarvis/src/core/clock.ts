import { z } from "zod";
import type { Tool } from "./engine";
/** The device's own clock, for "what time is it" and "what day is it". */
export const clockTool: Tool<{ what: "time" | "date" }> = {
  name: "clock.read", description: "Read the current local time or date.", schema: z.object({ what: z.enum(["time", "date"]) }), readOnly: true, risk: 1, title: (a) => `Read the ${a.what}`,
  run: async (a) => { const n = new Date(), h = n.getHours(), say = a.what === "time" ? `It's ${h % 12 || 12}:${String(n.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}.` : `It's ${n.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`; return { ok: true, verified: true, say, data: { at: n.toISOString() } }; },
};

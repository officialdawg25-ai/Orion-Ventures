// The desk as the AI model may use it, and the one desk operation that writes something: saving a report.
import { z } from "zod";
import type { Outcome, Tool } from "../engine";
import { ALL, BUSINESSES } from "./businesses";
import type { Presenter } from "./presenter";
import { fileName, report } from "./report";
import { TOPICS } from "./types";
export type Save = (name: string, html: string) => Promise<{ ok: boolean; where: string; verified: boolean }>;
const codes = BUSINESSES.map((b) => b.code) as [string, ...string[]];
export function deskTools(p: () => Presenter, save?: Save): Tool[] {
  const show: Tool<{ businesses: string[]; topic: (typeof TOPICS)[number]; days?: number; compare_with_before?: boolean }> = {
    name: "desk.present", readOnly: true, untrusted: true, risk: 1, title: (a) => `Show ${a.topic} on the desk`,
    description: `Show real business data on the screen and get it back as text. Use it whenever the user asks about their companies, before answering. Companies: ${BUSINESSES.map((b) => `${b.code} (${b.name})`).join(", ")}. An empty list means all of them. Several are compared. Say only what the result says; when a source is missing, say so. Never estimate a figure.`,
    schema: z.object({ businesses: z.array(z.enum(codes)).max(8), topic: z.enum(TOPICS), days: z.number().int().min(1).max(90).optional(), compare_with_before: z.boolean().optional() }),
    run: async (a): Promise<Outcome> => { const bs = a.businesses.length ? [...new Set(a.businesses)] : ALL, v = await p().present({ businesses: bs, topic: a.topic, days: a.days ?? 30, ...(bs.length > 1 ? { compare: true } : {}), ...(a.compare_with_before && bs.length === 1 ? { versus: true } : {}) }, { silent: true }); return v ? { ok: true, verified: true, say: `${v.title} is on the desk.`, data: v.sections.map((s) => ({ section: s.title, finding: s.section?.say, how: s.section?.explain, sources: s.section?.sources.map((q) => `${q.name}: ${q.state}`) })) } : { ok: false, verified: false, say: "That was interrupted." }; },
  };
  const out: Tool<object> = { name: "desk.export", readOnly: false, risk: 1, title: () => "Save the report", description: "Save what is on the desk as a report file. Only when the user asks for it.", schema: z.object({}), run: async (): Promise<Outcome> => { const v = p().view; if (!v) return { ok: false, verified: false, say: "There's nothing on the desk to save." }; if (!save) return { ok: false, verified: false, say: "Saving files isn't available here." }; const r = await save(fileName(v), report(v)); return { ok: r.ok, verified: r.verified, say: r.ok ? `The report is saved${r.verified ? "" : ", as far as I can tell,"} in ${r.where}.` : r.where }; } };
  return [show as Tool, out as Tool];
}

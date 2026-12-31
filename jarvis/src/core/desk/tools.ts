// The desk as the AI model may use it, and the one desk operation that writes something: saving a report.
import { z } from "zod";
import type { Outcome, Tool } from "../engine";
import { openRule, refused, withheld, type Rule } from "./access";
import { BUSINESSES } from "./businesses";
import type { Presenter } from "./presenter";
import { fileName, report } from "./report";
import { TOPICS, type Section } from "./types";
export type Save = (name: string, html: string) => Promise<{ ok: boolean; where: string; verified: boolean }>;
/** Evidence goes to the model with its kind and its confidence, so that an interpretation is never passed on as a fact. */
const findings = (s?: Section) => { const l = s?.bodies.flatMap((b) => (b.k === "evidence" ? b.items : [])) ?? []; return l.length ? { evidence: l.slice(0, 24).map((x) => `${x.kind}, confidence ${x.sure}: ${x.claim}. ${x.why}.`) } : {}; };
const codes = BUSINESSES.map((b) => b.code) as [string, ...string[]];
export function deskTools(p: () => Presenter, save?: Save, rule: () => Rule = openRule): Tool[] {
  const show: Tool<{ businesses: string[]; topic: (typeof TOPICS)[number]; days?: number; compare_with_before?: boolean }> = {
    name: "desk.present", readOnly: true, untrusted: true, risk: 1, title: (a) => `Show ${a.topic} on the desk`,
    description: `Show real business data on the screen and get it back as text. Use it whenever the user asks about their companies, before answering. Companies: ${BUSINESSES.map((b) => `${b.code} (${b.name})`).join(", ")}. An empty list means all of them. Several are compared. Say only what the result says; when a source is missing, say so. Never estimate a figure.`,
    schema: z.object({ businesses: z.array(z.enum(codes)).max(8), topic: z.enum(TOPICS), days: z.number().int().min(1).max(90).optional(), compare_with_before: z.boolean().optional() }),
    run: async (a): Promise<Outcome> => { const r = rule(), asked = [...new Set(a.businesses)], no = refused(asked, r); if (no.length) return { ok: false, verified: true, say: `The AI model isn't allowed to read about ${no.join(", ")}. The owner can change that in Settings.` };
      const bs = asked.length ? asked : r.companies; if (!bs.length) return { ok: false, verified: true, say: "The AI model isn't allowed to read about any company." };
      const v = await p().present({ businesses: bs, topic: a.topic, days: a.days ?? 30, ...(bs.length > 1 ? { compare: true } : {}), ...(a.compare_with_before && bs.length === 1 ? { versus: true } : {}) }, { silent: true }); return v ? { ok: true, verified: true, say: `${v.title} is on the desk.`, data: v.sections.map((s) => { const keep = s.section && withheld(s.section, bs, r); return keep ? { section: s.title, withheld: keep } : ({ section: s.title, finding: s.section?.say, how: s.section?.explain, ...(findings(s.section)), sources: s.section?.sources.map((q) => `${q.name}: ${q.state}`) }); }) } : { ok: false, verified: false, say: "That was interrupted." }; },
  };
  const out: Tool<object> = { name: "desk.export", readOnly: false, risk: 1, title: () => "Save the report", description: "Save what is on the desk as a report file. Only when the user asks for it.", schema: z.object({}), run: async (): Promise<Outcome> => { const v = p().view; if (!v) return { ok: false, verified: false, say: "There's nothing on the desk to save." }; if (!save) return { ok: false, verified: false, say: "Saving files isn't available here." }; const r = await save(fileName(v), report(v)); return { ok: r.ok, verified: r.verified, say: r.ok ? `The report is saved${r.verified ? "" : ", as far as I can tell,"} in ${r.where}.` : r.where }; } };
  return [show as Tool, out as Tool];
}

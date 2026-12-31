// Who may be given what. Orion's database decides what the signed-in person can read; this decides what may go further from there.
import { ALL, business } from "./businesses";
import type { Section } from "./types";

/** Companies whose members can be children or students. Counts of them stay with the signed-in person. */
export const LEARNERS: ReadonlySet<string> = new Set(["learnora"]);
/** Records Orion keeps for the group as a whole. They can't be divided by company. */
const WHOLE: ReadonlySet<Section["topic"]> = new Set(["memory", "communications", "tasks", "agents"]);
export type Rule = { /** Companies the AI model may read about. */ companies: string[]; /** May it be given money and member counts? */ figures: boolean };
export const openRule = (): Rule => ({ companies: ALL, figures: true });

/** Does this part hold figures about learners? */
export const aboutLearners = (s: Section, businesses: string[]) => !!s.privateFigures && !WHOLE.has(s.topic) && s.topic !== "finance" && s.topic !== "costs" && businesses.some((c) => LEARNERS.has(c));
export const refused = (businesses: string[], r: Rule) => businesses.filter((c) => !r.companies.includes(c)).map((c) => business(c).name);

/** Why a part is kept from the AI model, or null when it may have it. */
export function withheld(s: Section, businesses: string[], r: Rule): string | null {
  if (aboutLearners(s, businesses)) return "Figures about learners are never given to an AI model. They are on the screen.";
  if (WHOLE.has(s.topic) && r.companies.length < ALL.length) return "These records cover every company, and the AI model isn't allowed to read about all of them. They are on the screen.";
  if (s.privateFigures && !r.figures) return "The owner doesn't share company figures with the AI model. They are on the screen.";
  return null;
}

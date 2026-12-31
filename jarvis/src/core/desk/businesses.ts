// The companies JARVIS knows, as registered in Orion's own database (core_install). What was never confirmed says so.
export type Business = { code: string; name: string; about: string; repo: string; site: string | null; siteFrom: "confirmed" | "registered" | "inferred"; db: string | null; worker: string; slot: number; heard: RegExp; privateRepo?: boolean };
const site = (n: string) => `https://${n}.officialdawg25.workers.dev`, own = "officialdawg25-ai/";
/** `heard` also covers the ordinary words a speech recogniser writes down for these names. `slot` is the company's fixed chart colour. */
export const BUSINESSES: Business[] = [
  { code: "orion", name: "Orion Ventures", about: "Parent holding company", repo: `${own}Orion-Ventures`, site: site("orion-ventures"), siteFrom: "confirmed", db: "blbtppjqbpcuoivvqqhe", worker: "orion-ventures", slot: 0, heard: /\b(?:orion(?:'s)? (?:ventures?|group)|orion's|orion|o'?ryan(?:'s)?(?: ventures?)?)\b/ },
  { code: "vybe", name: "VYBE", about: "Social discovery, events and entertainment", repo: `${own}Vybe`, site: site("vybe"), siteFrom: "registered", db: "ukgtcungmisthtmknxni", worker: "vybe", slot: 1, heard: /\b(?:vybes?|vibes?|vybe's|vibe's|wybe|viber?)\b/ },
  { code: "learnora", name: "Learnora", about: "Educational technology", repo: `${own}Learnora-`, site: site("learnora"), siteFrom: "registered", db: "gkloowmlfxfrwcxggnzl", worker: "learnora", slot: 2, heard: /\b(?:learnora(?:'s)?|learn ?(?:aura|nora|ora|or a|are a)(?:'s)?|len+ora(?:'s)?|leonora(?:'s)?|lear nora|learner a)\b/ },
  { code: "noctra", name: "Noctra Hours", about: "Software development studio", repo: `${own}Noctra-Hours-`, site: "https://noctra-hours.pages.dev", siteFrom: "confirmed", db: null, worker: "noctra-hours", slot: 3, heard: /\b(?:(?:noctra|noctur(?:ne|nal|na)?|knock ?tra|nocktra|octra|noctor|nocturn)(?:'s)?(?: (?:hours?|ours))?)\b/ },
  { code: "pulse", name: "AI Pulse Grow", about: "Business growth intelligence", repo: `${own}AI-Pulse-Grow`, site: null, siteFrom: "registered", db: null, worker: "ai-pulse-grow-source-ingestion", slot: 4, heard: /\b(?:(?:a ?i |a\.i\. )?pulse(?:'s)?(?: (?:grow|growth|gro))?)\b/ },
  { code: "cozywash", name: "CozyWash", about: "Mobile vehicle cleaning", repo: `${own}cozywash`, site: site("cozywash"), siteFrom: "registered", db: "nfqnklejvxoymbuqwxzu", worker: "cozywash", slot: 5, privateRepo: true, heard: /\b(?:co[zs]y ?(?:wash|watch)(?:'s)?)\b/ },
  { code: "dawg", name: "DAWG Clothing", about: "Fashion and apparel", repo: `${own}DAWG`, site: site("dawg"), siteFrom: "inferred", db: null, worker: "dawg", slot: 6, heard: /\b(?:(?:dawg|dogg)(?:'s)?(?: (?:clothing|clothes))?|dog (?:clothing|clothes))\b/ },
  { code: "ocean_breeze", name: "Ocean Breeze", about: "Water brand", repo: `${own}Ocean-Breeze-`, site: site("ocean-breeze"), siteFrom: "registered", db: "rrvbhdpgcqhdlajlfnkd", worker: "ocean-breeze", slot: 7, heard: /\bocean (?:breeze|breezes|breeze's|breathe)\b/ },
];
export const business = (code: string) => BUSINESSES.find((b) => b.code === code)!;
export const ALL = BUSINESSES.map((b) => b.code);
export const mentioned = (s: string) => BUSINESSES.map((b) => ({ c: b.code, i: s.search(b.heard) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i).map((x) => x.c);
export const names = (codes: string[]) => { const n = codes.map((c) => business(c).name); return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : n[0] ?? ""; };

/** Every internet address this feature may read. The web page's security policy, the Android app and the desktop version each enforce the same list. */
export const ORION_URL = "https://blbtppjqbpcuoivvqqhe.supabase.co";
export const HOSTS = [...new Set(["api.github.com", ...BUSINESSES.flatMap((b) => [b.site && new URL(b.site).host, b.db && `${b.db}.supabase.co`])].filter((x): x is string => !!x))];

// Fuzzy name matching for spoken names: "vs code" -> "Visual Studio Code", "vibe" -> "VYBE".
export const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9+# ]+/g, " ").replace(/\s+/g, " ").trim();
function lev(a: string, b: string): number {
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
  return p[b.length];
}
/** Rough sound key: vowels collapse, so vybe/vibe and krome/chrome meet. */
const sound = (s: string) => norm(s).replace(/ph/g, "f").replace(/ck|ch|q|c(?=[aouklr])/g, "k").replace(/z/g, "s").replace(/[aeiouy]+/g, "a").replace(/(.)\1+/g, "$1").replace(/ /g, "");
const ALIAS: Record<string, string> = { "vs code": "visual studio code", vscode: "visual studio code", "v s code": "visual studio code", "file manager": "file explorer", files: "file explorer", explorer: "file explorer", calc: "calculator", "ms word": "word", "chrome browser": "google chrome", edge: "microsoft edge", "microsoft words": "word", powerpoint: "powerpoint", terminal: "windows terminal" };

export function similarity(spoken: string, name: string): number {
  const a0 = norm(spoken), b = norm(name), a = ALIAS[a0] ?? a0;
  if (!a || !b) return 0;
  if (a === b || a0 === b) return 1;
  if (a0.length > 4 && a0.replace(/ /g, "") === b.replace(/ /g, "")) return 0.98; // "you tube", "what s app"
  const aw = a.split(" "), bw = b.split(" ");
  const inter = aw.filter((x) => bw.includes(x)).length;
  if (inter === aw.length) return 0.8 + 0.15 * (aw.length / bw.length);
  if (inter === bw.length) return 0.75;
  if (bw.map((x) => x[0]).join("") === a.replace(/ /g, "") && a.length > 1) return 0.78;
  const l = 1 - lev(a, b) / Math.max(a.length, b.length);
  const sa = sound(a), sb = sound(b);
  const snd = sa.length >= 3 && sb.length >= 3 ? (1 - lev(sa, sb) / Math.max(sa.length, sb.length)) * 0.9 : sa === sb ? 0.75 : 0;
  return Math.max(l, snd);
}
export function best<T>(spoken: string, items: T[], name: (t: T) => string, min = 0.7): { item: T; score: number } | null {
  let r: { item: T; score: number } | null = null;
  for (const item of items) { const score = similarity(spoken, name(item)); if (score >= min && (!r || score > r.score || (score === r.score && name(item).length < name(r.item).length))) r = { item, score }; }
  return r;
}

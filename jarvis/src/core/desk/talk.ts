// Everything JARVIS says goes through here, one sentence after another, so that showing and saying can keep step and "stop" stops all of it.
type Item = { id: number; text: string; done: (finished: boolean) => void };
export class Talk {
  private seq = 0; private queue: Item[] = []; private now: Item | null = null; private timer: ReturnType<typeof setTimeout> | null = null; private last = { text: "", at: -1e12 };
  constructor(private out: { say: (text: string, id: number) => void; hush: () => void }, private clock = () => Date.now()) {}
  /** Resolves true when it has been said to the end, false when it was cut off. */
  say(text: string, add = false): Promise<boolean> { if (!add) this.clear(); return new Promise((done) => { this.queue.push({ id: ++this.seq, text, done }); if (!this.now) this.next(); }); }
  /** The voice reports the end of a sentence. Reports about sentences that were cut off are ignored. */
  ended(id: number) { if (this.now?.id === id) this.finish(true); }
  hush() { const any = !!this.now; this.clear(); this.out.hush(); return any; }
  get speaking() { return !!this.now; }
  /** What is being said, or was a moment ago: the microphone may have heard it. */
  get heard() { return this.now?.text ?? (this.clock() - this.last.at < 2500 ? this.last.text : ""); }
  private next() { const i = this.queue.shift(); if (!i) return; this.now = i; this.out.say(i.text, i.id); this.timer = setTimeout(() => this.ended(i.id), 6000 + i.text.length * 130); } // a voice that never reports its end must not block the rest
  private finish(ok: boolean) { const i = this.now; if (this.timer) clearTimeout(this.timer); this.timer = null; this.now = null; if (i) { this.last = { text: i.text, at: this.clock() }; i.done(ok); } if (ok && !this.now) this.next(); }
  private clear() { const q = this.queue; this.queue = []; if (this.now) this.finish(false); for (const i of q) i.done(false); }
}
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
/** Length of the longest run of words both have, in order, not necessarily next to each other. */
function common(h: string[], s: string[]) { let row = new Array<number>(s.length + 1).fill(0); for (const w of h) { const next = [0]; for (let j = 0; j < s.length; j++) next.push(w === s[j] ? row[j] + 1 : Math.max(row[j + 1], next[j])); row = next; } return row[s.length]; }
/** How much of what was heard also stands in what was just said, 0 to 1. */
export const overlap = (heard: string, spoken: string) => { const h = words(heard); return h.length ? common(h, words(spoken)) / h.length : 0; };
/** Takes JARVIS's own voice out of what the microphone heard. Empty means it was only an echo. */
export function withoutEcho(heard: string, spoken: string, still = true): string {
  const h = words(heard), s = words(spoken); if (!h.length || !s.length) return heard;
  const stop = h.find((w) => /^(?:stop|wait|enough|quiet|jarvis)$/.test(w) && !s.includes(w)), same = common(h, s) / h.length;
  if (stop && still && (h.length < 4 || same >= 0.5)) return stop === "jarvis" ? heard : "stop";
  // A few words that also occur in the answer are an echo only when they stand together in it, and only while it is being said.
  if (h.length < 4) return still && ` ${s.join(" ")} `.includes(` ${h.join(" ")} `) ? "" : heard;
  if (same >= 0.75) return "";
  let best = 0, top = 0; for (let k = 4; k < h.length; k++) { const c = common(h.slice(0, k), s), v = c - 2 * (k - c); if (v > top && c / k >= 0.8 && common(h.slice(k), s) / (h.length - k) < 0.5) { top = v; best = k; } } // his sentence first, then somebody's words
  return best ? h.slice(best).join(" ") : heard;
}
/** Cuts a growing text into whole sentences, so that speaking can begin before the text is finished. */
export function sentences(text: string, end = false): { said: string[]; rest: string } { const said: string[] = []; let rest = text; for (;;) { const m = rest.match(/^\s*([\s\S]{12,}?[.!?:](?=\s)|[\s\S]*?\n\n)/); if (!m) break; const t = m[0].trim(); if (/\b(?:Mr|Mrs|Dr|e\.g|i\.e|vs|No)\.$/.test(t)) { const more = rest.slice(m[0].length).match(/^\s*[\s\S]*?[.!?](?=\s)/); if (!more) break; said.push((m[0] + more[0]).trim()); rest = rest.slice(m[0].length + more[0].length); continue; } if (t) said.push(t); rest = rest.slice(m[0].length); } if (end && rest.trim()) { said.push(rest.trim()); rest = ""; } return { said, rest }; }

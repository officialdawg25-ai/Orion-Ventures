import type { Settings } from "../../core/settings";
import { phone } from "../device";
/** Spoken replies with the voices installed in the operating system. */
export class Voice {
  speaking = false; private last = 0;
  constructor(private cfg: () => Settings["voice"], private onSpeaking: (on: boolean) => void, private onSpoken: (id: number) => void, private onWord: () => void) { speechSynthesis.getVoices(); }
  voices() { return speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en")); }
  private pick() { const v = this.voices(), n = this.cfg().voiceName; return v.find((x) => x.name === n) ?? v.find((x) => /ryan|george|thomas/i.test(x.name)) ?? v.find((x) => x.lang === "en-GB") ?? v[0] ?? null; }
  private set(on: boolean) { if (on !== this.speaking) { this.speaking = on; this.onSpeaking(on); } }
  /** `n` comes back through onSpoken when the sentence has been said. */
  say(text: string, n: number) {
    const id = ++this.last, voice = this.pick(); let over = false;
    const end = () => { if (id !== this.last || over) return; over = true; this.set(false); this.onSpoken(n); };
    // Without a voice the words are still shown, for about as long as reading them takes.
    if (!this.cfg().speak || !text || (!voice && !phone)) { speechSynthesis.cancel(); setTimeout(end, 700 + text.length * 50); return; }
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, "")); if (voice) u.voice = voice; else u.lang = "en-GB"; u.rate = this.cfg().rate;
    u.onboundary = () => { if (id === this.last) this.onWord(); };
    u.onend = end; u.onerror = end; this.set(true); speechSynthesis.speak(u);
    // Some Windows voices never report the end.
    setTimeout(end, 3000 + text.length * 120);
  }
  hush() { this.last++; speechSynthesis.cancel(); this.set(false); }
}

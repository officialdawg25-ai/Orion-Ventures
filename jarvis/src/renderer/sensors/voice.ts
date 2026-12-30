import type { Settings } from "../../core/settings";
import { phone } from "../device";
/** Spoken replies with the voices installed in the operating system. */
export class Voice {
  speaking = false; private last = 0;
  constructor(private cfg: () => Settings["voice"], private onSpeaking: (on: boolean) => void) { speechSynthesis.getVoices(); }
  voices() { return speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en")); }
  private pick() { const v = this.voices(), n = this.cfg().voiceName; return v.find((x) => x.name === n) ?? v.find((x) => /ryan|george|thomas/i.test(x.name)) ?? v.find((x) => x.lang === "en-GB") ?? v[0] ?? null; }
  private set(on: boolean) { if (on !== this.speaking) { this.speaking = on; this.onSpeaking(on); } }
  say(text: string) {
    if (!this.cfg().speak || !text) return; const id = ++this.last, voice = this.pick(); if (!voice && !phone) return;
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, "")); if (voice) u.voice = voice; else u.lang = "en-GB"; u.rate = this.cfg().rate;
    const end = () => { if (id === this.last) this.set(false); };
    u.onend = end; u.onerror = end; this.set(true); speechSynthesis.speak(u);
    // Some Windows voices never report the end.
    setTimeout(end, 3000 + text.length * 120);
  }
  hush() { this.last++; speechSynthesis.cancel(); this.set(false); }
}

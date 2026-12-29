// Voice for the command centre, using the browser's own speech services (Web Speech API).
//
// * Recognition: SpeechRecognition where the browser offers it (Chrome, Edge, Android Chrome, Safari).
//   Chrome sends audio to its vendor's speech service; the founder is told so before first use.
// * Speech: speechSynthesis, with a chosen voice and rate.
// * Barge-in: starting to listen cancels speech, so the founder can interrupt.
// * Wake word (optional, off by default): continuous listening that only acts on phrases that
//   start with the wake word. The microphone indicator stays on while it listens.
// Text input always remains available.
import { useCallback, useEffect, useRef, useState } from "react";

type RecognitionAlternative = { transcript: string; confidence: number };
type RecognitionResult = { isFinal: boolean; 0: RecognitionAlternative; length: number };
type RecognitionEvent = { resultIndex: number; results: { length: number; [i: number]: RecognitionResult } };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: RecognitionEvent) => void) | null; onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null; onstart: (() => void) | null; onspeechstart: (() => void) | null;
};
type RecognitionCtor = new () => Recognition;

export function recognitionCtor(): RecognitionCtor | null {
  const w = globalThis as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
export const synthesisAvailable = () => typeof globalThis.speechSynthesis !== "undefined" && typeof globalThis.SpeechSynthesisUtterance !== "undefined";

/** Strips the wake word from the start of a phrase; returns null when the phrase is not addressed to the core. */
export function afterWakeWord(phrase: string, wake: string): string | null {
  const p = phrase.trim().toLowerCase().replace(/[.,!?]/g, "");
  const w = wake.trim().toLowerCase().replace(/[.\s]/g, "");
  if (!w) return phrase.trim();
  const words = p.split(/\s+/);
  for (let i = 0; i < Math.min(words.length, 4); i++) {
    if (words.slice(0, i + 1).join("").replace(/[.]/g, "") === w || words[i].replace(/[.]/g, "") === w) {
      return phrase.trim().split(/\s+/).slice(i + 1).join(" ").replace(/^[,\s]+/, "");
    }
  }
  return null;
}

export type VoiceOptions = { lang: string; rate: number; voiceName: string; wakeWord: string; wakeEnabled: boolean; onFinal: (text: string) => void };
export type VoiceState = { canListen: boolean; canSpeak: boolean; listening: boolean; speaking: boolean; interim: string; error: string };

export function useVoice(opts: VoiceOptions) {
  const Ctor = recognitionCtor();
  const [state, setState] = useState<VoiceState>({ canListen: !!Ctor, canSpeak: synthesisAvailable(), listening: false, speaking: false, interim: "", error: "" });
  const rec = useRef<Recognition | null>(null);
  const optsRef = useRef(opts);
  const wantListening = useRef(false);
  useEffect(() => { optsRef.current = opts; }, [opts]);

  const cancelSpeech = useCallback(() => {
    if (synthesisAvailable()) globalThis.speechSynthesis.cancel();
    setState((s) => ({ ...s, speaking: false }));
  }, []);

  const stop = useCallback(() => {
    wantListening.current = false;
    rec.current?.stop();
    setState((s) => ({ ...s, listening: false, interim: "" }));
  }, []);

  const start = useCallback(() => {
    if (!Ctor) { setState((s) => ({ ...s, error: "Voice input is not available in this browser. Type instead." })); return; }
    cancelSpeech(); // barge-in
    rec.current?.abort();
    const r = new Ctor();
    const continuous = optsRef.current.wakeEnabled;
    r.lang = optsRef.current.lang; r.continuous = continuous; r.interimResults = true; r.maxAlternatives = 1;
    r.onstart = () => setState((s) => ({ ...s, listening: true, error: "" }));
    r.onspeechstart = () => cancelSpeech();
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0].transcript;
        if (res.isFinal) {
          const o = optsRef.current;
          const command = o.wakeEnabled ? afterWakeWord(text, o.wakeWord) : text.trim();
          if (command) o.onFinal(command);
        } else interim += text;
      }
      setState((s) => ({ ...s, interim }));
    };
    r.onerror = (e) => {
      const message = e.error === "not-allowed" || e.error === "service-not-allowed" ? "Microphone access was refused. Allow it in the browser, or type instead."
        : e.error === "network" ? "Speech recognition needs a network connection. Type instead."
        : e.error === "no-speech" || e.error === "aborted" ? "" : `Voice input stopped (${e.error}).`;
      if (message) wantListening.current = false;
      setState((s) => ({ ...s, error: message }));
    };
    r.onend = () => {
      // Continuous wake-word listening restarts itself until the founder turns it off.
      if (wantListening.current && optsRef.current.wakeEnabled) { try { r.start(); return; } catch { /* fall through */ } }
      wantListening.current = false;
      setState((s) => ({ ...s, listening: false, interim: "" }));
    };
    rec.current = r;
    wantListening.current = true;
    try { r.start(); } catch { setState((s) => ({ ...s, error: "Could not start the microphone." })); }
  }, [Ctor, cancelSpeech]);

  const speak = useCallback((text: string) => {
    if (!synthesisAvailable() || !text.trim()) return;
    const synth = globalThis.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const o = optsRef.current;
    u.lang = o.lang; u.rate = o.rate;
    const voice = synth.getVoices().find((v) => v.name === o.voiceName) ?? synth.getVoices().find((v) => v.lang === o.lang);
    if (voice) u.voice = voice;
    u.onstart = () => setState((s) => ({ ...s, speaking: true }));
    u.onend = u.onerror = () => setState((s) => ({ ...s, speaking: false }));
    synth.speak(u);
  }, []);

  useEffect(() => () => { wantListening.current = false; rec.current?.abort(); if (synthesisAvailable()) globalThis.speechSynthesis.cancel(); }, []);

  return { ...state, start, stop, speak, cancelSpeech };
}

export function listVoices(): { name: string; lang: string }[] {
  if (!synthesisAvailable()) return [];
  return globalThis.speechSynthesis.getVoices().map((v) => ({ name: v.name, lang: v.lang }));
}

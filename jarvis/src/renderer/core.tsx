// The core in the page: the live picture, the names of the services around it while they are in use, and a plain drawing when the graphics chip can't be used.
import { useEffect, useRef, useState } from "react";
import type { CoreInput } from "./core3d";
import { get, live } from "./store";
import { now, spot, useSignal } from "./now";

export const coreInput = (): CoreInput => { const s = get(), n = now(s); return { mode: n.mode, level: live.micLevel(), word: live.word, links: n.links, progress: n.progress, paused: live.covered || s.hidden || document.hidden || !!s.full }; };
const SAID = { quiet: "", busy: "reading", ok: "answered", failed: "no answer" } as const;
export function Core({ quiet }: { quiet?: boolean }) {
  const box = useRef<HTMLDivElement>(null), ref = useRef<HTMLCanvasElement>(null), [flat, setFlat] = useState(true), [life, again] = useState(0), s = useSignal();
  useEffect(() => { let stop: (() => void) | null = null, off = false; const retry = () => again((n) => n + 1), c = ref.current!; c.addEventListener("core-again", retry); void import("./core3d").then((m) => { if (off) return; stop = m.startCore(c, coreInput); setFlat(!stop); }, () => {}); return () => { off = true; c.removeEventListener("core-again", retry); stop?.(); }; }, [life]);
  // The labels sit on a square in the middle of the picture, as the pathways do.
  const [side, setSide] = useState(0); useEffect(() => { const e = box.current!, f = () => setSide(Math.min(e.clientWidth, e.clientHeight)), r = new ResizeObserver(f); r.observe(e); f(); return () => r.disconnect(); }, []);
  const used = s.links.filter((l) => l.state !== "quiet");
  return <div ref={box} className={`core ${s.mode}`} role="img" aria-label={`JARVIS: ${s.word}${s.detail ? `. ${s.detail}` : ""}${used.length ? `. ${used.map((l) => `${l.label} ${SAID[l.state]}`).join(", ")}` : ""}`}>
    <canvas key={life} ref={ref} hidden={false} style={flat ? { opacity: 0 } : undefined} />
    {flat && <svg viewBox="-100 -100 200 200" aria-hidden><circle r="93" className="track" /><circle r="57" className="orb" /><circle r="68" className="orb thin" />{s.links.map((l, i) => { const p = spot(i, s.links.length); return <line key={l.service} className={l.state} x1={(p.x - 0.5) * 100} y1={(p.y - 0.5) * 100} x2={(p.x - 0.5) * 200} y2={(p.y - 0.5) * 200} />; })}{s.progress !== null && <circle r="93" className="arc" pathLength={1} strokeDasharray={`${s.progress} 1`} transform="rotate(-90)" />}</svg>}
    {!quiet && side > 0 && <ul className="nodes" style={{ width: side, height: side }} aria-hidden>{s.links.map((l, i) => { const p = spot(i, s.links.length); return <li key={l.service} className={l.state} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}><i /><span>{l.label}{l.state !== "quiet" && <small>{l.of > 1 ? `${l.done} of ${l.of}` : SAID[l.state]}</small>}</span></li>; })}</ul>}
  </div>;
}

// Shown over the desktop while the interface is hidden. It only draws; clicks pass through it.
import "@fontsource-variable/saira/standard.css";
import "./style.css";
import { APPROVE, CARD, HOLD_MS, REJECT } from "../core/card";
import type { Overlay } from "../core/ipc";
const root = document.getElementById("root")!, el = (c: string, p: HTMLElement = root) => { const e = document.createElement("div"); e.className = c; p.append(e); return e; };
const at = (e: HTMLElement, r: typeof CARD) => { e.style.cssText = `position:absolute;left:${r.x0 * 100}vw;top:${r.y0 * 100}vh;width:${(r.x1 - r.x0) * 100}vw;height:${(r.y1 - r.y0) * 100}vh`; };
const ind = el("ov-ind"), cur = el("cursor"), card = el("ov-card"), head = el("ov-head", card), yes = el("ov-yes"), no = el("ov-no"), cap = el("ov-cap"); cur.append(document.createElement("i"));
at(card, CARD); at(yes, APPROVE); at(no, REJECT); void HOLD_MS;
window.jarvis.on((p) => {
  if (p.ch !== "overlay") return; const o: Overlay = p.v, a = o.approval;
  ind.textContent = [o.cam && "Camera on", o.mic && "Microphone on", o.desktop && (o.engaged ? "Hand control on" : "Hold an open palm to begin")].filter(Boolean).join("   "); ind.hidden = !ind.textContent; ind.classList.toggle("live", o.cam || o.mic);
  cur.hidden = !o.cursor; if (o.cursor) { cur.style.transform = `translate(${o.cursor.x * innerWidth}px,${o.cursor.y * innerHeight}px)`; cur.className = `cursor ${o.cursor.pinching ? "pinch" : ""} ${o.engaged ? "" : "idle"}`; cur.style.setProperty("--p", String(o.cursor.pinchAmount)); }
  card.hidden = yes.hidden = no.hidden = !a;
  if (a) { head.replaceChildren(...[["p", a.risk === 3 ? "High risk" : "Needs your approval"], ["h2", a.title], ["p", a.preview ?? ""]].map(([t, x]) => { const n = document.createElement(t); n.textContent = x; return n; })); yes.textContent = a.risk === 3 ? "Pinch and hold to approve" : "Approve"; no.textContent = "Reject"; yes.style.setProperty("--hold", String(o.hold)); card.classList.toggle("high", a.risk === 3); }
  cap.textContent = a ? "" : o.caption || (o.phase === "listening" ? "Listening" : o.phase === "thinking" ? "Thinking" : ""); cap.hidden = !cap.textContent;
});

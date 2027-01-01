// Puts the presentation engine together, the same way on a computer and on a phone.
import { Facts } from "../core/desk/facts";
import { traced, tracer, type Trace, type Tracer } from "../core/desk/trace";
import { Reader, type Net } from "../core/desk/net";
import { Orion, type Vault } from "../core/desk/orion";
import { Presenter } from "../core/desk/presenter";
import { DeskRequest } from "../core/desk/requests";
import { deskTools, type Save } from "../core/desk/tools";
import type { DeskEvent } from "../core/desk/types";
import type { UiCommand } from "../core/intents";
import type { Settings } from "../core/settings";
import type { Assistant } from "./assistant";

export type Kept = { load(): string | null; save(s: string): void };
export function createDesk(o: { net: Net; readings: Kept; memory: Kept; vault: Vault; save: Save; settings: () => Settings; assistant: () => Assistant; emit: (e: DeskEvent) => void; trace?: (t: Trace) => void; ui: (c: UiCommand) => Promise<string | null> }) {
  const trace: Tracer = tracer((t) => o.trace?.(t)), reader = new Reader(traced(o.net, trace), o.readings); let presenter: Presenter;
  const orion = new Orion(reader, o.vault, (a) => presenter.setAccount(a));
  presenter = new Presenter({ cx: { f: new Facts(reader), o: orion, now: () => Date.now() }, reader, emit: o.emit, speak: (t) => o.assistant().speak(t), hush: () => o.assistant().quiet(), open: () => o.ui({ type: "desk" }), brief: () => o.settings().desk.brief, quiet: () => o.settings().desk.quietFigures, onActive: (on) => o.assistant().presenting(on), onSay: (t) => o.assistant().note(t), memory: o.memory });
  const request = async (x: unknown) => {
    const r = DeskRequest.parse(x);
    switch (r.t) {
      case "show": o.assistant().interrupt(); await presenter.present({ businesses: r.businesses, topic: r.topic, days: r.days ?? presenter.context.days, ...(r.businesses.length > 1 ? { compare: true } : {}) }); o.assistant().stay(); return;
      case "select": return presenter.select(r.id); case "close": return presenter.close(r.id); case "pin": case "unpin": return presenter.pin(r.id, r.t === "pin"); case "forget": return void presenter.forget(r.what); case "clear": return presenter.clear(); case "sync": return presenter.snapshot();
      case "visible": presenter.visible = r.on; if (!r.on) presenter.interrupt(); return;
    }
  };
  return { trace, reader, orion, presenter, tools: deskTools(() => presenter, o.save), request };
}

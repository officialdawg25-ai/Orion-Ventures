// Puts the presentation engine together, the same way on a computer and on a phone.
import { ALL } from "../core/desk/businesses";
import { Facts } from "../core/desk/facts";
import { Reader, type Net } from "../core/desk/net";
import { Orion, type Vault } from "../core/desk/orion";
import { Presenter } from "../core/desk/presenter";
import { DeskRequest } from "../core/desk/requests";
import { deskTools, type Save } from "../core/desk/tools";
import type { DeskEvent } from "../core/desk/types";
import { watched, type Reading } from "../core/desk/watch";
import type { UiCommand } from "../core/intents";
import type { Settings } from "../core/settings";
import type { Assistant } from "./assistant";

export type Kept = { load(): string | null; save(s: string): void };
export function createDesk(o: { net: Net; readings: Kept; memory: Kept; vault: Vault; save: Save; settings: () => Settings; assistant: () => Assistant; emit: (e: DeskEvent) => void; /** Every request to a service, as it happens. */ reading?: (r: Reading) => void; ui: (c: UiCommand) => Promise<string | null> }) {
  const reader = new Reader(o.reading ? watched(o.net, o.reading) : o.net, o.readings); let presenter: Presenter;
  const orion = new Orion(reader, o.vault, (a) => presenter.setAccount(a));
  presenter = new Presenter({ cx: { f: new Facts(reader), o: orion, now: () => Date.now(), local: () => ({ recent: presenter.context.recent, days: presenter.context.days, ...reader.stored }) }, reader, emit: o.emit, speak: (t) => o.assistant().speak(t), hush: () => o.assistant().quiet(), open: () => o.ui({ type: "desk" }), brief: () => o.settings().desk.brief, quiet: () => o.settings().desk.quietFigures, onActive: (on) => o.assistant().presenting(on), onSay: (t) => o.assistant().note(t), memory: o.memory });
  const request = async (x: unknown) => {
    const r = DeskRequest.parse(x);
    switch (r.t) {
      case "show": o.assistant().interrupt(); await presenter.present({ businesses: r.businesses, topic: r.topic, ...(r.mode ? { mode: r.mode } : {}), days: r.days ?? presenter.context.days, ...(r.businesses.length > 1 ? { compare: true } : {}) }); o.assistant().stay(); return;
      case "select": return presenter.select(r.id); case "close": return presenter.close(r.id); case "clear": return presenter.clear(); case "sync": return presenter.snapshot();
      case "visible": presenter.visible = r.on; if (!r.on) presenter.interrupt(); return;
    }
  };
  return { reader, orion, presenter, tools: deskTools(() => presenter, o.save, () => ({ companies: ALL.filter((c) => !o.settings().ai.hidden.includes(c)), figures: o.settings().ai.figures })), request };
}

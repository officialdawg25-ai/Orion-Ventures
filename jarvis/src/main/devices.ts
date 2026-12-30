// Lights, plugs, media players, printers and scenes, through the user's own Home Assistant.
// Locks, alarms and anything not listed here are left out on purpose: a misheard sentence must not open a door.
// A scene, script or button the user made may still contain a lock, so those always ask.
import { best } from "../core/match";

export type Device = { id: string; name: string; kind: Kind; state: string; level: number | null };
const KINDS = ["light", "switch", "fan", "media_player", "scene", "cover", "button", "script", "climate", "sensor"] as const;
export type Kind = (typeof KINDS)[number];
/** Things that only make light, sound or air run at once. Whatever moves, heats or feeds a machine asks first, and so do scenes and scripts, which can contain anything. */
export const HARMLESS = new Set<Kind>(["light", "fan", "media_player"]);
const LOCAL = /^(?:localhost|127(?:\.\d+){3}|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|\[?(?:::1|f[cd][0-9a-f]{2}:[0-9a-f:]+)\]?|[a-z0-9-]+\.(?:local|lan|home|internal)|homeassistant)$/i;
/** The access key travels with every request, so beyond the home network the connection must be encrypted. */
export function homeUrl(s: string): string | null {
  let u: URL; try { u = new URL(s.trim()); } catch { return null; }
  if (u.username || u.password || !(u.protocol === "https:" || (u.protocol === "http:" && LOCAL.test(u.hostname)))) return null;
  return u.origin;
}
type Raw = { entity_id: string; state: string; attributes?: { friendly_name?: string; brightness?: number | null; volume_level?: number | null; percentage?: number | null; unit_of_measurement?: string } };

export class Devices {
  private last: { at: number; list: Device[] } = { at: 0, list: [] };
  constructor(private cfg: () => { url: string; token: string | null }) {}
  get ready() { const c = this.cfg(); return !!homeUrl(c.url) && !!c.token; }
  private async api<T>(path: string, body?: object): Promise<T> {
    const c = this.cfg(), base = homeUrl(c.url); if (!base || !c.token) throw new Error("No connected devices are set up. Add your Home Assistant in settings");
    let r: Response; try { r = await fetch(`${base}/api/${path}`, { method: body ? "POST" : "GET", redirect: "error", headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) }); } catch { throw new Error("I can't reach your Home Assistant"); }
    if (r.status === 401) throw new Error("Home Assistant rejected the access key"); if (r.status === 403) throw new Error("Home Assistant refused this computer. It may have blocked its address after failed sign-ins"); if (!r.ok) throw new Error(`Home Assistant answered with an error (${r.status})`);
    return r.json() as Promise<T>;
  }
  async list(): Promise<Device[]> {
    const list = (await this.api<Raw[]>("states")).flatMap((e): Device[] => {
      const kind = e.entity_id.split(".")[0] as Kind; if (!KINDS.includes(kind) || !/^[a-z_]+\.[a-z0-9_]+$/.test(e.entity_id)) return []; const a = e.attributes ?? {};
      const level = kind === "light" ? (a.brightness == null ? null : Math.round(a.brightness / 2.55)) : kind === "media_player" ? (a.volume_level == null ? null : Math.round(a.volume_level * 100)) : a.percentage ?? null;
      return [{ id: e.entity_id, name: String(a.friendly_name ?? e.entity_id.split(".")[1].replace(/_/g, " ")).slice(0, 80), kind, state: `${e.state}${a.unit_of_measurement ? ` ${a.unit_of_measurement}` : ""}`, level }];
    });
    this.last = { at: Date.now(), list }; return list;
  }
  private match(name: string, kinds: readonly Kind[], list: Device[]) { const l = list.filter((d) => kinds.includes(d.kind)), n = name.replace(/^(?:the|my|all the)\s+/i, ""); return (best(n, l, (d) => d.name, 0.78) ?? best(n.replace(/s$/i, ""), l, (d) => d.name, 0.78))?.item ?? null; }
  /** From the list already read, for deciding whether to ask. Unknown means ask. */
  peek(name: string, kinds: readonly Kind[]) { return this.match(name, kinds, this.last.list); }
  async find(name: string, kinds: readonly Kind[]): Promise<Device> { const d = this.match(name, kinds, await this.list()); if (!d) throw new Error(`I can't find a device called ${name}`); return d; }
  async state(id: string): Promise<Device | null> { return (await this.list()).find((d) => d.id === id) ?? null; }
  async call(domain: Kind, service: string, id: string, data: object = {}) { await this.api(`services/${domain}/${service}`, { entity_id: id, ...data }); }
}

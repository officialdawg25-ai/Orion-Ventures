// The same tamper-evident log as on the computer, kept in the app's own storage. Each entry includes the hash of the one before it.
import type { Execution } from "../core/engine";
const KEY = "jarvis.audit", MAX = 1500, ZERO = "0".repeat(64);
const h = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
type Store = Pick<Storage, "getItem" | "setItem">;
export class PhoneAudit {
  private lines: string[]; private last = ZERO; private queue: Promise<void> = Promise.resolve();
  constructor(private store: Store) { this.lines = (store.getItem(KEY) ?? "").split("\n").filter(Boolean); try { const l = this.lines.at(-1); if (l) this.last = JSON.parse(l).hash; } catch { /* reported by verify() */ } }
  write(e: Execution): Promise<void> {
    return (this.queue = this.queue.then(async () => {
      const body = JSON.stringify({ at: new Date().toISOString(), id: e.id, tool: e.tool, title: e.title, args: e.args, source: e.source, risk: e.risk, status: e.status, approvedVia: e.approvedVia ?? null, verified: e.verified ?? null, result: e.result ?? null, error: e.error ?? null, prev: this.last });
      this.last = await h(body); this.lines.push(`${body.slice(0, -1)},"hash":"${this.last}"}`); if (this.lines.length > MAX) this.lines.splice(0, this.lines.length - MAX); this.store.setItem(KEY, this.lines.join("\n"));
    }).catch((x) => console.error("audit", x)));
  }
  recent(n = 100) { return this.lines.slice(-n).reverse().flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); }
  /** The oldest entries are dropped after a while, so the chain is checked from the first one still kept. */
  async verify(): Promise<{ ok: boolean; entries: number; brokenAt: number | null }> {
    await this.queue; const ls = [...this.lines]; let prev: string | null = null;
    for (let i = 0; i < ls.length; i++) { const m = ls[i].match(/^(.*),"hash":"([0-9a-f]{64})"\}$/); let own: string | null = null; try { own = JSON.parse(ls[i]).prev; } catch { /* broken */ } if (!m || (await h(`${m[1]}}`)) !== m[2] || own === null || (prev === null ? ls.length < MAX && own !== ZERO : own !== prev)) return { ok: false, entries: ls.length, brokenAt: i + 1 }; prev = m[2]; }
    return { ok: true, entries: ls.length, brokenAt: null };
  }
}

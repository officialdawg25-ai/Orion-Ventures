// Append-only audit log. Each line includes the hash of the line before it, so edits and deletions are detectable.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import type { Execution } from "../core/engine";

const h = (s: string) => createHash("sha256").update(s).digest("hex");
export class Audit {
  private last = "0".repeat(64);
  constructor(readonly file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > 5e6) renameSync(file, file.replace(/\.jsonl$/, `-${Date.now()}.jsonl`));
    const l = this.lines().at(-1); if (l) try { this.last = JSON.parse(l).hash; } catch { /* reported by verify() */ }
  }
  private lines(): string[] { return existsSync(this.file) ? readFileSync(this.file, "utf8").split("\n").filter(Boolean) : []; }
  write(e: Execution) {
    // Dictated text can be private: keep its length only.
    const args = e.tool === "text.type" ? { text: `(${String((e.args as { text?: string })?.text ?? "").length} characters)` } : e.args;
    const rec = { at: new Date().toISOString(), id: e.id, tool: e.tool, title: e.title, args, source: e.source, risk: e.risk, status: e.status, approvedVia: e.approvedVia ?? null, verified: e.verified ?? null, result: e.result ?? null, error: e.error ?? null, prev: this.last };
    const body = JSON.stringify(rec); this.last = h(body);
    appendFileSync(this.file, `${body.slice(0, -1)},"hash":"${this.last}"}\n`, { mode: 0o600 });
  }
  recent(n = 100) { return this.lines().slice(-n).reverse().flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); }
  verify(): { ok: boolean; entries: number; brokenAt: number | null } {
    let prev = "0".repeat(64); const ls = this.lines();
    for (let i = 0; i < ls.length; i++) { const m = ls[i].match(/^(.*),"hash":"([0-9a-f]{64})"\}$/); if (!m || h(`${m[1]}}`) !== m[2] || JSON.parse(ls[i]).prev !== prev) return { ok: false, entries: ls.length, brokenAt: i + 1 }; prev = m[2]; }
    return { ok: true, entries: ls.length, brokenAt: null };
  }
}

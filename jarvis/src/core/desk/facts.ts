// What can be read about a company without anybody's password: its public repository on GitHub, and whether its addresses answer.
import { business, type Business } from "./businesses";
import { Unavailable, type Read, type Reader } from "./net";
export const DAY = 86_400_000;
const API = "https://api.github.com/repos/";
export type Activity = { days: { x: number; v: number }[]; total: number; from: number; people: number; latest: { at: number; title: string; url: string }[]; capped: boolean };
export type Run = { id: number; name: string; ok: boolean | null; at: number; url: string; event: string };
export type Builds = { runs: Run[]; latest: Run[]; passed: number; finished: number };
export type Deploy = { name: string; ok: boolean | null; at: number; sha: string; url: string };
export type Parts = { migrations: number; lastMigration: string; functions: string[]; pages: number; api: number; workflows: string[]; android: boolean; worker: boolean; tests: number; files: number; jarvis: boolean };
export type Failure = { workflow: string; job: string; step: string; at: number; url: string; since: number | null; times: number };
type J = any; // answers from GitHub, read field by field below

export class Facts {
  constructor(private r: Reader, private now = () => Date.now()) {}
  private async github(b: Business, path: string): Promise<J> {
    const x = await this.r.net.request(API + b.repo + path, { headers: { accept: "application/vnd.github+json" } });
    if (x.status === 200) return JSON.parse(x.body);
    if (x.status === 404) throw new Unavailable(`${b.name}'s code repository is private, so its builds and activity can't be read without your access`);
    if ((x.status === 403 || x.status === 429) && x.headers["x-ratelimit-remaining"] === "0") { const t = Number(x.headers["x-ratelimit-reset"]) * 1000; throw new Unavailable(`GitHub's hourly limit is used up${t ? `. It opens again at ${new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`); }
    if (x.status === 409) throw new Unavailable(`${b.name}'s repository is empty`);
    throw new Unavailable(`GitHub answered with an error (${x.status})`);
  }
  /** Changes merged to the main branch, per day. `back` moves the window into the past, for comparing two periods. */
  activity(code: string, days: number, back = 0): Promise<Read<Activity>> {
    const b = business(code), end = back ? startOfDay(this.now()) - (back - 1) * DAY : this.now(), from = startOfDay(this.now()) - (back + days - 1) * DAY;
    return this.r.read(`activity/${code}/${days}/${back}/${startOfDay(this.now())}`, "GitHub, main branch", async () => {
      const all: J[] = []; let capped = false;
      for (let p = 1; ; p++) { const l = await this.github(b, `/commits?since=${new Date(from).toISOString()}${back ? `&until=${new Date(end).toISOString()}` : ""}&per_page=100&page=${p}`); all.push(...l); if (l.length < 100) break; if (p === 4) { capped = true; break; } }
      const at = (c: J) => Date.parse(c.commit.committer?.date ?? c.commit.author?.date), first = capped ? startOfDay(Math.min(...all.map(at))) + DAY : from, used = all.filter((c) => at(c) >= first), bins = new Map<number, number>();
      for (let t = first; back ? t < end : t <= end; t += DAY) bins.set(startOfDay(t), 0); for (const c of used) { const d = startOfDay(at(c)); if (bins.has(d)) bins.set(d, bins.get(d)! + 1); }
      return { days: [...bins].map(([x, v]) => ({ x, v })), total: used.length, from: first, people: new Set(used.map((c) => c.author?.login ?? c.commit.author?.name)).size, latest: used.slice(0, 8).map((c) => ({ at: at(c), title: String(c.commit.message).split("\n")[0].slice(0, 120), url: c.html_url })), capped };
    }, { url: `https://github.com/${b.repo}/commits/main`, state: back ? "historical" : "live" });
  }
  /** Automated checks and scheduled jobs on the main branch. */
  builds(code: string): Promise<Read<Builds>> {
    const b = business(code);
    return this.r.read(`builds/${code}`, "GitHub Actions, main branch", async () => {
      const x = await this.github(b, "/actions/runs?branch=main&per_page=40"), runs: Run[] = x.workflow_runs.map((r: J) => ({ id: r.id, name: String(r.name), ok: r.status !== "completed" ? null : r.conclusion === "success" ? true : ["failure", "timed_out", "startup_failure"].includes(r.conclusion) ? false : null, at: Date.parse(r.updated_at), url: r.html_url, event: r.event }));
      if (!runs.length) throw new Unavailable(`${b.name} has no automated checks on its main branch`);
      const latest: Run[] = []; for (const r of runs) if (r.ok !== null && !latest.some((l) => l.name === r.name)) latest.push(r);
      const fin = runs.filter((r) => r.ok !== null); return { runs, latest, passed: fin.filter((r) => r.ok).length, finished: fin.length };
    }, { url: `https://github.com/${b.repo}/actions` });
  }
  /** The newest publish of the live site, as Cloudflare reported it to GitHub. */
  deploy(code: string): Promise<Read<Deploy>> {
    const b = business(code);
    return this.r.read(`deploy/${code}`, "Cloudflare, as reported to GitHub", async () => {
      const heads: J[] = await this.github(b, "/commits?per_page=6");
      for (const c of heads.slice(0, 3)) {
        const runs: J[] = (await this.github(b, `/commits/${c.sha}/check-runs?per_page=100&filter=latest`)).check_runs, cf = runs.filter((r) => /cloudflare/.test(r.app?.slug ?? "")).sort((p, q) => (q.completed_at ?? "~").localeCompare(p.completed_at ?? "~"))[0];
        if (cf) return { name: String(cf.name), ok: cf.status !== "completed" ? null : cf.conclusion === "success", at: Date.parse(cf.completed_at ?? cf.started_at), sha: String(c.sha).slice(0, 7), url: String(c.html_url) };
      }
      throw new Unavailable(`GitHub has no publish record on ${b.name}'s latest changes`);
    }, { url: `https://github.com/${b.repo}/commits/main` });
  }
  /** Which job and step failed, and for how long, for every check whose newest run failed. */
  failures(code: string): Promise<Read<Failure[]>> {
    const b = business(code);
    return this.r.read(`failures/${code}`, "GitHub Actions, main branch", async () => {
      const { value: x } = await this.builds(code), out: Failure[] = [];
      for (const r of x.latest.filter((l) => l.ok === false).slice(0, 4)) {
        const same = x.runs.filter((q) => q.name === r.name && q.ok !== null), good = same.findIndex((q) => q.ok), streak = good < 0 ? same : same.slice(0, good);
        const jobs: J[] = (await this.github(b, `/actions/runs/${r.id}/jobs?per_page=50`)).jobs, j = jobs.find((q) => q.conclusion === "failure"), s = j?.steps?.find((q: J) => q.conclusion === "failure");
        out.push({ workflow: r.name, job: String(j?.name ?? ""), step: String(s?.name ?? ""), at: r.at, url: r.url, since: good < 0 ? null : streak.at(-1)!.at, times: streak.length });
      }
      return out;
    }, { url: `https://github.com/${b.repo}/actions` });
  }
  /** What the repository contains. The architecture picture is drawn from this and from nothing else. */
  parts(code: string): Promise<Read<Parts>> {
    const b = business(code);
    return this.r.read(`parts/${code}`, "GitHub, files on the main branch", async () => {
      const t: string[] = (await this.github(b, "/git/trees/main?recursive=1")).tree.filter((x: J) => x.type === "blob").map((x: J) => String(x.path)), has = (re: RegExp) => t.filter((p) => re.test(p));
      const mig = has(/^supabase\/migrations\/.+\.sql$/).sort();
      return { migrations: mig.length, lastMigration: mig.at(-1)?.split("/").pop()?.replace(/\.sql$/, "") ?? "", functions: [...new Set(has(/^supabase\/functions\/[^_/][^/]*\/index\.\w+$/).map((p) => p.split("/")[2]))].sort(), api: has(/^functions\/.+\.\w+$/).length, pages: has(/\.(tsx|jsx|vue|html)$/).length, workflows: has(/^\.github\/workflows\/.+\.ya?ml$/).map((p) => p.split("/").pop()!), android: has(/(^|\/)AndroidManifest\.xml$/).length > 0, worker: has(/(^|\/)wrangler\.(jsonc?|toml)$/).length > 0, tests: has(/\.(test|spec)\.\w+$|_test\.\w+$/).length, files: t.length, jarvis: has(/^jarvis\/package\.json$/).length > 0 };
    }, { url: `https://github.com/${b.repo}`, hold: 600_000 });
  }
  /** Asks the live site `n` times. The first try also opens the connection, so the typical figure is the middle one. */
  site(code: string, n = 1): Promise<Read<{ ms: number[]; median: number; status: number | null }>> {
    const b = business(code);
    return this.r.read(`site/${code}/${n}`, "Measured from this device", async () => {
      if (!b.site) throw new Unavailable(`${b.name} has no public site on record`); const ms: number[] = []; let status: number | null = null;
      for (let i = 0; i < n; i++) { const p = await this.r.net.probe(b.site); ms.push(Math.round(p.ms)); status = p.status; }
      return { ms, median: median(n > 2 ? ms.slice(1) : ms), status };
    }, { url: b.site ?? undefined, hold: 45_000 });
  }
  /** Whether the database's front door answers. Without a key it says "not allowed", which still proves it is running. */
  database(code: string): Promise<Read<{ ms: number; status: number | null }>> {
    const b = business(code);
    return this.r.read(`db/${code}`, "Measured from this device", async () => { if (!b.db) throw new Unavailable(`No database is on record for ${b.name}`); const p = await this.r.net.probe(`https://${b.db}.supabase.co/auth/v1/health`); return { ms: Math.round(p.ms), status: p.status }; }, { hold: 45_000 });
  }
}
export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const median = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2)) : 0; };

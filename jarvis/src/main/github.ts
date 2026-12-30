// Reads and writes on GitHub through its public interface. Without a key it can read public repositories only.
export type Repo = { name: string; full: string };
type Item = { number: number; title: string; user?: { login: string }; html_url: string; pull_request?: object };
const NAME = /^[\w.-]+\/[\w.-]+$/;
export class GitHub {
  constructor(private token: () => string | null, private base = "https://api.github.com") {}
  get signedIn() { return !!this.token(); }
  private async api<T>(path: string, body?: object): Promise<T> {
    const t = this.token(); let r: Response;
    try { r = await fetch(`${this.base}/${path}`, { method: body ? "POST" : "GET", headers: { accept: "application/vnd.github+json", "user-agent": "orion-jarvis", "x-github-api-version": "2022-11-28", ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) }); } catch { throw new Error("I can't reach GitHub"); }
    if (r.status === 401) throw new Error("GitHub rejected the access key"); if (r.status === 429 || (r.status === 403 && (r.headers.get("x-ratelimit-remaining") === "0" || r.headers.has("retry-after")))) throw new Error(`GitHub has had too many requests from here. ${t ? "Try again later" : "An access key in settings raises the limit"}`);
    if (r.status === 403) throw new Error(t ? "GitHub doesn't allow that with this access key" : "GitHub refused that request");
    if (r.status === 404) throw new Error(t ? "GitHub has no such repository, or the key can't see it" : "GitHub shows no such public repository. A private one needs an access key in settings"); if (!r.ok) throw new Error(`GitHub answered with an error (${r.status})`);
    return r.json() as Promise<T>;
  }
  private check(full: string) { if (!NAME.test(full)) throw new Error("that isn't a repository name"); return full; }
  async repos(owner: string): Promise<Repo[]> { const l = await this.api<{ name: string; full_name: string; owner: { login: string } }[]>(this.signedIn ? "user/repos?per_page=100&sort=pushed" : `users/${encodeURIComponent(owner)}/repos?per_page=100&sort=pushed`); return l.map((r) => ({ name: r.name, full: r.full_name })); }
  async issues(full: string) { return (await this.api<Item[]>(`repos/${this.check(full)}/issues?state=open&per_page=50`)).filter((i) => !i.pull_request).map(pick); }
  async pulls(full: string) { return (await this.api<Item[]>(`repos/${this.check(full)}/pulls?state=open&per_page=50`)).map(pick); }
  async commits(full: string) { return (await this.api<{ sha: string; html_url: string; commit: { message: string; author?: { name: string; date: string } } }[]>(`repos/${this.check(full)}/commits?per_page=10`)).map((c) => ({ id: c.sha.slice(0, 7), title: c.commit.message.split("\n")[0].slice(0, 160), by: c.commit.author?.name ?? "", at: c.commit.author?.date ?? "", url: c.html_url })); }
  async builds(full: string) { return (await this.api<{ workflow_runs: { name: string; status: string; conclusion: string | null; head_branch: string; html_url: string; created_at: string }[] }>(`repos/${this.check(full)}/actions/runs?per_page=10`)).workflow_runs.map((r) => ({ name: r.name, status: r.status === "completed" ? r.conclusion ?? "finished" : "running", branch: r.head_branch, at: r.created_at, url: r.html_url })); }
  async createIssue(full: string, title: string) { const i = await this.api<Item>(`repos/${this.check(full)}/issues`, { title }); return (await this.api<Item>(`repos/${full}/issues/${i.number}`)).title === title ? pick(i) : null; }
}
const pick = (i: Item) => ({ number: i.number, title: i.title.slice(0, 160), by: i.user?.login ?? "", url: i.html_url });

/** The newest version of this app that was published, when it is newer than the running one. */
const REPO = "officialdawg25-ai/Orion-Ventures";
export const newer = (a: string, b: string) => { const [x, y] = [a, b].map((v) => v.split(".").map(Number)); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
export async function latest(base = "https://api.github.com"): Promise<{ version: string; url: string } | null> {
  const r = await fetch(`${base}/repos/${REPO}/releases?per_page=30`, { headers: { accept: "application/vnd.github+json", "user-agent": "orion-jarvis" }, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(`GitHub answered with an error (${r.status})`);
  // The repository publishes other things too.
  const v = ((await r.json()) as { tag_name: string; draft: boolean; prerelease: boolean }[]).filter((x) => !x.draft && !x.prerelease).map((x) => x.tag_name.match(/^jarvis-v(\d+\.\d+\.\d+)$/)?.[1]).filter((x): x is string => !!x).sort((a, b) => (newer(a, b) ? -1 : 1))[0];
  return v ? { version: v, url: `https://github.com/${REPO}/releases/tag/jarvis-v${v}` } : null;
}

# Executive Boardroom — Phase 0 infrastructure audit

Audit date: 2026-12-21. Scope: the Orion Ventures, AI Pulse Grow and Noctra Hours repositories, plus the Supabase, Cloudflare, GitHub and connector access that this build session could reach.

Labels:
- **VERIFIED** — I observed it directly in this session.
- **PARTIAL** — it exists, but it is incomplete or has not been exercised.
- **INFERRED** — it is likely, based on indirect evidence.
- **PROPOSED** — it is designed in this branch, but not live.
- **BLOCKED** — I could not check it from this session.

## 1. Repositories

| Item | Finding | Label |
|---|---|---|
| `Orion-Ventures` `main` | The DAWG 360° portfolio app (React/Vite and Supabase). It has the migrations `initial_portfolio_schema`, `harden_rls_auto_enable` and `venture_stage_gates`, and a CI job that runs the disposable-Postgres authorization suite. | VERIFIED |
| `Orion-Ventures` CI DB suite | Passes locally on PostgreSQL 16 before and after this branch's changes. | VERIFIED |
| `AI-Pulse-Grow` `main` | Contains only a README. | VERIFIED |
| `AI-Pulse-Grow` branch `foundation/phase-1-platform-baseline` | This is where the real Pulse platform lives, and the branch is **unmerged**. It has a canonical baseline migration (organizations, business DNA, prospects, campaigns, `ai_tasks`, `agent_runs`, `approval_requests`, `org_ai_budgets`, `ai_usage_events`, `ai_usage_reservations`, `audit_events`), plus the edge functions `pulse-intelligence` (12 specialists), `approval-control` and `business-dna-control`. | PARTIAL |
| `pulse-intelligence` specialists | Live calls depend on `ANTHROPIC_API_KEY` and on pricing configuration. I found no evidence of any live execution. **These specialists are not operational agents.** | PARTIAL |
| `AI-Pulse-Grow` branch `ccr-5c4be3e4-0rsxjm` | An Astro marketing site plus `docs/proposed/pulse-core-schema.sql`, which has not been applied. | PARTIAL |
| `Noctra-Hours-` | A Vite/React marketing site with Cloudflare Pages Functions (`enquiries`, `site-config`, `sitemap`, `robots`) and an enquiry rate-limit migration. | VERIFIED |
| Noctra live site | `https://noctra-hours.pages.dev` returns 200. `/api/site-config` reports `enquiryFormReady: false` with empty contact details, so **the enquiry pipeline is not live**. | VERIFIED |
| Noctra project/CRM, delivery, QA or client-portal system | No such system exists in any repository I could read. | VERIFIED (absent) |

## 2. Supabase

| Project ref | Source of the reference | Access from this session | Label |
|---|---|---|---|
| `blbtppjqbpcuoivvqqhe` | The Orion verification report | `get_project` → permission denied | BLOCKED |
| `bqfctpypxzlqojnyrpcf` | The Pulse worker's `SUPABASE_URL` and Pulse's audit notes. An earlier audit recorded the name "…'s Project", status INACTIVE, in an org labelled AI Pulse Grow. | permission denied | BLOCKED. **Ownership is ambiguous and must be confirmed by the account owner.** |
| `pcdwnspmeuihliergiei` | The Noctra README | permission denied | BLOCKED |

The Supabase connector in this session sees one unrelated project, so I did not touch it. The proxy also blocks network access to `*.supabase.co`. **No remote migration was applied, and no remote data was read.** Whether these three refs are separate projects, and who owns them, cannot be verified from here.

## 3. Cloudflare

| Item | Finding | Label |
|---|---|---|
| Workers on the account | `orion-ventures`, `noctra-hours`, `ai-pulse-grow-source-ingestion`, `dawg` and several unrelated workers | VERIFIED (listed) |
| `orion-ventures` worker | The repository's verification report says it returns "Hello world". I could not read its code in this session (tool error) or reach `workers.dev` (proxy). | INFERRED |
| `ai-pulse-grow-source-ingestion` | Bound to the R2 bucket `ai-pulse-grow-sources`, with `SUPABASE_URL` pointing to `bqfctpypxzlqojnyrpcf` | VERIFIED (configuration only) |
| D1 / KV | None exist | VERIFIED |

## 4. Agents, models and integrations

| Item | Finding | Label |
|---|---|---|
| Executive agents (Orion, Pulse, Noctra) | No executive agent existed anywhere before this branch. | VERIFIED (absent) |
| Model gateway key and pricing | No `ANTHROPIC_API_KEY` is visible to me. Pricing and budget values are not set. | BLOCKED |
| Email / WhatsApp / SMS / calendar delivery | Not connected to any of the three applications. Gmail and Google Calendar connectors exist in this build session only; they are not part of the product. | VERIFIED (absent) |
| Accounting, payments, CRM (HubSpot, etc.) | Not connected. | VERIFIED (absent) |
| Intercompany messaging between the three apps | Does not exist. The three applications do not share a database or an API. | VERIFIED (absent) |

## 5. Consequences for this build

1. The boardroom is built inside the Orion repository, as the holding company's operating system. It reuses Orion's existing authentication and portfolio membership. It adds no new auth, CRM, finance or project system.
2. Every executive is installed as **unconfigured**. An executive takes part only after the owner configures it **and** the server has a model key, model IDs, pricing and a non-zero budget. Unconfigured invitees are recorded as *unavailable*, never as attending.
3. Pulse and Noctra operational records stay in their own systems. The boardroom keeps its own company boundary (`companies` table). It delivers intercompany events only to a local outbox, marked `local_only`, until each company's endpoint is built and verified.
4. Acceptance tests A–G cannot be demonstrated against live infrastructure until the BLOCKED items above are resolved. See `OPERATIONS.md`.

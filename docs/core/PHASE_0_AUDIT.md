# Orion intelligence core — Phase 0 audit

Audit date: 29 December 2026. Method: read-only. The audit cloned the subsidiary repositories anonymously, listed Workers on the connected Cloudflare account, queried the Supabase projects the connected Supabase account can see, and made one HTTPS probe from the development sandbox. No subsidiary system was changed.

Classification:

- **VERIFIED**: observed working during the audit.
- **PARTIAL**: some parts were observed; others were not reachable.
- **INFERRED**: only configuration or naming suggests it.
- **PROPOSED**: not built.
- **BLOCKED**: access was refused.

## 1. Subsidiary inventory

| Subsidiary | Repository | Cloudflare Worker | Public application | Database | Classification |
|---|---|---|---|---|---|
| Orion Ventures (parent) | officialdawg25-ai/Orion-Ventures | `orion-ventures` exists | `orion-ventures.officialdawg25.workers.dev` (follows the account's pattern, not probed) | Supabase ref `blbtppjqbpcuoivvqqhe` in `supabase/config.toml`. The connected account has **no permission** on it | PARTIAL (database BLOCKED) |
| VYBE | officialdawg25-ai/Vybe (React + Capacitor + LiveKit) | `vybe` (R2 `vybe-private-media`) and `vybe-intelligence` (Workers AI, cron every minute) | `vybe.officialdawg25.workers.dev`. The sandbox's network refused this host, so it was not probed | Supabase `ukgtcungmisthtmknxni`, 122 migrations, edge functions (broadcast, livekit-*, email-send, maps…). Not accessible | PARTIAL |
| Learnora | officialdawg25-ai/Learnora- | `learnora` | `learnora.officialdawg25.workers.dev`, `learnora-staging.pages.dev` (not probed) | Supabase `gkloowmlfxfrwcxggnzl` ("Learnora"), **reachable** through the connected account, 96 migrations, functions learnora-ai, learnora-examiner, learnora-knowledge-ingest, livekit-token, family-tuition-checkout… | PARTIAL (database VERIFIED reachable) |
| Noctra Hours | officialdawg25-ai/Noctra-Hours- | `noctra-hours` | `noctra-hours.pages.dev` **answered HTTP 200 in 0.38 s** | `supabase/` folder; no project ref found | PARTIAL (site VERIFIED) |
| DAWG Clothing | officialdawg25-ai/dawg (React + Capacitor, 11 migrations, function delete-account) | `dawg` | workers.dev pattern only | No Supabase ref found | INFERRED |
| CozyWash | officialdawg25-ai/cozywash (React + Capacitor + TensorFlow, 313 migrations) | `cozywash` | `cozywash.officialdawg25.workers.dev` (not probed) | Supabase `nfqnklejvxoymbuqwxzu`. Not accessible | PARTIAL |
| Ocean Breeze | officialdawg25-ai/ocean-breeze- (worker.js, 6 migrations) | `ocean-breeze` | workers.dev pattern (not probed) | Supabase `rrvbhdpgcqhdlajlfnkd`. Not accessible | PARTIAL |
| AI Pulse Grow | officialdawg25-ai/AI-Pulse-Grow (README only) | `ai-pulse-grow-source-ingestion` | None found | None found | INFERRED |

Other Workers on the account are not subsidiaries: `tem-pub-and-grill` and `institutional-ai-terminal`. The account has no D1 databases and no KV namespaces.

## 2. Existing Orion capabilities (this repository)

| Capability | Status |
|---|---|
| Portfolio, membership roles (owner/admin/editor/viewer), RLS, audit trail | Implemented, tested locally and in CI |
| Executive Boardroom: executives, meetings, minutes, decisions, action items, L1–L4 approvals, budgets, model ledger, notifications | Implemented, tested locally and in CI. **The model gateway is not configured**, so no executive has ever answered |
| Group executives | CEO, CFO, COO, Strategy, Research & Intelligence (`group_intelligence`), Legal & Compliance (`group_risk`). **CTO and Communications were missing** and are added by this phase |
| Operating teams (7 departments × 5 agents per company) | Implemented, all unconfigured, tools not connected |

## 3. Credentials and permissions observed

- **Supabase connector:** sees only the Learnora project. `get_project` on Orion's ref returned "You do not have permission". The Management API host is blocked by the sandbox network. **BLOCKED.**
- **Cloudflare connector:** can list Workers and read their code. It cannot deploy from this session without approval.
- **GitHub:** push access only to Orion-Ventures, Noctra-Hours- and AI-Pulse-Grow. The other repositories were read anonymously.
- **Model provider key:** none configured for the edge function. **BLOCKED** until `ANTHROPIC_API_KEY` and the model names are set.
- **Financial systems** (banking, accounting, payments): none connected anywhere. The core reports no financial figures.

## 4. Security findings

These are the real Learnora advisor results, read through the connector:

- Leaked-password protection is disabled (WARN).
- 9 tables have RLS enabled but no policy (INFO): `ai_daily_totals`, `exam_item_keys`, `exam_paper_items`, `feature_credit_accruals`, `learner_login_attempts`, `livekit_webhook_events`, `roster_imports`, `visual_coverage_gaps`, `visual_reviews`. This is safe by default, but confirm it is intentional.
- 94 `SECURITY DEFINER` functions are executable by `authenticated` (WARN). Each needs review.

None of these were changed. They are recorded for the Group CTO, and changing them needs approval.

## 5. Missing integrations (PROPOSED)

- Per-subsidiary read-only reporting views (users, orders, bookings, revenue), exposed through a narrow, signed API that each subsidiary owns. Orion must not query their databases directly.
- Application logs and error rates (Cloudflare Workers analytics, Supabase logs).
- Deployment history (GitHub Actions or the Cloudflare deployments API).
- Accounting and banking, with read-only scopes and owner approval.
- Email and calendar, for the Communications executive.
- Native Android: the subsidiaries use Capacitor, and Orion could too. The command centre is responsive and works in Android Chrome today.

## 6. Risks

- Subsidiary data is spread across six Supabase projects, two with no reference found. Merging them would breach the separation rule, so the core holds only metadata and health.
- workers.dev URLs are inferred from the account's naming pattern. Each becomes VERIFIED only after a successful probe from the deployed function.
- "J.A.R.V.I.S." is a fictional AI from Marvel's films. The display name is configurable. Consider a distinct name before showing it to customers or partners.

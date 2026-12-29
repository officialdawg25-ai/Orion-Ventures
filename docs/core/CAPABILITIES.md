# Orion intelligence core — capability classification

As of 29 December 2026, on branch `claude/brave-ptolemy-wykieb`. "Verified" means tested in this repository's local and CI suites. Nothing is deployed.

| Capability | Classification | Evidence |
|---|---|---|
| Subsidiary registry (8 companies) with audit-sourced infrastructure | IMPLEMENTED AND VERIFIED | `test-db-core.sql`: install, idempotency, unknown health by default |
| CTO and Communications executives | IMPLEMENTED AND VERIFIED | Installed unconfigured, including into an existing boardroom |
| Intent routing to executives, follow-up focus, subsidiary detection | IMPLEMENTED AND VERIFIED | `src/core/core.test.ts`, using the prompt's example phrases |
| Answers from records (briefing, situation, technical, approvals, alerts, capability, coordination, memory, refusals) | IMPLEMENTED AND VERIFIED | Unit tests, plus output from real local database functions |
| Grounded model answers | IMPLEMENTED BUT NOT FULLY VERIFIED | Prompt and output validation are unit-tested. Never run against a live model: the gateway is not configured |
| Financial answers | IMPLEMENTED AND VERIFIED (as a refusal) | No financial system is connected, and the core says so |
| Legal analysis labelled as not legal advice | IMPLEMENTED AND VERIFIED | Unit test |
| Health probes, classification, backoff, SSRF guard | IMPLEMENTED BUT NOT FULLY VERIFIED | Unit- and database-tested. Not run from a deployed function. Only `noctra-hours.pages.dev` was probed, from the sandbox (HTTP 200) |
| Deduplicated, escalating alerts with notifications | IMPLEMENTED AND VERIFIED | Database tests |
| Record scans (overdue tasks, stale approvals) | IMPLEMENTED AND VERIFIED | Database tests |
| Daily, weekly and monthly briefings | IMPLEMENTED AND VERIFIED | Database tests and the rendered Reports view |
| Scheduled cycle (probes, scans, briefings) | PARTIALLY IMPLEMENTED | Endpoint and functions exist. The pg_cron schedule is documented, not enabled |
| Corporate memory with sensitivity, retention, versioning, no-secrets check | IMPLEMENTED AND VERIFIED | Database tests |
| Proposals → boardroom tasks with approval at L3+ | IMPLEMENTED BUT NOT FULLY VERIFIED | Server path type-checked, UI tested. The edge function was not run end to end |
| Suspend all agents | IMPLEMENTED BUT NOT FULLY VERIFIED | Uses the existing agent policies. Not run end to end |
| Autonomy levels L1–L3 | IMPLEMENTED AND VERIFIED (settings and guards) | Only the owner may set L3. L3 adds no execution powers beyond the scheduled cycle |
| Command Centre UI (six views, dark graphite) | IMPLEMENTED AND VERIFIED | Component tests and screenshots against a stubbed backend |
| Voice: recognition, speech, interruption, wake word, rate, voice, language | IMPLEMENTED BUT NOT FULLY VERIFIED | Consent and microphone start are tested in jsdom. Not tested with a real microphone |
| Android | PARTIALLY IMPLEMENTED | Responsive web works in Android Chrome. A native shell is PROPOSED |
| Subsidiary business metrics (users, orders, revenue) | PROPOSED | Needs per-subsidiary read-only APIs |
| Logs and deployment history | PROPOSED | |
| Email and calendar for Communications | PROPOSED | |
| Orion production database | BLOCKED | The connected Supabase account has no permission on `blbtppjqbpcuoivvqqhe` |
| Model gateway | BLOCKED | No provider key is configured |

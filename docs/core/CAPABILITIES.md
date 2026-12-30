# Rigel (Orion intelligence core) — capability classification

As of 30 December 2026. "Verified" means tested in this repository's local and CI suites, which use stand-ins for
sign-in, the model, Twilio, GitHub and the company endpoints. **Orion's production database is not deployed.**

| Capability | Classification | Evidence |
|---|---|---|
| Subsidiary registry (8 companies) with audit-sourced infrastructure | IMPLEMENTED AND VERIFIED | `test-db-core.sql`: install, idempotency, unknown health by default |
| CTO and Communications executives | IMPLEMENTED AND VERIFIED | Installed unconfigured, including into an existing boardroom |
| Intent routing to executives, follow-up focus, subsidiary detection | IMPLEMENTED AND VERIFIED | `src/core/core.test.ts`, using the prompt's example phrases |
| Answers from records (briefing, situation, technical, approvals, alerts, capability, coordination, memory, refusals) | IMPLEMENTED AND VERIFIED | Unit tests, plus output from real local database functions |
| Grounded model answers | IMPLEMENTED BUT NOT FULLY VERIFIED | Run end to end through the real edge function, PostgREST and Postgres (`test-e2e-core.sh`) with a stand-in provider: budget, ledger, invented evidence dropped, approval floor, failure fallback. Never run against a live model |
| Financial answers | IMPLEMENTED AND VERIFIED (as a refusal) | No financial system is connected, and the core says so |
| Legal analysis labelled as not legal advice | IMPLEMENTED AND VERIFIED | Unit test |
| Health probes, classification, backoff, SSRF guard | IMPLEMENTED BUT NOT FULLY VERIFIED | Unit- and database-tested. Not run from a deployed function. Only `noctra-hours.pages.dev` was probed, from the sandbox (HTTP 200) |
| Deduplicated, escalating alerts with notifications | IMPLEMENTED AND VERIFIED | Database tests |
| Record scans (overdue tasks, stale approvals) | IMPLEMENTED AND VERIFIED | Database tests |
| Daily, weekly and monthly briefings | IMPLEMENTED AND VERIFIED | Database tests and the rendered Reports view |
| Scheduled cycle (probes, builds, reports, scans, briefings, notifications, calls) | IMPLEMENTED BUT NOT FULLY VERIFIED | Cycle run end to end. The pg_cron job (`supabase/ops/enable-cycle.sql`) is created by the deploy workflow and has not run |
| Corporate memory with sensitivity, retention, versioning, no-secrets check | IMPLEMENTED AND VERIFIED | Database tests |
| Proposals → boardroom tasks with approval at L3+ | IMPLEMENTED AND VERIFIED (locally) | Run end to end through the real edge function, PostgREST and Postgres (`test-e2e-core.sh`), including refusal for a viewer and approval for intercompany work |
| Suspend all agents | IMPLEMENTED AND VERIFIED (locally) | Run end to end through the real edge function, PostgREST and Postgres (`test-e2e-core.sh`) |
| Autonomy levels L1–L3 | IMPLEMENTED AND VERIFIED (settings and guards) | Only the owner may set L3. L3 adds no execution powers beyond the scheduled cycle |
| Command Centre UI (six views, dark graphite) | IMPLEMENTED AND VERIFIED | Component tests and screenshots against a stubbed backend |
| Voice: recognition, speech, interruption, wake word, rate, voice, language | IMPLEMENTED BUT NOT FULLY VERIFIED | Consent and microphone start are tested in jsdom. Not tested with a real microphone |
| Android and desktop | IMPLEMENTED BUT NOT FULLY VERIFIED | Installable web app (manifest, service worker). Not tried on a physical phone. A native app is PROPOSED |
| Revenue and other company figures (VYBE, Learnora, DAWG, CozyWash, Ocean Breeze; all finances) | PROPOSED | No endpoint or financial system connected |
| Outbound and inbound phone calls, PIN, keypad approval, spoken questions | IMPLEMENTED BUT NOT FULLY VERIFIED | End to end with signed stand-in Twilio requests. No real call has been placed |
| Push notifications | IMPLEMENTED BUT NOT FULLY VERIFIED | Registration and sending code. No notification has reached a device |
| Build status per company, alerts that clear themselves | IMPLEMENTED BUT NOT FULLY VERIFIED | End to end against a stand-in GitHub |
| Company-reported figures (Noctra Hours, AI Pulse Grow) | IMPLEMENTED BUT NOT FULLY VERIFIED | Both endpoints written; Rigel's reader tested against a stand-in. Not switched on |
| Execution: approved action to GitHub issue | IMPLEMENTED BUT NOT FULLY VERIFIED | End to end against a stand-in GitHub: approval required, never twice |
| Rate limit, model circuit breaker, burst handling, backup and restore | IMPLEMENTED AND VERIFIED (locally) | End-to-end and restore drill in CI |
| One-step production deploy | IMPLEMENTED BUT NOT FULLY VERIFIED | `deploy-rigel.yml` has never run |
| Application logs, database load | PROPOSED | |
| Email and calendar for Communications | PROPOSED | |
| Orion production database | BLOCKED | The connected Supabase account has no permission on `blbtppjqbpcuoivvqqhe` |
| Model gateway | BLOCKED | No provider key is configured |

## End-to-end run

`bash .github/scripts/test-e2e-core.sh` against an empty, disposable Postgres with `postgrest` and `deno` installed.
The database, API layer and both edge functions are real. It has found and led to fixes for: model prices written as
the operations guide describes blocking every model call; a failed model call reported as "not configured"; and a
rate limit that a simultaneous burst could pass.

See `docs/rigel/DEPLOY.md` and `docs/rigel/INTEGRATIONS.md`.

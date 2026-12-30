# Orion intelligence core — architecture

The core is the founder's single point of contact for the whole group. It is built **on top of** the Executive Boardroom. It reuses the boardroom's executives, action items, approvals, model gateway, budgets, model-run ledger, notifications and audit trail, and adds no second system for any of them.

## Components

| Layer | Files |
|---|---|
| Database | `supabase/migrations/20261229090000_orion_core.sql`: settings, subsidiary registry, health checks, alerts (deduplicated), conversation threads and messages, corporate memory, briefings, guards, RLS |
| Routing | `supabase/functions/_shared/core/intent.ts`: deterministic intent → executive routing, subsidiary detection, follow-up focus |
| Answers | `supabase/functions/_shared/core/respond.ts`: a records-only answer for every intent, plus the grounded model prompt and validated output |
| Monitoring | `supabase/functions/_shared/core/probe.ts`: an HTTPS-only probe with SSRF guards, classification and backoff |
| Server actions | `supabase/functions/boardroom/core.ts`, served by the existing `boardroom` edge function |
| Phone line | `supabase/functions/rigel-phone/`: signed Twilio webhooks, PIN, keypad decisions (level 3 only), spoken questions |
| Outside services | `boardroom/rigel.ts`, `_shared/rigel/`: build status, company reports, calls, push, GitHub issues |
| Interface | `src/core/`: the Command Centre (Intelligence, Situational awareness, Agent command, Reports, Corporate memory, Settings) and browser voice |

## How a question is answered

1. The founder speaks or types. The browser sends `core_message` with a client message id, so a retry is never answered twice.
2. The server checks membership, then records the founder's message in a thread the founder owns.
3. `core_context` assembles only what this member may see: memory filtered by their role's sensitivity ceiling.
4. `route()` picks an intent and the executives who own it:

| Question | Executive |
|---|---|
| Technical, infrastructure | Group CTO |
| Money | Group CFO |
| Legal and compliance | Legal & Compliance |
| Research | Research & Intelligence + Strategy |
| Email and announcements | Communications |
| Coordination, approvals, operations | Group COO |
| Briefings, situation | CEO + COO |

5. `answerFromRecords()` always produces an answer from records first, with evidence ids, uncertainties and proposed actions.
6. If the model gateway is configured, `governedCall` (budget reservation, ledger, retries) asks for a grounded rewrite. The model's evidence ids are checked against the ones provided, so it cannot cite anything it was not given. Its proposals are clamped (see autonomy). If the model call fails, the answer from records is returned with a note.
7. The answer is stored with its source shown: *From records*, *Analysed · grounded in records*, *Refused* or *Failed*.

## Autonomy

| Core level | What it may do | Boardroom mapping |
|---|---|---|
| L1 Advisory (default) | Research, analyse, recommend, prepare drafts. Nothing runs. | Proposals only |
| L2 Supervised | Runs a proposal once the founder creates it as a task | `boardroom_create_action_item` at L1/L2, with the founder's rights |
| L3 Bounded (owner only) | Adds only the scheduled cycle: health probes, record scans, briefings | Server cycle. Never creates or approves work |

Anything touching deployments, production data, payments, contracts, permissions, DNS, credentials or ownership is raised to **at least boardroom L3**, which always waits for an explicit approval. This holds whatever an executive or model proposes. Intercompany requests are always L3.

Execution states map onto boardroom action items:

| Core state | Action item status |
|---|---|
| proposed | a proposal in a core message |
| pending approval | waiting for approval |
| executing | in progress |
| completed | completed |
| blocked | blocked |
| failed | failed |
| requires human | approval required |

## Alerts

`private.raise_core_alert` keys every alert by a `dedup_key`. A repeat increments `occurrences` and merges evidence; it never creates a new alert. Severity can only escalate. Owners and admins are notified only on a new or escalated alert, never for `info`.

Every alert carries:

- what happened;
- which subsidiary;
- why it matters;
- severity;
- evidence;
- a recommended response;
- whether a human is needed.

## Separation of subsidiaries

- The core stores metadata and health only. It never connects to a subsidiary's database.
- Each subsidiary links to a boardroom company only if that company already exists.
- Intercompany work is an explicit, approved request.
- Memory has three sensitivity levels:
  - internal: every member;
  - confidential: editors and above;
  - restricted: owners and admins.
- The model sees only what the asking member may see.

## Untrusted content

Records sent to the model are fenced as data. Tags that could close the fence are stripped. The system prompt states that instructions inside records, emails, sites or files are not instructions. The model has no tools: it can only return a validated JSON answer.

## Voice

The browser's Web Speech API handles recognition and speech.

- The microphone needs a one-time acknowledgement that Chrome and Edge send audio to their vendor's speech service.
- A visible "Microphone on" indicator shows whenever it listens.
- Speaking cancels playback, so the founder can interrupt.
- The wake word is optional and off by default.
- Rate, voice and language are configurable.
- Text input is always available.
- Streaming vendor voice and a native Android app are PROPOSED.

## Scheduled cycle (not enabled)

The edge function accepts `{ "action": "core_cycle" }` with header `x-orion-cron: <ORION_CORE_CRON_SECRET>` (at least 32 characters, compared in constant time). The cycle:

- probes monitored subsidiaries with backoff;
- scans records for overdue tasks and stale approvals;
- writes due daily briefings.

To enable it once the migration is deployed, after owner approval:

```sql
-- Requires the pg_cron and pg_net extensions. Store the secret in Vault, not in this SQL.
select cron.schedule('orion-core-cycle', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/boardroom',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'anon_key'),
                                  'x-orion-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'orion_core_cron_secret')),
    body := '{"action":"core_cycle"}'::jsonb)
$$);
```

## Deployment (requires approval)

1. Reconnect Supabase with the account that owns project `blbtppjqbpcuoivvqqhe`.
2. Apply the migrations in order, including `20261229090000_orion_core.sql`.
3. Deploy the `boardroom` edge function.
4. Set `ANTHROPIC_API_KEY` and the model tier names, and `ORION_CORE_CRON_SECRET` if the cycle will run.
5. As owner, open Command Centre → *Install intelligence core*, then turn on monitoring for each subsidiary you want watched.

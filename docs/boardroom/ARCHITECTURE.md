# Executive Boardroom — architecture and delivery plan

## 1. Shape

```
Browser (React, anon key + user JWT)
  │  reads: RLS-scoped selects          writes: founder-only RPCs / founder messages
  ▼
Supabase Postgres  ◄──── service role ────  Edge function `boardroom` (Deno)
  companies, executive_agents, meetings,          │  governedCall(): tier → model → price →
  meeting_messages, minutes, decisions,           │  budget reservation → call (timeout, bounded
  action_items, approvals, task_executions,       │  retries) → strict JSON parse → settle → log
  agent_model_runs, ai_budgets, notifications,    ▼
  intercompany_events (outbox)               Anthropic Messages API (server-side only)
```

- **One system of record.** The boardroom is a module of the Orion app. It reuses Supabase Auth and portfolio membership (`portfolio_memberships`), so roles are owner, admin, editor or viewer.
- **Agents never write directly.** An agent's speech enters the database only through the edge function, which uses the service role. Triggers stop the service role from writing as the founder, approving decisions, approving L3+ work, or verifying its own executions.
- **The browser never holds a model key.** The function fails closed, with an explicit notice, when the key, model IDs or pricing are missing.

## 2. Agent identity and company boundaries

- `agent_role_catalog` defines 25 roles across three companies, with their reporting lines (`orion.*`, `pulse.*`, `noctra.*`).
- `boardroom_install_group` turns the catalogue into `executive_agents` rows with `configuration_status = 'unconfigured'`.
- `boardroom_agent_context(agent, meeting)` is the only way an agent receives records:
  - an **operating** company's agent receives its own company's open items and decisions;
  - a **holding** (Orion) agent receives summaries for all companies;
  - when a meeting is given, the agent must be an *invited* participant.
- Every record carries a `company_id`.
- Pulse agents cannot see Noctra's records, and Noctra agents cannot see Pulse's records, unless the record is explicitly shared through a meeting the agent was invited to.

## 3. Meeting orchestration (bounded)

`runMeetingTurn` (`supabase/functions/_shared/boardroom/orchestrator.ts`) runs a meeting turn in this order:

1. **Duplicate check.** Each founder message produces at most one turn: the `idempotency_key` is unique.
2. **Round 1: independent assessments.** All available invitees respond in parallel, at most 5 at a time and at most 15 participants. Each agent's response follows a JSON schema: position, reasoning, risks, recommendations, assumptions, questions, confidence and a proposed authority level.
3. **Rounds 2…N: challenge.** These run only when at least two executives contributed. N is between 1 and 3 and is set per meeting. Each executive sees the others' positions and must agree, challenge or refine. The rounds stop early on convergence.
4. **Synthesis.** A coordinator synthesises the discussion. The Group CEO acts as coordinator if available, otherwise a company CEO. The synthesis writes versioned minutes and *proposes* decisions (`board_decisions.status = 'proposed'`) and action items.
5. **Between steps.** Cancellation is checked between every step. A per-agent failure becomes a visible `failure_notice` message. It is never silently dropped, and it never becomes fabricated speech.

Safeguards:
- `meeting_messages_one_per_agent_round` is a unique index that stops an executive from speaking twice in the same round.
- Near-identical contributions are suppressed by content fingerprint.
- Every model call is a row in `agent_model_runs`, recording the model, tokens, cost, latency and status.

## 4. Governance: authority levels

| Level | Meaning | Gate |
|---|---|---|
| L1 | Read and analyse | none |
| L2 | Draft and propose | none (output is only a proposal) |
| L3 | Operational change, external communication, spend within cap | `approval_requests`: owner/admin |
| L4 | Bank transfers, borrowing, ownership, legal agreements, material strategy | founder (portfolio owner) only |

These rules are enforced in database triggers, not only in the UI:
- An L3+ action item cannot become `accepted` or `in_progress` without an approved approval.
- A decision can be approved, rejected or deferred only by an owner or admin person; L4 decisions only by the owner.
- An action item can be `completed` only with a **succeeded and human-verified** `task_executions` row.

## 5. Agent operational status

The view `agent_operational_status` derives an agent's status from records. Nothing self-reports a status.

| Status | Derived from |
|---|---|
| OFFLINE | Unconfigured, suspended or unavailable |
| EXECUTING | Only while a `task_executions` row is `running` |
| THINKING | While a model run is open |
| ERROR | The latest run failed |
| BLOCKED | A blocked assigned item exists |
| WAITING | An item awaiting approval exists |
| ONLINE / IDLE | Otherwise |

## 6. Intercompany event protocol

`intercompany_events` is a transactional outbox.

**Fields:**
- `event_type`: 17 types — `pulse.*`, `noctra.*`, `orion.meeting.scheduled`, `orion.decision.approved`, `orion.task.assigned`, `orion.task.completed`, `orion.approval.required`, `orion.risk.detected`;
- source and target company;
- the payload, which contains references only and no personal data;
- an `idempotency_key`, which is unique;
- `delivery_status`: `local_only | pending | delivered | failed | dead_lettered`.

**Behaviour today:**
- Events are written in the same transaction as the change that caused them.
- They are **not delivered** anywhere. Pulse and Noctra expose no receiving endpoint, so they stay `local_only`.

**Next step:** a delivery worker that signs each event with a shared secret per company (HMAC), retries with backoff, and moves events to `dead_lettered` after N failures. Each receiver must treat the payload as untrusted input.

## 7. Prompt-injection posture

- Records and transcripts are wrapped in `<records>` and `<transcript>` blocks. The system prompt declares them untrusted data.
- Output must match a strict JSON schema. Invalid output is rejected and logged; it is never displayed as speech.
- Agents have no tools that act on the outside world. Only three internal tools are implemented: read scoped context, propose a decision, and propose an action item. The other tools in the catalogue carry `implemented = false` and a dependency note.

## 8. POPIA notes

- Purpose limitation: boardroom records hold business deliberation. Client personal information stays in the operating company's system and is referenced by ID only.
- Minimality: event payloads carry only references.
- Credentials: none are stored in conversation records. The schema has no secret columns, and the edge function holds keys in its environment only.
- Access is per portfolio membership through RLS. Private executive conversations are visible only to their creator.
- An operator should still set and document a retention period for transcripts, and decide whether model providers process data outside South Africa before configuring the gateway.

## 9. Phases and acceptance

| Phase | Scope | State |
|---|---|---|
| 0 | Audit | Done (`PHASE_0_AUDIT.md`) |
| 1 | Schema, RLS, governance triggers, budget RPCs | Built; passes the local disposable-Postgres suite; **not applied remotely** |
| 2 | Executive directory, unconfigured roster, private conversations | Built (UI + function); needs a live gateway to answer |
| 3 | Scheduler, templates, reminders, reschedule/cancel | Built; reminder dispatch needs `pg_cron` on the remote project |
| 4 | Multi-agent meeting orchestration and minutes | Built; unit-tested with a scripted model; not run live |
| 5 | Decision register, action items, approvals | Built and DB-tested |
| 6 | Task execution engine | Records and verification only; **no worker executes tasks yet** |
| 7 | Intercompany events | Outbox only (`local_only`) |
| 8 | Agent Operations Centre | Built (derived status, model-run log) |
| 9 | Notifications | In-app only; email/WhatsApp marked "not connected" |

Acceptance scenarios A–G count as met only when run against the deployed function and a staging database with a real model key. No scenario has met that bar yet.

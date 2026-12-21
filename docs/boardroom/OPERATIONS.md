# Executive Boardroom: operations and deployment

None of the steps below has been carried out. Each needs the owner's explicit approval, and should be done on a Supabase staging branch before production.

## 1. Apply the migration (staging first)

1. Confirm which Supabase project is Orion's, and who owns it. `blbtppjqbpcuoivvqqhe` is the ref recorded in the verification report.
2. Create a staging branch, then apply the migrations in order. `20261221090000_executive_boardroom.sql` must come after `venture_stage_gates`, and `20261222090000_operating_teams.sql` must come after the boardroom migration.
3. Run the Supabase security and performance advisors, and resolve any findings.
4. Run the boardroom suite on the staging DB. It is `.github/scripts/test-db-boardroom.sql`, and needs a disposable copy because it creates fixtures.

## 2. Deploy the edge function

```sh
supabase functions deploy boardroom --project-ref <orion-ref>
```

Function secrets. Set these with `supabase secrets set`. Never put them in `VITE_*` variables.

| Name | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Model gateway key (server-side only) |
| `BOARDROOM_MODEL_ROUTINE` / `_STANDARD` / `_COMPLEX` | Model IDs for each tier |
| `BOARDROOM_PRICING_JSON` | `{"<model id>": {"input_per_mtok": n, "output_per_mtok": n}}`. Calls to a model with no price entry are refused |
| `BOARDROOM_CALL_TIMEOUT_MS` | Optional, per-call timeout |
| `BOARDROOM_FALLBACK_MODEL_PREFIXES` | Optional, comma-separated model-ID prefixes that support the server-side refusal-fallback beta |
| `APP_ORIGIN` | Allowed CORS origin of the deployed app |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided by the platform.

## 3. Budget

`ai_budgets.monthly_cap_usd` defaults to **0**, with `hard_stop = true`. Until the owner sets a cap, every model call is refused and recorded as `budget_blocked`. Each call reserves its estimated cost before it runs, and settles to the actual cost afterwards.

## 4. Reminders

`private.dispatch_due_meeting_reminders()` creates in-app notifications for reminders that are due. Schedule it on the remote project:

```sql
select cron.schedule('boardroom-reminders', '* * * * *', $$select private.dispatch_due_meeting_reminders()$$);
```

Morning pages for the operating teams:

```sql
select cron.schedule('growth-morning-briefs', '5 * * * *', $$select private.generate_due_morning_briefs()$$);
```

The email, WhatsApp and SMS channels are marked `failed: channel not connected` until a delivery integration exists and has been verified.

## 5. Configuring an executive

Configuration happens in the Executives tab and is owner/admin only. Set the executive to **configured** and **available**. Only then can it attend meetings or answer private conversations. Configuring an executive does not grant tools: grants live in `agent_tool_grants`, and only implemented tools can be granted.

## 6. Live acceptance checklist (to run after deployment)

- [ ] A: Schedule a Group Strategy meeting with configured executives. Each executive contributes once per round, and the minutes and proposed decisions appear.
- [ ] B: Invite an unconfigured executive. It is shown as unavailable, with its supervisor suggested as the alternative.
- [ ] C: Set the budget cap to 0. The turn stops with a `budget_blocked` notice and no executive speech appears.
- [ ] D: An L3 action item waits for approval and cannot start before it is approved.
- [ ] E: A task cannot be completed without a verified successful execution.
- [ ] F: A Pulse executive's context contains no Noctra records.
- [ ] G: Resending the same founder message does not start a second discussion turn.
- [ ] H: A configured Pulse operator, run with rules written, puts drafts on the approval desk. Nothing is posted until an owner approves and records the live URL.
- [ ] I: A Pulse operator's context contains no Noctra content, leads or outcomes.

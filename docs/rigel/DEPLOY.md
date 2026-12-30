# Putting Rigel into production

Everything is done from GitHub. Never paste any of these values into a chat.

## Already in place (30 December 2026)
The Orion project has every migration, the `boardroom` and `rigel-phone` functions and the `orion-core-cycle` job.
The schedule's secret and the push-notification keys were generated inside the database vault; nobody needs to copy them.
The site's public database values are in `.env.production`.

## 1. Create the founder account
1. Supabase → Orion project → Authentication → URL configuration: set *Site URL* to
   `https://orion-ventures.officialdawg25.workers.dev`, so confirmation emails lead back to the site.
2. Open the site, sign up, confirm the email, create your portfolio.
3. Command centre → Install intelligence core.

## 2. Mark your portfolio as the trusted one
Anyone can sign up and make their own portfolio, so no portfolio may use the server's keys until you list it.
In Supabase → SQL editor, after checking it returns only your portfolio:

```sql
insert into private.trusted_portfolios (portfolio_id)
select p.id from public.portfolios p join auth.users u on u.id = p.created_by where u.email = '<your sign-in email>';
```

## 3. Add the keys for the services you want
Supabase → Orion project → Edge Functions → Secrets. Never paste a value into a chat.

| Name | Needed for | Where it comes from |
|---|---|---|
| `ANTHROPIC_API_KEY` | analysis | Claude console |
| `BOARDROOM_MODEL_ROUTINE`, `_STANDARD`, `_COMPLEX` | analysis | for example `claude-haiku-5-5`, `claude-sonnet-5-6`, `claude-opus-5-6` |
| `BOARDROOM_PRICING_JSON` | analysis | `{"<model id>": {"input": n, "output": n}}`, current published US dollars per million tokens |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | phone calls | Twilio console; buy a voice-capable number |
| `GITHUB_TOKEN` | build status, issues | GitHub fine-grained token on the company repositories: Checks and Contents read, Issues read and write |
| `ORION_STATUS_<CODE>_URL` / `_TOKEN` | company figures and sales | see INTEGRATIONS.md |
| `SUPABASE_LOGS_TOKEN`, `ORION_LOG_<CODE>_REF` | error logs | see INTEGRATIONS.md |
| `RESEND_API_KEY`, `RIGEL_EMAIL_FROM` | email | see INTEGRATIONS.md |
| `RIGEL_CALENDAR_ICS_URL` | calendar | see INTEGRATIONS.md |

## 4. In the app
1. Executive Boardroom → configure the executives and set the monthly AI budget (it starts at nothing, so no model is called until you do).
2. Settings → Phone calls: your number and a PIN, then **Call me now**.
3. Settings → Notify me on this device. On Android, first choose *Add to Home screen*.
4. Situational awareness → turn on monitoring per company.

## Redeploying after a code change
Actions → **Deploy Rigel** → Run workflow (needs the repository secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_URL`
and `SUPABASE_ANON_KEY`). Run it once with *dry run* ticked, read the migration list, then run it unticked.

## 5. So you can ring Rigel
In Twilio, set the number's *A call comes in* webhook to `https://<project-ref>.supabase.co/functions/v1/rigel-phone` (HTTP POST).

## Costs and limits
Twilio bills per minute and for the number; the model bills per use within your budget cap. Rigel rings at most
six times a day (adjustable), at most one call per five-minute cycle, and holds non-critical calls in quiet hours.

## Turning it off
`select cron.unschedule('orion-core-cycle');` stops all automatic work and calls.

Android app: see ANDROID.md.

# Putting Rigel into production

Everything is done from GitHub. Never paste any of these values into a chat.

## 1. Repository secrets and variables
Orion-Ventures → Settings → Secrets and variables → Actions.

| Name | Kind | Needed for | Where it comes from |
|---|---|---|---|
| `SUPABASE_ACCESS_TOKEN` | secret | required | Supabase → Account → Access tokens |
| `SUPABASE_DB_URL` | secret | required | Orion project → Connect → Session pooler connection string, with the database password |
| `SUPABASE_ANON_KEY` | secret | required | Orion project → API keys |
| `ANTHROPIC_API_KEY` | secret | analysis | Claude console |
| `BOARDROOM_MODEL_ROUTINE`, `_STANDARD`, `_COMPLEX` | variable | analysis | for example `claude-haiku-5-5`, `claude-sonnet-5-6`, `claude-opus-5-6` |
| `BOARDROOM_PRICING_JSON` | variable | analysis | `{"<model id>": {"input_per_mtok": n, "output_per_mtok": n}}` using current published prices |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | secret | phone calls | Twilio console; buy a voice-capable number |
| `RIGEL_GITHUB_TOKEN` | secret | build status, issues | GitHub fine-grained token on the company repositories: Checks and Contents read, Issues read and write |
| `VAPID_SUBJECT` | variable | notifications | `mailto:` address that push services may contact |
| `ORION_STATUS_<CODE>_URL` / `_TOKEN` | variable / secret | company figures and sales | see INTEGRATIONS.md |
| `RIGEL_LOGS_TOKEN` | secret | error logs | see INTEGRATIONS.md |
| `RESEND_API_KEY`, `RIGEL_EMAIL_FROM` | secret / variable | email | see INTEGRATIONS.md |
| `RIGEL_CALENDAR_ICS_URL` | secret | calendar | see INTEGRATIONS.md |

## 2. Deploy
Actions → **Deploy Rigel** → Run workflow. Run it once with *dry run* ticked, read the migration list, then run it unticked.

## 3. The website
In Cloudflare → `orion-ventures` → Settings → Build variables, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then redeploy.

## 4. In the app, signed in as the owner
1. Command centre → Install intelligence core.
2. Executive Boardroom → configure the executives and set the monthly AI budget (it starts at nothing, so no model is called until you do).
3. Settings → Phone calls: your number and a PIN, then **Call me now**.
4. Settings → Notify me on this device. On Android, first choose *Add to Home screen*.
5. Situational awareness → turn on monitoring per company.

## 5. So you can ring Rigel
In Twilio, set the number's *A call comes in* webhook to `https://<project-ref>.supabase.co/functions/v1/rigel-phone` (HTTP POST).

## Costs and limits
Twilio bills per minute and for the number; the model bills per use within your budget cap. Rigel rings at most
six times a day (adjustable), at most one call per five-minute cycle, and holds non-critical calls in quiet hours.

## Turning it off
`select cron.unschedule('orion-core-cycle');` stops all automatic work and calls.

Android app: see ANDROID.md.

# Connecting a company to Rigel

Rigel never opens a company's database. Each company can publish a small read-only address that Rigel reads
every five minutes:

```
GET <url>    Authorization: Bearer <token of 32+ characters>
{ "generated_at": "2026-12-30T08:00:00Z",
  "metrics": [{ "key": "enquiries_new", "label": "New enquiries", "value": 3, "unit": "" }],
  "issues":  [{ "key": "enquiries_waiting", "severity": "warning", "title": "…", "detail": "…" }] }
```

Counts only, no personal data. An issue raises an alert and clears itself when it is no longer reported.

| Company | Function address | To switch on |
|---|---|---|
| Noctra Hours | `https://noctra-hours.pages.dev/api/orion-status` | Set `ORION_STATUS_TOKEN` (and the Supabase variables) on the Pages project |
| AI Pulse Grow | `https://<pulse-ref>.supabase.co/functions/v1/orion-status` | Deploy the `orion-status` function with its `ORION_STATUS_TOKEN` secret |
| VYBE | `https://ukgtcungmisthtmknxni.supabase.co/functions/v1/orion-status` | In that repository: add secrets `SUPABASE_ACCESS_TOKEN` and `ORION_STATUS_TOKEN`, run **Deploy Orion status** |
| Learnora | `https://gkloowmlfxfrwcxggnzl.supabase.co/functions/v1/orion-status` | Same |
| DAWG Clothing | `https://<dawg-ref>.supabase.co/functions/v1/orion-status` | Same; give the workflow the project ref |
| CozyWash | `https://nfqnklejvxoymbuqwxzu.supabase.co/functions/v1/orion-status` | Same |
| Ocean Breeze | `https://rrvbhdpgcqhdlajlfnkd.supabase.co/functions/v1/orion-status` | Same |

Then, in Orion, set the variable `ORION_STATUS_<CODE>_URL` and the secret `ORION_STATUS_<CODE>_TOKEN` (the same
token). Codes: `NOCTRA`, `PULSE`, `VYBE`, `LEARNORA`, `DAWG`, `COZYWASH`, `OCEAN_BREEZE`. Use a different token
for each company (`openssl rand -hex 32`).

**Money.** Sales and payment totals are what each app recorded in the last 30 days, gross. They are not bank or
accounting figures and contain no expenses or cash balance.

**Error logs.** With the secret `RIGEL_LOGS_TOKEN` (a Supabase access token that can read logs), Rigel counts
server errors per company each cycle and raises an alert at five or more in an hour. Use the narrowest token your
Supabase plan offers: a personal access token can do far more than read logs.

**Calendar.** Put your calendar's private iCal address (Google Calendar → Settings → your calendar → *Secret
address in iCal format*) in the secret `RIGEL_CALENDAR_ICS_URL`. Only the owner sees it. Read-only.

**Email.** Create a Resend account, verify a sending domain, then set the secret `RESEND_API_KEY` and variable
`RIGEL_EMAIL_FROM`. Rigel emails you alerts if you switch that on; an email to anyone else is saved as a draft and
leaves only when the owner presses Send.

Without any of these, Rigel still sees build results (with the GitHub token) and whether each site responds.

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

| Company | Endpoint | To switch on |
|---|---|---|
| Noctra Hours | `https://noctra-hours.pages.dev/api/orion-status` | Set `ORION_STATUS_TOKEN` (and the Supabase variables) on the Pages project; use the same token in Orion |
| AI Pulse Grow | `https://<pulse-ref>.supabase.co/functions/v1/orion-status` | Deploy the `orion-status` function with its `ORION_STATUS_TOKEN` secret |
| VYBE, Learnora, DAWG Clothing, CozyWash, Ocean Breeze | not built | Add the same address in each repository |

Without an endpoint, Rigel still sees build results (with the GitHub token) and whether the site responds.

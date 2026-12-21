# Operating teams: the one-person team, for each company

Status: **candidate, not deployed.** Tested locally: PostgreSQL 16, the Vitest suite, `deno check` and the production build. The remote migration, deployment, model gateway and every third-party connection are still to be done.

## What the brief asked for

The reference is a short video called "The one-person marketing team". It shows the following:

- **A row of channels.**
- **Three boxes:**
  - a system of record;
  - "You · rules once";
  - a knowledge base split into folders (`/voice /offer /rules /audience /content /channels /compliance /reporting`).
- **An orchestrator** running seven departments of five agents each.
- **Records on the left:** posts, leads, sales and knowledge.
- **Monitors on the left:** usage, scores and approvals.
- **Four servers on the right:** signal, render, lead and agent.
- **Along the bottom:**
  - a human handoff (you approve / customers / your audience);
  - a `status --today` terminal;
  - a list of what interrupts the loop;
  - an analytics loop that ranks posts by views → calls → sales and feeds the winner into next week's plan;
  - a morning page written at 07:00 (what worked / what's booked / what's next).

Each company gets that structure, adapted to its business, inside the existing Orion boardroom. The companies keep their existing auth, CRM, finance and governance. Nothing is duplicated.

## The three teams (36 agents each: an orchestrator plus 7 × 5)

| Department | AI Pulse Grow (marketing) | Noctra Hours (development studio) | Orion Ventures (holding company) |
|---|---|---|---|
| Research | Trend Spotter, Audience Researcher, Keyword Finder, Post Writer, Email Writer | Tech Trend Spotter, Client Problem Researcher, Keyword Finder, Case Study Writer, Email Writer | Opportunity Spotter, Partner & Investor Researcher, Narrative & Keyword Finder, Thesis Writer, Stakeholder Update Writer |
| Creative | Video Maker, Graphic Designer, Voiceover, Editor, Approval Desk | *Demo Studio:* Demo Video Maker, Mockup Designer, Walkthrough Voiceover, Editor, Approval Desk | Founder Video Maker, Deck & Graphic Designer, Voiceover, Editor, Approval Desk |
| Distribution | Scheduler, Short-Form Poster, Long-Form Poster, Comment & DM Agent, Escalation | same roles | *Distribution & Network:* same roles |
| Nurture | Newsletter, Sequences, Lead Magnet, Segmenter, Win-Back | Newsletter, Proposal Follow-up, Scope Template, Segmenter, Past-Client Win-Back | *Investor & Partner Nurture:* Group Newsletter, Sequences, Portfolio Brief, Segmenter, Re-engagement |
| Leads | Lead Catcher, Lead Scorer, Call Booker, Reminder, Payment Link | *Enquiries & Discovery:* Enquiry Catcher, Enquiry Scorer, Discovery Call Booker, Reminder, Deposit Link | *Deal Flow & Meetings:* Opportunity Catcher, Opportunity Scorer, Meeting Booker, Reminder, Commitment Tracker (never moves money) |
| Search | SEO Writer, Rank Tracker, Page Updater, Repurposer, Lead Forms | SEO Writer, Rank Tracker, Portfolio Page Updater, Repurposer, Enquiry Forms | SEO Writer, Rank Tracker, Page Updater, Repurposer, Contact Forms |
| Analytics loop | Post Analyst, Call Tracker, Revenue Tracker, Email Analyst, Loop Feeder | same roles | Post Analyst, Meeting Tracker, Value Tracker, Email Analyst, Loop Feeder |

Who each orchestrator reports to:

- Pulse's orchestrator reports to the Pulse CMO.
- Noctra's reports to the CCO.
- Orion's reports to the Group COO.

Each department has a supervising executive from the existing roster. Examples: Pulse analytics → CFO; Noctra leads → CEO; Orion research → Group Intelligence.

The full catalogue is in `supabase/migrations/20261222090000_operating_teams.sql`. It holds each agent's tools and allowed work products.

## Honest states

- **Agents.** Every agent installs as `unconfigured`. An owner or admin configures it per agent or per department. Agents only ever write **drafts** to the approval desk. They never post, send, book or charge.
- **Integrations.** All 32 catalogue tools (TikTok, HubSpot, Canva, Stripe and the rest) start as `not_connected`.
  - An owner can mark one `owner_attested`, which needs written evidence.
  - `verified` can only be set by the server, which happens after a real successful call. No such call exists yet.
- **Approvals.** Only an owner or admin can approve or reject. The server cannot approve, and cannot insert pre-approved content.
- **Edits.** Editing an approved item sends it back for approval.
- **Flags.** An item flagged for a risky claim or unlicensed audio cannot be approved or posted until an owner or admin clears the flag.
- **Posting.** "Posted" requires an `https://` URL and a time.
- **Revenue.** Revenue and sales outcomes can only be recorded by an owner or admin, never by an agent.
- **Rule files.** Rule files that look like they contain credentials are rejected.
- **Leads (POPIA).** Leads store a CRM reference, not an email address or phone number. Leads, engagements and outcomes are visible to editors and above only.
- **Company boundaries.** An agent's context contains only its own company's records.

## What interrupts the loop

Eight rules raise an interrupt and notify the owners and admins:

- customer wants a person;
- angry comment;
- risky claim;
- post goes viral (≥ 5× the 90-day median and ≥ 1,000 views);
- hot lead (score ≥ 70);
- unlicensed music;
- unsubscribe;
- AI credits ≥ 80% of the cap.

The thresholds are per company, in `growth_settings`.

## What works today, without the model gateway

- The team map.
- Rules once: the 8 folders, versioned.
- The approval desk.
- Manual records: leads, engagements and outcomes.
- The analytics loop:
  - per-post views → leads → calls → revenue;
  - the weekly revenue chart;
  - "feed the winner into next week's plan", which creates two plan ideas, once per week.
- Interrupts.
- `status --today`.
- The morning page, generated from records, never from an agent.

What does not work yet is running agents. That needs the gateway, model pricing and a budget, all described in [OPERATIONS](OPERATIONS.md).

## Edge function actions

- `operator_run {agent_id, instruction}`:
  - editor or above;
  - configured operators only;
  - refuses with `rules_not_written` until `/voice`, `/offer` and `/rules` exist.
- `team_run {company_id, department | "all"}`:
  - owner or admin;
  - runs configured operators in bounded batches;
  - stops at the budget hard stop.

## Scheduling (after deployment, with approval)

```sql
select cron.schedule('growth-morning-briefs', '5 * * * *', $$select private.generate_due_morning_briefs()$$);
```

This job runs hourly. It writes each company's morning page once a day, at that company's local `brief_hour_local`, which defaults to 07:00 Africa/Johannesburg. Until the job is scheduled, use "Write today's page now".

## Tests

- `.github/scripts/test-db-operating-teams.sql`, which runs as part of `test-db-security.sh`.
- `src/boardroom/operator.test.ts`.
- `src/boardroom/OperatingTeams.test.tsx`.

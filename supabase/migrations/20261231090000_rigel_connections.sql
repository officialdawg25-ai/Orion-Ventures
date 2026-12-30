-- Rigel's calendar and email. The calendar is the owner's alone; an email to anyone else leaves only
-- after the owner has seen it and pressed send.

create table public.core_calendar_events (
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  uid text not null check (length(uid) <= 400),
  title text not null check (length(title) <= 200),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  fetched_at timestamptz not null default now(),
  primary key (portfolio_id, user_id, uid)
);

create table public.core_emails (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  to_address text not null check (to_address ~ '^[^[:space:]<>@,;]+@[^[:space:]<>@,;]+\.[^[:space:]<>@,;]+$' and length(to_address) <= 254),
  subject text not null check (length(btrim(subject)) between 1 and 200 and subject !~ '[\r\n]'),
  body text not null check (length(btrim(body)) between 1 and 10000),
  status text not null default 'draft' check (status in ('draft', 'sending', 'sent', 'failed', 'discarded')),
  error text not null default '',
  approved_by uuid references auth.users(id),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.core_email_prefs (
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  primary key (portfolio_id, user_id)
);

alter table public.notifications add column if not exists emailed_at timestamptz;

alter table public.core_calendar_events enable row level security;
alter table public.core_emails enable row level security;
alter table public.core_email_prefs enable row level security;
revoke all on public.core_calendar_events, public.core_emails, public.core_email_prefs from public, anon, authenticated;
grant select on public.core_calendar_events, public.core_emails to authenticated;
grant insert (portfolio_id, to_address, subject, body) on public.core_emails to authenticated;
grant select, insert, update, delete on public.core_email_prefs to authenticated;
grant all on public.core_calendar_events, public.core_emails, public.core_email_prefs to service_role;

create policy calendar_own on public.core_calendar_events for select to authenticated using (user_id = auth.uid());
create policy emails_read on public.core_emails for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy emails_draft on public.core_emails for insert to authenticated
  with check (created_by = auth.uid() and status = 'draft' and private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy email_prefs_own on public.core_email_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy calendar_server on public.core_calendar_events for all to service_role using (true) with check (true);
create policy emails_server on public.core_emails for all to service_role using (true) with check (true);
create policy email_prefs_server on public.core_email_prefs for all to service_role using (true) with check (true);

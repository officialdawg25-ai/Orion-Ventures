-- RIGEL: the Orion Ventures assistant. Adds the name, founder phone calls with keypad decisions,
-- push subscriptions, deployment and subsidiary-reported data, and a record of executed actions.
-- Builds on 20261229090000_orion_core.sql; it adds no second approval, task or alert system.

------------------------------------------------------------------------------
-- 1. Name
------------------------------------------------------------------------------
alter table public.core_settings alter column assistant_name set default 'RIGEL';
alter table public.core_settings alter column wake_word set default 'rigel';
update public.core_settings set assistant_name = 'RIGEL' where assistant_name = 'ORION J.A.R.V.I.S.';
update public.core_settings set wake_word = 'rigel' where wake_word = 'jarvis';

------------------------------------------------------------------------------
-- 2. Founder phone contact
------------------------------------------------------------------------------
create table public.core_contacts (
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  calls_enabled boolean not null default true,
  call_for_approvals boolean not null default true,
  call_min_severity text not null default 'critical' check (call_min_severity in ('warning', 'critical', 'never')),
  quiet_start smallint not null default 22 check (quiet_start between 0 and 23),
  quiet_end smallint not null default 6 check (quiet_end between 0 and 23),
  max_calls_per_day smallint not null default 6 check (max_calls_per_day between 1 and 20),
  pin_salt text not null,
  pin_hash text not null,
  failed_pins smallint not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (portfolio_id, user_id)
);

create or replace function public.rigel_save_contact(
  p_portfolio_id uuid, p_phone text, p_pin text default null, p_calls_enabled boolean default true,
  p_call_for_approvals boolean default true, p_call_min_severity text default 'critical',
  p_quiet_start integer default 22, p_quiet_end integer default 6, p_max_calls_per_day integer default 6)
returns void language plpgsql security definer set search_path = pg_catalog, public as $f$
declare v_salt text := replace(gen_random_uuid()::text, '-', ''); v_hash text;
begin
  if not private.has_portfolio_role(p_portfolio_id, array['owner', 'admin']) then
    raise exception 'Only owners and admins can set a phone contact';
  end if;
  if p_pin is not null and p_pin !~ '^[0-9]{6,10}$' then raise exception 'The PIN must be 6 to 10 digits'; end if;
  if p_pin is null and not exists (select 1 from public.core_contacts where portfolio_id = p_portfolio_id and user_id = auth.uid()) then
    raise exception 'Choose a PIN of 6 to 10 digits';
  end if;
  v_hash := case when p_pin is null then null else encode(sha256(convert_to(v_salt || p_pin, 'UTF8')), 'hex') end;
  update public.core_contacts set
    phone = p_phone, calls_enabled = p_calls_enabled, call_for_approvals = p_call_for_approvals,
    call_min_severity = p_call_min_severity, quiet_start = p_quiet_start, quiet_end = p_quiet_end,
    max_calls_per_day = p_max_calls_per_day, updated_at = now(),
    pin_salt = case when p_pin is null then pin_salt else v_salt end,
    pin_hash = coalesce(v_hash, pin_hash),
    failed_pins = case when p_pin is null then failed_pins else 0 end,
    locked_until = case when p_pin is null then locked_until else null end
  where portfolio_id = p_portfolio_id and user_id = auth.uid();
  if not found then
    insert into public.core_contacts (portfolio_id, user_id, phone, calls_enabled, call_for_approvals, call_min_severity,
      quiet_start, quiet_end, max_calls_per_day, pin_salt, pin_hash)
    values (p_portfolio_id, auth.uid(), p_phone, p_calls_enabled, p_call_for_approvals, p_call_min_severity,
      p_quiet_start, p_quiet_end, p_max_calls_per_day, v_salt, v_hash);
  end if;
end;
$f$;

-- Three wrong PINs lock the phone line for an hour.
create or replace function public.rigel_check_pin(p_portfolio_id uuid, p_user_id uuid, p_pin text)
returns text language plpgsql security invoker set search_path = pg_catalog, public as $f$
declare c public.core_contacts;
begin
  if not private.is_service_role() then raise exception 'Server only'; end if;
  select * into c from public.core_contacts where portfolio_id = p_portfolio_id and user_id = p_user_id for update;
  if not found then return 'unknown'; end if;
  if c.locked_until is not null and c.locked_until > now() then return 'locked'; end if;
  if encode(sha256(convert_to(c.pin_salt || coalesce(p_pin, ''), 'UTF8')), 'hex') = c.pin_hash then
    update public.core_contacts set failed_pins = 0, locked_until = null where portfolio_id = p_portfolio_id and user_id = p_user_id;
    return 'ok';
  end if;
  update public.core_contacts set failed_pins = case when failed_pins >= 2 then 0 else failed_pins + 1 end,
    locked_until = case when failed_pins >= 2 then now() + interval '1 hour' else null end
  where portfolio_id = p_portfolio_id and user_id = p_user_id;
  return case when c.failed_pins >= 2 then 'locked' else 'wrong' end;
end;
$f$;

------------------------------------------------------------------------------
-- 3. Calls
------------------------------------------------------------------------------
create table public.core_calls (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  direction text not null default 'outbound' check (direction in ('outbound', 'inbound')),
  reason text not null check (reason in ('alert', 'approval', 'test', 'inbound')),
  subject_id uuid,
  status text not null default 'queued' check (status in ('queued', 'placed', 'answered', 'completed', 'no_answer', 'failed')),
  provider_sid text,
  pin_verified boolean not null default false,
  outcome text not null default '' check (char_length(outcome) <= 500),
  error text not null default '' check (char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index core_calls_subject_idx on public.core_calls (portfolio_id, reason, subject_id, created_at desc);

-- What is worth ringing about right now. One subject is rung at most twice, 15 minutes apart, and
-- never again once a call about it was completed. Test calls do not count against the daily limit.
create or replace function public.rigel_calls_due(p_portfolio_id uuid)
returns table (user_id uuid, phone text, reason text, subject_id uuid)
language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  if not private.is_service_role() then raise exception 'Server only'; end if;
  return query
  with c as (
    select k.*, coalesce(s.timezone, 'Africa/Johannesburg') as tz from public.core_contacts k
      join public.portfolio_memberships m on m.portfolio_id = k.portfolio_id and m.user_id = k.user_id
        and m.status = 'active' and m.role in ('owner', 'admin')
      left join public.core_settings s on s.portfolio_id = k.portfolio_id
     where k.portfolio_id = p_portfolio_id and k.calls_enabled
  ), awake as (
    select c.*, extract(hour from now() at time zone c.tz)::int as h from c
  ), subjects as (
    select a.user_id, a.phone, 'alert'::text as reason, al.id as subject_id, al.severity, al.first_seen_at as since, a.max_calls_per_day,
           (al.severity = 'critical') as urgent, a.h, a.quiet_start, a.quiet_end
      from awake a join public.core_alerts al on al.portfolio_id = p_portfolio_id and al.status = 'open' and al.requires_human
       and ((a.call_min_severity = 'critical' and al.severity = 'critical')
         or (a.call_min_severity = 'warning' and al.severity in ('warning', 'critical')))
    union all
    select a.user_id, a.phone, 'approval', r.id, 'warning', r.created_at, a.max_calls_per_day, false, a.h, a.quiet_start, a.quiet_end
      from awake a join public.approval_requests r on r.portfolio_id = p_portfolio_id and r.status = 'pending'
     where a.call_for_approvals and r.authority_level = 3
  )
  select s.user_id, s.phone, s.reason, s.subject_id
    from subjects s
   -- Quiet hours hold everything except critical alerts.
   where (s.urgent or not (case when s.quiet_start <= s.quiet_end then s.h >= s.quiet_start and s.h < s.quiet_end
                                else s.h >= s.quiet_start or s.h < s.quiet_end end))
     and not exists (select 1 from public.core_calls x where x.user_id = s.user_id and x.reason = s.reason and x.subject_id = s.subject_id
                       and (x.status = 'completed' or x.created_at > now() - interval '15 minutes'))
     and (select count(*) from public.core_calls x where x.user_id = s.user_id and x.reason = s.reason and x.subject_id = s.subject_id) < 2
     and (select count(*) from public.core_calls x where x.user_id = s.user_id and x.portfolio_id = p_portfolio_id
            and x.direction = 'outbound' and x.reason <> 'test' and x.created_at > now() - interval '24 hours') < s.max_calls_per_day
     -- Calls are spaced out: only something critical rings within 15 minutes of the last one.
     and (s.urgent or not exists (select 1 from public.core_calls x where x.user_id = s.user_id and x.direction = 'outbound'
            and x.reason <> 'test' and x.created_at > now() - interval '15 minutes'))
   order by s.urgent desc, s.since
   limit 1;  -- one call per cycle: never ring the phone in a burst
end;
$f$;

-- A keypad decision. Only for a level-3 approval, only on a call whose PIN was verified, and
-- recorded as the person who entered the PIN. Level 4 is always decided signed in, in the app.
create or replace function public.rigel_decide_by_phone(p_call_id uuid, p_approve boolean)
returns text language plpgsql security definer set search_path = pg_catalog, public as $f$
declare c public.core_calls; r public.approval_requests;
begin
  if not private.is_service_role() then raise exception 'Server only'; end if;
  select * into c from public.core_calls where id = p_call_id for update;
  if not found or c.reason <> 'approval' or not c.pin_verified then return 'not_allowed'; end if;
  if c.created_at < now() - interval '30 minutes' then return 'expired'; end if;
  if not exists (select 1 from public.portfolio_memberships m where m.portfolio_id = c.portfolio_id and m.user_id = c.user_id
                   and m.status = 'active' and m.role in ('owner', 'admin')) then return 'not_allowed'; end if;
  select * into r from public.approval_requests where id = c.subject_id and portfolio_id = c.portfolio_id for update;
  if not found or r.status <> 'pending' then return 'no_longer_pending'; end if;
  if r.authority_level >= 4 then return 'needs_app'; end if;
  update public.approval_requests set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = c.user_id, decided_at = now(), decision_note = 'Decided by phone keypad, call ' || c.id::text where id = r.id;
  if r.subject_type = 'action_item' then
    update public.action_items set
      status = case when not p_approve then 'cancelled' when assigned_agent_id is null then 'blocked' else 'assigned' end,
      status_reason = case when p_approve then 'Approved by phone' else 'Rejected by phone' end
    where id = r.subject_id and status = 'waiting_for_approval';
  end if;
  update public.core_calls set outcome = case when p_approve then 'approved' else 'rejected' end, updated_at = now() where id = c.id;
  return case when p_approve then 'approved' else 'rejected' end;
end;
$f$;

------------------------------------------------------------------------------
-- 4. Push subscriptions
------------------------------------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 20 and 200),
  auth text not null check (char_length(auth) between 8 and 100),
  created_at timestamptz not null default now()
);
alter table public.notifications add column if not exists pushed_at timestamptz;

------------------------------------------------------------------------------
-- 5. Deployments and subsidiary-reported data
------------------------------------------------------------------------------
create table public.core_deployments (
  subsidiary_id uuid primary key,
  portfolio_id uuid not null,
  commit_sha text not null check (char_length(commit_sha) between 7 and 64),
  state text not null check (state in ('passing', 'failing', 'pending', 'none')),
  failing text[] not null default '{}',
  url text not null default '' check (char_length(url) <= 400),
  checked_at timestamptz not null default now(),
  foreign key (portfolio_id, subsidiary_id) references public.group_subsidiaries (portfolio_id, id) on delete cascade
);
create table public.core_subsidiary_reports (
  subsidiary_id uuid primary key,
  portfolio_id uuid not null,
  reported_at timestamptz not null,
  fetched_at timestamptz not null default now(),
  metrics jsonb not null default '[]'::jsonb check (jsonb_typeof(metrics) = 'array'),
  issues jsonb not null default '[]'::jsonb check (jsonb_typeof(issues) = 'array'),
  foreign key (portfolio_id, subsidiary_id) references public.group_subsidiaries (portfolio_id, id) on delete cascade
);

-- The server's door to the existing alert rules.
create or replace function public.rigel_raise_alert(p_portfolio_id uuid, p_subsidiary_id uuid, p_dedup_key text, p_category text,
  p_severity text, p_title text, p_what text, p_why text, p_evidence jsonb, p_recommended text, p_requires_human boolean)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  if not private.is_service_role() then raise exception 'Server only'; end if;
  return private.raise_core_alert(p_portfolio_id, p_subsidiary_id, p_dedup_key, p_category, p_severity, p_title, p_what, p_why,
    p_evidence, p_recommended, p_requires_human);
end;
$f$;
create or replace function public.rigel_resolve_alert(p_portfolio_id uuid, p_dedup_key text, p_note text)
returns void language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  if not private.is_service_role() then raise exception 'Server only'; end if;
  perform private.resolve_core_alert(p_portfolio_id, p_dedup_key, p_note);
end;
$f$;

------------------------------------------------------------------------------
-- 6. Executed actions
------------------------------------------------------------------------------
create table public.core_executions (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  action_item_id uuid not null,
  kind text not null check (kind in ('github_issue')),
  requested_by uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('executing', 'completed', 'failed')),
  result_url text not null default '' check (char_length(result_url) <= 400),
  error text not null default '' check (char_length(error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (portfolio_id, action_item_id) references public.action_items (portfolio_id, id) on delete cascade
);
-- One live execution per action: a retry after failure is allowed, a duplicate is not.
create unique index core_executions_once on public.core_executions (action_item_id, kind) where status <> 'failed';

------------------------------------------------------------------------------
-- 7. Grants and row-level security
------------------------------------------------------------------------------
alter table public.core_contacts enable row level security;
alter table public.core_calls enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.core_deployments enable row level security;
alter table public.core_subsidiary_reports enable row level security;
alter table public.core_executions enable row level security;

revoke all on public.core_contacts, public.core_calls, public.push_subscriptions, public.core_deployments,
  public.core_subsidiary_reports, public.core_executions from anon, authenticated;

-- The PIN hash is never readable by a signed-in browser.
grant select (portfolio_id, user_id, phone, calls_enabled, call_for_approvals, call_min_severity, quiet_start, quiet_end,
  max_calls_per_day, locked_until, updated_at) on public.core_contacts to authenticated;
grant delete on public.core_contacts to authenticated;
grant select on public.core_calls, public.core_deployments, public.core_subsidiary_reports, public.core_executions to authenticated;
grant select, insert, delete on public.push_subscriptions to authenticated;
grant all on public.core_contacts, public.core_calls, public.push_subscriptions, public.core_deployments,
  public.core_subsidiary_reports, public.core_executions to service_role;

create policy contacts_own on public.core_contacts for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy calls_own on public.core_calls for select to authenticated using (user_id = auth.uid());
create policy push_own on public.push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy deployments_read on public.core_deployments for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy reports_read on public.core_subsidiary_reports for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy executions_read on public.core_executions for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy contacts_server on public.core_contacts for all to service_role using (true) with check (true);
create policy calls_server on public.core_calls for all to service_role using (true) with check (true);
create policy push_server on public.push_subscriptions for all to service_role using (true) with check (true);
create policy deployments_server on public.core_deployments for all to service_role using (true) with check (true);
create policy reports_server on public.core_subsidiary_reports for all to service_role using (true) with check (true);
create policy executions_server on public.core_executions for all to service_role using (true) with check (true);

revoke all on function public.rigel_save_contact(uuid, text, text, boolean, boolean, text, integer, integer, integer),
  public.rigel_check_pin(uuid, uuid, text), public.rigel_calls_due(uuid), public.rigel_decide_by_phone(uuid, boolean),
  public.rigel_raise_alert(uuid, uuid, text, text, text, text, text, text, jsonb, text, boolean),
  public.rigel_resolve_alert(uuid, text, text) from public, anon, authenticated;
grant execute on function public.rigel_save_contact(uuid, text, text, boolean, boolean, text, integer, integer, integer) to authenticated;
grant execute on function public.rigel_check_pin(uuid, uuid, text), public.rigel_calls_due(uuid), public.rigel_decide_by_phone(uuid, boolean),
  public.rigel_raise_alert(uuid, uuid, text, text, text, text, text, text, jsonb, text, boolean),
  public.rigel_resolve_alert(uuid, text, text) to service_role;

grant update (status) on public.core_alerts to service_role;

------------------------------------------------------------------------------
-- 8. Rate limit
------------------------------------------------------------------------------
-- One atomic counter per portfolio and minute, so a simultaneous burst cannot slip past the limit.
create table public.core_rate (
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  window_start timestamptz not null,
  used integer not null,
  primary key (portfolio_id, window_start)
);
alter table public.core_rate enable row level security;
revoke all on public.core_rate from anon, authenticated;
grant all on public.core_rate to service_role;
create policy rate_server on public.core_rate for all to service_role using (true) with check (true);

create or replace function public.rigel_take_slot(p_portfolio_id uuid, p_limit integer default 30)
returns boolean language plpgsql security invoker set search_path = pg_catalog, public as $f$
declare v_used integer;
begin
  if not private.is_service_role() then raise exception 'Server only'; end if;
  delete from public.core_rate where portfolio_id = p_portfolio_id and window_start < now() - interval '1 hour';
  insert into public.core_rate as r (portfolio_id, window_start, used) values (p_portfolio_id, date_trunc('minute', now()), 1)
  on conflict (portfolio_id, window_start) do update set used = r.used + 1
  returning used into v_used;
  return v_used <= p_limit;
end;
$f$;
revoke all on function public.rigel_take_slot(uuid, integer) from public, anon, authenticated;
grant execute on function public.rigel_take_slot(uuid, integer) to service_role;

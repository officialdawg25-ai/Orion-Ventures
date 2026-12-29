-- Orion intelligence core ("ORION J.A.R.V.I.S."): the group-level chief-of-staff layer.
--
-- Builds on the Executive Boardroom (executives, action items, approvals, model runs,
-- budgets, notifications, audit) rather than duplicating it. Adds:
--   * a registry of the group's eight subsidiaries with honest integration state;
--   * server-only health checks and deduplicated, evidence-carrying alerts;
--   * conversation threads with the core, with the evidence behind every answer;
--   * permission-aware, versioned corporate memory with retention dates;
--   * briefings composed only from records;
--   * core settings (assistant name, autonomy level, voice).
--
-- Nothing here reaches into a subsidiary's own database. A subsidiary is "monitored"
-- only when the server has actually checked it.

------------------------------------------------------------------------------
-- 0. Extensions to existing boardroom checks
------------------------------------------------------------------------------

alter table public.agent_model_runs drop constraint if exists agent_model_runs_context_type_check;
alter table public.agent_model_runs add constraint agent_model_runs_context_type_check
  check (context_type in ('conversation', 'meeting', 'task', 'coordinator', 'operator', 'core'));

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'meeting_invitation', 'meeting_reminder', 'task_assigned', 'approval_required', 'task_failed',
  'agent_report', 'milestone', 'financial_alert', 'incident', 'loop_interrupt', 'morning_brief',
  'core_alert', 'core_briefing'));

-- The two executive roles the brief needs that the group roster did not have.
-- The other five map onto existing executives (see docs/core/ARCHITECTURE.md).
insert into public.agent_role_catalog (role_key, company_code, title, department, is_executive, mandate, responsibilities, reports_to_role_key, model_tier, max_authority_level) values
  ('orion.group_cto', 'orion', 'Group CTO', 'Group Executive', true,
   'Watch the technical health of every subsidiary''s applications, databases and deployments, investigate incidents from recorded evidence, and prepare fixes for approval. Never deploys or changes production on its own.',
   array['Application and infrastructure health', 'Incident investigation', 'Deployment monitoring', 'Security findings', 'Fix preparation for approval'], 'orion.group_ceo', 'complex', 2),
  ('orion.group_comms', 'orion', 'Group Communications Agent', 'Group Executive', true,
   'Draft the founder''s correspondence, meeting preparation, executive summaries and internal communications, and track follow-ups. Drafts only: nothing is sent without the founder.',
   array['Email and letter drafts', 'Meeting preparation', 'Executive summaries', 'Internal communications', 'Follow-up tracking'], 'orion.group_coo', 'standard', 1)
on conflict (role_key) do nothing;

------------------------------------------------------------------------------
-- 1. Settings
------------------------------------------------------------------------------

create table if not exists public.core_settings (
  portfolio_id uuid primary key references public.portfolios(id) on delete cascade,
  assistant_name text not null default 'ORION J.A.R.V.I.S.' check (char_length(trim(assistant_name)) between 1 and 60),
  -- 1 advisory, 2 supervised execution, 3 bounded autonomy (only the tasks listed in docs/core).
  autonomy_level smallint not null default 1 check (autonomy_level between 1 and 3),
  language text not null default 'en-ZA' check (language ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  voice_name text not null default '' check (char_length(voice_name) <= 120),
  voice_rate numeric(3,2) not null default 1.00 check (voice_rate between 0.5 and 2.0),
  wake_word text not null default 'jarvis' check (wake_word ~ '^[a-z][a-z .]{1,30}$'),
  timezone text not null default 'Africa/Johannesburg' check (char_length(timezone) between 3 and 60),
  briefing_hour_local smallint not null default 7 check (briefing_hour_local between 0 and 23),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- 2. Subsidiary registry
------------------------------------------------------------------------------

create table if not exists public.group_subsidiaries (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  code text not null check (code ~ '^[a-z][a-z0-9_]{1,30}$'),
  name text not null check (char_length(trim(name)) between 1 and 120),
  is_holding boolean not null default false,
  description text not null default '' check (char_length(description) <= 2000),
  capabilities text[] not null default '{}',
  aliases text[] not null default '{}',
  -- Boardroom company, where one exists (Orion, AI Pulse Grow, Noctra Hours).
  company_id uuid,
  repository text check (repository is null or repository ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  worker_name text check (worker_name is null or worker_name ~ '^[a-z0-9-]{1,63}$'),
  public_url text check (public_url is null or (public_url ~ '^https://[^[:space:]/]+(/[^[:space:]]*)?$' and char_length(public_url) <= 300)),
  -- A subsidiary's own Supabase project. Orion never queries it from here.
  database_ref text check (database_ref is null or database_ref ~ '^[a-z]{20}$'),
  -- Each reference carries how it was established; never present an inferred one as fact.
  infrastructure_evidence text not null default '' check (char_length(infrastructure_evidence) <= 2000),
  infrastructure_verification text not null default 'inferred'
    check (infrastructure_verification in ('verified', 'partial', 'inferred', 'blocked')),
  -- What Orion can actually see: nothing, an external health probe, or records shared through an integration.
  integration_level text not null default 'none' check (integration_level in ('none', 'health_probe', 'records')),
  monitoring_enabled boolean not null default false,
  health_status text not null default 'unknown' check (health_status in ('unknown', 'up', 'degraded', 'down')),
  last_checked_at timestamptz,
  consecutive_failures smallint not null default 0 check (consecutive_failures >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, code),
  unique (portfolio_id, id),
  constraint subsidiaries_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete set null (company_id),
  constraint monitoring_needs_url check (not monitoring_enabled or public_url is not null),
  constraint health_needs_check check (health_status = 'unknown' or last_checked_at is not null)
);

create table if not exists public.subsidiary_health_checks (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  subsidiary_id uuid not null,
  checked_at timestamptz not null default now(),
  outcome text not null check (outcome in ('up', 'degraded', 'down')),
  http_status smallint check (http_status is null or http_status between 100 and 599),
  latency_ms integer check (latency_ms is null or latency_ms between 0 and 120000),
  error text not null default '' check (char_length(error) <= 500),
  target_url text not null check (target_url ~ '^https://'),
  constraint checks_subsidiary foreign key (portfolio_id, subsidiary_id)
    references public.group_subsidiaries (portfolio_id, id) on delete cascade
);
create index if not exists health_checks_recent_idx on public.subsidiary_health_checks (subsidiary_id, checked_at desc);

------------------------------------------------------------------------------
-- 3. Alerts (deduplicated, evidence-carrying)
------------------------------------------------------------------------------

create table if not exists public.core_alerts (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  subsidiary_id uuid,
  dedup_key text not null check (char_length(dedup_key) between 3 and 200),
  category text not null check (category in ('infrastructure', 'security', 'operations', 'finance', 'governance', 'opportunity', 'deadline')),
  severity text not null check (severity in ('info', 'warning', 'critical')),
  title text not null check (char_length(trim(title)) between 3 and 200),
  what_happened text not null check (char_length(trim(what_happened)) between 3 and 2000),
  why_it_matters text not null default '' check (char_length(why_it_matters) <= 2000),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  recommended_response text not null default '' check (char_length(recommended_response) <= 2000),
  requires_human boolean not null default true,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved', 'dismissed')),
  occurrences integer not null default 1 check (occurrences >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  resolution_note text not null default '' check (char_length(resolution_note) <= 2000),
  unique (portfolio_id, id),
  constraint alerts_subsidiary foreign key (portfolio_id, subsidiary_id)
    references public.group_subsidiaries (portfolio_id, id) on delete cascade
);
-- One live alert per situation: repeats raise the occurrence count instead of a new alert.
create unique index if not exists core_alerts_one_live on public.core_alerts (portfolio_id, dedup_key)
  where status in ('open', 'acknowledged');

------------------------------------------------------------------------------
-- 4. Conversations with the core
------------------------------------------------------------------------------

create table if not exists public.core_threads (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default 'Conversation' check (char_length(title) <= 160),
  -- Follow-up context: the subsidiary and topic the conversation is currently about.
  focus jsonb not null default '{}'::jsonb check (jsonb_typeof(focus) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, id)
);

create table if not exists public.core_messages (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  thread_id uuid not null,
  role text not null check (role in ('founder', 'core')),
  content text not null check (char_length(trim(content)) between 1 and 12000),
  spoken text not null default '' check (char_length(spoken) <= 2000),
  channel text not null default 'text' check (channel in ('text', 'voice')),
  intent text not null default '' check (char_length(intent) <= 40),
  subsidiary_codes text[] not null default '{}',
  routed_roles text[] not null default '{}',
  -- answered_from: records (deterministic, no model), model (grounded model answer), refused, failed.
  answered_from text not null default 'records' check (answered_from in ('records', 'model', 'refused', 'failed')),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  proposed_actions jsonb not null default '[]'::jsonb check (jsonb_typeof(proposed_actions) = 'array'),
  uncertainties text[] not null default '{}',
  model_run_id uuid references public.agent_model_runs(id) on delete set null,
  client_message_id uuid,
  created_at timestamptz not null default now(),
  constraint messages_thread foreign key (portfolio_id, thread_id)
    references public.core_threads (portfolio_id, id) on delete cascade
);
create index if not exists core_messages_thread_idx on public.core_messages (thread_id, created_at);
-- Resending the same founder message never produces a second answer.
create unique index if not exists core_messages_idempotent on public.core_messages (thread_id, client_message_id)
  where client_message_id is not null and role = 'founder';

------------------------------------------------------------------------------
-- 5. Corporate memory
------------------------------------------------------------------------------

create table if not exists public.corporate_memory (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  subsidiary_id uuid,
  kind text not null check (kind in ('fact', 'strategy', 'decision', 'project', 'procedure', 'investigation', 'outcome', 'relationship', 'opportunity')),
  title text not null check (char_length(trim(title)) between 3 and 200),
  body text not null check (char_length(trim(body)) between 3 and 8000),
  -- internal: every member; confidential: editors and above; restricted: owners and admins.
  sensitivity text not null default 'internal' check (sensitivity in ('internal', 'confidential', 'restricted')),
  source_type text not null check (source_type in ('founder', 'core', 'agent', 'system')),
  source_ref text not null default '' check (char_length(source_ref) <= 300),
  status text not null default 'active' check (status in ('active', 'superseded', 'archived')),
  retain_until date,
  version integer not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, id),
  constraint memory_subsidiary foreign key (portfolio_id, subsidiary_id)
    references public.group_subsidiaries (portfolio_id, id) on delete set null (subsidiary_id),
  -- Memory is not a vault: refuse anything that looks like a credential.
  constraint memory_no_secrets check (
    (title || ' ' || body) !~* '(password|passwd|secret|api[_ -]?key|private[_ -]?key|access[_ -]?token|bearer)[[:space:]]*[:=]'
    and (title || ' ' || body) !~ '(sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{20,}\.|-----BEGIN)')
);
create index if not exists corporate_memory_portfolio_idx on public.corporate_memory (portfolio_id, status, updated_at desc);

------------------------------------------------------------------------------
-- 6. Briefings
------------------------------------------------------------------------------

create table if not exists public.core_briefings (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  kind text not null check (kind in ('daily', 'weekly', 'monthly')),
  period_start date not null,
  markdown text not null,
  spoken text not null,
  data jsonb not null,
  generated_by text not null check (generated_by in ('request', 'schedule')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, kind, period_start)
);

------------------------------------------------------------------------------
-- 7. Guards and triggers
------------------------------------------------------------------------------

-- Health and verification of a subsidiary are the server's to set; people edit the descriptive fields.
create or replace function private.guard_subsidiary()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  if not private.is_service_role() then
    if tg_op = 'INSERT' then
      new.health_status := 'unknown'; new.last_checked_at := null; new.consecutive_failures := 0;
      if new.infrastructure_verification = 'verified' then new.infrastructure_verification := 'partial'; end if;
    else
      new.health_status := old.health_status; new.last_checked_at := old.last_checked_at;
      new.consecutive_failures := old.consecutive_failures;
      -- A person can record evidence and downgrade, but "verified" needs a server check.
      if new.infrastructure_verification = 'verified' and old.infrastructure_verification <> 'verified' then
        raise exception 'Only a server check can mark infrastructure as verified';
      end if;
      if new.integration_level = 'records' and old.integration_level <> 'records' then
        raise exception 'A records integration is enabled by the server once it has been built and tested';
      end if;
    end if;
  end if;
  if new.monitoring_enabled and new.integration_level = 'none' then new.integration_level := 'health_probe'; end if;
  new.updated_at := now();
  return new;
end;
$f$;

create or replace function private.guard_core_alert()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  -- Signed-in people change only the status and the note; what happened and its evidence stay as
  -- recorded. System functions (owner rights) and the server maintain the rest.
  if tg_op = 'UPDATE' and current_user in ('authenticated', 'anon') then
    if (new.title, new.what_happened, new.why_it_matters, new.evidence, new.severity, new.category, new.dedup_key,
        new.recommended_response, new.requires_human, new.occurrences, new.first_seen_at, new.last_seen_at, new.subsidiary_id)
       is distinct from
       (old.title, old.what_happened, old.why_it_matters, old.evidence, old.severity, old.category, old.dedup_key,
        old.recommended_response, old.requires_human, old.occurrences, old.first_seen_at, old.last_seen_at, old.subsidiary_id) then
      raise exception 'Alert content is recorded by the system and cannot be edited';
    end if;
    if new.status in ('resolved', 'dismissed') and old.status not in ('resolved', 'dismissed') then
      new.resolved_by := auth.uid(); new.resolved_at := now();
    end if;
  end if;
  return new;
end;
$f$;

create or replace function private.guard_core_message()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  -- Founders write their own words; only the server writes the core's answers.
  if new.role = 'core' and not private.is_service_role() then
    raise exception 'Only the server records the core''s answers';
  end if;
  if new.role = 'founder' and not private.is_service_role() then
    if not exists (select 1 from public.core_threads t where t.id = new.thread_id and t.user_id = auth.uid()) then
      raise exception 'You can only write in your own conversation';
    end if;
    new.answered_from := 'records'; new.evidence := '[]'::jsonb; new.proposed_actions := '[]'::jsonb; new.model_run_id := null;
  end if;
  return new;
end;
$f$;

create or replace function private.guard_corporate_memory()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  if tg_op = 'INSERT' then
    if not private.is_service_role() then
      new.source_type := 'founder'; new.created_by := auth.uid();
    elsif new.source_type = 'founder' then
      raise exception 'The server cannot record memory as the founder''s';
    end if;
  else
    if new.source_type is distinct from old.source_type or new.created_by is distinct from old.created_by then
      raise exception 'The source of a memory cannot be changed';
    end if;
    if (new.title, new.body) is distinct from (old.title, old.body) then new.version := old.version + 1; end if;
  end if;
  if not private.is_service_role() then new.updated_by := auth.uid(); end if;
  new.updated_at := now();
  return new;
end;
$f$;

create or replace function private.guard_core_settings()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  -- Bounded autonomy is the owner's decision alone.
  if new.autonomy_level = 3 and (tg_op = 'INSERT' or old.autonomy_level <> 3)
     and not private.has_portfolio_role(new.portfolio_id, array['owner']) then
    raise exception 'Only the portfolio owner can enable bounded autonomy';
  end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end;
$f$;

drop trigger if exists guard_subsidiary on public.group_subsidiaries;
create trigger guard_subsidiary before insert or update on public.group_subsidiaries
  for each row execute function private.guard_subsidiary();
drop trigger if exists guard_core_alert on public.core_alerts;
create trigger guard_core_alert before update on public.core_alerts
  for each row execute function private.guard_core_alert();
drop trigger if exists guard_core_message on public.core_messages;
create trigger guard_core_message before insert on public.core_messages
  for each row execute function private.guard_core_message();
drop trigger if exists guard_corporate_memory on public.corporate_memory;
create trigger guard_corporate_memory before insert or update on public.corporate_memory
  for each row execute function private.guard_corporate_memory();
drop trigger if exists guard_core_settings on public.core_settings;
create trigger guard_core_settings before insert or update on public.core_settings
  for each row execute function private.guard_core_settings();
drop trigger if exists touch_core_threads on public.core_threads;
create trigger touch_core_threads before update on public.core_threads
  for each row execute function private.touch_updated_at();

do $$
declare t text;
begin
  foreach t in array array['group_subsidiaries', 'core_alerts', 'corporate_memory', 'core_settings'] loop
    if t <> 'core_settings' then
      execute format('drop trigger if exists audit_%1$s on public.%1$s', t);
      execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s for each row execute function private.write_audit_event()', t);
    end if;
  end loop;
end $$;

------------------------------------------------------------------------------
-- 8. Alerts and health: server-side logic
------------------------------------------------------------------------------

create or replace function private.raise_core_alert(
  p_portfolio_id uuid, p_subsidiary_id uuid, p_dedup_key text, p_category text, p_severity text,
  p_title text, p_what text, p_why text, p_evidence jsonb, p_recommended text, p_requires_human boolean)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $f$
declare
  v_existing public.core_alerts;
  v_id uuid;
  v_rank constant jsonb := '{"info": 1, "warning": 2, "critical": 3}';
begin
  select * into v_existing from public.core_alerts
   where portfolio_id = p_portfolio_id and dedup_key = p_dedup_key and status in ('open', 'acknowledged') for update;
  if found then
    update public.core_alerts set
      occurrences = occurrences + 1, last_seen_at = now(),
      evidence = (select coalesce(jsonb_agg(e), '[]'::jsonb) from (
                    select e from jsonb_array_elements(p_evidence || evidence) e limit 10) x),
      severity = case when (v_rank->>p_severity)::int > (v_rank->>severity)::int then p_severity else severity end,
      what_happened = p_what
    where id = v_existing.id;
    -- Escalation is the only repeat that notifies anyone.
    if (v_rank->>p_severity)::int <= (v_rank->>v_existing.severity)::int then return v_existing.id; end if;
    v_id := v_existing.id;
  else
    insert into public.core_alerts (portfolio_id, subsidiary_id, dedup_key, category, severity, title, what_happened,
                                    why_it_matters, evidence, recommended_response, requires_human)
    values (p_portfolio_id, p_subsidiary_id, p_dedup_key, p_category, p_severity, p_title, p_what,
            coalesce(p_why, ''), coalesce(p_evidence, '[]'::jsonb), coalesce(p_recommended, ''), coalesce(p_requires_human, true))
    returning id into v_id;
  end if;
  if p_severity <> 'info' then
    insert into public.notifications (portfolio_id, user_id, kind, title, body, subject_type, subject_id)
    select p_portfolio_id, m.user_id, 'core_alert', p_title, p_what, 'core_alert', v_id
      from public.portfolio_memberships m
     where m.portfolio_id = p_portfolio_id and m.status = 'active' and m.role in ('owner', 'admin');
  end if;
  return v_id;
end;
$f$;

create or replace function private.resolve_core_alert(p_portfolio_id uuid, p_dedup_key text, p_note text)
returns void language sql security definer set search_path = pg_catalog, public as $f$
  update public.core_alerts set status = 'resolved', resolved_at = now(), resolution_note = p_note
   where portfolio_id = p_portfolio_id and dedup_key = p_dedup_key and status in ('open', 'acknowledged');
$f$;

-- Records one server probe and turns sustained failures into a single alert.
-- One failed check is not an alert; two in a row is. Recovery resolves the alert.
create or replace function public.core_record_health_check(
  p_subsidiary_id uuid, p_outcome text, p_http_status integer, p_latency_ms integer, p_error text, p_target_url text)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public as $f$
declare
  s public.group_subsidiaries;
  v_failures smallint;
  v_status text;
  v_evidence jsonb;
begin
  if not private.is_service_role() then raise exception 'Health checks are recorded by the server only'; end if;
  select * into s from public.group_subsidiaries where id = p_subsidiary_id for update;
  if s.id is null then raise exception 'Unknown subsidiary'; end if;

  insert into public.subsidiary_health_checks (portfolio_id, subsidiary_id, outcome, http_status, latency_ms, error, target_url)
  values (s.portfolio_id, s.id, p_outcome, p_http_status, p_latency_ms, left(coalesce(p_error, ''), 500), p_target_url);

  v_failures := case when p_outcome = 'down' then s.consecutive_failures + 1 else 0 end;
  v_status := case when p_outcome = 'down' and v_failures < 2 then
                     (case when s.health_status = 'unknown' then 'degraded' else s.health_status end)
                   else p_outcome end;
  update public.group_subsidiaries
     set health_status = v_status, last_checked_at = now(), consecutive_failures = v_failures,
         infrastructure_verification = case when p_outcome <> 'down' then 'verified' else infrastructure_verification end
   where id = s.id;

  v_evidence := jsonb_build_array(jsonb_build_object(
    'type', 'health_check', 'at', now(), 'url', p_target_url, 'http_status', p_http_status,
    'latency_ms', p_latency_ms, 'error', left(coalesce(p_error, ''), 200)));

  if p_outcome = 'down' and v_failures >= 2 then
    perform private.raise_core_alert(s.portfolio_id, s.id, 'health_down:' || s.code, 'infrastructure', 'critical',
      s.name || ' is not responding',
      format('%s failed %s health checks in a row (%s).', s.public_url, v_failures,
             coalesce(nullif(p_error, ''), 'HTTP ' || p_http_status::text, 'no response')),
      'Customers of ' || s.name || ' may be unable to use it.',
      v_evidence,
      'Ask the Group CTO to investigate the deployment and recent changes, then confirm a fix before redeploying.', true);
  elsif p_outcome = 'degraded' then
    perform private.raise_core_alert(s.portfolio_id, s.id, 'health_slow:' || s.code, 'infrastructure', 'warning',
      s.name || ' is responding slowly',
      format('%s answered in %s ms (HTTP %s).', s.public_url, p_latency_ms, p_http_status),
      'Slow responses usually come before failures and cost users.', v_evidence,
      'Review recent deployments and database load for ' || s.name || '.', false);
  elsif p_outcome = 'up' then
    perform private.resolve_core_alert(s.portfolio_id, 'health_down:' || s.code, 'Recovered: a later health check succeeded.');
    perform private.resolve_core_alert(s.portfolio_id, 'health_slow:' || s.code, 'Recovered: response time back to normal.');
  end if;
  return jsonb_build_object('subsidiary', s.code, 'status', v_status, 'consecutive_failures', v_failures);
end;
$f$;

-- Raise alerts for overdue work and approvals waiting too long (called hourly by the server).
create or replace function public.core_scan_records(p_portfolio_id uuid)
returns integer language plpgsql security invoker set search_path = pg_catalog, public as $f$
declare r record; v_count integer := 0;
begin
  if not private.is_service_role() then raise exception 'Scans are run by the server only'; end if;
  for r in select a.id, a.task_ref, a.description, a.deadline, a.priority from public.action_items a
            where a.portfolio_id = p_portfolio_id and a.deadline < now()
              and a.status not in ('completed', 'failed', 'cancelled') loop
    perform private.raise_core_alert(p_portfolio_id, null, 'overdue:' || r.id, 'deadline',
      case when r.priority in ('high', 'critical') then 'warning' else 'info' end,
      r.task_ref || ' is overdue', format('%s was due %s.', left(r.description, 200), to_char(r.deadline, 'DD Mon YYYY HH24:MI')),
      'Work that misses its deadline holds up whatever depends on it.',
      jsonb_build_array(jsonb_build_object('type', 'action_item', 'id', r.id, 'ref', r.task_ref)),
      'Reassign it, move the deadline, or cancel it.', true);
    v_count := v_count + 1;
  end loop;
  for r in select ap.id, ap.summary, ap.created_at from public.approval_requests ap
            where ap.portfolio_id = p_portfolio_id and ap.status = 'pending' and ap.created_at < now() - interval '48 hours' loop
    perform private.raise_core_alert(p_portfolio_id, null, 'approval_waiting:' || r.id, 'governance', 'warning',
      'An approval has waited over two days', left(r.summary, 300),
      'Work at authority level 3 or 4 cannot start until you decide.',
      jsonb_build_array(jsonb_build_object('type', 'approval_request', 'id', r.id)),
      'Approve or reject it in the boardroom.', true);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$f$;

------------------------------------------------------------------------------
-- 9. Situation, context and briefings (read only, built from records)
------------------------------------------------------------------------------

create or replace function private.core_situation(p_portfolio_id uuid, p_max_sensitivity text)
returns jsonb language sql stable security definer set search_path = pg_catalog, public as $f$
  select jsonb_build_object(
    'generated_at', now(),
    'portfolio', (select jsonb_build_object('id', p.id, 'name', p.name) from public.portfolios p where p.id = p_portfolio_id),
    'subsidiaries', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'code', s.code, 'name', s.name, 'is_holding', s.is_holding, 'description', s.description,
        'capabilities', s.capabilities, 'aliases', s.aliases, 'integration_level', s.integration_level,
        'monitoring_enabled', s.monitoring_enabled, 'health_status', s.health_status, 'last_checked_at', s.last_checked_at,
        'infrastructure_verification', s.infrastructure_verification, 'public_url', s.public_url,
        'repository', s.repository, 'worker_name', s.worker_name, 'has_database_ref', s.database_ref is not null,
        'last_check', (select jsonb_build_object('outcome', h.outcome, 'http_status', h.http_status, 'latency_ms', h.latency_ms, 'checked_at', h.checked_at, 'error', h.error)
                        from public.subsidiary_health_checks h where h.subsidiary_id = s.id order by h.checked_at desc limit 1)
      ) order by s.is_holding desc, s.name) from public.group_subsidiaries s where s.portfolio_id = p_portfolio_id), '[]'::jsonb),
    'alerts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'subsidiary_id', a.subsidiary_id, 'category', a.category, 'severity', a.severity, 'title', a.title,
        'what_happened', a.what_happened, 'why_it_matters', a.why_it_matters, 'evidence', a.evidence,
        'recommended_response', a.recommended_response, 'requires_human', a.requires_human, 'status', a.status,
        'occurrences', a.occurrences, 'first_seen_at', a.first_seen_at, 'last_seen_at', a.last_seen_at)
      order by case a.severity when 'critical' then 0 when 'warning' then 1 else 2 end, a.last_seen_at desc)
      from public.core_alerts a where a.portfolio_id = p_portfolio_id and a.status in ('open', 'acknowledged')), '[]'::jsonb),
    'approvals_pending', coalesce((select jsonb_agg(jsonb_build_object('id', ap.id, 'summary', ap.summary, 'authority_level', ap.authority_level, 'created_at', ap.created_at) order by ap.created_at)
      from public.approval_requests ap where ap.portfolio_id = p_portfolio_id and ap.status = 'pending'), '[]'::jsonb),
    'open_tasks', (select jsonb_build_object(
        'total', count(*),
        'blocked', count(*) filter (where a.status = 'blocked'),
        'waiting_for_approval', count(*) filter (where a.status = 'waiting_for_approval'),
        'overdue', count(*) filter (where a.deadline < now()))
      from public.action_items a where a.portfolio_id = p_portfolio_id and a.status not in ('completed', 'failed', 'cancelled')),
    'meetings_next_7_days', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'starts_at', m.scheduled_start) order by m.scheduled_start)
      from public.meetings m where m.portfolio_id = p_portfolio_id and m.status = 'scheduled'
        and m.scheduled_start between now() and now() + interval '7 days'), '[]'::jsonb),
    'agents', (select jsonb_build_object(
        'executives', count(*) filter (where coalesce(e.agent_kind, 'executive') = 'executive'),
        'executives_configured', count(*) filter (where coalesce(e.agent_kind, 'executive') = 'executive' and e.configuration_status = 'configured'),
        'operating_agents', count(*) filter (where e.agent_kind in ('orchestrator', 'operator')),
        'operating_configured', count(*) filter (where e.agent_kind in ('orchestrator', 'operator') and e.configuration_status = 'configured'))
      from public.executive_agents e where e.portfolio_id = p_portfolio_id),
    'opportunities', coalesce((select jsonb_agg(jsonb_build_object('id', cm.id, 'title', cm.title, 'updated_at', cm.updated_at) order by cm.updated_at desc)
      from (select * from public.corporate_memory cm2 where cm2.portfolio_id = p_portfolio_id and cm2.kind = 'opportunity' and cm2.status = 'active'
              and (cm2.sensitivity = 'internal' or (p_max_sensitivity in ('confidential', 'restricted') and cm2.sensitivity = 'confidential')
                   or p_max_sensitivity = 'restricted')
            order by cm2.updated_at desc limit 5) cm), '[]'::jsonb),
    'finance_connected', false
  );
$f$;

create or replace function private.core_max_sensitivity(p_portfolio_id uuid)
returns text language sql stable security definer set search_path = pg_catalog, public as $f$
  select case
    when private.has_portfolio_role(p_portfolio_id, array['owner', 'admin']) then 'restricted'
    when private.has_portfolio_role(p_portfolio_id, array['editor']) then 'confidential'
    else 'internal' end;
$f$;

-- What members see on the Situational Awareness page.
create or replace function public.core_situation(p_portfolio_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $f$
begin
  if not private.has_portfolio_role(p_portfolio_id, array['owner', 'admin', 'editor', 'viewer']) then
    raise exception 'Not a member of this portfolio';
  end if;
  return private.core_situation(p_portfolio_id, private.core_max_sensitivity(p_portfolio_id));
end;
$f$;

-- What the server gives the core for one founder message: the situation plus the memory
-- that person may see. The caller's sensitivity ceiling is passed in from their membership.
create or replace function public.core_context(p_portfolio_id uuid, p_user_id uuid, p_query text)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, public as $f$
declare
  v_role text;
  v_ceiling text;
  v_words text[];
begin
  if not private.is_service_role() then raise exception 'Core context is assembled by the server only'; end if;
  select role into v_role from public.portfolio_memberships
   where portfolio_id = p_portfolio_id and user_id = p_user_id and status = 'active';
  if v_role is null then raise exception 'Not a member of this portfolio'; end if;
  v_ceiling := case when v_role in ('owner', 'admin') then 'restricted' when v_role = 'editor' then 'confidential' else 'internal' end;
  select array_agg(w) into v_words from (
    select distinct lower(w) w from regexp_split_to_table(coalesce(p_query, ''), '[^[:alnum:]]+') w where char_length(w) >= 4 limit 12) x;
  return private.core_situation(p_portfolio_id, v_ceiling) || jsonb_build_object(
    'role', v_role,
    'settings', (select to_jsonb(cs) - 'updated_by' from public.core_settings cs where cs.portfolio_id = p_portfolio_id),
    'memory', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'title', m.title, 'body', left(m.body, 1500),
                                                           'sensitivity', m.sensitivity, 'subsidiary_id', m.subsidiary_id, 'updated_at', m.updated_at))
      from (select * from public.corporate_memory m
             where m.portfolio_id = p_portfolio_id and m.status = 'active'
               and (m.retain_until is null or m.retain_until >= current_date)
               and (m.sensitivity = 'internal' or (v_ceiling in ('confidential', 'restricted') and m.sensitivity = 'confidential') or v_ceiling = 'restricted')
               and (v_words is null or exists (select 1 from unnest(v_words) w where lower(m.title || ' ' || m.body) like '%' || w || '%'))
             order by m.updated_at desc limit 8) m), '[]'::jsonb),
    'executives', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'role_key', e.role_key, 'title', e.title,
                                                               'configured', e.configuration_status = 'configured' and e.availability = 'available'))
      from public.executive_agents e join public.companies c on c.id = e.company_id
     where e.portfolio_id = p_portfolio_id and c.code = 'orion' and coalesce(e.agent_kind, 'executive') = 'executive'), '[]'::jsonb)
  );
end;
$f$;

create or replace function private.render_core_briefing(p_portfolio_id uuid, p_kind text)
returns table (markdown text, spoken text, data jsonb) language plpgsql stable security definer set search_path = pg_catalog, public as $f$
declare
  sit jsonb := private.core_situation(p_portfolio_id, 'internal');
  v_name text := coalesce((select assistant_name from public.core_settings where portfolio_id = p_portfolio_id), 'ORION J.A.R.V.I.S.');
  v_subs integer := jsonb_array_length(sit->'subsidiaries');
  v_monitored integer; v_up integer; v_problem integer;
  v_attention integer; v_infra integer; v_opps integer; v_approvals integer;
  v_md text; v_spoken text; r jsonb;
begin
  select count(*) filter (where (s->>'monitoring_enabled')::boolean),
         count(*) filter (where s->>'health_status' = 'up'),
         count(*) filter (where s->>'health_status' in ('degraded', 'down'))
    into v_monitored, v_up, v_problem from jsonb_array_elements(sit->'subsidiaries') s;
  select count(*) filter (where (a->>'requires_human')::boolean and a->>'severity' <> 'info'),
         count(*) filter (where a->>'category' = 'infrastructure')
    into v_attention, v_infra from jsonb_array_elements(sit->'alerts') a;
  v_approvals := jsonb_array_length(sit->'approvals_pending');
  v_opps := jsonb_array_length(sit->'opportunities');
  v_attention := v_attention + v_approvals;

  v_md := format(E'# %s briefing — %s\n\n', initcap(p_kind), to_char(now() at time zone 'Africa/Johannesburg', 'Dy DD Mon YYYY HH24:MI'));
  v_md := v_md || format(E'**Subsidiaries:** %s registered · %s monitored · %s responding · %s with problems · %s not monitored.\n\n',
                         v_subs, v_monitored, v_up, v_problem, v_subs - v_monitored);
  v_md := v_md || E'## Requires your attention\n';
  for r in select a from jsonb_array_elements(sit->'alerts') a where (a->>'requires_human')::boolean and a->>'severity' <> 'info' loop
    v_md := v_md || format(E'- **%s** (%s): %s _Recommended:_ %s\n', r->>'title', r->>'severity', r->>'what_happened', r->>'recommended_response');
  end loop;
  for r in select a from jsonb_array_elements(sit->'approvals_pending') a loop
    v_md := v_md || format(E'- Approval waiting (L%s): %s\n', r->>'authority_level', r->>'summary');
  end loop;
  if v_attention = 0 then v_md := v_md || E'- Nothing recorded needs you.\n'; end if;
  v_md := v_md || format(E'\n## Work\n- %s open tasks · %s blocked · %s waiting for approval · %s overdue\n',
                         sit->'open_tasks'->>'total', sit->'open_tasks'->>'blocked', sit->'open_tasks'->>'waiting_for_approval', sit->'open_tasks'->>'overdue');
  v_md := v_md || E'\n## Coming up (7 days)\n';
  for r in select m from jsonb_array_elements(sit->'meetings_next_7_days') m loop
    v_md := v_md || format(E'- %s — %s\n', r->>'title', to_char((r->>'starts_at')::timestamptz at time zone 'Africa/Johannesburg', 'Dy DD Mon HH24:MI'));
  end loop;
  if jsonb_array_length(sit->'meetings_next_7_days') = 0 then v_md := v_md || E'- No meetings scheduled.\n'; end if;
  v_md := v_md || E'\n## Opportunities on record\n';
  for r in select o from jsonb_array_elements(sit->'opportunities') o loop
    v_md := v_md || format(E'- %s\n', r->>'title');
  end loop;
  if v_opps = 0 then v_md := v_md || E'- None recorded in corporate memory.\n'; end if;
  v_md := v_md || E'\n## What this briefing cannot see\n- Financial accounts: none connected, so no revenue or cash figures are reported.\n';
  if v_subs - v_monitored > 0 then
    v_md := v_md || format(E'- %s subsidiaries are not monitored yet; their status is unknown, not healthy.\n', v_subs - v_monitored);
  end if;

  v_spoken := format('%s. ', case when extract(hour from now() at time zone 'Africa/Johannesburg') < 12 then 'Good morning'
                                   when extract(hour from now() at time zone 'Africa/Johannesburg') < 18 then 'Good afternoon' else 'Good evening' end);
  v_spoken := v_spoken || case
    when v_monitored = 0 then 'No subsidiary is monitored yet, so I cannot confirm that any of them is operational. '
    when v_problem = 0 then format('All %s monitored subsidiaries are responding. ', v_monitored)
    else format('%s of %s monitored subsidiaries %s problems. ', v_problem, v_monitored, case when v_problem = 1 then 'has' else 'have' end) end;
  v_spoken := v_spoken || case when v_attention = 0 then 'Nothing on record requires your attention'
                               else format('%s %s your attention', v_attention, case when v_attention = 1 then 'matter requires' else 'matters require' end) end;
  v_spoken := v_spoken || case when v_infra > 0 then format(', including %s infrastructure %s', v_infra, case when v_infra = 1 then 'warning' else 'warnings' end) else '' end;
  v_spoken := v_spoken || case when v_opps > 0 then format(', and %s recorded %s worth reviewing.', v_opps, case when v_opps = 1 then 'opportunity' else 'opportunities' end) else '.' end;
  v_spoken := v_spoken || ' No financial accounts are connected.';
  return query select v_md, v_spoken, jsonb_build_object('situation', sit, 'assistant_name', v_name);
end;
$f$;

create or replace function public.core_generate_briefing(p_portfolio_id uuid, p_kind text default 'daily')
returns public.core_briefings language plpgsql security definer set search_path = pg_catalog, public as $f$
declare
  b record; v_row public.core_briefings; v_start date;
begin
  if not private.has_portfolio_role(p_portfolio_id, array['owner', 'admin', 'editor']) then
    raise exception 'Only editors and above can generate briefings';
  end if;
  if p_kind not in ('daily', 'weekly', 'monthly') then raise exception 'Unknown briefing kind'; end if;
  v_start := case p_kind when 'daily' then (now() at time zone 'Africa/Johannesburg')::date
                         when 'weekly' then date_trunc('week', now() at time zone 'Africa/Johannesburg')::date
                         else date_trunc('month', now() at time zone 'Africa/Johannesburg')::date end;
  select * into b from private.render_core_briefing(p_portfolio_id, p_kind);
  insert into public.core_briefings (portfolio_id, kind, period_start, markdown, spoken, data, generated_by)
  values (p_portfolio_id, p_kind, v_start, b.markdown, b.spoken, b.data, 'request')
  on conflict (portfolio_id, kind, period_start) do update
    set markdown = excluded.markdown, spoken = excluded.spoken, data = excluded.data, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$f$;

-- Hourly job: writes each portfolio's daily briefing once, at its local briefing hour.
create or replace function private.generate_due_core_briefings()
returns integer language plpgsql security definer set search_path = pg_catalog, public as $f$
declare r record; b record; v_count integer := 0; v_today date;
begin
  for r in select cs.* from public.core_settings cs loop
    v_today := (now() at time zone r.timezone)::date;
    continue when extract(hour from now() at time zone r.timezone) < r.briefing_hour_local;
    continue when exists (select 1 from public.core_briefings where portfolio_id = r.portfolio_id and kind = 'daily' and period_start = v_today);
    select * into b from private.render_core_briefing(r.portfolio_id, 'daily');
    insert into public.core_briefings (portfolio_id, kind, period_start, markdown, spoken, data, generated_by)
    values (r.portfolio_id, 'daily', v_today, b.markdown, b.spoken, b.data, 'schedule') on conflict do nothing;
    insert into public.notifications (portfolio_id, user_id, kind, title, body)
    select r.portfolio_id, m.user_id, 'core_briefing', 'Your briefing is ready', left(b.spoken, 300)
      from public.portfolio_memberships m where m.portfolio_id = r.portfolio_id and m.status = 'active' and m.role in ('owner', 'admin');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$f$;

-- The scheduled cycle reaches the job through the API, so it needs a public, server-only entry point.
create or replace function public.core_generate_due_briefings()
returns integer language plpgsql security invoker set search_path = pg_catalog, public as $f$
begin
  if not private.is_service_role() then raise exception 'Scheduled briefings are written by the server only'; end if;
  return private.generate_due_core_briefings();
end;
$f$;

------------------------------------------------------------------------------
-- 10. Installing the registry
------------------------------------------------------------------------------

-- Seeds the eight subsidiaries from the Phase 0 audit (docs/core/PHASE_0_AUDIT.md).
-- Every entry starts unmonitored and with health unknown. Idempotent.
create or replace function public.core_install(p_portfolio_id uuid)
returns integer language plpgsql security definer set search_path = pg_catalog, public as $f$
declare v_count integer;
begin
  if not private.has_portfolio_role(p_portfolio_id, array['owner']) then
    raise exception 'Only the portfolio owner can install the intelligence core';
  end if;
  insert into public.core_settings (portfolio_id) values (p_portfolio_id) on conflict do nothing;
  -- Adds the Group CTO and Communications executives to a boardroom installed before them (idempotent).
  if exists (select 1 from public.companies where portfolio_id = p_portfolio_id and code = 'orion') then
    perform public.boardroom_install_group(p_portfolio_id);
  end if;
  insert into public.group_subsidiaries (portfolio_id, code, name, is_holding, description, capabilities, aliases, company_id,
                                         repository, worker_name, public_url, database_ref, infrastructure_evidence, infrastructure_verification)
  select p_portfolio_id, v.code, v.name, v.is_holding, v.description, v.capabilities, v.aliases,
         (select c.id from public.companies c where c.portfolio_id = p_portfolio_id and c.code = v.company_code),
         v.repository, v.worker_name, v.public_url, v.database_ref, v.evidence, v.verification
  from (values
    ('orion', 'Orion Ventures', true, 'Parent holding company: group governance, intelligence and executive management.',
     array['group governance', 'capital allocation', 'executive management'], array['orion', 'group', 'holding company'], 'orion',
     'officialdawg25-ai/Orion-Ventures', 'orion-ventures', 'https://orion-ventures.officialdawg25.workers.dev', 'blbtppjqbpcuoivvqqhe',
     'Worker orion-ventures exists on the Cloudflare account; URL follows the account''s workers.dev pattern (not probed). Database ref is recorded in the repository but the project was not accessible to the audit.', 'partial'),
    ('vybe', 'VYBE', false, 'Social discovery, events, entertainment and creative-economy platform.',
     array['events', 'social discovery', 'live streaming', 'creator economy'], array['vybe', 'vibe'], null,
     'officialdawg25-ai/Vybe', 'vybe', 'https://vybe.officialdawg25.workers.dev', 'ukgtcungmisthtmknxni',
     'Workers vybe and vybe-intelligence exist; URL and database ref appear in the repository configuration. Database not accessible to the audit.', 'partial'),
    ('learnora', 'Learnora', false, 'Educational technology and intelligent learning ecosystem.',
     array['education', 'assessment', 'learning analytics'], array['learnora'], null,
     'officialdawg25-ai/Learnora-', 'learnora', 'https://learnora.officialdawg25.workers.dev', 'gkloowmlfxfrwcxggnzl',
     'Supabase project "Learnora" is reachable through the connected Supabase account and matches the repository''s project ref; worker learnora exists.', 'partial'),
    ('noctra', 'Noctra Hours', false, 'Digital infrastructure and software development studio.',
     array['software development', 'web and mobile apps', 'infrastructure', 'technical incident support'], array['noctra', 'noctra hours', 'the studio'], 'noctra',
     'officialdawg25-ai/Noctra-Hours-', 'noctra-hours', 'https://noctra-hours.pages.dev', null,
     'Site answered HTTP 200 during the audit (29 Dec 2026); worker noctra-hours exists.', 'partial'),
    ('dawg', 'DAWG Clothing', false, 'Fashion and apparel business.',
     array['apparel', 'retail', 'e-commerce'], array['dawg', 'dawg clothing'], null,
     'officialdawg25-ai/DAWG', 'dawg', 'https://dawg.officialdawg25.workers.dev', null,
     'Worker dawg exists; URL inferred from the account''s workers.dev pattern; no database reference found in the repository.', 'inferred'),
    ('cozywash', 'CozyWash', false, 'Mobile vehicle cleaning and service platform.',
     array['mobile vehicle cleaning', 'bookings', 'field operations'], array['cozywash', 'cozy wash'], null,
     'officialdawg25-ai/cozywash', 'cozywash', 'https://cozywash.officialdawg25.workers.dev', 'nfqnklejvxoymbuqwxzu',
     'Worker cozywash exists; URL and database ref appear in the repository. Database not accessible to the audit.', 'partial'),
    ('ocean_breeze', 'Ocean Breeze', false, 'Water brand.',
     array['bottled water', 'retail distribution'], array['ocean breeze', 'oceanbreeze', 'water brand'], null,
     'officialdawg25-ai/Ocean-Breeze-', 'ocean-breeze', 'https://ocean-breeze.officialdawg25.workers.dev', 'rrvbhdpgcqhdlajlfnkd',
     'Worker ocean-breeze exists; URL and database ref appear in the repository. Database not accessible to the audit.', 'partial'),
    ('pulse', 'AI Pulse Grow', false, 'AI-driven business growth intelligence.',
     array['digital marketing', 'growth intelligence', 'content'], array['pulse', 'ai pulse', 'ai pulse grow'], 'pulse',
     'officialdawg25-ai/AI-Pulse-Grow', 'ai-pulse-grow-source-ingestion', null, null,
     'Repository holds only a README; worker ai-pulse-grow-source-ingestion exists but no public application was found.', 'inferred')
  ) as v(code, name, is_holding, description, capabilities, aliases, company_code, repository, worker_name, public_url, database_ref, evidence, verification)
  on conflict (portfolio_id, code) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$f$;

------------------------------------------------------------------------------
-- 11. Grants and row-level security
------------------------------------------------------------------------------

alter table public.core_settings enable row level security;
alter table public.group_subsidiaries enable row level security;
alter table public.subsidiary_health_checks enable row level security;
alter table public.core_alerts enable row level security;
alter table public.core_threads enable row level security;
alter table public.core_messages enable row level security;
alter table public.corporate_memory enable row level security;
alter table public.core_briefings enable row level security;

revoke all on public.core_settings, public.group_subsidiaries, public.subsidiary_health_checks, public.core_alerts,
  public.core_threads, public.core_messages, public.corporate_memory, public.core_briefings from anon, authenticated;

grant select on public.core_settings, public.group_subsidiaries, public.subsidiary_health_checks, public.core_alerts,
  public.core_threads, public.core_messages, public.corporate_memory, public.core_briefings to authenticated;
grant update (assistant_name, autonomy_level, language, voice_name, voice_rate, wake_word, timezone, briefing_hour_local)
  on public.core_settings to authenticated;
grant insert (portfolio_id, code, name, description, capabilities, aliases, company_id, repository, worker_name, public_url,
              database_ref, infrastructure_evidence, infrastructure_verification, monitoring_enabled)
  on public.group_subsidiaries to authenticated;
grant update (name, description, capabilities, aliases, repository, worker_name, public_url, database_ref,
              infrastructure_evidence, infrastructure_verification, monitoring_enabled)
  on public.group_subsidiaries to authenticated;
grant update (status, resolution_note) on public.core_alerts to authenticated;
grant insert (id, portfolio_id, title) on public.core_threads to authenticated;
grant update (title) on public.core_threads to authenticated;
grant delete on public.core_threads to authenticated;
grant insert (portfolio_id, thread_id, role, content, channel, client_message_id) on public.core_messages to authenticated;
grant insert (portfolio_id, subsidiary_id, kind, title, body, sensitivity, source_ref, retain_until) on public.corporate_memory to authenticated;
grant update (subsidiary_id, kind, title, body, sensitivity, status, retain_until) on public.corporate_memory to authenticated;
grant delete on public.corporate_memory to authenticated;

-- The server reads everything and writes only what the core produces.
grant select on public.core_settings, public.group_subsidiaries, public.subsidiary_health_checks, public.core_alerts,
  public.core_threads, public.core_messages, public.corporate_memory, public.core_briefings to service_role;
grant update (health_status, last_checked_at, consecutive_failures, infrastructure_verification, integration_level, updated_at)
  on public.group_subsidiaries to service_role;
grant insert on public.subsidiary_health_checks to service_role;
grant insert (portfolio_id, user_id, title) on public.core_threads to service_role;
grant update (focus, title, updated_at) on public.core_threads to service_role;
grant insert on public.core_messages to service_role;
grant insert (portfolio_id, subsidiary_id, kind, title, body, sensitivity, source_type, source_ref, retain_until) on public.corporate_memory to service_role;

create policy core_settings_read on public.core_settings for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy core_settings_update on public.core_settings for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

create policy subsidiaries_read on public.group_subsidiaries for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy subsidiaries_insert on public.group_subsidiaries for insert to authenticated
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy subsidiaries_update on public.group_subsidiaries for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy subsidiaries_server on public.group_subsidiaries for all to service_role using (true) with check (true);

create policy health_read on public.subsidiary_health_checks for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy health_server on public.subsidiary_health_checks for all to service_role using (true) with check (true);

create policy alerts_read on public.core_alerts for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy alerts_update on public.core_alerts for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy alerts_server on public.core_alerts for all to service_role using (true) with check (true);

-- A conversation belongs to the person who started it.
create policy threads_own on public.core_threads for all to authenticated
  using (user_id = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']))
  with check (user_id = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy threads_server on public.core_threads for all to service_role using (true) with check (true);
create policy messages_own on public.core_messages for select to authenticated
  using (exists (select 1 from public.core_threads t where t.id = thread_id and t.user_id = auth.uid()));
create policy messages_insert_own on public.core_messages for insert to authenticated
  with check (role = 'founder' and exists (select 1 from public.core_threads t where t.id = thread_id and t.user_id = auth.uid()
                                           and t.portfolio_id = core_messages.portfolio_id));
create policy messages_server on public.core_messages for all to service_role using (true) with check (true);

create policy memory_read on public.corporate_memory for select to authenticated
  using (case sensitivity
           when 'internal' then private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer'])
           when 'confidential' then private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor'])
           else private.has_portfolio_role(portfolio_id, array['owner', 'admin']) end);
create policy memory_insert on public.corporate_memory for insert to authenticated
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor'])
              and (sensitivity <> 'restricted' or private.has_portfolio_role(portfolio_id, array['owner', 'admin'])));
create policy memory_update on public.corporate_memory for update to authenticated
  using (case sensitivity when 'restricted' then private.has_portfolio_role(portfolio_id, array['owner', 'admin'])
              else private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']) end)
  with check (sensitivity <> 'restricted' or private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy memory_delete on public.corporate_memory for delete to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy memory_server on public.corporate_memory for all to service_role using (true) with check (true);

create policy briefings_read on public.core_briefings for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy briefings_server on public.core_briefings for all to service_role using (true) with check (true);
create policy settings_server on public.core_settings for all to service_role using (true) with check (true);

revoke all on function private.raise_core_alert(uuid, uuid, text, text, text, text, text, text, jsonb, text, boolean) from public, anon, authenticated;
revoke all on function private.resolve_core_alert(uuid, text, text) from public, anon, authenticated;
revoke all on function private.core_situation(uuid, text) from public, anon;
revoke all on function private.render_core_briefing(uuid, text) from public, anon, authenticated;
revoke all on function private.generate_due_core_briefings() from public, anon, authenticated;
grant execute on function private.raise_core_alert(uuid, uuid, text, text, text, text, text, text, jsonb, text, boolean) to service_role;
grant execute on function private.resolve_core_alert(uuid, text, text) to service_role;
grant execute on function private.core_situation(uuid, text) to authenticated, service_role;
grant execute on function private.core_max_sensitivity(uuid) to authenticated, service_role;
grant execute on function private.render_core_briefing(uuid, text) to service_role;
grant execute on function private.generate_due_core_briefings() to service_role;

revoke all on function public.core_record_health_check(uuid, text, integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.core_scan_records(uuid) from public, anon, authenticated;
revoke all on function public.core_context(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.core_situation(uuid) from public, anon;
revoke all on function public.core_generate_briefing(uuid, text) from public, anon;
revoke all on function public.core_install(uuid) from public, anon;
grant execute on function public.core_record_health_check(uuid, text, integer, integer, text, text) to service_role;
grant execute on function public.core_scan_records(uuid) to service_role;
revoke all on function public.core_generate_due_briefings() from public, anon, authenticated;
grant execute on function public.core_generate_due_briefings() to service_role;
grant execute on function public.core_context(uuid, uuid, text) to service_role;
grant execute on function public.core_situation(uuid) to authenticated, service_role;
grant execute on function public.core_generate_briefing(uuid, text) to authenticated;
grant execute on function public.core_install(uuid) to authenticated;

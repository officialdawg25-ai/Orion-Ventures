-- Operating teams: a "one-person" growth team for each company (Orion Ventures,
-- AI Pulse Grow, Noctra Hours) — an orchestrator plus 35 agents in seven
-- departments, rules written once, an approval desk, a measured loop
-- (post -> lead -> call -> revenue -> next week's plan), human interrupts and a
-- daily morning brief.
--
-- Honesty rules carried into the schema:
--   * every agent is installed unconfigured and inherits boardroom governance;
--   * an integration is "not_connected" until a person attests it with evidence
--     ("owner_attested") or the server verifies it ("verified");
--   * nothing is approved, scheduled or posted by an agent; "posted" requires a
--     public URL as evidence;
--   * leads hold a reference into the system of record, not raw contact details.

------------------------------------------------------------------------------
-- Roster extensions
------------------------------------------------------------------------------

alter table public.agent_role_catalog
  add column if not exists agent_kind text not null default 'executive'
    check (agent_kind in ('executive', 'orchestrator', 'operator')),
  add column if not exists team_department text
    check (team_department in ('research', 'creative', 'distribution', 'nurture', 'leads', 'search', 'analytics')),
  add column if not exists integration_keys text[] not null default '{}',
  add column if not exists work_products text[] not null default '{}';

alter table public.agent_role_catalog
  add constraint role_catalog_operator_department
    check ((agent_kind = 'operator') = (team_department is not null));

alter table public.executive_agents
  add column if not exists agent_kind text not null default 'executive'
    check (agent_kind in ('executive', 'orchestrator', 'operator')),
  add column if not exists team_department text
    check (team_department in ('research', 'creative', 'distribution', 'nurture', 'leads', 'search', 'analytics'));

alter table public.agent_model_runs drop constraint if exists agent_model_runs_context_type_check;
alter table public.agent_model_runs add constraint agent_model_runs_context_type_check
  check (context_type in ('conversation', 'meeting', 'task', 'coordinator', 'operator'));

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'meeting_invitation', 'meeting_reminder', 'task_assigned', 'approval_required', 'task_failed',
  'agent_report', 'milestone', 'financial_alert', 'incident', 'loop_interrupt', 'morning_brief'));

------------------------------------------------------------------------------
-- Reference catalogues
------------------------------------------------------------------------------

create table if not exists public.operating_departments (
  company_code text not null check (company_code in ('orion', 'pulse', 'noctra')),
  department_key text not null
    check (department_key in ('research', 'creative', 'distribution', 'nurture', 'leads', 'search', 'analytics')),
  name text not null,
  position smallint not null,
  purpose text not null,
  supervisor_role_key text not null references public.agent_role_catalog(role_key),
  primary key (company_code, department_key)
);

create table if not exists public.integration_catalog (
  integration_key text primary key check (integration_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null,
  category text not null check (category in ('channel', 'research', 'messaging', 'payments', 'crm', 'system_of_record',
    'rules', 'email', 'creative', 'scheduling', 'calendar', 'website', 'analytics', 'source_control')),
  purpose text not null
);

create table if not exists public.company_integration_template (
  company_code text not null check (company_code in ('orion', 'pulse', 'noctra')),
  integration_key text not null references public.integration_catalog(integration_key),
  placement text not null check (placement in ('channel', 'system_of_record', 'rules', 'tool')),
  position smallint not null default 0,
  primary key (company_code, integration_key, placement)
);

create table if not exists public.growth_interrupt_rules (
  rule_key text primary key,
  title text not null,
  handled_by text not null,
  description text not null,
  position smallint not null
);

------------------------------------------------------------------------------
-- Per-company operating records
------------------------------------------------------------------------------

create table if not exists public.company_integrations (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  integration_key text not null references public.integration_catalog(integration_key),
  placement text not null check (placement in ('channel', 'system_of_record', 'rules', 'tool')),
  position smallint not null default 0,
  status text not null default 'not_connected'
    check (status in ('not_connected', 'owner_attested', 'verified', 'error', 'disabled')),
  attested_by uuid references auth.users(id),
  attested_at timestamptz,
  evidence text not null default '' check (char_length(evidence) <= 1000),
  verified_at timestamptz,
  last_error text not null default '' check (char_length(last_error) <= 1000),
  updated_at timestamptz not null default now(),
  unique (company_id, integration_key, placement),
  constraint company_integrations_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint attested_needs_evidence check (
    status <> 'owner_attested' or (attested_by is not null and attested_at is not null and char_length(trim(evidence)) >= 10)),
  constraint verified_needs_time check (status <> 'verified' or verified_at is not null)
);

create table if not exists public.growth_settings (
  company_id uuid primary key,
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  timezone text not null default 'Africa/Johannesburg',
  brief_hour_local smallint not null default 7 check (brief_hour_local between 0 and 23),
  hot_lead_score smallint not null default 70 check (hot_lead_score between 1 and 100),
  viral_multiplier numeric(6,2) not null default 5 check (viral_multiplier >= 1),
  viral_min_views integer not null default 1000 check (viral_min_views >= 0),
  updated_at timestamptz not null default now(),
  constraint growth_settings_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade
);

-- "Rules once": eight folders the owner writes once and every agent reads.
create table if not exists public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  folder text not null check (folder in ('voice', 'offer', 'rules', 'audience', 'content', 'channels', 'compliance', 'reporting')),
  title text not null check (char_length(trim(title)) between 1 and 160),
  body text not null default '' check (char_length(body) <= 20000),
  version integer not null default 1,
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, folder, title),
  constraint knowledge_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  -- Rule files are read by agents: they must never carry credentials.
  constraint knowledge_no_secrets check (
    body !~* '(sk-[a-z0-9_-]{16,}|-----begin [a-z ]*private key|(password|passwd|api[_ -]?key|secret|token)\s*[:=]\s*\S{6,})')
);

-- posts.db — the content index.
create table if not exists public.growth_content_items (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  kind text not null check (kind in ('idea', 'research_note', 'post', 'short_video', 'long_video', 'carousel', 'graphic',
    'email', 'newsletter', 'article', 'landing_page', 'case_study', 'lead_magnet')),
  channel text references public.integration_catalog(integration_key),
  title text not null check (char_length(trim(title)) between 1 and 300),
  body text not null default '' check (char_length(body) <= 20000),
  status text not null default 'idea'
    check (status in ('idea', 'drafted', 'pending_approval', 'approved', 'scheduled', 'posted', 'rejected', 'archived')),
  plan_week date,
  scheduled_for timestamptz,
  posted_at timestamptz,
  external_url text check (external_url is null or (external_url ~ '^https://[^[:space:]]{4,}$' and char_length(external_url) <= 500)),
  compliance_flags text[] not null default '{}',
  risky_claim boolean not null default false,
  review_notes text not null default '' check (char_length(review_notes) <= 2000),
  created_by uuid references auth.users(id),
  created_by_agent_id uuid,
  model_run_id uuid references public.agent_model_runs(id),
  derived_from_content_id uuid references public.growth_content_items(id) on delete set null,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  rejection_reason text not null default '' check (char_length(rejection_reason) <= 1000),
  views bigint check (views >= 0),
  engagements bigint check (engagements >= 0),
  metrics_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint content_agent_same_portfolio foreign key (portfolio_id, created_by_agent_id)
    references public.executive_agents (portfolio_id, id),
  constraint content_has_author check (created_by is not null or created_by_agent_id is not null),
  constraint content_posted_evidence check (status <> 'posted' or (external_url is not null and posted_at is not null)),
  constraint content_scheduled_time check (status <> 'scheduled' or scheduled_for is not null)
);
create index if not exists content_company_status_idx on public.growth_content_items (company_id, status);
create index if not exists content_company_posted_idx on public.growth_content_items (company_id, posted_at desc);

-- leads.db — references into the CRM only (POPIA minimisation).
create table if not exists public.growth_leads (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  source_content_id uuid references public.growth_content_items(id) on delete set null,
  channel text references public.integration_catalog(integration_key),
  display_name text not null check (char_length(trim(display_name)) between 1 and 120),
  contact_ref text not null default '' check (char_length(contact_ref) <= 200 and contact_ref !~ '@' and contact_ref !~ '[0-9 ]{9,}'),
  score smallint not null default 0 check (score between 0 and 100),
  status text not null default 'new'
    check (status in ('new', 'qualified', 'booked', 'won', 'lost', 'unsubscribed', 'needs_human')),
  consent_basis text not null default 'unknown' check (consent_basis in ('consent', 'legitimate_interest', 'contract', 'unknown')),
  notes text not null default '' check (char_length(notes) <= 2000),
  created_by uuid references auth.users(id),
  created_by_agent_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leads_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade
);
create index if not exists leads_company_idx on public.growth_leads (company_id, status);

-- Comments and DMs handled by the community agents.
create table if not exists public.growth_engagements (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  content_id uuid references public.growth_content_items(id) on delete set null,
  channel text references public.integration_catalog(integration_key),
  kind text not null check (kind in ('comment', 'dm', 'mention')),
  sentiment text not null default 'unknown' check (sentiment in ('positive', 'neutral', 'negative', 'unknown')),
  wants_human boolean not null default false,
  summary text not null default '' check (char_length(summary) <= 1000),
  status text not null default 'received' check (status in ('received', 'replied', 'escalated', 'ignored')),
  replied_at timestamptz,
  replied_by_agent_id uuid,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  constraint engagements_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint engagement_replied_time check (status <> 'replied' or replied_at is not null)
);

-- sales.db — calls, sales and commitments attributed to content.
create table if not exists public.growth_outcomes (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  lead_id uuid references public.growth_leads(id) on delete set null,
  content_id uuid references public.growth_content_items(id) on delete set null,
  kind text not null check (kind in ('call_booked', 'call_held', 'sale', 'refund', 'commitment')),
  amount numeric(14,2) check (amount is null or amount >= 0),
  currency char(3) check (currency is null or currency ~ '^[A-Z]{3}$'),
  occurred_at timestamptz not null,
  external_ref text not null default '' check (char_length(external_ref) <= 200),
  source_system text not null default 'manual' check (source_system in ('manual', 'hubspot', 'stripe', 'calendly', 'other')),
  note text not null default '' check (char_length(note) <= 1000),
  recorded_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  constraint outcomes_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint outcome_money check (kind not in ('sale', 'refund') or (amount is not null and currency is not null))
);
create index if not exists outcomes_company_idx on public.growth_outcomes (company_id, occurred_at desc);

create table if not exists public.growth_interrupts (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid,
  rule_key text not null references public.growth_interrupt_rules(rule_key),
  subject_type text not null check (subject_type in ('content', 'lead', 'engagement', 'budget')),
  subject_id uuid not null,
  summary text not null check (char_length(summary) <= 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolution_note text not null default '' check (char_length(resolution_note) <= 1000),
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists growth_interrupts_one_open
  on public.growth_interrupts (rule_key, subject_id) where status = 'open';

create table if not exists public.growth_loop_runs (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  week_start date not null,
  winner_content_id uuid references public.growth_content_items(id) on delete set null,
  winner_summary jsonb not null default '{}',
  created_content_ids uuid[] not null default '{}',
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (company_id, week_start)
);

create table if not exists public.growth_morning_briefs (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  brief_date date not null,
  stats jsonb not null,
  markdown text not null,
  generated_by text not null check (generated_by in ('schedule', 'person')),
  generated_at timestamptz not null default now(),
  unique (company_id, brief_date)
);

------------------------------------------------------------------------------
-- Guards
------------------------------------------------------------------------------

-- Invoker rights so is_service_role() sees the real caller.
create or replace function private.guard_company_integration()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if new.status = 'verified' and (tg_op = 'INSERT' or old.status <> 'verified') and not private.is_service_role() then
    raise exception 'Only a server-side connection check can mark an integration verified' using errcode = '42501';
  end if;
  if new.status = 'owner_attested' and (tg_op = 'INSERT' or old.status <> 'owner_attested') then
    if private.is_service_role() then
      raise exception 'An agent cannot attest an integration' using errcode = '42501';
    end if;
    new.attested_by := auth.uid();
    new.attested_at := now();
  end if;
  new.updated_at := now();
  return new;
end;
$function$;

-- Invoker rights so is_service_role() sees the real caller.
create or replace function private.guard_growth_content()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
declare
  v_service boolean := private.is_service_role();
  v_admin boolean := private.has_portfolio_role(new.portfolio_id, array['owner', 'admin']);
begin
  if tg_op = 'INSERT' then
    if new.status not in ('idea', 'drafted', 'pending_approval') then
      raise exception 'New content starts as an idea, a draft or a pending approval' using errcode = '23514';
    end if;
    if v_service then
      if new.created_by is not null or new.created_by_agent_id is null then
        raise exception 'Agent-created content must name its agent and no person' using errcode = '42501';
      end if;
    elsif new.created_by is distinct from auth.uid() or new.created_by_agent_id is not null then
      raise exception 'Content must be attributed to the person creating it' using errcode = '42501';
    end if;
    new.approved_by := null; new.approved_at := null;
    return new;
  end if;

  if new.company_id <> old.company_id or new.created_by is distinct from old.created_by
     or new.created_by_agent_id is distinct from old.created_by_agent_id or new.model_run_id is distinct from old.model_run_id then
    raise exception 'Content authorship cannot be changed' using errcode = '42501';
  end if;
  if old.risky_claim and not new.risky_claim and (v_service or not v_admin) then
    raise exception 'Only an owner or admin can clear a risky-claim flag' using errcode = '42501';
  end if;
  if 'unlicensed_audio' = any(old.compliance_flags) and not ('unlicensed_audio' = any(new.compliance_flags))
     and (v_service or not v_admin) then
    raise exception 'Only an owner or admin can clear an unlicensed-audio flag' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if new.status = 'approved' then
      if v_service or not v_admin then
        raise exception 'Only an owner or admin can approve content' using errcode = '42501';
      end if;
      if old.status not in ('drafted', 'pending_approval') then
        raise exception 'Only drafts awaiting approval can be approved' using errcode = '23514';
      end if;
      if new.risky_claim or 'unlicensed_audio' = any(new.compliance_flags) then
        raise exception 'Resolve the risky-claim or music-licence interrupt before approving' using errcode = '23514';
      end if;
      new.approved_by := auth.uid(); new.approved_at := now();
    elsif new.status = 'rejected' then
      if v_service or not v_admin then
        raise exception 'Only an owner or admin can reject content' using errcode = '42501';
      end if;
    elsif new.status = 'scheduled' then
      if old.status not in ('approved', 'scheduled') then
        raise exception 'Only approved content can be scheduled' using errcode = '23514';
      end if;
    elsif new.status = 'posted' then
      if old.status not in ('approved', 'scheduled') then
        raise exception 'Only approved content can be marked as posted' using errcode = '23514';
      end if;
      if new.risky_claim or 'unlicensed_audio' = any(new.compliance_flags) then
        raise exception 'Flagged content cannot be posted' using errcode = '23514';
      end if;
    elsif new.status in ('idea', 'drafted', 'pending_approval') then
      if old.status in ('approved', 'scheduled', 'posted') then
        -- Any edit after approval sends the item back through the desk.
        new.approved_by := null; new.approved_at := null;
      end if;
      if old.status = 'posted' then
        raise exception 'Posted content cannot be reopened; create a new item' using errcode = '23514';
      end if;
    end if;
  elsif old.status in ('approved', 'scheduled') and (new.body is distinct from old.body or new.title is distinct from old.title) then
    -- Editing approved work silently would bypass the approval desk.
    new.status := 'pending_approval'; new.approved_by := null; new.approved_at := null;
  end if;

  if (new.views is distinct from old.views or new.engagements is distinct from old.engagements) then
    new.metrics_updated_at := now();
  end if;
  new.updated_at := now();
  return new;
end;
$function$;

-- Invoker rights so is_service_role() sees the real caller.
create or replace function private.guard_growth_lead()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'INSERT' then
    if private.is_service_role() then
      if new.created_by is not null or new.created_by_agent_id is null then
        raise exception 'Agent-created leads must name their agent' using errcode = '42501';
      end if;
    elsif new.created_by is distinct from auth.uid() or new.created_by_agent_id is not null then
      raise exception 'Leads must be attributed to the person recording them' using errcode = '42501';
    end if;
  elsif new.company_id <> old.company_id or new.created_by is distinct from old.created_by then
    raise exception 'Lead ownership cannot be changed' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$function$;

create trigger company_integrations_guard before insert or update on public.company_integrations
  for each row execute function private.guard_company_integration();
create trigger growth_content_guard before insert or update on public.growth_content_items
  for each row execute function private.guard_growth_content();
create trigger growth_leads_guard before insert or update on public.growth_leads
  for each row execute function private.guard_growth_lead();
create trigger knowledge_touch before update on public.knowledge_documents
  for each row execute function private.touch_updated_at();
create trigger growth_settings_touch before update on public.growth_settings
  for each row execute function private.touch_updated_at();

create or replace function private.bump_knowledge_version()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if new.body is distinct from old.body or new.title is distinct from old.title then
    new.version := old.version + 1;
  end if;
  new.updated_by := auth.uid();
  return new;
end;
$function$;
create trigger knowledge_version before update on public.knowledge_documents
  for each row execute function private.bump_knowledge_version();

create trigger company_integrations_audit after insert or update or delete on public.company_integrations
  for each row execute function private.write_audit_event();
create trigger knowledge_documents_audit after insert or update or delete on public.knowledge_documents
  for each row execute function private.write_audit_event();
create trigger growth_content_audit after insert or update or delete on public.growth_content_items
  for each row execute function private.write_audit_event();
create trigger growth_leads_audit after insert or update or delete on public.growth_leads
  for each row execute function private.write_audit_event();
create trigger growth_outcomes_audit after insert or update or delete on public.growth_outcomes
  for each row execute function private.write_audit_event();
create trigger growth_interrupts_audit after insert or update or delete on public.growth_interrupts
  for each row execute function private.write_audit_event();

------------------------------------------------------------------------------
-- What interrupts the loop
------------------------------------------------------------------------------

create or replace function private.raise_growth_interrupt(
  p_portfolio_id uuid, p_company_id uuid, p_rule_key text, p_subject_type text, p_subject_id uuid, p_summary text)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_id uuid;
  v_title text;
begin
  insert into public.growth_interrupts (portfolio_id, company_id, rule_key, subject_type, subject_id, summary)
  values (p_portfolio_id, p_company_id, p_rule_key, p_subject_type, p_subject_id, left(p_summary, 500))
  on conflict (rule_key, subject_id) where status = 'open' do nothing
  returning id into v_id;

  if v_id is null then
    return;
  end if;

  select title into v_title from public.growth_interrupt_rules where rule_key = p_rule_key;
  insert into public.notifications (portfolio_id, user_id, kind, title, body, subject_type, subject_id)
  select p_portfolio_id, m.user_id, 'loop_interrupt', v_title, left(p_summary, 500), 'growth_interrupt', v_id
  from public.portfolio_memberships m
  where m.portfolio_id = p_portfolio_id and m.role in ('owner', 'admin') and m.status = 'active';
end;
$function$;

create or replace function private.detect_content_interrupts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_median numeric;
  v_settings public.growth_settings;
begin
  if new.risky_claim and (tg_op = 'INSERT' or not old.risky_claim) then
    perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'risky_claim', 'content', new.id,
      'A draft makes a claim that needs checking before it can be approved: ' || new.title);
  end if;
  if 'unlicensed_audio' = any(new.compliance_flags) and (tg_op = 'INSERT' or not ('unlicensed_audio' = any(old.compliance_flags))) then
    perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'unlicensed_music', 'content', new.id,
      'Music on this asset is not confirmed as licensed: ' || new.title);
  end if;

  if new.status = 'posted' and new.views is not null and (tg_op = 'INSERT' or new.views is distinct from old.views) then
    select * into v_settings from public.growth_settings where company_id = new.company_id;
    select percentile_cont(0.5) within group (order by c.views) into v_median
    from public.growth_content_items c
    where c.company_id = new.company_id and c.status = 'posted' and c.views is not null and c.id <> new.id
      and c.posted_at > now() - interval '90 days';
    if new.views >= greatest(coalesce(v_settings.viral_min_views, 1000),
                             coalesce(v_median, 0) * coalesce(v_settings.viral_multiplier, 5)) then
      perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'post_viral', 'content', new.id,
        new.title || ' reached ' || new.views || ' views' ||
        case when v_median is null then '' else ' (typical post: ' || round(v_median) || ')' end || '.');
    end if;
  end if;
  return null;
end;
$function$;

create or replace function private.detect_lead_interrupts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_threshold smallint;
begin
  select hot_lead_score into v_threshold from public.growth_settings where company_id = new.company_id;
  v_threshold := coalesce(v_threshold, 70);
  if new.score >= v_threshold and (tg_op = 'INSERT' or old.score < v_threshold) then
    perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'hot_lead', 'lead', new.id,
      new.display_name || ' scored ' || new.score || '. Reply personally.');
  end if;
  if new.status = 'needs_human' and (tg_op = 'INSERT' or old.status <> 'needs_human') then
    perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'customer_wants_person', 'lead', new.id,
      new.display_name || ' asked to speak to a person.');
  end if;
  if new.status = 'unsubscribed' and (tg_op = 'INSERT' or old.status <> 'unsubscribed') then
    perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'unsubscribed', 'lead', new.id,
      new.display_name || ' unsubscribed. Confirm they are removed from every sequence.');
  end if;
  return null;
end;
$function$;

create or replace function private.detect_engagement_interrupts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if new.sentiment = 'negative' and (tg_op = 'INSERT' or old.sentiment <> 'negative') then
    perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'angry_comment', 'engagement', new.id,
      'Negative ' || new.kind || ': ' || coalesce(nullif(new.summary, ''), 'no summary'));
  end if;
  if new.wants_human and (tg_op = 'INSERT' or not old.wants_human) then
    perform private.raise_growth_interrupt(new.portfolio_id, new.company_id, 'customer_wants_person', 'engagement', new.id,
      'Someone asked for a person in a ' || new.kind || '.');
  end if;
  return null;
end;
$function$;

create or replace function private.detect_budget_interrupt()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if new.monthly_cap_usd > 0 and (new.reserved_usd + new.spent_usd) >= new.monthly_cap_usd * 0.8
     and (old.reserved_usd + old.spent_usd) < old.monthly_cap_usd * 0.8 then
    perform private.raise_growth_interrupt(new.portfolio_id, null, 'credits_low', 'budget', new.portfolio_id,
      'AI budget is ' || round(100 * (new.reserved_usd + new.spent_usd) / new.monthly_cap_usd) || '% used this month.');
  end if;
  return null;
end;
$function$;

create trigger growth_content_interrupts after insert or update on public.growth_content_items
  for each row execute function private.detect_content_interrupts();
create trigger growth_lead_interrupts after insert or update on public.growth_leads
  for each row execute function private.detect_lead_interrupts();
create trigger growth_engagement_interrupts after insert or update on public.growth_engagements
  for each row execute function private.detect_engagement_interrupts();
create trigger ai_budget_credits_interrupt after update on public.ai_budgets
  for each row execute function private.detect_budget_interrupt();

create or replace function public.growth_resolve_interrupt(p_interrupt_id uuid, p_status text, p_note text, p_clear_flag boolean default false)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v public.growth_interrupts;
begin
  select * into v from public.growth_interrupts where id = p_interrupt_id for update;
  if v.id is null or not private.has_portfolio_role(v.portfolio_id, array['owner', 'admin']) then
    raise exception 'Interrupt not found or not permitted' using errcode = '42501';
  end if;
  if v.status <> 'open' then
    raise exception 'Interrupt is already closed' using errcode = '23514';
  end if;
  if p_status not in ('resolved', 'dismissed') or char_length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'Give a resolution and a short note' using errcode = '23514';
  end if;
  update public.growth_interrupts
  set status = p_status, resolution_note = left(p_note, 1000), resolved_by = auth.uid(), resolved_at = now()
  where id = p_interrupt_id;

  if p_clear_flag and v.subject_type = 'content' then
    if v.rule_key = 'risky_claim' then
      update public.growth_content_items
      set risky_claim = false, review_notes = left('Claim cleared: ' || p_note, 2000)
      where id = v.subject_id;
    elsif v.rule_key = 'unlicensed_music' then
      update public.growth_content_items
      set compliance_flags = array_remove(compliance_flags, 'unlicensed_audio'),
          review_notes = left('Music licence confirmed: ' || p_note, 2000)
      where id = v.subject_id;
    end if;
  end if;
end;
$function$;

------------------------------------------------------------------------------
-- The analytics loop
------------------------------------------------------------------------------

create or replace view public.growth_content_performance
with (security_invoker = true) as
select c.id as content_id, c.portfolio_id, c.company_id, c.title, c.kind, c.channel, c.posted_at, c.external_url,
       coalesce(c.views, 0) as views, coalesce(c.engagements, 0) as engagements,
       (select count(*) from public.growth_leads l where l.source_content_id = c.id) as leads,
       (select count(*) from public.growth_outcomes o where o.content_id = c.id and o.kind = 'call_booked') as calls,
       (select coalesce(sum(case when o.kind = 'sale' then o.amount when o.kind = 'refund' then -o.amount end), 0)
          from public.growth_outcomes o where o.content_id = c.id) as revenue,
       (select min(o.currency) from public.growth_outcomes o where o.content_id = c.id and o.currency is not null) as currency
from public.growth_content_items c
where c.status = 'posted';

create or replace view public.growth_weekly_revenue
with (security_invoker = true) as
select o.portfolio_id, o.company_id, date_trunc('week', o.occurred_at)::date as week_start,
       coalesce(sum(case when o.kind = 'sale' then o.amount when o.kind = 'refund' then -o.amount end), 0) as revenue,
       count(*) filter (where o.kind = 'call_booked') as calls,
       count(*) filter (where o.kind = 'sale' and o.content_id is not null) as attributed_sales
from public.growth_outcomes o
group by o.portfolio_id, o.company_id, date_trunc('week', o.occurred_at)::date;

-- Loop Feeder: takes last week's winner and puts two follow-ups into next week's plan.
create or replace function public.growth_feed_loop(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_company public.companies;
  v_tz text;
  v_week date;
  v_winner record;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_why text;
begin
  select * into v_company from public.companies where id = p_company_id;
  if v_company.id is null or not private.has_portfolio_role(v_company.portfolio_id, array['owner', 'admin', 'editor']) then
    raise exception 'Company not found or not permitted' using errcode = '42501';
  end if;
  select coalesce(s.timezone, 'Africa/Johannesburg') into v_tz from public.growth_settings s where s.company_id = p_company_id;
  v_tz := coalesce(v_tz, 'Africa/Johannesburg');
  v_week := (date_trunc('week', (now() at time zone v_tz)) + interval '7 days')::date;

  if exists (select 1 from public.growth_loop_runs r where r.company_id = p_company_id and r.week_start = v_week) then
    raise exception 'The loop has already been fed for the week starting %', v_week using errcode = '23505';
  end if;

  select p.* into v_winner
  from public.growth_content_performance p
  where p.company_id = p_company_id and p.posted_at > now() - interval '7 days'
  order by p.revenue desc, p.calls desc, p.leads desc, p.views desc
  limit 1;
  if v_winner.content_id is null then
    raise exception 'No content was posted in the last 7 days, so there is no result to feed back yet' using errcode = 'P0002';
  end if;

  v_why := format('Last week''s winner: %s views, %s leads, %s calls, %s %s revenue.',
                  v_winner.views, v_winner.leads, v_winner.calls, v_winner.revenue, coalesce(v_winner.currency, ''));

  insert into public.growth_content_items (portfolio_id, company_id, kind, channel, title, body, status, plan_week,
                                           derived_from_content_id, created_by)
  values (v_company.portfolio_id, p_company_id, v_winner.kind, v_winner.channel,
          left(v_winner.title || ' — part 2', 300), v_why || ' Same format, next question the audience asked.',
          'idea', v_week, v_winner.content_id, auth.uid())
  returning id into v_id;
  v_ids := v_ids || v_id;

  insert into public.growth_content_items (portfolio_id, company_id, kind, channel, title, body, status, plan_week,
                                           derived_from_content_id, created_by)
  values (v_company.portfolio_id, p_company_id, v_winner.kind, v_winner.channel,
          left('Common mistakes: ' || v_winner.title, 300), v_why || ' Same topic, mistakes angle.',
          'idea', v_week, v_winner.content_id, auth.uid())
  returning id into v_id;
  v_ids := v_ids || v_id;

  insert into public.growth_loop_runs (portfolio_id, company_id, week_start, winner_content_id, winner_summary,
                                       created_content_ids, created_by)
  values (v_company.portfolio_id, p_company_id, v_week, v_winner.content_id,
          jsonb_build_object('title', v_winner.title, 'views', v_winner.views, 'leads', v_winner.leads,
                             'calls', v_winner.calls, 'revenue', v_winner.revenue, 'currency', v_winner.currency),
          v_ids, auth.uid());

  return jsonb_build_object('week_start', v_week, 'winner', v_winner.title, 'created', to_jsonb(v_ids));
end;
$function$;

------------------------------------------------------------------------------
-- status --today and the morning brief
------------------------------------------------------------------------------

create or replace function private.growth_status(p_company_id uuid, p_day date)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  with s as (
    select coalesce((select timezone from public.growth_settings where company_id = p_company_id), 'Africa/Johannesburg') as tz
  ), w as (
    select (p_day::timestamp at time zone s.tz) as d0, ((p_day + 1)::timestamp at time zone s.tz) as d1 from s
  )
  select jsonb_build_object(
    'day', p_day,
    'posts_written', (select count(*) from public.growth_content_items c, w
                      where c.company_id = p_company_id and c.kind <> 'idea' and c.kind <> 'research_note'
                        and c.status <> 'idea' and c.created_at >= w.d0 and c.created_at < w.d1),
    'videos_posted', (select count(*) from public.growth_content_items c, w
                      where c.company_id = p_company_id and c.status = 'posted' and c.kind in ('short_video', 'long_video')
                        and c.posted_at >= w.d0 and c.posted_at < w.d1),
    'items_posted', (select count(*) from public.growth_content_items c, w
                      where c.company_id = p_company_id and c.status = 'posted' and c.posted_at >= w.d0 and c.posted_at < w.d1),
    'comments_replied', (select count(*) from public.growth_engagements e, w
                         where e.company_id = p_company_id and e.status = 'replied' and e.replied_at >= w.d0 and e.replied_at < w.d1),
    'new_leads', (select count(*) from public.growth_leads l, w
                  where l.company_id = p_company_id and l.created_at >= w.d0 and l.created_at < w.d1),
    'calls_booked', (select count(*) from public.growth_outcomes o, w
                     where o.company_id = p_company_id and o.kind = 'call_booked' and o.created_at >= w.d0 and o.created_at < w.d1),
    'revenue', (select coalesce(sum(case when o.kind = 'sale' then o.amount when o.kind = 'refund' then -o.amount end), 0)
                from public.growth_outcomes o, w
                where o.company_id = p_company_id and o.occurred_at >= w.d0 and o.occurred_at < w.d1),
    'reach', (select coalesce(sum(c.views), 0) from public.growth_content_items c, w
              where c.company_id = p_company_id and c.status = 'posted' and c.posted_at >= w.d0 - interval '7 days' and c.posted_at < w.d1),
    'waiting_on_you', (select count(*) from public.growth_content_items c
                       where c.company_id = p_company_id and c.status = 'pending_approval')
                    + (select count(*) from public.growth_interrupts i
                       where i.company_id = p_company_id and i.status = 'open'),
    'interrupts_open', (select count(*) from public.growth_interrupts i where i.company_id = p_company_id and i.status = 'open'),
    'approvals_waiting', (select count(*) from public.growth_content_items c
                          where c.company_id = p_company_id and c.status = 'pending_approval')
  );
$function$;

create or replace function public.growth_status_today(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $function$
declare
  v_company public.companies;
  v_tz text;
begin
  select * into v_company from public.companies where id = p_company_id;
  if v_company.id is null or not (private.is_service_role()
      or private.has_portfolio_role(v_company.portfolio_id, array['owner', 'admin', 'editor', 'viewer'])) then
    raise exception 'Company not found or not permitted' using errcode = '42501';
  end if;
  select timezone into v_tz from public.growth_settings where company_id = p_company_id;
  return private.growth_status(p_company_id, (now() at time zone coalesce(v_tz, 'Africa/Johannesburg'))::date);
end;
$function$;

create or replace function private.render_morning_brief(p_company_id uuid, p_day date)
returns table (stats jsonb, markdown text)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $function$
declare
  v_company public.companies;
  v_y jsonb;
  v_md text;
  v_line text;
  r record;
begin
  select * into v_company from public.companies where id = p_company_id;
  -- The brief reports yesterday's completed day, like a morning page.
  v_y := private.growth_status(p_company_id, p_day - 1);

  v_md := format(E'# Morning page — %s\n## %s\n\n', v_company.name, to_char(p_day, 'Dy DD Mon YYYY'));
  v_md := v_md || format(E'| Reach (7 days) | Calls booked yesterday | Revenue yesterday |\n|---|---|---|\n| %s | %s | %s |\n\n',
                         v_y->>'reach', v_y->>'calls_booked', v_y->>'revenue');
  v_md := v_md || format(E'```\n$ status --yesterday\nposts written     %s\nitems posted      %s\ncomments replied  %s\nnew leads         %s\ncalls booked      %s\nwaiting on you    %s\n```\n\n',
                         v_y->>'posts_written', v_y->>'items_posted', v_y->>'comments_replied', v_y->>'new_leads',
                         v_y->>'calls_booked', v_y->>'waiting_on_you');

  v_md := v_md || E'### 1 · What worked\n';
  v_line := '';
  for r in select p.title, p.views, p.calls, p.revenue, p.currency from public.growth_content_performance p
           where p.company_id = p_company_id and p.posted_at > now() - interval '7 days'
           order by p.revenue desc, p.calls desc, p.views desc limit 3 loop
    v_line := v_line || format(E'- "%s" (all time): %s views, %s call(s), revenue %s %s\n', r.title, r.views, r.calls, r.revenue, coalesce(r.currency, ''));
  end loop;
  v_md := v_md || coalesce(nullif(v_line, ''), E'- Nothing posted in the last 7 days.\n') || E'\n';

  v_md := v_md || E'### 2 · What\'s booked\n';
  v_line := '';
  for r in select coalesce(l.display_name, 'Unnamed lead') as who, o.occurred_at from public.growth_outcomes o
           left join public.growth_leads l on l.id = o.lead_id
           where o.company_id = p_company_id and o.kind = 'call_booked' and o.occurred_at >= now()
           order by o.occurred_at limit 5 loop
    v_line := v_line || format(E'- %s — %s\n', r.who, to_char(r.occurred_at at time zone 'Africa/Johannesburg', 'Dy HH24:MI'));
  end loop;
  v_md := v_md || coalesce(nullif(v_line, ''), E'- No upcoming calls recorded.\n') || E'\n';

  v_md := v_md || E'### 3 · What\'s next\n';
  v_md := v_md || format(E'- Approve %s item(s) on the approval desk\n', v_y->>'approvals_waiting');
  v_md := v_md || format(E'- Handle %s open interrupt(s)\n', v_y->>'interrupts_open');
  v_md := v_md || format(E'- Reply to %s hot lead(s)\n',
    (select count(*) from public.growth_interrupts i where i.company_id = p_company_id and i.status = 'open' and i.rule_key = 'hot_lead'));

  return query select v_y, v_md;
end;
$function$;

create or replace function public.growth_generate_morning_brief(p_company_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_company public.companies;
  v_tz text;
  v_day date;
  v_id uuid;
  r record;
begin
  select * into v_company from public.companies where id = p_company_id;
  if v_company.id is null or not private.has_portfolio_role(v_company.portfolio_id, array['owner', 'admin', 'editor']) then
    raise exception 'Company not found or not permitted' using errcode = '42501';
  end if;
  select timezone into v_tz from public.growth_settings where company_id = p_company_id;
  v_day := (now() at time zone coalesce(v_tz, 'Africa/Johannesburg'))::date;
  select * into r from private.render_morning_brief(p_company_id, v_day);
  insert into public.growth_morning_briefs (portfolio_id, company_id, brief_date, stats, markdown, generated_by)
  values (v_company.portfolio_id, p_company_id, v_day, r.stats, r.markdown, 'person')
  on conflict (company_id, brief_date) do update
    set stats = excluded.stats, markdown = excluded.markdown, generated_by = 'person', generated_at = now()
  returning id into v_id;
  return v_id;
end;
$function$;

-- Scheduled every hour; writes each company's brief once its local brief hour has passed.
create or replace function private.generate_due_morning_briefs()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_count integer := 0;
  v_day date;
  r record;
  b record;
begin
  for r in select c.id, c.portfolio_id, c.name, s.timezone, s.brief_hour_local
           from public.companies c join public.growth_settings s on s.company_id = c.id loop
    v_day := (now() at time zone r.timezone)::date;
    continue when extract(hour from (now() at time zone r.timezone)) < r.brief_hour_local;
    continue when exists (select 1 from public.growth_morning_briefs m where m.company_id = r.id and m.brief_date = v_day);
    select * into b from private.render_morning_brief(r.id, v_day);
    insert into public.growth_morning_briefs (portfolio_id, company_id, brief_date, stats, markdown, generated_by)
    values (r.portfolio_id, r.id, v_day, b.stats, b.markdown, 'schedule');
    insert into public.notifications (portfolio_id, user_id, kind, title, body, subject_type)
    select r.portfolio_id, m.user_id, 'morning_brief', 'Morning page — ' || r.name,
           format('%s calls booked, %s waiting on you.', b.stats->>'calls_booked', b.stats->>'waiting_on_you'), 'growth_morning_brief'
    from public.portfolio_memberships m where m.portfolio_id = r.portfolio_id and m.role in ('owner', 'admin') and m.status = 'active';
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

------------------------------------------------------------------------------
-- Server context for an operating agent (own company only)
------------------------------------------------------------------------------

create or replace function public.growth_operator_context(p_agent_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $function$
declare
  v_agent public.executive_agents;
  v_company public.companies;
begin
  if not private.is_service_role() then
    raise exception 'Server only' using errcode = '42501';
  end if;
  select * into v_agent from public.executive_agents where id = p_agent_id;
  if v_agent.id is null or v_agent.agent_kind = 'executive' then
    raise exception 'Not an operating-team agent' using errcode = 'P0002';
  end if;
  select * into v_company from public.companies where id = v_agent.company_id;

  return jsonb_build_object(
    'company', jsonb_build_object('code', v_company.code, 'name', v_company.name, 'role', v_company.company_role),
    'agent', jsonb_build_object('title', v_agent.title, 'department', v_agent.department,
                                'team_department', v_agent.team_department, 'mandate', v_agent.mandate,
                                'responsibilities', to_jsonb(v_agent.responsibilities),
                                'work_products', (select to_jsonb(r.work_products) from public.agent_role_catalog r where r.role_key = v_agent.role_key)),
    'knowledge', coalesce((select jsonb_agg(jsonb_build_object('folder', k.folder, 'title', k.title, 'body', left(k.body, 4000))
                                            order by k.folder, k.title)
                           from public.knowledge_documents k where k.company_id = v_agent.company_id), '[]'::jsonb),
    'missing_rule_folders', (select coalesce(jsonb_agg(f order by f), '[]'::jsonb)
                             from unnest(array['voice', 'offer', 'rules', 'audience', 'content', 'channels', 'compliance', 'reporting']) f
                             where not exists (select 1 from public.knowledge_documents k
                                               where k.company_id = v_agent.company_id and k.folder = f and char_length(trim(k.body)) > 0)),
    'performance', coalesce((select jsonb_agg(to_jsonb(p) - 'portfolio_id' - 'company_id')
                             from (select p.* from public.growth_content_performance p
                                   where p.company_id = v_agent.company_id and p.posted_at > now() - interval '30 days'
                                   order by p.revenue desc, p.calls desc, p.views desc limit 10) p), '[]'::jsonb),
    'recent_titles', coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'kind', c.kind, 'status', c.status,
                                                                   'rejection_reason', nullif(c.rejection_reason, '')))
                               from (select c.title, c.kind, c.status, c.rejection_reason from public.growth_content_items c
                                     where c.company_id = v_agent.company_id order by c.created_at desc limit 20) c), '[]'::jsonb),
    'integrations', coalesce((select jsonb_agg(jsonb_build_object('key', i.integration_key, 'status', i.status))
                              from public.company_integrations i
                              where i.company_id = v_agent.company_id
                                and exists (select 1 from public.agent_role_catalog r
                                            where r.role_key = v_agent.role_key and i.integration_key = any(r.integration_keys))),
                             '[]'::jsonb)
  );
end;
$function$;

------------------------------------------------------------------------------
-- Installation
------------------------------------------------------------------------------

create or replace function private.install_operating_teams(p_portfolio_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  update public.executive_agents a
  set agent_kind = r.agent_kind, team_department = r.team_department
  from public.agent_role_catalog r
  where a.portfolio_id = p_portfolio_id and a.role_key = r.role_key
    and (a.agent_kind is distinct from r.agent_kind or a.team_department is distinct from r.team_department);

  insert into public.company_integrations (portfolio_id, company_id, integration_key, placement, position)
  select p_portfolio_id, c.id, t.integration_key, t.placement, t.position
  from public.company_integration_template t
  join public.companies c on c.portfolio_id = p_portfolio_id and c.code = t.company_code
  on conflict (company_id, integration_key, placement) do nothing;

  insert into public.growth_settings (company_id, portfolio_id)
  select c.id, p_portfolio_id from public.companies c where c.portfolio_id = p_portfolio_id
  on conflict (company_id) do nothing;
end;
$function$;

create or replace function public.boardroom_install_group(p_portfolio_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_count integer;
begin
  if not private.has_portfolio_role(p_portfolio_id, array['owner']) then
    raise exception 'Only the portfolio owner can install the group structure' using errcode = '42501';
  end if;

  insert into public.companies (portfolio_id, code, name, company_role, description, infrastructure_ref, created_by)
  values
    (p_portfolio_id, 'orion', 'Orion Ventures', 'holding', 'Parent holding company: group governance, intelligence and executive management.', null, auth.uid()),
    (p_portfolio_id, 'pulse', 'AI Pulse Grow', 'operating', 'AI-powered digital marketing and business growth company.', null, auth.uid()),
    (p_portfolio_id, 'noctra', 'Noctra Hours', 'operating', 'AI-powered digital development studio.', null, auth.uid())
  on conflict (portfolio_id, code) do nothing;

  insert into public.executive_agents (portfolio_id, company_id, role_key, display_name, title, department,
                                       mandate, responsibilities, model_tier, max_authority_level, agent_kind,
                                       team_department, created_by)
  select p_portfolio_id, c.id, r.role_key,
         case when r.agent_kind = 'executive' then c.name || ' ' || r.title else r.title end,
         r.title, r.department, r.mandate, r.responsibilities, r.model_tier, r.max_authority_level, r.agent_kind,
         r.team_department, auth.uid()
  from public.agent_role_catalog r
  join public.companies c on c.portfolio_id = p_portfolio_id and c.code = r.company_code
  on conflict (portfolio_id, role_key) do nothing;

  update public.executive_agents a
  set supervisor_agent_id = s.id
  from public.agent_role_catalog r
  join public.executive_agents s on s.portfolio_id = p_portfolio_id and s.role_key = r.reports_to_role_key
  where a.portfolio_id = p_portfolio_id and r.role_key = a.role_key and a.supervisor_agent_id is null;

  insert into public.agent_tool_grants (portfolio_id, agent_id, tool_key, granted_by)
  select p_portfolio_id, a.id, t.tool_key, auth.uid()
  from public.executive_agents a
  cross join public.tool_catalog t
  where a.portfolio_id = p_portfolio_id and t.implemented and t.authority_level = 1
  on conflict (agent_id, tool_key) do nothing;

  insert into public.ai_budgets (portfolio_id) values (p_portfolio_id) on conflict do nothing;

  perform private.install_operating_teams(p_portfolio_id);

  select count(*) into v_count from public.executive_agents where portfolio_id = p_portfolio_id;
  return v_count;
end;
$function$;

------------------------------------------------------------------------------
-- Grants and RLS
------------------------------------------------------------------------------

revoke all on public.operating_departments, public.integration_catalog, public.company_integration_template,
  public.growth_interrupt_rules, public.company_integrations, public.growth_settings, public.knowledge_documents,
  public.growth_content_items, public.growth_leads, public.growth_engagements, public.growth_outcomes,
  public.growth_interrupts, public.growth_loop_runs, public.growth_morning_briefs
from anon, authenticated;
revoke all on public.growth_content_performance, public.growth_weekly_revenue from anon, authenticated;

alter table public.operating_departments enable row level security;
alter table public.integration_catalog enable row level security;
alter table public.company_integration_template enable row level security;
alter table public.growth_interrupt_rules enable row level security;
alter table public.company_integrations enable row level security;
alter table public.growth_settings enable row level security;
alter table public.knowledge_documents enable row level security;
alter table public.growth_content_items enable row level security;
alter table public.growth_leads enable row level security;
alter table public.growth_engagements enable row level security;
alter table public.growth_outcomes enable row level security;
alter table public.growth_interrupts enable row level security;
alter table public.growth_loop_runs enable row level security;
alter table public.growth_morning_briefs enable row level security;

revoke all on function private.guard_company_integration(), private.guard_growth_content(), private.guard_growth_lead(),
  private.bump_knowledge_version(), private.raise_growth_interrupt(uuid, uuid, text, text, uuid, text),
  private.detect_content_interrupts(), private.detect_lead_interrupts(), private.detect_engagement_interrupts(),
  private.detect_budget_interrupt(), private.growth_status(uuid, date), private.render_morning_brief(uuid, date),
  private.generate_due_morning_briefs(), private.install_operating_teams(uuid)
from public, anon, authenticated;
revoke all on function public.growth_resolve_interrupt(uuid, text, text, boolean), public.growth_feed_loop(uuid),
  public.growth_status_today(uuid), public.growth_generate_morning_brief(uuid), public.growth_operator_context(uuid)
from public, anon;

grant execute on function public.growth_resolve_interrupt(uuid, text, text, boolean) to authenticated;
grant execute on function public.growth_feed_loop(uuid) to authenticated;
grant execute on function public.growth_status_today(uuid) to authenticated, service_role;
grant execute on function public.growth_generate_morning_brief(uuid) to authenticated;
grant execute on function public.growth_operator_context(uuid) to service_role;
grant execute on function private.generate_due_morning_briefs() to service_role;

-- Server: reads everything, writes agent output (drafts, leads, replies) only.
grant select on public.operating_departments, public.integration_catalog, public.company_integration_template,
  public.growth_interrupt_rules, public.company_integrations, public.growth_settings, public.knowledge_documents,
  public.growth_content_items, public.growth_leads, public.growth_engagements, public.growth_outcomes,
  public.growth_interrupts, public.growth_loop_runs, public.growth_morning_briefs,
  public.growth_content_performance, public.growth_weekly_revenue
to service_role;
grant insert (portfolio_id, company_id, kind, channel, title, body, status, plan_week, compliance_flags, risky_claim,
              review_notes, created_by_agent_id, model_run_id, derived_from_content_id)
  on public.growth_content_items to service_role;
grant insert (portfolio_id, company_id, source_content_id, channel, display_name, contact_ref, score, status,
              consent_basis, notes, created_by_agent_id)
  on public.growth_leads to service_role;
grant update (score, status, notes) on public.growth_leads to service_role;
grant insert on public.growth_engagements to service_role;
grant update (status, replied_at, replied_by_agent_id, sentiment, wants_human) on public.growth_engagements to service_role;
grant update (status, verified_at, last_error) on public.company_integrations to service_role;

-- Catalogues: readable by signed-in users.
grant select on public.operating_departments, public.integration_catalog, public.company_integration_template,
  public.growth_interrupt_rules to authenticated;
create policy operating_departments_read on public.operating_departments for select to authenticated using (true);
create policy integration_catalog_read on public.integration_catalog for select to authenticated using (true);
create policy integration_template_read on public.company_integration_template for select to authenticated using (true);
create policy interrupt_rules_read on public.growth_interrupt_rules for select to authenticated using (true);

-- Member reads.
grant select on public.company_integrations, public.growth_settings, public.knowledge_documents,
  public.growth_content_items, public.growth_leads, public.growth_engagements, public.growth_outcomes,
  public.growth_interrupts, public.growth_loop_runs, public.growth_morning_briefs,
  public.growth_content_performance, public.growth_weekly_revenue
to authenticated;
create policy company_integrations_member_read on public.company_integrations for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy growth_settings_member_read on public.growth_settings for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy knowledge_member_read on public.knowledge_documents for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy content_member_read on public.growth_content_items for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
-- Leads, outcomes and engagements carry personal or commercial detail: editors and above.
create policy leads_editor_read on public.growth_leads for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy engagements_editor_read on public.growth_engagements for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy outcomes_editor_read on public.growth_outcomes for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy interrupts_member_read on public.growth_interrupts for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy loop_runs_member_read on public.growth_loop_runs for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy briefs_member_read on public.growth_morning_briefs for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));

-- Integrations: owner/admin attest or disconnect with evidence; never "verified".
grant update (status, evidence) on public.company_integrations to authenticated;
create policy company_integrations_admin_update on public.company_integrations for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin'])
              and status in ('not_connected', 'owner_attested', 'disabled'));

grant update (timezone, brief_hour_local, hot_lead_score, viral_multiplier, viral_min_views) on public.growth_settings to authenticated;
create policy growth_settings_admin_update on public.growth_settings for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

-- Rules once: owner/admin/editor write.
grant insert (portfolio_id, company_id, folder, title, body, updated_by) on public.knowledge_documents to authenticated;
grant update (title, body) on public.knowledge_documents to authenticated;
grant delete on public.knowledge_documents to authenticated;
create policy knowledge_editor_insert on public.knowledge_documents for insert to authenticated
  with check (updated_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy knowledge_editor_update on public.knowledge_documents for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy knowledge_admin_delete on public.knowledge_documents for delete to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

-- Content: editors create and edit; approval rules live in the guard trigger.
grant insert (portfolio_id, company_id, kind, channel, title, body, status, plan_week, compliance_flags, risky_claim,
              created_by, derived_from_content_id)
  on public.growth_content_items to authenticated;
grant update (kind, channel, title, body, status, plan_week, scheduled_for, posted_at, external_url, compliance_flags,
              risky_claim, review_notes, rejection_reason, views, engagements)
  on public.growth_content_items to authenticated;
create policy content_editor_insert on public.growth_content_items for insert to authenticated
  with check (created_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy content_editor_update on public.growth_content_items for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));

grant insert (portfolio_id, company_id, source_content_id, channel, display_name, contact_ref, score, status,
              consent_basis, notes, created_by)
  on public.growth_leads to authenticated;
grant update (source_content_id, channel, display_name, contact_ref, score, status, consent_basis, notes)
  on public.growth_leads to authenticated;
create policy leads_editor_insert on public.growth_leads for insert to authenticated
  with check (created_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy leads_editor_update on public.growth_leads for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));

grant insert (portfolio_id, company_id, content_id, channel, kind, sentiment, wants_human, summary, status, replied_at, created_by)
  on public.growth_engagements to authenticated;
grant update (sentiment, wants_human, summary, status, replied_at) on public.growth_engagements to authenticated;
create policy engagements_editor_insert on public.growth_engagements for insert to authenticated
  with check (created_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy engagements_editor_update on public.growth_engagements for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));

-- Money and calls are recorded by people (or, later, verified connectors), never by agents.
grant insert (portfolio_id, company_id, lead_id, content_id, kind, amount, currency, occurred_at, external_ref,
              source_system, note, recorded_by)
  on public.growth_outcomes to authenticated;
create policy outcomes_admin_insert on public.growth_outcomes for insert to authenticated
  with check (recorded_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

------------------------------------------------------------------------------
-- Reference data
------------------------------------------------------------------------------

insert into public.growth_interrupt_rules (rule_key, title, handled_by, description, position) values
  ('customer_wants_person', 'Customer wants a person', 'Owner replies personally', 'A lead or commenter asked for a human.', 1),
  ('angry_comment', 'Angry comment', 'Owner decides the reply', 'A negative comment or DM; agents do not argue in public.', 2),
  ('risky_claim', 'Post makes a risky claim', 'Owner checks the claim', 'A draft makes a health, financial, legal, results or factual claim that needs checking.', 3),
  ('post_viral', 'Post goes viral', 'Owner decides how to follow up', 'A post far outperformed the company''s typical post.', 4),
  ('hot_lead', 'Hot lead comes in', 'Owner replies first', 'A lead scored above the company threshold.', 5),
  ('unlicensed_music', 'Music isn''t licensed', 'Editor replaces the track; owner confirms', 'Audio on an asset is not confirmed as licensed.', 6),
  ('unsubscribed', 'Someone unsubscribes', 'Owner confirms removal everywhere', 'A contact opted out; every sequence must stop.', 7),
  ('credits_low', 'Credits running low', 'Owner raises the cap or pauses agents', 'AI budget use crossed 80% of the monthly cap.', 8);

insert into public.integration_catalog (integration_key, name, category, purpose) values
  ('tiktok', 'TikTok', 'channel', 'Short-form video channel'),
  ('youtube', 'YouTube', 'channel', 'Long-form and Shorts video channel'),
  ('instagram', 'Instagram', 'channel', 'Reels, carousels and DMs'),
  ('linkedin', 'LinkedIn', 'channel', 'Professional posts, articles and DMs'),
  ('google_trends', 'Google Trends', 'research', 'Rising topics and search interest'),
  ('reddit', 'Reddit', 'research', 'Questions and language real buyers use'),
  ('semrush', 'Semrush', 'research', 'Keyword volume and rank tracking'),
  ('manychat', 'ManyChat', 'messaging', 'Comment and DM automation'),
  ('stripe', 'Stripe', 'payments', 'Payment links and revenue records'),
  ('hubspot', 'HubSpot', 'crm', 'Every lead and customer'),
  ('airtable', 'Airtable', 'system_of_record', 'Structured content and asset tables'),
  ('notion', 'Notion', 'system_of_record', 'Plans, drafts and rule files'),
  ('google_drive', 'Google Drive', 'system_of_record', 'Source files and assets'),
  ('google_sheets', 'Google Sheets', 'rules', 'Owner-maintained rule and offer sheets'),
  ('beehiiv', 'beehiiv', 'email', 'Newsletter publishing and analytics'),
  ('kit', 'Kit', 'email', 'Email sequences and automations'),
  ('slack', 'Slack', 'messaging', 'Approval desk and escalations'),
  ('telegram', 'Telegram', 'messaging', 'Mobile approvals and alerts'),
  ('higgsfield', 'Higgsfield', 'creative', 'AI video generation'),
  ('canva', 'Canva', 'creative', 'Graphics, carousels and lead magnets'),
  ('elevenlabs', 'ElevenLabs', 'creative', 'Licensed voiceover from the owner''s own voice'),
  ('capcut', 'CapCut', 'creative', 'Video editing, captions and licensed music'),
  ('loom', 'Loom', 'creative', 'Product demo and walkthrough recordings'),
  ('figma', 'Figma', 'creative', 'Interface mockups and product visuals'),
  ('metricool', 'Metricool', 'scheduling', 'Posting calendar and post analytics'),
  ('calendly', 'Calendly', 'calendar', 'Call booking and open slots'),
  ('google_calendar', 'Google Calendar', 'calendar', 'Calls and availability'),
  ('gmail', 'Gmail', 'email', 'Reminders and one-to-one follow-ups'),
  ('webflow', 'Webflow', 'website', 'Website pages and lead forms'),
  ('looker_studio', 'Looker Studio', 'analytics', 'Revenue-from-content reporting'),
  ('github', 'GitHub', 'source_control', 'Website and portfolio source'),
  ('cloudflare_pages', 'Cloudflare Pages', 'website', 'Hosted website and enquiry endpoints');

insert into public.company_integration_template (company_code, integration_key, placement, position) values
  ('pulse', 'tiktok', 'channel', 0),
  ('pulse', 'youtube', 'channel', 1),
  ('pulse', 'instagram', 'channel', 2),
  ('pulse', 'linkedin', 'channel', 3),
  ('pulse', 'google_trends', 'channel', 4),
  ('pulse', 'semrush', 'channel', 5),
  ('pulse', 'manychat', 'channel', 6),
  ('pulse', 'stripe', 'channel', 7),
  ('pulse', 'hubspot', 'system_of_record', 0),
  ('pulse', 'airtable', 'system_of_record', 1),
  ('pulse', 'notion', 'system_of_record', 2),
  ('pulse', 'google_drive', 'system_of_record', 3),
  ('pulse', 'beehiiv', 'system_of_record', 4),
  ('pulse', 'notion', 'rules', 0),
  ('pulse', 'google_sheets', 'rules', 1),
  ('pulse', 'slack', 'rules', 2),
  ('pulse', 'reddit', 'tool', 0),
  ('pulse', 'higgsfield', 'tool', 1),
  ('pulse', 'canva', 'tool', 2),
  ('pulse', 'elevenlabs', 'tool', 3),
  ('pulse', 'capcut', 'tool', 4),
  ('pulse', 'metricool', 'tool', 5),
  ('pulse', 'kit', 'tool', 6),
  ('pulse', 'calendly', 'tool', 7),
  ('pulse', 'google_calendar', 'tool', 8),
  ('pulse', 'gmail', 'tool', 9),
  ('pulse', 'webflow', 'tool', 10),
  ('pulse', 'looker_studio', 'tool', 11),
  ('noctra', 'linkedin', 'channel', 0),
  ('noctra', 'youtube', 'channel', 1),
  ('noctra', 'tiktok', 'channel', 2),
  ('noctra', 'instagram', 'channel', 3),
  ('noctra', 'google_trends', 'channel', 4),
  ('noctra', 'semrush', 'channel', 5),
  ('noctra', 'github', 'channel', 6),
  ('noctra', 'stripe', 'channel', 7),
  ('noctra', 'hubspot', 'system_of_record', 0),
  ('noctra', 'notion', 'system_of_record', 1),
  ('noctra', 'google_drive', 'system_of_record', 2),
  ('noctra', 'github', 'system_of_record', 3),
  ('noctra', 'notion', 'rules', 0),
  ('noctra', 'google_sheets', 'rules', 1),
  ('noctra', 'slack', 'rules', 2),
  ('noctra', 'reddit', 'tool', 0),
  ('noctra', 'loom', 'tool', 1),
  ('noctra', 'figma', 'tool', 2),
  ('noctra', 'canva', 'tool', 3),
  ('noctra', 'elevenlabs', 'tool', 4),
  ('noctra', 'capcut', 'tool', 5),
  ('noctra', 'metricool', 'tool', 6),
  ('noctra', 'beehiiv', 'tool', 7),
  ('noctra', 'gmail', 'tool', 8),
  ('noctra', 'cloudflare_pages', 'tool', 9),
  ('noctra', 'calendly', 'tool', 10),
  ('noctra', 'google_calendar', 'tool', 11),
  ('noctra', 'looker_studio', 'tool', 12),
  ('orion', 'linkedin', 'channel', 0),
  ('orion', 'youtube', 'channel', 1),
  ('orion', 'instagram', 'channel', 2),
  ('orion', 'tiktok', 'channel', 3),
  ('orion', 'google_trends', 'channel', 4),
  ('orion', 'semrush', 'channel', 5),
  ('orion', 'hubspot', 'system_of_record', 0),
  ('orion', 'notion', 'system_of_record', 1),
  ('orion', 'google_drive', 'system_of_record', 2),
  ('orion', 'airtable', 'system_of_record', 3),
  ('orion', 'notion', 'rules', 0),
  ('orion', 'google_sheets', 'rules', 1),
  ('orion', 'slack', 'rules', 2),
  ('orion', 'reddit', 'tool', 0),
  ('orion', 'higgsfield', 'tool', 1),
  ('orion', 'canva', 'tool', 2),
  ('orion', 'elevenlabs', 'tool', 3),
  ('orion', 'capcut', 'tool', 4),
  ('orion', 'metricool', 'tool', 5),
  ('orion', 'beehiiv', 'tool', 6),
  ('orion', 'gmail', 'tool', 7),
  ('orion', 'calendly', 'tool', 8),
  ('orion', 'google_calendar', 'tool', 9),
  ('orion', 'cloudflare_pages', 'tool', 10),
  ('orion', 'stripe', 'tool', 11),
  ('orion', 'looker_studio', 'tool', 12);

insert into public.operating_departments (company_code, department_key, name, position, purpose, supervisor_role_key) values
  ('pulse', 'research', 'Research & Content', 1, 'Find what the audience is asking and turn it into posts and emails.', 'pulse.market_intelligence'),
  ('pulse', 'creative', 'Creative Studio', 2, 'Turn approved scripts into videos, graphics and voiceovers, and route everything through approval.', 'pulse.cmo'),
  ('pulse', 'distribution', 'Distribution & Community', 3, 'Publish approved work on every channel and handle comments and DMs.', 'pulse.cmo'),
  ('pulse', 'nurture', 'Email & Nurture', 4, 'Turn followers into subscribers and subscribers into booked calls.', 'pulse.cro'),
  ('pulse', 'leads', 'Leads & Booking', 5, 'Catch every lead, score it and book the call.', 'pulse.sales'),
  ('pulse', 'search', 'Search & Website', 6, 'Make the website rank and convert.', 'pulse.seo'),
  ('pulse', 'analytics', 'The Analytics Loop', 7, 'Measure which posts brought calls and sales, and feed the winner back into next week''s plan.', 'pulse.cfo'),
  ('noctra', 'research', 'Research & Content', 1, 'Find the software problems prospective clients describe and turn them into proof-of-work content.', 'noctra.cco'),
  ('noctra', 'creative', 'Demo Studio', 2, 'Turn real builds into demos, mockups and walkthroughs; route everything through approval.', 'noctra.cto'),
  ('noctra', 'distribution', 'Distribution & Community', 3, 'Publish approved proof of work and answer technical questions in public.', 'noctra.cco'),
  ('noctra', 'nurture', 'Email & Nurture', 4, 'Keep prospects and past clients warm until they are ready to build.', 'noctra.cco'),
  ('noctra', 'leads', 'Enquiries & Discovery', 5, 'Catch every enquiry, qualify it and book the discovery call.', 'noctra.ceo'),
  ('noctra', 'search', 'Search & Website', 6, 'Make the studio site rank and convert enquiries.', 'noctra.cto'),
  ('noctra', 'analytics', 'The Analytics Loop', 7, 'Measure which content brought enquiries, calls and signed work, and feed the winner back.', 'noctra.cfo'),
  ('orion', 'research', 'Research & Insight', 1, 'Find the opportunities and questions in Orion''s markets and turn them into thought leadership.', 'orion.group_intelligence'),
  ('orion', 'creative', 'Creative Studio', 2, 'Turn approved thesis content into founder videos, decks and graphics.', 'orion.group_strategy'),
  ('orion', 'distribution', 'Distribution & Network', 3, 'Publish approved work and manage the group''s public conversations.', 'orion.group_strategy'),
  ('orion', 'nurture', 'Investor & Partner Nurture', 4, 'Keep partners, co-investors and founders informed and engaged.', 'orion.group_ceo'),
  ('orion', 'leads', 'Deal Flow & Meetings', 5, 'Catch every opportunity, score it and book the meeting.', 'orion.group_ceo'),
  ('orion', 'search', 'Search & Website', 6, 'Make the group''s site rank and convert partner enquiries.', 'orion.group_intelligence'),
  ('orion', 'analytics', 'The Analytics Loop', 7, 'Measure which content brought meetings, partners and commitments, and feed the winner back.', 'orion.group_cfo');

insert into public.agent_role_catalog (role_key, company_code, title, department, is_executive, mandate, responsibilities, reports_to_role_key, model_tier, max_authority_level, agent_kind, team_department, integration_keys, work_products) values
  ('pulse.team.orchestrator', 'pulse', 'One-Person Growth Team', 'Operating Team', false, 'Coordinate AI Pulse Grow''s 35 growth agents as one loop: research, create, distribute, nurture, book, rank and measure, then feed results into next week''s plan.', array['Daily run of all seven departments', 'Morning brief', 'Routing interrupts to the owner']::text[], 'pulse.cmo', 'standard', 2, 'orchestrator', null, '{}'::text[], '{}'::text[]),
  ('pulse.team.research.trend_spotter', 'pulse', 'Trend Spotter', 'Research & Content', false, 'Spot rising marketing and growth topics small businesses are asking about this week.', array['Rising topics', 'Questions with momentum']::text[], 'pulse.market_intelligence', 'routine', 2, 'operator', 'research', array['google_trends', 'reddit']::text[], array['research_note']::text[]),
  ('pulse.team.research.audience_researcher', 'pulse', 'Audience Researcher', 'Research & Content', false, 'Collect the exact questions and words prospective clients use, by platform.', array['Audience questions', 'Language bank']::text[], 'pulse.market_intelligence', 'routine', 2, 'operator', 'research', array['reddit', 'instagram']::text[], array['research_note']::text[]),
  ('pulse.team.research.keyword_finder', 'pulse', 'Keyword Finder', 'Research & Content', false, 'Attach search demand to each content idea so posts also rank.', array['Keyword volume', 'Search intent']::text[], 'pulse.market_intelligence', 'routine', 2, 'operator', 'research', array['semrush']::text[], array['research_note']::text[]),
  ('pulse.team.research.post_writer', 'pulse', 'Post Writer', 'Research & Content', false, 'Write hooks and scripts for next week''s content plan in the brand voice.', array['Hooks', 'Scripts', 'Captions']::text[], 'pulse.market_intelligence', 'standard', 2, 'operator', 'research', array['notion']::text[], array['post', 'short_video', 'carousel']::text[]),
  ('pulse.team.research.email_writer', 'pulse', 'Email Writer', 'Research & Content', false, 'Turn the week''s best idea into newsletter and nurture emails.', array['Newsletter drafts', 'Email copy']::text[], 'pulse.market_intelligence', 'standard', 2, 'operator', 'research', array['notion']::text[], array['email', 'newsletter']::text[]),
  ('pulse.team.creative.video_maker', 'pulse', 'Video Maker', 'Creative Studio', false, 'Produce short videos from approved scripts.', array['Video drafts']::text[], 'pulse.cmo', 'standard', 2, 'operator', 'creative', array['higgsfield']::text[], array['short_video']::text[]),
  ('pulse.team.creative.graphic_designer', 'pulse', 'Graphic Designer', 'Creative Studio', false, 'Produce carousels and graphics on brand.', array['Carousels', 'Graphics']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'creative', array['canva']::text[], array['carousel', 'graphic']::text[]),
  ('pulse.team.creative.voiceover', 'pulse', 'Voiceover', 'Creative Studio', false, 'Produce voiceovers in the owner''s consented voice only.', array['Voiceovers']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'creative', array['elevenlabs']::text[], array['short_video']::text[]),
  ('pulse.team.creative.editor', 'pulse', 'Editor', 'Creative Studio', false, 'Edit, caption and add licensed music to videos.', array['Edits', 'Captions', 'Licensed music check']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'creative', array['capcut', 'canva']::text[], array['short_video', 'long_video']::text[]),
  ('pulse.team.creative.approval_desk', 'pulse', 'Approval Desk', 'Creative Studio', false, 'Queue every asset for the owner''s approval; nothing is published without it.', array['Approval queue', 'Change requests']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'creative', array['slack']::text[], '{}'::text[]),
  ('pulse.team.distribution.scheduler', 'pulse', 'Scheduler', 'Distribution & Community', false, 'Keep the posting calendar full with approved content across channels.', array['Posting calendar']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'distribution', array['metricool']::text[], '{}'::text[]),
  ('pulse.team.distribution.short_form_poster', 'pulse', 'Short-Form Poster', 'Distribution & Community', false, 'Publish approved short-form video to TikTok and Instagram.', array['Short-form publishing']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'distribution', array['tiktok', 'instagram']::text[], array['short_video']::text[]),
  ('pulse.team.distribution.long_form_poster', 'pulse', 'Long-Form Poster', 'Distribution & Community', false, 'Publish approved long-form video and posts to YouTube and LinkedIn.', array['Long-form publishing']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'distribution', array['youtube', 'linkedin']::text[], array['long_video', 'post']::text[]),
  ('pulse.team.distribution.comment_dm_agent', 'pulse', 'Comment & DM Agent', 'Distribution & Community', false, 'Reply to comments and DMs within the rules; hand anything sensitive to a person.', array['Comment replies', 'DM replies']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'distribution', array['manychat']::text[], '{}'::text[]),
  ('pulse.team.distribution.escalation', 'pulse', 'Escalation', 'Distribution & Community', false, 'Route angry comments, risky questions and people who want a human to the owner.', array['Escalations']::text[], 'pulse.cmo', 'routine', 2, 'operator', 'distribution', array['slack']::text[], '{}'::text[]),
  ('pulse.team.nurture.newsletter', 'pulse', 'Newsletter', 'Email & Nurture', false, 'Send the weekly newsletter built from the week''s winning idea.', array['Weekly newsletter']::text[], 'pulse.cro', 'standard', 2, 'operator', 'nurture', array['beehiiv']::text[], array['newsletter']::text[]),
  ('pulse.team.nurture.sequences', 'pulse', 'Sequences', 'Email & Nurture', false, 'Maintain welcome and nurture sequences.', array['Welcome sequence', 'Nurture sequence']::text[], 'pulse.cro', 'standard', 2, 'operator', 'nurture', array['kit']::text[], array['email']::text[]),
  ('pulse.team.nurture.lead_magnet', 'pulse', 'Lead Magnet', 'Email & Nurture', false, 'Produce lead magnets that answer the top audience question.', array['Lead magnets']::text[], 'pulse.cro', 'standard', 2, 'operator', 'nurture', array['canva', 'notion']::text[], array['lead_magnet']::text[]),
  ('pulse.team.nurture.segmenter', 'pulse', 'Segmenter', 'Email & Nurture', false, 'Segment contacts by interest and readiness to buy.', array['Segments']::text[], 'pulse.cro', 'routine', 2, 'operator', 'nurture', array['hubspot']::text[], '{}'::text[]),
  ('pulse.team.nurture.win_back', 'pulse', 'Win-Back', 'Email & Nurture', false, 'Re-engage cold subscribers and past clients with consent.', array['Win-back emails']::text[], 'pulse.cro', 'routine', 2, 'operator', 'nurture', array['kit']::text[], array['email']::text[]),
  ('pulse.team.leads.lead_catcher', 'pulse', 'Lead Catcher', 'Leads & Booking', false, 'Capture leads from DMs, forms and comments into the CRM.', array['Lead capture']::text[], 'pulse.sales', 'routine', 2, 'operator', 'leads', array['hubspot', 'manychat']::text[], '{}'::text[]),
  ('pulse.team.leads.lead_scorer', 'pulse', 'Lead Scorer', 'Leads & Booking', false, 'Score leads so hot ones reach the owner first.', array['Lead scoring']::text[], 'pulse.sales', 'routine', 2, 'operator', 'leads', array['hubspot']::text[], '{}'::text[]),
  ('pulse.team.leads.call_booker', 'pulse', 'Call Booker', 'Leads & Booking', false, 'Offer open slots and book discovery calls.', array['Call booking']::text[], 'pulse.sales', 'routine', 2, 'operator', 'leads', array['calendly', 'google_calendar']::text[], '{}'::text[]),
  ('pulse.team.leads.reminder', 'pulse', 'Reminder', 'Leads & Booking', false, 'Send call reminders to cut no-shows.', array['Reminders']::text[], 'pulse.sales', 'routine', 2, 'operator', 'leads', array['gmail', 'calendly']::text[], array['email']::text[]),
  ('pulse.team.leads.payment_link', 'pulse', 'Payment Link', 'Leads & Booking', false, 'Send payment links for approved offers only.', array['Payment links']::text[], 'pulse.sales', 'routine', 2, 'operator', 'leads', array['stripe']::text[], '{}'::text[]),
  ('pulse.team.search.seo_writer', 'pulse', 'SEO Writer', 'Search & Website', false, 'Write search-led articles from the week''s winning topics.', array['SEO articles']::text[], 'pulse.seo', 'standard', 2, 'operator', 'search', array['semrush', 'webflow']::text[], array['article']::text[]),
  ('pulse.team.search.rank_tracker', 'pulse', 'Rank Tracker', 'Search & Website', false, 'Track rankings for target keywords.', array['Rank reports']::text[], 'pulse.seo', 'routine', 2, 'operator', 'search', array['semrush']::text[], array['research_note']::text[]),
  ('pulse.team.search.page_updater', 'pulse', 'Page Updater', 'Search & Website', false, 'Propose updates to service and landing pages.', array['Page updates']::text[], 'pulse.seo', 'standard', 2, 'operator', 'search', array['webflow']::text[], array['landing_page']::text[]),
  ('pulse.team.search.repurposer', 'pulse', 'Repurposer', 'Search & Website', false, 'Turn winning posts into articles, carousels and emails.', array['Repurposing']::text[], 'pulse.seo', 'routine', 2, 'operator', 'search', array['airtable']::text[], array['article', 'carousel', 'email']::text[]),
  ('pulse.team.search.lead_forms', 'pulse', 'Lead Forms', 'Search & Website', false, 'Maintain lead forms that feed the CRM.', array['Lead forms']::text[], 'pulse.seo', 'routine', 2, 'operator', 'search', array['webflow', 'hubspot']::text[], '{}'::text[]),
  ('pulse.team.analytics.post_analyst', 'pulse', 'Post Analyst', 'The Analytics Loop', false, 'Rank posts by reach and engagement.', array['Post performance']::text[], 'pulse.cfo', 'routine', 2, 'operator', 'analytics', array['metricool']::text[], array['research_note']::text[]),
  ('pulse.team.analytics.call_tracker', 'pulse', 'Call Tracker', 'The Analytics Loop', false, 'Attribute booked calls to the post that started them.', array['Call attribution']::text[], 'pulse.cfo', 'routine', 2, 'operator', 'analytics', array['calendly', 'hubspot']::text[], array['research_note']::text[]),
  ('pulse.team.analytics.revenue_tracker', 'pulse', 'Revenue Tracker', 'The Analytics Loop', false, 'Attribute revenue to content.', array['Revenue attribution']::text[], 'pulse.cfo', 'routine', 2, 'operator', 'analytics', array['stripe', 'looker_studio']::text[], array['research_note']::text[]),
  ('pulse.team.analytics.email_analyst', 'pulse', 'Email Analyst', 'The Analytics Loop', false, 'Measure newsletter and sequence performance.', array['Email performance']::text[], 'pulse.cfo', 'routine', 2, 'operator', 'analytics', array['beehiiv', 'kit']::text[], array['research_note']::text[]),
  ('pulse.team.analytics.loop_feeder', 'pulse', 'Loop Feeder', 'The Analytics Loop', false, 'Feed the week''s winning format back into next week''s content plan.', array['Next week''s plan']::text[], 'pulse.cfo', 'standard', 2, 'operator', 'analytics', array['notion']::text[], array['idea']::text[]),
  ('noctra.team.orchestrator', 'noctra', 'One-Person Studio Growth Team', 'Operating Team', false, 'Coordinate Noctra Hours'' 35 growth agents as one loop: find software problems clients have, show proof of work, book discovery calls, and feed what won work back into next week''s plan.', array['Daily run of all seven departments', 'Morning brief', 'Routing interrupts to the owner']::text[], 'noctra.cco', 'standard', 2, 'orchestrator', null, '{}'::text[], '{}'::text[]),
  ('noctra.team.research.trend_spotter', 'noctra', 'Tech Trend Spotter', 'Research & Content', false, 'Spot rising questions about websites, apps, automation and AI for small businesses.', array['Rising tech questions']::text[], 'noctra.cco', 'routine', 2, 'operator', 'research', array['google_trends', 'reddit']::text[], array['research_note']::text[]),
  ('noctra.team.research.audience_researcher', 'noctra', 'Client Problem Researcher', 'Research & Content', false, 'Collect the words founders use to describe software problems and budgets.', array['Client problem bank']::text[], 'noctra.cco', 'routine', 2, 'operator', 'research', array['reddit', 'linkedin']::text[], array['research_note']::text[]),
  ('noctra.team.research.keyword_finder', 'noctra', 'Keyword Finder', 'Research & Content', false, 'Attach search demand to each build or case-study idea.', array['Keyword volume']::text[], 'noctra.cco', 'routine', 2, 'operator', 'research', array['semrush']::text[], array['research_note']::text[]),
  ('noctra.team.research.post_writer', 'noctra', 'Case Study Writer', 'Research & Content', false, 'Write build breakdowns and case-study posts from real delivered work only.', array['Build breakdowns', 'Case studies']::text[], 'noctra.cco', 'standard', 2, 'operator', 'research', array['notion', 'github']::text[], array['post', 'case_study', 'short_video']::text[]),
  ('noctra.team.research.email_writer', 'noctra', 'Email Writer', 'Research & Content', false, 'Write the studio newsletter and enquiry follow-ups.', array['Newsletter drafts']::text[], 'noctra.cco', 'standard', 2, 'operator', 'research', array['notion']::text[], array['email', 'newsletter']::text[]),
  ('noctra.team.creative.video_maker', 'noctra', 'Demo Video Maker', 'Demo Studio', false, 'Record product demos of delivered or internal builds.', array['Demo recordings']::text[], 'noctra.cto', 'standard', 2, 'operator', 'creative', array['loom']::text[], array['short_video', 'long_video']::text[]),
  ('noctra.team.creative.graphic_designer', 'noctra', 'Mockup Designer', 'Demo Studio', false, 'Produce interface mockups and before/after visuals.', array['Mockups']::text[], 'noctra.cto', 'routine', 2, 'operator', 'creative', array['figma', 'canva']::text[], array['graphic', 'carousel']::text[]),
  ('noctra.team.creative.voiceover', 'noctra', 'Walkthrough Voiceover', 'Demo Studio', false, 'Narrate walkthroughs in the founder''s consented voice only.', array['Walkthrough narration']::text[], 'noctra.cto', 'routine', 2, 'operator', 'creative', array['elevenlabs']::text[], array['short_video']::text[]),
  ('noctra.team.creative.editor', 'noctra', 'Editor', 'Demo Studio', false, 'Edit demos, add captions and licensed music.', array['Edits', 'Captions']::text[], 'noctra.cto', 'routine', 2, 'operator', 'creative', array['capcut']::text[], array['short_video', 'long_video']::text[]),
  ('noctra.team.creative.approval_desk', 'noctra', 'Approval Desk', 'Demo Studio', false, 'Check client confidentiality and queue every asset for approval.', array['Approval queue', 'Client-confidentiality check']::text[], 'noctra.cto', 'routine', 2, 'operator', 'creative', array['slack']::text[], '{}'::text[]),
  ('noctra.team.distribution.scheduler', 'noctra', 'Scheduler', 'Distribution & Community', false, 'Keep the posting calendar full with approved demos and breakdowns.', array['Posting calendar']::text[], 'noctra.cco', 'routine', 2, 'operator', 'distribution', array['metricool']::text[], '{}'::text[]),
  ('noctra.team.distribution.short_form_poster', 'noctra', 'Short-Form Poster', 'Distribution & Community', false, 'Publish approved short demos.', array['Short-form publishing']::text[], 'noctra.cco', 'routine', 2, 'operator', 'distribution', array['tiktok', 'instagram']::text[], array['short_video']::text[]),
  ('noctra.team.distribution.long_form_poster', 'noctra', 'Long-Form Poster', 'Distribution & Community', false, 'Publish approved walkthroughs and articles.', array['Long-form publishing']::text[], 'noctra.cco', 'routine', 2, 'operator', 'distribution', array['youtube', 'linkedin']::text[], array['long_video', 'post']::text[]),
  ('noctra.team.distribution.comment_dm_agent', 'noctra', 'Comment & DM Agent', 'Distribution & Community', false, 'Answer technical questions within the rules; never quote prices or timelines without approval.', array['Comment replies']::text[], 'noctra.cco', 'routine', 2, 'operator', 'distribution', array['linkedin']::text[], '{}'::text[]),
  ('noctra.team.distribution.escalation', 'noctra', 'Escalation', 'Distribution & Community', false, 'Route scope, pricing and complaint conversations to a person.', array['Escalations']::text[], 'noctra.cco', 'routine', 2, 'operator', 'distribution', array['slack']::text[], '{}'::text[]),
  ('noctra.team.nurture.newsletter', 'noctra', 'Newsletter', 'Email & Nurture', false, 'Send the studio newsletter built from the week''s winning build story.', array['Studio newsletter']::text[], 'noctra.cco', 'standard', 2, 'operator', 'nurture', array['beehiiv']::text[], array['newsletter']::text[]),
  ('noctra.team.nurture.sequences', 'noctra', 'Proposal Follow-up', 'Email & Nurture', false, 'Follow up on enquiries and sent scopes on a set cadence.', array['Follow-up sequences']::text[], 'noctra.cco', 'standard', 2, 'operator', 'nurture', array['gmail']::text[], array['email']::text[]),
  ('noctra.team.nurture.lead_magnet', 'noctra', 'Scope Template', 'Email & Nurture', false, 'Produce a project-scoping checklist prospects can use.', array['Scoping checklist']::text[], 'noctra.cco', 'standard', 2, 'operator', 'nurture', array['notion', 'canva']::text[], array['lead_magnet']::text[]),
  ('noctra.team.nurture.segmenter', 'noctra', 'Segmenter', 'Email & Nurture', false, 'Segment contacts by project type and readiness.', array['Segments']::text[], 'noctra.cco', 'routine', 2, 'operator', 'nurture', array['hubspot']::text[], '{}'::text[]),
  ('noctra.team.nurture.win_back', 'noctra', 'Past-Client Win-Back', 'Email & Nurture', false, 'Offer maintenance and next-phase work to past clients with consent.', array['Win-back emails']::text[], 'noctra.cco', 'routine', 2, 'operator', 'nurture', array['gmail']::text[], array['email']::text[]),
  ('noctra.team.leads.lead_catcher', 'noctra', 'Enquiry Catcher', 'Enquiries & Discovery', false, 'Capture website and DM enquiries into the CRM.', array['Enquiry capture']::text[], 'noctra.ceo', 'routine', 2, 'operator', 'leads', array['cloudflare_pages', 'hubspot']::text[], '{}'::text[]),
  ('noctra.team.leads.lead_scorer', 'noctra', 'Enquiry Scorer', 'Enquiries & Discovery', false, 'Score enquiries on budget, timeline and fit.', array['Enquiry scoring']::text[], 'noctra.ceo', 'routine', 2, 'operator', 'leads', array['hubspot']::text[], '{}'::text[]),
  ('noctra.team.leads.call_booker', 'noctra', 'Discovery Call Booker', 'Enquiries & Discovery', false, 'Book discovery calls into open slots.', array['Call booking']::text[], 'noctra.ceo', 'routine', 2, 'operator', 'leads', array['calendly', 'google_calendar']::text[], '{}'::text[]),
  ('noctra.team.leads.reminder', 'noctra', 'Reminder', 'Enquiries & Discovery', false, 'Send call reminders and pre-call questionnaires.', array['Reminders']::text[], 'noctra.ceo', 'routine', 2, 'operator', 'leads', array['gmail']::text[], array['email']::text[]),
  ('noctra.team.leads.payment_link', 'noctra', 'Deposit Link', 'Enquiries & Discovery', false, 'Send deposit links only for scopes the founder approved.', array['Deposit links']::text[], 'noctra.ceo', 'routine', 2, 'operator', 'leads', array['stripe']::text[], '{}'::text[]),
  ('noctra.team.search.seo_writer', 'noctra', 'SEO Writer', 'Search & Website', false, 'Write search-led articles about build problems clients search for.', array['SEO articles']::text[], 'noctra.cto', 'standard', 2, 'operator', 'search', array['semrush']::text[], array['article']::text[]),
  ('noctra.team.search.rank_tracker', 'noctra', 'Rank Tracker', 'Search & Website', false, 'Track rankings for studio keywords.', array['Rank reports']::text[], 'noctra.cto', 'routine', 2, 'operator', 'search', array['semrush']::text[], array['research_note']::text[]),
  ('noctra.team.search.page_updater', 'noctra', 'Portfolio Page Updater', 'Search & Website', false, 'Propose portfolio and service page updates as reviewed code changes.', array['Page change proposals']::text[], 'noctra.cto', 'standard', 2, 'operator', 'search', array['github', 'cloudflare_pages']::text[], array['landing_page']::text[]),
  ('noctra.team.search.repurposer', 'noctra', 'Repurposer', 'Search & Website', false, 'Turn winning demos into articles, carousels and emails.', array['Repurposing']::text[], 'noctra.cto', 'routine', 2, 'operator', 'search', array['notion']::text[], array['article', 'carousel', 'email']::text[]),
  ('noctra.team.search.lead_forms', 'noctra', 'Enquiry Forms', 'Search & Website', false, 'Keep the enquiry form working and feeding the CRM.', array['Enquiry form health']::text[], 'noctra.cto', 'routine', 2, 'operator', 'search', array['cloudflare_pages', 'hubspot']::text[], '{}'::text[]),
  ('noctra.team.analytics.post_analyst', 'noctra', 'Post Analyst', 'The Analytics Loop', false, 'Rank posts and demos by reach and engagement.', array['Post performance']::text[], 'noctra.cfo', 'routine', 2, 'operator', 'analytics', array['metricool']::text[], array['research_note']::text[]),
  ('noctra.team.analytics.call_tracker', 'noctra', 'Call Tracker', 'The Analytics Loop', false, 'Attribute discovery calls to the content that started them.', array['Call attribution']::text[], 'noctra.cfo', 'routine', 2, 'operator', 'analytics', array['calendly', 'hubspot']::text[], array['research_note']::text[]),
  ('noctra.team.analytics.revenue_tracker', 'noctra', 'Revenue Tracker', 'The Analytics Loop', false, 'Attribute deposits and signed work to content.', array['Revenue attribution']::text[], 'noctra.cfo', 'routine', 2, 'operator', 'analytics', array['stripe', 'looker_studio']::text[], array['research_note']::text[]),
  ('noctra.team.analytics.email_analyst', 'noctra', 'Email Analyst', 'The Analytics Loop', false, 'Measure newsletter and follow-up performance.', array['Email performance']::text[], 'noctra.cfo', 'routine', 2, 'operator', 'analytics', array['beehiiv', 'gmail']::text[], array['research_note']::text[]),
  ('noctra.team.analytics.loop_feeder', 'noctra', 'Loop Feeder', 'The Analytics Loop', false, 'Feed the week''s winning build story into next week''s plan.', array['Next week''s plan']::text[], 'noctra.cfo', 'standard', 2, 'operator', 'analytics', array['notion']::text[], array['idea']::text[]),
  ('orion.team.orchestrator', 'orion', 'One-Person Group Growth Team', 'Operating Team', false, 'Coordinate Orion Ventures'' 35 growth agents as one loop: build the group''s reputation, attract partners, co-investors and venture opportunities, and feed what worked back into next week''s plan.', array['Daily run of all seven departments', 'Morning brief', 'Routing interrupts to the owner']::text[], 'orion.group_coo', 'standard', 2, 'orchestrator', null, '{}'::text[], '{}'::text[]),
  ('orion.team.research.trend_spotter', 'orion', 'Opportunity Spotter', 'Research & Insight', false, 'Spot rising market opportunities relevant to the group''s ventures.', array['Opportunity signals']::text[], 'orion.group_intelligence', 'routine', 2, 'operator', 'research', array['google_trends', 'reddit']::text[], array['research_note']::text[]),
  ('orion.team.research.audience_researcher', 'orion', 'Partner & Investor Researcher', 'Research & Insight', false, 'Collect what partners, co-investors and founders ask about.', array['Stakeholder questions']::text[], 'orion.group_intelligence', 'routine', 2, 'operator', 'research', array['linkedin', 'reddit']::text[], array['research_note']::text[]),
  ('orion.team.research.keyword_finder', 'orion', 'Narrative & Keyword Finder', 'Research & Insight', false, 'Attach search demand to the group''s themes.', array['Theme demand']::text[], 'orion.group_intelligence', 'routine', 2, 'operator', 'research', array['semrush']::text[], array['research_note']::text[]),
  ('orion.team.research.post_writer', 'orion', 'Thesis Writer', 'Research & Insight', false, 'Write founder-voice posts on the group''s thesis using verified figures only.', array['Thesis posts']::text[], 'orion.group_intelligence', 'standard', 2, 'operator', 'research', array['notion']::text[], array['post', 'short_video', 'article']::text[]),
  ('orion.team.research.email_writer', 'orion', 'Stakeholder Update Writer', 'Research & Insight', false, 'Draft stakeholder updates from approved, verified portfolio facts.', array['Stakeholder updates']::text[], 'orion.group_intelligence', 'standard', 2, 'operator', 'research', array['notion']::text[], array['email', 'newsletter']::text[]),
  ('orion.team.creative.video_maker', 'orion', 'Founder Video Maker', 'Creative Studio', false, 'Produce founder-led short videos from approved scripts.', array['Video drafts']::text[], 'orion.group_strategy', 'standard', 2, 'operator', 'creative', array['higgsfield']::text[], array['short_video']::text[]),
  ('orion.team.creative.graphic_designer', 'orion', 'Deck & Graphic Designer', 'Creative Studio', false, 'Produce deck slides and graphics on brand.', array['Decks', 'Graphics']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'creative', array['canva']::text[], array['carousel', 'graphic']::text[]),
  ('orion.team.creative.voiceover', 'orion', 'Voiceover', 'Creative Studio', false, 'Produce voiceovers in the founder''s consented voice only.', array['Voiceovers']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'creative', array['elevenlabs']::text[], array['short_video']::text[]),
  ('orion.team.creative.editor', 'orion', 'Editor', 'Creative Studio', false, 'Edit, caption and add licensed music.', array['Edits']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'creative', array['capcut']::text[], array['short_video', 'long_video']::text[]),
  ('orion.team.creative.approval_desk', 'orion', 'Approval Desk', 'Creative Studio', false, 'Queue every asset for approval and check that no unverified figure is published.', array['Approval queue', 'Figure verification']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'creative', array['slack']::text[], '{}'::text[]),
  ('orion.team.distribution.scheduler', 'orion', 'Scheduler', 'Distribution & Network', false, 'Keep the group''s posting calendar full with approved content.', array['Posting calendar']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'distribution', array['metricool']::text[], '{}'::text[]),
  ('orion.team.distribution.short_form_poster', 'orion', 'Short-Form Poster', 'Distribution & Network', false, 'Publish approved short-form video.', array['Short-form publishing']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'distribution', array['tiktok', 'instagram']::text[], array['short_video']::text[]),
  ('orion.team.distribution.long_form_poster', 'orion', 'Long-Form Poster', 'Distribution & Network', false, 'Publish approved long-form content to LinkedIn and YouTube.', array['Long-form publishing']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'distribution', array['linkedin', 'youtube']::text[], array['long_video', 'post', 'article']::text[]),
  ('orion.team.distribution.comment_dm_agent', 'orion', 'Comment & DM Agent', 'Distribution & Network', false, 'Reply to comments and DMs within the rules; never discuss terms or valuations.', array['Comment replies']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'distribution', array['linkedin']::text[], '{}'::text[]),
  ('orion.team.distribution.escalation', 'orion', 'Escalation', 'Distribution & Network', false, 'Route investor, legal, media and partnership conversations to the founder.', array['Escalations']::text[], 'orion.group_strategy', 'routine', 2, 'operator', 'distribution', array['slack']::text[], '{}'::text[]),
  ('orion.team.nurture.newsletter', 'orion', 'Group Newsletter', 'Investor & Partner Nurture', false, 'Send the group update built from the week''s winning theme.', array['Group newsletter']::text[], 'orion.group_ceo', 'standard', 2, 'operator', 'nurture', array['beehiiv']::text[], array['newsletter']::text[]),
  ('orion.team.nurture.sequences', 'orion', 'Sequences', 'Investor & Partner Nurture', false, 'Maintain introduction and follow-up sequences for partners.', array['Partner sequences']::text[], 'orion.group_ceo', 'standard', 2, 'operator', 'nurture', array['gmail']::text[], array['email']::text[]),
  ('orion.team.nurture.lead_magnet', 'orion', 'Portfolio Brief', 'Investor & Partner Nurture', false, 'Produce a public portfolio brief from verified facts only.', array['Portfolio brief']::text[], 'orion.group_ceo', 'standard', 2, 'operator', 'nurture', array['canva', 'notion']::text[], array['lead_magnet']::text[]),
  ('orion.team.nurture.segmenter', 'orion', 'Segmenter', 'Investor & Partner Nurture', false, 'Segment contacts into partners, co-investors, founders and media.', array['Segments']::text[], 'orion.group_ceo', 'routine', 2, 'operator', 'nurture', array['hubspot']::text[], '{}'::text[]),
  ('orion.team.nurture.win_back', 'orion', 'Re-engagement', 'Investor & Partner Nurture', false, 'Re-engage dormant relationships with consent.', array['Re-engagement emails']::text[], 'orion.group_ceo', 'routine', 2, 'operator', 'nurture', array['gmail']::text[], array['email']::text[]),
  ('orion.team.leads.lead_catcher', 'orion', 'Opportunity Catcher', 'Deal Flow & Meetings', false, 'Capture partnership, deal and founder enquiries into the CRM.', array['Opportunity capture']::text[], 'orion.group_ceo', 'routine', 2, 'operator', 'leads', array['hubspot']::text[], '{}'::text[]),
  ('orion.team.leads.lead_scorer', 'orion', 'Opportunity Scorer', 'Deal Flow & Meetings', false, 'Score opportunities against the group thesis.', array['Opportunity scoring']::text[], 'orion.group_ceo', 'routine', 2, 'operator', 'leads', array['hubspot']::text[], '{}'::text[]),
  ('orion.team.leads.call_booker', 'orion', 'Meeting Booker', 'Deal Flow & Meetings', false, 'Book introductory meetings into open slots.', array['Meeting booking']::text[], 'orion.group_ceo', 'routine', 2, 'operator', 'leads', array['calendly', 'google_calendar']::text[], '{}'::text[]),
  ('orion.team.leads.reminder', 'orion', 'Reminder', 'Deal Flow & Meetings', false, 'Send meeting reminders and pre-reads.', array['Reminders']::text[], 'orion.group_ceo', 'routine', 2, 'operator', 'leads', array['gmail']::text[], array['email']::text[]),
  ('orion.team.leads.payment_link', 'orion', 'Commitment Tracker', 'Deal Flow & Meetings', false, 'Record non-binding expressions of interest; never moves money or signs anything.', array['Commitment register']::text[], 'orion.group_ceo', 'routine', 2, 'operator', 'leads', array['hubspot']::text[], '{}'::text[]),
  ('orion.team.search.seo_writer', 'orion', 'SEO Writer', 'Search & Website', false, 'Write search-led articles on the group''s themes.', array['SEO articles']::text[], 'orion.group_intelligence', 'standard', 2, 'operator', 'search', array['semrush']::text[], array['article']::text[]),
  ('orion.team.search.rank_tracker', 'orion', 'Rank Tracker', 'Search & Website', false, 'Track rankings for the group''s themes.', array['Rank reports']::text[], 'orion.group_intelligence', 'routine', 2, 'operator', 'search', array['semrush']::text[], array['research_note']::text[]),
  ('orion.team.search.page_updater', 'orion', 'Page Updater', 'Search & Website', false, 'Propose updates to group and venture pages.', array['Page change proposals']::text[], 'orion.group_intelligence', 'standard', 2, 'operator', 'search', array['cloudflare_pages']::text[], array['landing_page']::text[]),
  ('orion.team.search.repurposer', 'orion', 'Repurposer', 'Search & Website', false, 'Turn winning posts into articles, decks and emails.', array['Repurposing']::text[], 'orion.group_intelligence', 'routine', 2, 'operator', 'search', array['notion']::text[], array['article', 'carousel', 'email']::text[]),
  ('orion.team.search.lead_forms', 'orion', 'Contact Forms', 'Search & Website', false, 'Keep partner and founder contact forms feeding the CRM.', array['Contact forms']::text[], 'orion.group_intelligence', 'routine', 2, 'operator', 'search', array['cloudflare_pages', 'hubspot']::text[], '{}'::text[]),
  ('orion.team.analytics.post_analyst', 'orion', 'Post Analyst', 'The Analytics Loop', false, 'Rank posts by reach and engagement.', array['Post performance']::text[], 'orion.group_cfo', 'routine', 2, 'operator', 'analytics', array['metricool']::text[], array['research_note']::text[]),
  ('orion.team.analytics.call_tracker', 'orion', 'Meeting Tracker', 'The Analytics Loop', false, 'Attribute meetings to the content that started them.', array['Meeting attribution']::text[], 'orion.group_cfo', 'routine', 2, 'operator', 'analytics', array['calendly', 'hubspot']::text[], array['research_note']::text[]),
  ('orion.team.analytics.revenue_tracker', 'orion', 'Value Tracker', 'The Analytics Loop', false, 'Attribute revenue and recorded commitments to content.', array['Value attribution']::text[], 'orion.group_cfo', 'routine', 2, 'operator', 'analytics', array['stripe', 'looker_studio']::text[], array['research_note']::text[]),
  ('orion.team.analytics.email_analyst', 'orion', 'Email Analyst', 'The Analytics Loop', false, 'Measure newsletter and sequence performance.', array['Email performance']::text[], 'orion.group_cfo', 'routine', 2, 'operator', 'analytics', array['beehiiv', 'gmail']::text[], array['research_note']::text[]),
  ('orion.team.analytics.loop_feeder', 'orion', 'Loop Feeder', 'The Analytics Loop', false, 'Feed the week''s winning theme into next week''s plan.', array['Next week''s plan']::text[], 'orion.group_cfo', 'standard', 2, 'operator', 'analytics', array['notion']::text[], array['idea']::text[]);

-- Groups installed before this migration: backfill agent kinds for existing rows.
update public.executive_agents a
set agent_kind = r.agent_kind, team_department = r.team_department
from public.agent_role_catalog r
where a.role_key = r.role_key and a.agent_kind is distinct from r.agent_kind;

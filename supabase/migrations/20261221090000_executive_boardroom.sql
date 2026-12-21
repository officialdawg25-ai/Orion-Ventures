-- Orion Executive Boardroom: agent identity, private conversations, meetings,
-- decision register, action items, approvals, execution evidence and the
-- intercompany event outbox.
--
-- CANDIDATE MIGRATION. Validate in the disposable PostgreSQL fixture
-- (.github/scripts/test-db-security.sh) and an isolated Supabase branch before
-- applying to any remote project. Contains no business data: only reference
-- definitions (role catalogue, tool catalogue, meeting templates).
--
-- Trust model
--   * The founder (portfolio owner) and authorised admins act through the
--     browser as `authenticated`, constrained by RLS and column grants.
--   * Agent output, model runs and execution evidence are written only by the
--     server-side orchestrator as `service_role`. The browser cannot forge them.
--   * Triggers enforce invariants for every role, including service_role:
--     agents cannot speak as the founder, approvals cannot be bypassed, tasks
--     cannot complete without verified execution evidence.

------------------------------------------------------------------------------
-- 1. Companies (group structure)
------------------------------------------------------------------------------

create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  venture_id uuid,
  code text not null check (code ~ '^[a-z][a-z0-9_]{1,30}$'),
  name text not null check (char_length(trim(name)) between 1 and 160),
  company_role text not null check (company_role in ('holding', 'operating')),
  description text not null default '' check (char_length(description) <= 5000),
  -- Infrastructure references are recorded with an explicit verification state
  -- so an unverified project reference is never presented as fact.
  infrastructure_ref text check (infrastructure_ref is null or char_length(infrastructure_ref) <= 200),
  infrastructure_verification text not null default 'unverified'
    check (infrastructure_verification in ('unverified', 'verified', 'disputed')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, code),
  unique (portfolio_id, id),
  constraint companies_venture_same_portfolio foreign key (portfolio_id, venture_id)
    references public.ventures (portfolio_id, id) on delete set null (venture_id)
);

------------------------------------------------------------------------------
-- 2. Reference catalogues (definitions, not business records)
------------------------------------------------------------------------------

create table if not exists public.agent_role_catalog (
  role_key text primary key check (role_key ~ '^[a-z][a-z0-9_.]{2,60}$'),
  company_code text not null check (company_code in ('orion', 'pulse', 'noctra')),
  title text not null,
  department text not null,
  is_executive boolean not null default true,
  mandate text not null,
  responsibilities text[] not null default '{}',
  reports_to_role_key text references public.agent_role_catalog(role_key),
  model_tier text not null default 'standard' check (model_tier in ('routine', 'standard', 'complex')),
  max_authority_level smallint not null default 1 check (max_authority_level between 1 and 2)
);

create table if not exists public.tool_catalog (
  tool_key text primary key check (tool_key ~ '^[a-z][a-z0-9_.]{2,80}$'),
  description text not null,
  authority_level smallint not null check (authority_level between 1 and 4),
  -- `implemented` is true only for tools the orchestrator can actually run.
  implemented boolean not null default false,
  dependency_note text not null default ''
);

create table if not exists public.meeting_templates (
  template_key text primary key,
  title text not null,
  category text not null,
  recurrence text not null check (recurrence in ('daily', 'weekdays', 'weekly', 'monthly', 'none')),
  default_duration_minutes integer not null check (default_duration_minutes between 5 and 480),
  participant_role_keys text[] not null,
  objective text not null
);

------------------------------------------------------------------------------
-- 3. Executive agents
------------------------------------------------------------------------------

create table if not exists public.executive_agents (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  company_id uuid not null,
  role_key text not null references public.agent_role_catalog(role_key),
  display_name text not null check (char_length(trim(display_name)) between 1 and 120),
  title text not null,
  department text not null,
  mandate text not null check (char_length(mandate) <= 4000),
  responsibilities text[] not null default '{}',
  supervisor_agent_id uuid,
  model_tier text not null default 'standard' check (model_tier in ('routine', 'standard', 'complex')),
  max_output_tokens integer not null default 900 check (max_output_tokens between 128 and 4000),
  max_authority_level smallint not null default 1 check (max_authority_level between 1 and 2),
  -- configured  = installed and permitted to participate; whether a model
  --               provider is actually reachable is checked at runtime.
  -- unconfigured/suspended/retired agents never attend meetings.
  configuration_status text not null default 'unconfigured'
    check (configuration_status in ('unconfigured', 'configured', 'suspended', 'retired')),
  availability text not null default 'available' check (availability in ('available', 'unavailable')),
  unavailability_reason text not null default '' check (char_length(unavailability_reason) <= 500),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, role_key),
  unique (portfolio_id, id),
  constraint agents_company_same_portfolio foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint agents_supervisor_same_portfolio foreign key (portfolio_id, supervisor_agent_id)
    references public.executive_agents (portfolio_id, id) on delete set null (supervisor_agent_id)
);

create table if not exists public.agent_tool_grants (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  agent_id uuid not null,
  tool_key text not null references public.tool_catalog(tool_key),
  granted_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (agent_id, tool_key),
  constraint tool_grants_agent_same_portfolio foreign key (portfolio_id, agent_id)
    references public.executive_agents (portfolio_id, id) on delete cascade
);

------------------------------------------------------------------------------
-- 4. Model execution records (server-written only)
------------------------------------------------------------------------------

create table if not exists public.ai_budgets (
  portfolio_id uuid primary key references public.portfolios(id) on delete cascade,
  monthly_cap_usd numeric(12,4) not null default 0 check (monthly_cap_usd >= 0),
  hard_stop boolean not null default true,
  period_start date not null default date_trunc('month', now())::date,
  reserved_usd numeric(12,6) not null default 0 check (reserved_usd >= 0),
  spent_usd numeric(12,6) not null default 0 check (spent_usd >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.agent_model_runs (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  agent_id uuid,
  context_type text not null check (context_type in ('conversation', 'meeting', 'task', 'coordinator')),
  context_id uuid not null,
  provider text not null,
  model text not null,
  status text not null default 'running'
    check (status in ('running', 'succeeded', 'failed', 'timed_out', 'budget_blocked', 'cancelled')),
  reserved_usd numeric(12,6) not null default 0,
  input_tokens integer,
  output_tokens integer,
  cost_usd numeric(12,6),
  error_code text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (portfolio_id, id),
  constraint model_runs_agent_same_portfolio foreign key (portfolio_id, agent_id)
    references public.executive_agents (portfolio_id, id) on delete set null (agent_id)
);

------------------------------------------------------------------------------
-- 5. Private conversations
------------------------------------------------------------------------------

create table if not exists public.agent_conversations (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  agent_id uuid not null,
  title text not null default 'New conversation' check (char_length(trim(title)) between 1 and 200),
  archived_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, id),
  constraint conversations_agent_same_portfolio foreign key (portfolio_id, agent_id)
    references public.executive_agents (portfolio_id, id) on delete cascade
);

create table if not exists public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  conversation_id uuid not null,
  speaker_kind text not null check (speaker_kind in ('founder', 'agent', 'system')),
  author_user_id uuid references auth.users(id) on delete set null,
  agent_id uuid,
  content text not null check (char_length(content) between 1 and 20000),
  structured jsonb not null default '{}'::jsonb,
  model_run_id uuid,
  created_at timestamptz not null default now(),
  constraint conversation_messages_conversation_same_portfolio foreign key (portfolio_id, conversation_id)
    references public.agent_conversations (portfolio_id, id) on delete cascade,
  constraint conversation_messages_run_same_portfolio foreign key (portfolio_id, model_run_id)
    references public.agent_model_runs (portfolio_id, id) on delete set null (model_run_id),
  constraint conversation_message_speaker_shape check (
    (speaker_kind = 'founder' and author_user_id is not null and agent_id is null)
    or (speaker_kind = 'agent' and agent_id is not null and author_user_id is null)
    or (speaker_kind = 'system' and author_user_id is null)
  )
);

------------------------------------------------------------------------------
-- 6. Meetings
------------------------------------------------------------------------------

create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 200),
  objective text not null check (char_length(trim(objective)) between 1 and 2000),
  description text not null default '' check (char_length(description) <= 10000),
  category text not null check (category in (
    'group_strategic_planning', 'financial_review', 'operational_review', 'business_development',
    'marketing_strategy', 'technical_development', 'project_review', 'crisis_management',
    'intercompany_collaboration', 'performance_evaluation', 'executive_performance_review',
    'general_board_discussion')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'critical')),
  desired_outcome text not null default '' check (char_length(desired_outcome) <= 2000),
  status text not null default 'scheduled'
    check (status in ('scheduled', 'in_progress', 'completed', 'cancelled')),
  is_emergency boolean not null default false,
  scheduled_start timestamptz not null,
  expected_duration_minutes integer not null default 60 check (expected_duration_minutes between 5 and 480),
  recurrence text not null default 'none' check (recurrence in ('none', 'daily', 'weekdays', 'weekly', 'monthly')),
  series_id uuid,
  template_key text references public.meeting_templates(template_key),
  max_discussion_rounds smallint not null default 2 check (max_discussion_rounds between 1 and 3),
  started_at timestamptz,
  ended_at timestamptz,
  cancelled_reason text not null default '' check (char_length(cancelled_reason) <= 1000),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, id)
);

create table if not exists public.meeting_companies (
  meeting_id uuid not null,
  portfolio_id uuid not null,
  company_id uuid not null,
  primary key (meeting_id, company_id),
  constraint meeting_companies_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade,
  constraint meeting_companies_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade
);

create table if not exists public.meeting_participants (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  meeting_id uuid not null,
  agent_id uuid not null,
  invite_status text not null default 'invited'
    check (invite_status in ('invited', 'unavailable', 'removed')),
  unavailability_reason text not null default '',
  suggested_alternative_agent_id uuid,
  created_at timestamptz not null default now(),
  unique (meeting_id, agent_id),
  constraint participants_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade,
  constraint participants_agent foreign key (portfolio_id, agent_id)
    references public.executive_agents (portfolio_id, id) on delete cascade
);

create table if not exists public.meeting_agenda_items (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  meeting_id uuid not null,
  position smallint not null check (position between 1 and 50),
  title text not null check (char_length(trim(title)) between 1 and 300),
  notes text not null default '' check (char_length(notes) <= 4000),
  status text not null default 'open' check (status in ('open', 'discussed', 'deferred')),
  unique (meeting_id, position),
  constraint agenda_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade
);

create table if not exists public.meeting_schedule_changes (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  meeting_id uuid not null,
  previous_start timestamptz not null,
  new_start timestamptz not null,
  reason text not null default '',
  changed_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint schedule_changes_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade
);

create table if not exists public.meeting_reminders (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  meeting_id uuid not null,
  remind_at timestamptz not null,
  channel text not null default 'in_app' check (channel in ('in_app', 'email', 'whatsapp', 'calendar')),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'superseded', 'cancelled')),
  sent_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  constraint reminders_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade
);

-- One founder prompt in a meeting starts one orchestrated "turn" with bounded rounds.
create table if not exists public.meeting_turns (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  meeting_id uuid not null,
  founder_message_id uuid,
  status text not null default 'pending' check (status in ('pending', 'running', 'completed', 'partial', 'failed', 'cancelled')),
  rounds_completed smallint not null default 0,
  failed_participants jsonb not null default '[]'::jsonb,
  error_code text,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  unique (portfolio_id, id),
  constraint turns_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade
);

create table if not exists public.meeting_messages (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  meeting_id uuid not null,
  turn_id uuid,
  round smallint not null default 0 check (round between 0 and 3),
  speaker_kind text not null check (speaker_kind in ('founder', 'agent', 'coordinator', 'system')),
  author_user_id uuid references auth.users(id) on delete set null,
  agent_id uuid,
  message_type text not null check (message_type in (
    'founder_prompt', 'assessment', 'challenge', 'synthesis', 'failure_notice', 'notice')),
  content text not null check (char_length(content) between 1 and 20000),
  responds_to_message_id uuid references public.meeting_messages(id) on delete set null,
  structured jsonb not null default '{}'::jsonb,
  model_run_id uuid,
  created_at timestamptz not null default now(),
  unique (portfolio_id, id),
  constraint meeting_messages_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade,
  constraint meeting_messages_turn foreign key (portfolio_id, turn_id)
    references public.meeting_turns (portfolio_id, id) on delete cascade,
  constraint meeting_messages_run foreign key (portfolio_id, model_run_id)
    references public.agent_model_runs (portfolio_id, id) on delete set null (model_run_id),
  constraint meeting_message_speaker_shape check (
    (speaker_kind = 'founder' and author_user_id is not null and agent_id is null and message_type = 'founder_prompt')
    or (speaker_kind = 'agent' and agent_id is not null and author_user_id is null
        and message_type in ('assessment', 'challenge', 'failure_notice'))
    or (speaker_kind = 'coordinator' and author_user_id is null and message_type in ('synthesis', 'notice'))
    or (speaker_kind = 'system' and author_user_id is null and message_type in ('notice', 'failure_notice'))
  )
);

-- Duplicate-response prevention: one contribution per agent, per turn, per round.
create unique index if not exists meeting_messages_one_per_agent_round
  on public.meeting_messages (turn_id, agent_id, round)
  where speaker_kind = 'agent';

create table if not exists public.meeting_minutes (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  meeting_id uuid not null,
  version integer not null default 1,
  summary text not null default '',
  key_findings jsonb not null default '[]'::jsonb,
  disagreements jsonb not null default '[]'::jsonb,
  recommendations jsonb not null default '[]'::jsonb,
  outstanding_questions jsonb not null default '[]'::jsonb,
  generated_by_model_run_id uuid,
  created_at timestamptz not null default now(),
  unique (meeting_id, version),
  constraint minutes_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete cascade
);

------------------------------------------------------------------------------
-- 7. Decision register, action items, approvals
------------------------------------------------------------------------------

create sequence if not exists public.board_decision_ref_seq;
create sequence if not exists public.action_item_ref_seq;

create table if not exists public.board_decisions (
  id uuid primary key default gen_random_uuid(),
  decision_ref text not null unique default ('DEC-' || lpad(nextval('public.board_decision_ref_seq')::text, 6, '0')),
  portfolio_id uuid not null,
  meeting_id uuid,
  company_id uuid not null,
  description text not null check (char_length(trim(description)) between 5 and 5000),
  expected_outcome text not null default '' check (char_length(expected_outcome) <= 3000),
  decision_owner_agent_id uuid,
  participating_agent_ids uuid[] not null default '{}',
  authority_level smallint not null default 1 check (authority_level between 1 and 4),
  status text not null default 'proposed' check (status in (
    'proposed', 'under_review', 'approved', 'rejected', 'deferred', 'in_execution', 'completed', 'failed')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 3000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, id),
  constraint decisions_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete set null (meeting_id),
  constraint decisions_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint decisions_owner foreign key (portfolio_id, decision_owner_agent_id)
    references public.executive_agents (portfolio_id, id) on delete set null (decision_owner_agent_id)
);

create table if not exists public.action_items (
  id uuid primary key default gen_random_uuid(),
  task_ref text not null unique default ('TSK-' || lpad(nextval('public.action_item_ref_seq')::text, 6, '0')),
  portfolio_id uuid not null,
  company_id uuid not null,
  meeting_id uuid,
  decision_id uuid,
  conversation_id uuid,
  description text not null check (char_length(trim(description)) between 5 and 5000),
  assigned_agent_id uuid,
  supervising_agent_id uuid,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'critical')),
  deadline timestamptz,
  required_tools text[] not null default '{}',
  authority_level smallint not null default 1 check (authority_level between 1 and 4),
  expected_deliverable text not null default '' check (char_length(expected_deliverable) <= 3000),
  acceptance_criteria text not null check (char_length(trim(acceptance_criteria)) between 5 and 3000),
  status text not null default 'created' check (status in (
    'created', 'assigned', 'accepted', 'in_progress', 'waiting_for_approval', 'blocked',
    'under_review', 'completed', 'failed', 'cancelled')),
  status_reason text not null default '' check (char_length(status_reason) <= 2000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, id),
  constraint action_items_company foreign key (portfolio_id, company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint action_items_meeting foreign key (portfolio_id, meeting_id)
    references public.meetings (portfolio_id, id) on delete set null (meeting_id),
  constraint action_items_decision foreign key (portfolio_id, decision_id)
    references public.board_decisions (portfolio_id, id) on delete set null (decision_id),
  constraint action_items_conversation foreign key (portfolio_id, conversation_id)
    references public.agent_conversations (portfolio_id, id) on delete set null (conversation_id),
  constraint action_items_assignee foreign key (portfolio_id, assigned_agent_id)
    references public.executive_agents (portfolio_id, id) on delete set null (assigned_agent_id),
  constraint action_items_supervisor foreign key (portfolio_id, supervising_agent_id)
    references public.executive_agents (portfolio_id, id) on delete set null (supervising_agent_id)
);

create table if not exists public.task_dependencies (
  portfolio_id uuid not null,
  action_item_id uuid not null,
  depends_on_action_item_id uuid not null,
  primary key (action_item_id, depends_on_action_item_id),
  check (action_item_id <> depends_on_action_item_id),
  constraint deps_item foreign key (portfolio_id, action_item_id)
    references public.action_items (portfolio_id, id) on delete cascade,
  constraint deps_on foreign key (portfolio_id, depends_on_action_item_id)
    references public.action_items (portfolio_id, id) on delete cascade
);

create table if not exists public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  subject_type text not null check (subject_type in ('board_decision', 'action_item', 'intercompany_request')),
  subject_id uuid not null,
  authority_level smallint not null check (authority_level between 3 and 4),
  summary text not null check (char_length(trim(summary)) between 5 and 3000),
  requested_by_agent_id uuid,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 3000),
  created_at timestamptz not null default now(),
  constraint approvals_agent foreign key (portfolio_id, requested_by_agent_id)
    references public.executive_agents (portfolio_id, id) on delete set null (requested_by_agent_id),
  constraint approval_decision_fields check (
    (status = 'pending' and decided_by is null and decided_at is null)
    or (status = 'withdrawn')
    or (status in ('approved', 'rejected') and decided_by is not null and decided_at is not null)
  )
);

create unique index if not exists approval_requests_one_pending
  on public.approval_requests (subject_type, subject_id) where status = 'pending';

------------------------------------------------------------------------------
-- 8. Execution evidence (server-written only)
------------------------------------------------------------------------------

create table if not exists public.task_executions (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  action_item_id uuid not null,
  agent_id uuid not null,
  attempt smallint not null default 1 check (attempt between 1 and 10),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 200),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'dead_lettered')),
  stage text not null default '' check (char_length(stage) <= 200),
  attempted text not null default '' check (char_length(attempted) <= 5000),
  succeeded_parts text not null default '' check (char_length(succeeded_parts) <= 5000),
  failed_parts text not null default '' check (char_length(failed_parts) <= 5000),
  missing_access text not null default '' check (char_length(missing_access) <= 3000),
  next_step text not null default '' check (char_length(next_step) <= 3000),
  result_summary text not null default '' check (char_length(result_summary) <= 10000),
  output_reference text check (output_reference is null or char_length(output_reference) <= 2048),
  error_code text,
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'verified', 'rejected')),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  verification_note text not null default '' check (char_length(verification_note) <= 3000),
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  unique (portfolio_id, id),
  constraint executions_item foreign key (portfolio_id, action_item_id)
    references public.action_items (portfolio_id, id) on delete cascade,
  constraint executions_agent foreign key (portfolio_id, agent_id)
    references public.executive_agents (portfolio_id, id) on delete cascade,
  constraint verification_requires_finished check (
    verification_status = 'unverified' or (status = 'succeeded' and verified_by is not null and verified_at is not null)
  )
);

create table if not exists public.tool_execution_logs (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  execution_id uuid not null,
  agent_id uuid not null,
  tool_key text not null references public.tool_catalog(tool_key),
  argument_summary text not null default '' check (char_length(argument_summary) <= 2000),
  outcome text not null check (outcome in ('running', 'succeeded', 'failed', 'denied')),
  error_detail text,
  output_reference text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint tool_logs_execution foreign key (portfolio_id, execution_id)
    references public.task_executions (portfolio_id, id) on delete cascade,
  constraint tool_logs_agent foreign key (portfolio_id, agent_id)
    references public.executive_agents (portfolio_id, id) on delete cascade
);

------------------------------------------------------------------------------
-- 9. Intercompany protocol (requests + transactional outbox)
------------------------------------------------------------------------------

create table if not exists public.intercompany_requests (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null,
  from_company_id uuid not null,
  to_company_id uuid not null,
  request_type text not null check (request_type in (
    'service_request', 'project_handover', 'report_request', 'escalation', 'opportunity_share', 'collaboration')),
  summary text not null check (char_length(trim(summary)) between 5 and 3000),
  -- Only data the sending company is permitted to share. Never credentials.
  shared_payload jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in (
    'draft', 'sent', 'received', 'in_evaluation', 'responded', 'accepted', 'rejected', 'cancelled')),
  response_summary text not null default '' check (char_length(response_summary) <= 5000),
  requires_approval boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, id),
  check (from_company_id <> to_company_id),
  constraint ic_from foreign key (portfolio_id, from_company_id)
    references public.companies (portfolio_id, id) on delete cascade,
  constraint ic_to foreign key (portfolio_id, to_company_id)
    references public.companies (portfolio_id, id) on delete cascade
);

create table if not exists public.intercompany_events (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  event_type text not null check (event_type in (
    'pulse.lead.qualified', 'pulse.client.onboarded', 'pulse.service.requested', 'pulse.campaign.approved',
    'pulse.performance.report.ready',
    'noctra.project.received', 'noctra.scope.prepared', 'noctra.project.approved', 'noctra.development.started',
    'noctra.qa.completed', 'noctra.delivery.completed',
    'orion.meeting.scheduled', 'orion.decision.approved', 'orion.task.assigned', 'orion.task.completed',
    'orion.approval.required', 'orion.risk.detected')),
  source_company_id uuid,
  target_company_id uuid,
  subject_type text not null,
  subject_id uuid not null,
  idempotency_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'delivered', 'failed', 'dead_lettered', 'local_only')),
  attempts smallint not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- 10. Notifications
------------------------------------------------------------------------------

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in (
    'meeting_invitation', 'meeting_reminder', 'task_assigned', 'approval_required', 'task_failed',
    'agent_report', 'milestone', 'financial_alert', 'incident')),
  title text not null,
  body text not null default '',
  subject_type text,
  subject_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.notification_preferences (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  channel text not null check (channel in ('in_app', 'email', 'whatsapp', 'calendar')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, channel)
);

------------------------------------------------------------------------------
-- Indexes
------------------------------------------------------------------------------

create index if not exists companies_portfolio_idx on public.companies (portfolio_id);
create index if not exists agents_company_idx on public.executive_agents (company_id);
create index if not exists agents_supervisor_idx on public.executive_agents (supervisor_agent_id);
create index if not exists tool_grants_agent_idx on public.agent_tool_grants (agent_id);
create index if not exists model_runs_agent_started_idx on public.agent_model_runs (agent_id, started_at desc);
create index if not exists model_runs_context_idx on public.agent_model_runs (context_type, context_id);
create index if not exists conversations_agent_idx on public.agent_conversations (agent_id, updated_at desc);
create index if not exists conversation_messages_conv_idx on public.conversation_messages (conversation_id, created_at);
create index if not exists meetings_portfolio_start_idx on public.meetings (portfolio_id, scheduled_start);
create index if not exists meetings_status_idx on public.meetings (portfolio_id, status);
create index if not exists participants_agent_idx on public.meeting_participants (agent_id);
create index if not exists reminders_due_idx on public.meeting_reminders (remind_at) where status = 'pending';
create index if not exists meeting_messages_meeting_idx on public.meeting_messages (meeting_id, created_at);
create index if not exists turns_meeting_idx on public.meeting_turns (meeting_id, created_at);
create index if not exists decisions_portfolio_status_idx on public.board_decisions (portfolio_id, status);
create index if not exists action_items_portfolio_status_idx on public.action_items (portfolio_id, status);
create index if not exists action_items_assignee_idx on public.action_items (assigned_agent_id, status);
create index if not exists action_items_decision_idx on public.action_items (decision_id);
create index if not exists approvals_portfolio_status_idx on public.approval_requests (portfolio_id, status);
create index if not exists executions_item_idx on public.task_executions (action_item_id, created_at desc);
create index if not exists executions_agent_status_idx on public.task_executions (agent_id, status);
create index if not exists tool_logs_execution_idx on public.tool_execution_logs (execution_id);
create index if not exists ic_requests_portfolio_idx on public.intercompany_requests (portfolio_id, status);
create index if not exists ic_events_delivery_idx on public.intercompany_events (delivery_status, next_attempt_at);
create index if not exists notifications_user_idx on public.notifications (user_id, read_at, created_at desc);

------------------------------------------------------------------------------
-- Invariant triggers (apply to every role, including service_role)
------------------------------------------------------------------------------

create or replace function private.is_service_role()
returns boolean
language sql
stable
set search_path = pg_catalog
as $function$
  select current_user = 'service_role'
    or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role';
$function$;

-- Agents (server) may never author founder messages; founders may only author as themselves.
create or replace function private.guard_founder_speech()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if new.speaker_kind = 'founder' then
    if private.is_service_role() then
      raise exception 'Server-side agents cannot author founder messages' using errcode = '42501';
    end if;
    if new.author_user_id is distinct from auth.uid() then
      raise exception 'Founder messages must be authored by the signed-in user' using errcode = '42501';
    end if;
  elsif not private.is_service_role() then
    raise exception 'Only the server orchestrator may record agent, coordinator or system messages' using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- Action-item status integrity.
create or replace function private.guard_action_item_status()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  if new.status in ('accepted', 'in_progress') and new.authority_level >= 3 and not exists (
    select 1 from public.approval_requests ar
    where ar.subject_type = 'action_item' and ar.subject_id = new.id and ar.status = 'approved'
  ) then
    raise exception 'Action item % requires an approved level-% approval before execution', new.task_ref, new.authority_level
      using errcode = '42501';
  end if;

  if new.status in ('assigned', 'accepted', 'in_progress') and new.assigned_agent_id is null then
    raise exception 'Action item must have an assigned agent' using errcode = '23514';
  end if;

  if new.status = 'completed' and not exists (
    select 1 from public.task_executions te
    where te.action_item_id = new.id and te.status = 'succeeded' and te.verification_status = 'verified'
  ) then
    raise exception 'Action item % cannot complete without a verified successful execution', new.task_ref
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and old.status in ('completed', 'cancelled') and not private.is_service_role() then
    raise exception 'Closed action items cannot be reopened; create a follow-up item' using errcode = '23514';
  end if;
  return new;
end;
$function$;

-- Board decisions: approval/rejection only by an owner/admin person, never by the server.
create or replace function private.guard_board_decision_status()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  if new.status in ('approved', 'rejected', 'deferred') then
    if private.is_service_role() or auth.uid() is null then
      raise exception 'Only an authorised person can approve, reject or defer a decision' using errcode = '42501';
    end if;
    if new.authority_level = 4 and not private.has_portfolio_role(new.portfolio_id, array['owner']) then
      raise exception 'Level-4 decisions require the founder/owner' using errcode = '42501';
    end if;
    if not private.has_portfolio_role(new.portfolio_id, array['owner', 'admin']) then
      raise exception 'Decision approval requires owner or admin' using errcode = '42501';
    end if;
  end if;
  if new.status = 'completed' and not exists (
    select 1 from public.action_items ai where ai.decision_id = new.id
  ) then
    raise exception 'A decision completes only through its linked action items' using errcode = '23514';
  end if;
  if new.status = 'completed' and exists (
    select 1 from public.action_items ai where ai.decision_id = new.id and ai.status not in ('completed', 'cancelled')
  ) then
    raise exception 'All linked action items must be closed before the decision completes' using errcode = '23514';
  end if;
  return new;
end;
$function$;

-- Execution verification is a human act.
create or replace function private.guard_execution_verification()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if new.verification_status is distinct from old.verification_status then
    if private.is_service_role() then
      raise exception 'Agents cannot verify their own execution results' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function private.is_service_role() from public, anon;
grant execute on function private.is_service_role() to authenticated, service_role;
revoke all on function private.guard_founder_speech() from public, anon, authenticated;
revoke all on function private.guard_action_item_status() from public, anon, authenticated;
revoke all on function private.guard_board_decision_status() from public, anon, authenticated;
revoke all on function private.guard_execution_verification() from public, anon, authenticated;

create trigger conversation_messages_guard before insert on public.conversation_messages
  for each row execute function private.guard_founder_speech();
create trigger meeting_messages_guard before insert on public.meeting_messages
  for each row execute function private.guard_founder_speech();
create trigger action_items_status_guard before insert or update on public.action_items
  for each row execute function private.guard_action_item_status();
create trigger board_decisions_status_guard before insert or update on public.board_decisions
  for each row execute function private.guard_board_decision_status();
create trigger task_executions_verification_guard before update on public.task_executions
  for each row execute function private.guard_execution_verification();

create trigger companies_touch before update on public.companies
  for each row execute function private.touch_updated_at();
create trigger executive_agents_touch before update on public.executive_agents
  for each row execute function private.touch_updated_at();
create trigger agent_conversations_touch before update on public.agent_conversations
  for each row execute function private.touch_updated_at();
create trigger meetings_touch before update on public.meetings
  for each row execute function private.touch_updated_at();
create trigger board_decisions_touch before update on public.board_decisions
  for each row execute function private.touch_updated_at();
create trigger action_items_touch before update on public.action_items
  for each row execute function private.touch_updated_at();
create trigger intercompany_requests_touch before update on public.intercompany_requests
  for each row execute function private.touch_updated_at();

create trigger companies_audit after insert or update or delete on public.companies
  for each row execute function private.write_audit_event();
create trigger executive_agents_audit after insert or update or delete on public.executive_agents
  for each row execute function private.write_audit_event();
create trigger meetings_audit after insert or update or delete on public.meetings
  for each row execute function private.write_audit_event();
create trigger board_decisions_audit after insert or update or delete on public.board_decisions
  for each row execute function private.write_audit_event();
create trigger action_items_audit after insert or update or delete on public.action_items
  for each row execute function private.write_audit_event();
create trigger approval_requests_audit after insert or update or delete on public.approval_requests
  for each row execute function private.write_audit_event();
create trigger task_executions_audit after insert or update or delete on public.task_executions
  for each row execute function private.write_audit_event();
create trigger intercompany_requests_audit after insert or update or delete on public.intercompany_requests
  for each row execute function private.write_audit_event();
create trigger intercompany_events_audit after insert or update or delete on public.intercompany_events
  for each row execute function private.write_audit_event();

------------------------------------------------------------------------------
-- Derived operational status (never set by hand)
------------------------------------------------------------------------------

create or replace view public.agent_operational_status
with (security_invoker = true)
as
select
  a.id as agent_id,
  a.portfolio_id,
  a.company_id,
  case
    when a.configuration_status <> 'configured' or a.availability <> 'available' then 'OFFLINE'
    when exists (select 1 from public.task_executions te where te.agent_id = a.id and te.status = 'running') then 'EXECUTING'
    when exists (select 1 from public.agent_model_runs mr where mr.agent_id = a.id and mr.status = 'running'
                 and mr.started_at > now() - interval '10 minutes') then 'THINKING'
    when last_run.status in ('failed', 'timed_out') then 'ERROR'
    when exists (select 1 from public.action_items ai where ai.assigned_agent_id = a.id and ai.status = 'blocked') then 'BLOCKED'
    when exists (select 1 from public.action_items ai where ai.assigned_agent_id = a.id and ai.status = 'waiting_for_approval') then 'WAITING'
    when exists (select 1 from public.action_items ai where ai.assigned_agent_id = a.id
                 and ai.status in ('assigned', 'accepted', 'in_progress', 'under_review')) then 'ONLINE'
    else 'IDLE'
  end as operational_status,
  last_run.started_at as last_model_activity_at,
  (select max(te.ended_at) from public.task_executions te
     where te.agent_id = a.id and te.status = 'succeeded') as last_successful_execution_at,
  (select count(*) from public.task_executions te where te.agent_id = a.id and te.status = 'succeeded'
     and te.verification_status = 'verified') as verified_executions,
  (select count(*) from public.task_executions te where te.agent_id = a.id
     and te.status in ('failed', 'dead_lettered')) as failed_executions,
  (select count(*) from public.action_items ai where ai.assigned_agent_id = a.id
     and ai.status not in ('completed', 'cancelled', 'failed')) as open_action_items
from public.executive_agents a
left join lateral (
  select mr.status, mr.started_at
  from public.agent_model_runs mr
  where mr.agent_id = a.id and mr.status <> 'running'
  order by mr.started_at desc
  limit 1
) last_run on true;

------------------------------------------------------------------------------
-- Server-side context boundary
------------------------------------------------------------------------------

-- Returns only the records an agent may see. Operating-company agents see their
-- own company. Orion (holding) agents see group-reportable summaries of every
-- company (decisions, action-item status) but never private conversations.
create or replace function public.boardroom_agent_context(p_agent_id uuid, p_meeting_id uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $function$
declare
  v_agent public.executive_agents;
  v_company public.companies;
  v_visible uuid[];
  v_result jsonb;
begin
  if not private.is_service_role() then
    raise exception 'Agent context is assembled server-side only' using errcode = '42501';
  end if;

  select * into v_agent from public.executive_agents where id = p_agent_id;
  if v_agent.id is null then
    raise exception 'Agent not found' using errcode = 'P0002';
  end if;
  select * into v_company from public.companies where id = v_agent.company_id;

  if v_company.company_role = 'holding' then
    select array_agg(id) into v_visible from public.companies where portfolio_id = v_agent.portfolio_id;
  else
    v_visible := array[v_company.id];
  end if;

  if p_meeting_id is not null and not exists (
    select 1 from public.meeting_participants mp
    where mp.meeting_id = p_meeting_id and mp.agent_id = p_agent_id and mp.invite_status = 'invited'
  ) then
    raise exception 'Agent is not an invited participant of this meeting' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'agent', jsonb_build_object('id', v_agent.id, 'title', v_agent.title, 'company', v_company.name,
                                'company_code', v_company.code, 'department', v_agent.department),
    'visible_companies', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'role', c.company_role))
                                   from public.companies c where c.id = any (v_visible)), '[]'::jsonb),
    'open_action_items', coalesce((select jsonb_agg(jsonb_build_object(
         'task_ref', ai.task_ref, 'company_id', ai.company_id, 'description', ai.description,
         'status', ai.status, 'deadline', ai.deadline, 'priority', ai.priority) order by ai.created_at desc)
       from (select * from public.action_items x
             where x.company_id = any (v_visible) and x.status not in ('completed', 'cancelled')
             order by x.created_at desc limit 40) ai), '[]'::jsonb),
    'recent_decisions', coalesce((select jsonb_agg(jsonb_build_object(
         'decision_ref', d.decision_ref, 'company_id', d.company_id, 'description', d.description,
         'status', d.status) order by d.created_at desc)
       from (select * from public.board_decisions x where x.company_id = any (v_visible)
             order by x.created_at desc limit 25) d), '[]'::jsonb),
    'verified_evidence', coalesce((select jsonb_agg(jsonb_build_object(
         'title', e.title, 'type', e.evidence_type, 'source_reference', e.source_reference,
         'observed_at', e.observed_at, 'limitations', e.limitations) order by e.collected_at desc)
       from (select ev.* from public.evidence_items ev
             join public.companies c on c.venture_id = ev.venture_id
             where c.id = any (v_visible)
             order by ev.collected_at desc limit 25) e), '[]'::jsonb),
    'data_boundary', case when v_company.company_role = 'holding'
                          then 'group_reportable_summaries'
                          else 'own_company_only' end
  ) into v_result;
  return v_result;
end;
$function$;

revoke all on function public.boardroom_agent_context(uuid, uuid) from public, anon, authenticated;
grant execute on function public.boardroom_agent_context(uuid, uuid) to service_role;

------------------------------------------------------------------------------
-- AI spend control (server-side only)
------------------------------------------------------------------------------

-- Reserves an estimated amount before a model call. Returns false at the hard stop.
-- The budget row is locked, so concurrent calls cannot overspend together.
create or replace function public.boardroom_reserve_budget(p_portfolio_id uuid, p_amount_usd numeric)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $function$
declare
  v_budget public.ai_budgets;
begin
  if not private.is_service_role() then
    raise exception 'Budget reservation is server-side only' using errcode = '42501';
  end if;
  if p_amount_usd is null or p_amount_usd < 0 then
    raise exception 'Invalid reservation amount' using errcode = '22023';
  end if;
  insert into public.ai_budgets (portfolio_id) values (p_portfolio_id) on conflict do nothing;
  select * into v_budget from public.ai_budgets where portfolio_id = p_portfolio_id for update;
  if v_budget.period_start < date_trunc('month', now())::date then
    update public.ai_budgets set period_start = date_trunc('month', now())::date, spent_usd = 0, updated_at = now()
    where portfolio_id = p_portfolio_id returning * into v_budget;
  end if;
  if v_budget.hard_stop and v_budget.reserved_usd + v_budget.spent_usd + p_amount_usd > v_budget.monthly_cap_usd then
    return false;
  end if;
  update public.ai_budgets set reserved_usd = reserved_usd + p_amount_usd, updated_at = now()
  where portfolio_id = p_portfolio_id;
  return true;
end;
$function$;

-- Releases a reservation and records actual spend.
create or replace function public.boardroom_settle_budget(p_portfolio_id uuid, p_reserved_usd numeric, p_actual_usd numeric)
returns void
language plpgsql
security invoker
set search_path = pg_catalog
as $function$
begin
  if not private.is_service_role() then
    raise exception 'Budget settlement is server-side only' using errcode = '42501';
  end if;
  update public.ai_budgets
  set reserved_usd = greatest(0, reserved_usd - coalesce(p_reserved_usd, 0)),
      spent_usd = spent_usd + greatest(0, coalesce(p_actual_usd, 0)),
      updated_at = now()
  where portfolio_id = p_portfolio_id;
end;
$function$;

revoke all on function public.boardroom_reserve_budget(uuid, numeric) from public, anon, authenticated;
revoke all on function public.boardroom_settle_budget(uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function public.boardroom_reserve_budget(uuid, numeric) to service_role;
grant execute on function public.boardroom_settle_budget(uuid, numeric, numeric) to service_role;

------------------------------------------------------------------------------
-- Founder-facing RPCs (transactional; succeed fully or not at all)
------------------------------------------------------------------------------

-- Installs the three-company group and the catalogue roster as UNCONFIGURED agents.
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
                                       mandate, responsibilities, model_tier, max_authority_level, created_by)
  select p_portfolio_id, c.id, r.role_key, c.name || ' ' || r.title, r.title, r.department,
         r.mandate, r.responsibilities, r.model_tier, r.max_authority_level, auth.uid()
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

  select count(*) into v_count from public.executive_agents where portfolio_id = p_portfolio_id;
  return v_count;
end;
$function$;

-- Schedules (or immediately starts) a meeting with participants, agenda and reminders.
-- Unavailable or unconfigured agents are recorded as 'unavailable' with the real reason.
create or replace function public.boardroom_schedule_meeting(
  p_portfolio_id uuid,
  p_title text,
  p_objective text,
  p_category text,
  p_scheduled_start timestamptz,
  p_agent_ids uuid[],
  p_agenda text[] default '{}',
  p_description text default '',
  p_priority text default 'normal',
  p_desired_outcome text default '',
  p_duration_minutes integer default 60,
  p_recurrence text default 'none',
  p_is_emergency boolean default false,
  p_max_rounds smallint default 2,
  p_reminder_minutes integer[] default array[60, 10]
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_meeting_id uuid;
  v_agent public.executive_agents;
  v_alt uuid;
  v_i integer;
  v_m integer;
  v_invited integer := 0;
begin
  if not private.has_portfolio_role(p_portfolio_id, array['owner', 'admin']) then
    raise exception 'You do not have permission to schedule board meetings' using errcode = '42501';
  end if;
  if p_agent_ids is null or cardinality(p_agent_ids) = 0 then
    raise exception 'Invite at least one executive' using errcode = '22023';
  end if;
  if cardinality(p_agent_ids) > 15 then
    raise exception 'A meeting is limited to 15 agent participants' using errcode = '22023';
  end if;
  if not p_is_emergency and p_scheduled_start < now() - interval '5 minutes' then
    raise exception 'Scheduled start must not be in the past' using errcode = '22023';
  end if;

  insert into public.meetings (portfolio_id, title, objective, description, category, priority, desired_outcome,
                               scheduled_start, expected_duration_minutes, recurrence, is_emergency,
                               max_discussion_rounds, created_by)
  values (p_portfolio_id, p_title, p_objective, coalesce(p_description, ''), p_category, p_priority,
          coalesce(p_desired_outcome, ''), case when p_is_emergency then now() else p_scheduled_start end,
          p_duration_minutes, p_recurrence, p_is_emergency, p_max_rounds, auth.uid())
  returning id into v_meeting_id;

  update public.meetings set series_id = v_meeting_id where id = v_meeting_id and p_recurrence <> 'none';

  foreach v_i in array array(select generate_subscripts(p_agent_ids, 1)) loop
    select * into v_agent from public.executive_agents
    where id = p_agent_ids[v_i] and portfolio_id = p_portfolio_id;
    if v_agent.id is null then
      raise exception 'Agent % is not part of this portfolio', p_agent_ids[v_i] using errcode = '23503';
    end if;

    if v_agent.configuration_status = 'configured' and v_agent.availability = 'available' then
      insert into public.meeting_participants (portfolio_id, meeting_id, agent_id, invite_status)
      values (p_portfolio_id, v_meeting_id, v_agent.id, 'invited')
      on conflict (meeting_id, agent_id) do nothing;
      v_invited := v_invited + 1;
    else
      -- Documented alternative: the agent's supervisor, if it is available.
      select s.id into v_alt from public.executive_agents s
      where s.id = v_agent.supervisor_agent_id and s.configuration_status = 'configured' and s.availability = 'available';
      insert into public.meeting_participants (portfolio_id, meeting_id, agent_id, invite_status,
                                               unavailability_reason, suggested_alternative_agent_id)
      values (p_portfolio_id, v_meeting_id, v_agent.id, 'unavailable',
              case when v_agent.configuration_status <> 'configured'
                   then 'Agent is ' || v_agent.configuration_status || ' and cannot attend.'
                   else coalesce(nullif(v_agent.unavailability_reason, ''), 'Agent is marked unavailable.') end,
              v_alt)
      on conflict (meeting_id, agent_id) do nothing;
    end if;
  end loop;

  insert into public.meeting_companies (meeting_id, portfolio_id, company_id)
  select distinct v_meeting_id, p_portfolio_id, a.company_id
  from public.executive_agents a where a.id = any (p_agent_ids)
  on conflict do nothing;

  if p_agenda is not null then
    for v_i in 1 .. coalesce(cardinality(p_agenda), 0) loop
      if char_length(trim(p_agenda[v_i])) > 0 then
        insert into public.meeting_agenda_items (portfolio_id, meeting_id, position, title)
        values (p_portfolio_id, v_meeting_id, v_i, trim(p_agenda[v_i]));
      end if;
    end loop;
  end if;

  if not p_is_emergency then
    foreach v_m in array coalesce(p_reminder_minutes, '{}'::integer[]) loop
      if p_scheduled_start - make_interval(mins => v_m) > now() then
        insert into public.meeting_reminders (portfolio_id, meeting_id, remind_at)
        values (p_portfolio_id, v_meeting_id, p_scheduled_start - make_interval(mins => v_m));
      end if;
    end loop;
  end if;

  insert into public.intercompany_events (portfolio_id, event_type, subject_type, subject_id, idempotency_key,
                                          payload, delivery_status)
  values (p_portfolio_id, 'orion.meeting.scheduled', 'meeting', v_meeting_id, 'orion.meeting.scheduled:' || v_meeting_id,
          jsonb_build_object('title', p_title, 'scheduled_start', p_scheduled_start, 'invited_agents', v_invited),
          'local_only');

  return v_meeting_id;
end;
$function$;

create or replace function public.boardroom_reschedule_meeting(p_meeting_id uuid, p_new_start timestamptz, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_meeting public.meetings;
  v_m integer;
begin
  select * into v_meeting from public.meetings where id = p_meeting_id for update;
  if v_meeting.id is null or not private.has_portfolio_role(v_meeting.portfolio_id, array['owner', 'admin']) then
    raise exception 'Meeting not found or permission denied' using errcode = '42501';
  end if;
  if v_meeting.status <> 'scheduled' then
    raise exception 'Only scheduled meetings can be rescheduled' using errcode = '22023';
  end if;
  if p_new_start < now() then
    raise exception 'New start must be in the future' using errcode = '22023';
  end if;

  insert into public.meeting_schedule_changes (portfolio_id, meeting_id, previous_start, new_start, reason, changed_by)
  values (v_meeting.portfolio_id, p_meeting_id, v_meeting.scheduled_start, p_new_start, coalesce(p_reason, ''), auth.uid());

  update public.meeting_reminders set status = 'superseded'
  where meeting_id = p_meeting_id and status = 'pending';

  update public.meetings set scheduled_start = p_new_start where id = p_meeting_id;

  foreach v_m in array array[60, 10] loop
    if p_new_start - make_interval(mins => v_m) > now() then
      insert into public.meeting_reminders (portfolio_id, meeting_id, remind_at)
      values (v_meeting.portfolio_id, p_meeting_id, p_new_start - make_interval(mins => v_m));
    end if;
  end loop;
end;
$function$;

create or replace function public.boardroom_cancel_meeting(p_meeting_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_meeting public.meetings;
begin
  select * into v_meeting from public.meetings where id = p_meeting_id for update;
  if v_meeting.id is null or not private.has_portfolio_role(v_meeting.portfolio_id, array['owner', 'admin']) then
    raise exception 'Meeting not found or permission denied' using errcode = '42501';
  end if;
  if v_meeting.status in ('completed', 'cancelled') then
    raise exception 'Meeting is already closed' using errcode = '22023';
  end if;
  update public.meetings set status = 'cancelled', cancelled_reason = coalesce(p_reason, ''), ended_at = now()
  where id = p_meeting_id;
  update public.meeting_reminders set status = 'cancelled' where meeting_id = p_meeting_id and status = 'pending';
  update public.meeting_turns set status = 'cancelled', ended_at = now()
  where meeting_id = p_meeting_id and status in ('pending', 'running');
end;
$function$;

create or replace function public.boardroom_set_meeting_status(p_meeting_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_meeting public.meetings;
begin
  select * into v_meeting from public.meetings where id = p_meeting_id for update;
  if v_meeting.id is null or not private.has_portfolio_role(v_meeting.portfolio_id, array['owner', 'admin']) then
    raise exception 'Meeting not found or permission denied' using errcode = '42501';
  end if;
  if p_status = 'in_progress' and v_meeting.status = 'scheduled' then
    update public.meetings set status = 'in_progress', started_at = now() where id = p_meeting_id;
  elsif p_status = 'completed' and v_meeting.status = 'in_progress' then
    update public.meetings set status = 'completed', ended_at = now() where id = p_meeting_id;
    update public.meeting_reminders set status = 'cancelled' where meeting_id = p_meeting_id and status = 'pending';
  else
    raise exception 'Invalid meeting transition from % to %', v_meeting.status, p_status using errcode = '22023';
  end if;
end;
$function$;

-- Decides a board decision. Level 3+ decisions also resolve their approval request.
create or replace function public.boardroom_decide(p_decision_id uuid, p_status text, p_note text default '')
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_decision public.board_decisions;
begin
  if p_status not in ('approved', 'rejected', 'deferred', 'under_review') then
    raise exception 'Unsupported decision status %', p_status using errcode = '22023';
  end if;
  select * into v_decision from public.board_decisions where id = p_decision_id for update;
  if v_decision.id is null or not private.has_portfolio_role(v_decision.portfolio_id, array['owner', 'admin']) then
    raise exception 'Decision not found or permission denied' using errcode = '42501';
  end if;
  update public.board_decisions
  set status = p_status, decided_by = auth.uid(), decided_at = now(), decision_note = coalesce(p_note, '')
  where id = p_decision_id;

  update public.approval_requests
  set status = case when p_status = 'approved' then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), decision_note = coalesce(p_note, '')
  where subject_type = 'board_decision' and subject_id = p_decision_id and status = 'pending'
    and p_status in ('approved', 'rejected');

  if p_status = 'approved' then
    insert into public.intercompany_events (portfolio_id, event_type, source_company_id, subject_type, subject_id,
                                            idempotency_key, payload, delivery_status)
    values (v_decision.portfolio_id, 'orion.decision.approved', v_decision.company_id, 'board_decision', p_decision_id,
            'orion.decision.approved:' || p_decision_id,
            jsonb_build_object('decision_ref', v_decision.decision_ref), 'local_only')
    on conflict (idempotency_key) do nothing;
  end if;
end;
$function$;

-- Decides an approval request for an action item or intercompany request.
create or replace function public.boardroom_decide_approval(p_approval_id uuid, p_approve boolean, p_note text default '')
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_req public.approval_requests;
begin
  select * into v_req from public.approval_requests where id = p_approval_id for update;
  if v_req.id is null then
    raise exception 'Approval request not found' using errcode = 'P0002';
  end if;
  if v_req.authority_level = 4 and not private.has_portfolio_role(v_req.portfolio_id, array['owner']) then
    raise exception 'Level-4 approvals require the founder/owner' using errcode = '42501';
  end if;
  if not private.has_portfolio_role(v_req.portfolio_id, array['owner', 'admin']) then
    raise exception 'Approval requires owner or admin' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'Approval request is no longer pending' using errcode = '22023';
  end if;
  update public.approval_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), decision_note = coalesce(p_note, '')
  where id = p_approval_id;

  if v_req.subject_type = 'action_item' then
    update public.action_items
    set status = case when p_approve then 'assigned' else 'cancelled' end,
        status_reason = case when p_approve then 'Approved by ' || auth.uid()::text else 'Approval rejected: ' || coalesce(p_note, '') end
    where id = v_req.subject_id and status = 'waiting_for_approval';
  end if;
end;
$function$;

-- Creates an action item. Level 3/4 items start in waiting_for_approval with an approval request.
create or replace function public.boardroom_create_action_item(
  p_portfolio_id uuid,
  p_company_id uuid,
  p_description text,
  p_acceptance_criteria text,
  p_assigned_agent_id uuid default null,
  p_supervising_agent_id uuid default null,
  p_meeting_id uuid default null,
  p_decision_id uuid default null,
  p_conversation_id uuid default null,
  p_priority text default 'normal',
  p_deadline timestamptz default null,
  p_authority_level smallint default 1,
  p_expected_deliverable text default '',
  p_required_tools text[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_id uuid;
  v_status text;
begin
  if not private.has_portfolio_role(p_portfolio_id, array['owner', 'admin', 'editor']) then
    raise exception 'You do not have permission to create action items' using errcode = '42501';
  end if;
  if p_assigned_agent_id is not null and not exists (
    select 1 from public.executive_agents where id = p_assigned_agent_id and company_id = p_company_id
  ) and not exists (
    select 1 from public.executive_agents a join public.companies c on c.id = a.company_id
    where a.id = p_assigned_agent_id and c.company_role = 'holding'
  ) then
    raise exception 'Assigned agent must belong to the responsible company (or Orion)' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(coalesce(p_required_tools, '{}')) t(k)
             where not exists (select 1 from public.tool_catalog tc where tc.tool_key = t.k)) then
    raise exception 'Unknown tool in required_tools' using errcode = '23503';
  end if;

  v_status := case when p_authority_level >= 3 then 'waiting_for_approval'
                   when p_assigned_agent_id is not null then 'assigned'
                   else 'created' end;

  insert into public.action_items (portfolio_id, company_id, meeting_id, decision_id, conversation_id, description,
                                   assigned_agent_id, supervising_agent_id, priority, deadline, required_tools,
                                   authority_level, expected_deliverable, acceptance_criteria, status, created_by)
  values (p_portfolio_id, p_company_id, p_meeting_id, p_decision_id, p_conversation_id, p_description,
          p_assigned_agent_id, p_supervising_agent_id, p_priority, p_deadline, coalesce(p_required_tools, '{}'),
          p_authority_level, coalesce(p_expected_deliverable, ''), p_acceptance_criteria, v_status, auth.uid())
  returning id into v_id;

  if p_authority_level >= 3 then
    insert into public.approval_requests (portfolio_id, subject_type, subject_id, authority_level, summary)
    values (p_portfolio_id, 'action_item', v_id, p_authority_level, left(p_description, 3000));
    insert into public.notifications (portfolio_id, user_id, kind, title, subject_type, subject_id)
    select p_portfolio_id, pm.user_id, 'approval_required', 'Approval required for a new action item', 'action_item', v_id
    from public.portfolio_memberships pm
    where pm.portfolio_id = p_portfolio_id and pm.status = 'active' and pm.role = 'owner';
  end if;

  if p_decision_id is not null then
    update public.board_decisions set status = 'in_execution'
    where id = p_decision_id and status = 'approved';
  end if;

  insert into public.intercompany_events (portfolio_id, event_type, target_company_id, subject_type, subject_id,
                                          idempotency_key, payload, delivery_status)
  values (p_portfolio_id, 'orion.task.assigned', p_company_id, 'action_item', v_id, 'orion.task.assigned:' || v_id,
          jsonb_build_object('status', v_status), 'local_only');
  return v_id;
end;
$function$;

-- Human verification of an execution result against the task's acceptance criteria.
create or replace function public.boardroom_verify_execution(p_execution_id uuid, p_accept boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_exec public.task_executions;
begin
  select * into v_exec from public.task_executions where id = p_execution_id for update;
  if v_exec.id is null or not private.has_portfolio_role(v_exec.portfolio_id, array['owner', 'admin']) then
    raise exception 'Execution not found or permission denied' using errcode = '42501';
  end if;
  if v_exec.status <> 'succeeded' then
    raise exception 'Only a succeeded execution can be verified' using errcode = '22023';
  end if;
  update public.task_executions
  set verification_status = case when p_accept then 'verified' else 'rejected' end,
      verified_by = auth.uid(), verified_at = now(), verification_note = coalesce(p_note, '')
  where id = p_execution_id;
  if p_accept then
    update public.action_items set status = 'completed', status_reason = 'Verified: ' || coalesce(p_note, '')
    where id = v_exec.action_item_id;
  else
    update public.action_items set status = 'in_progress', status_reason = 'Result rejected: ' || coalesce(p_note, '')
    where id = v_exec.action_item_id and status = 'under_review';
  end if;
end;
$function$;

-- Delivers due in-app reminders. Intended for pg_cron (see docs/boardroom/OPERATIONS.md).
-- Only in-app delivery is implemented; other channels are marked failed with the reason.
create or replace function private.dispatch_due_meeting_reminders()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_count integer := 0;
  r record;
begin
  for r in
    select mr.*, m.title, m.scheduled_start
    from public.meeting_reminders mr
    join public.meetings m on m.id = mr.meeting_id
    where mr.status = 'pending' and mr.remind_at <= now() and m.status = 'scheduled'
    order by mr.remind_at
    for update of mr skip locked
  loop
    if r.channel = 'in_app' then
      insert into public.notifications (portfolio_id, user_id, kind, title, body, subject_type, subject_id)
      select r.portfolio_id, pm.user_id, 'meeting_reminder', 'Meeting reminder: ' || r.title,
             'Starts at ' || to_char(r.scheduled_start at time zone 'Africa/Johannesburg', 'YYYY-MM-DD HH24:MI') || ' SAST',
             'meeting', r.meeting_id
      from public.portfolio_memberships pm
      where pm.portfolio_id = r.portfolio_id and pm.status = 'active' and pm.role in ('owner', 'admin');
      update public.meeting_reminders set status = 'sent', sent_at = now() where id = r.id;
      v_count := v_count + 1;
    else
      update public.meeting_reminders set status = 'failed', failure_reason = 'Channel ' || r.channel || ' is not connected'
      where id = r.id;
    end if;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.boardroom_install_group(uuid) from public, anon;
revoke all on function public.boardroom_schedule_meeting(uuid, text, text, text, timestamptz, uuid[], text[], text, text, text, integer, text, boolean, smallint, integer[]) from public, anon;
revoke all on function public.boardroom_reschedule_meeting(uuid, timestamptz, text) from public, anon;
revoke all on function public.boardroom_cancel_meeting(uuid, text) from public, anon;
revoke all on function public.boardroom_set_meeting_status(uuid, text) from public, anon;
revoke all on function public.boardroom_decide(uuid, text, text) from public, anon;
revoke all on function public.boardroom_decide_approval(uuid, boolean, text) from public, anon;
revoke all on function public.boardroom_create_action_item(uuid, uuid, text, text, uuid, uuid, uuid, uuid, uuid, text, timestamptz, smallint, text, text[]) from public, anon;
revoke all on function public.boardroom_verify_execution(uuid, boolean, text) from public, anon;
revoke all on function private.dispatch_due_meeting_reminders() from public, anon, authenticated;

grant execute on function public.boardroom_install_group(uuid) to authenticated;
grant execute on function public.boardroom_schedule_meeting(uuid, text, text, text, timestamptz, uuid[], text[], text, text, text, integer, text, boolean, smallint, integer[]) to authenticated;
grant execute on function public.boardroom_reschedule_meeting(uuid, timestamptz, text) to authenticated;
grant execute on function public.boardroom_cancel_meeting(uuid, text) to authenticated;
grant execute on function public.boardroom_set_meeting_status(uuid, text) to authenticated;
grant execute on function public.boardroom_decide(uuid, text, text) to authenticated;
grant execute on function public.boardroom_decide_approval(uuid, boolean, text) to authenticated;
grant execute on function public.boardroom_create_action_item(uuid, uuid, text, text, uuid, uuid, uuid, uuid, uuid, text, timestamptz, smallint, text, text[]) to authenticated;
grant execute on function public.boardroom_verify_execution(uuid, boolean, text) to authenticated;
grant execute on function private.dispatch_due_meeting_reminders() to service_role;

------------------------------------------------------------------------------
-- Grants and RLS
------------------------------------------------------------------------------

revoke all on public.companies, public.agent_role_catalog, public.tool_catalog, public.meeting_templates,
  public.executive_agents, public.agent_tool_grants, public.ai_budgets, public.agent_model_runs,
  public.agent_conversations, public.conversation_messages, public.meetings, public.meeting_companies,
  public.meeting_participants, public.meeting_agenda_items, public.meeting_schedule_changes,
  public.meeting_reminders, public.meeting_turns, public.meeting_messages, public.meeting_minutes,
  public.board_decisions, public.action_items, public.task_dependencies, public.approval_requests,
  public.task_executions, public.tool_execution_logs, public.intercompany_requests,
  public.intercompany_events, public.notifications, public.notification_preferences
from anon, authenticated;
revoke all on public.agent_operational_status from anon, authenticated;
revoke all on sequence public.board_decision_ref_seq, public.action_item_ref_seq from anon, authenticated;

alter table public.companies enable row level security;
alter table public.agent_role_catalog enable row level security;
alter table public.tool_catalog enable row level security;
alter table public.meeting_templates enable row level security;
alter table public.executive_agents enable row level security;
alter table public.agent_tool_grants enable row level security;
alter table public.ai_budgets enable row level security;
alter table public.agent_model_runs enable row level security;
alter table public.agent_conversations enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_companies enable row level security;
alter table public.meeting_participants enable row level security;
alter table public.meeting_agenda_items enable row level security;
alter table public.meeting_schedule_changes enable row level security;
alter table public.meeting_reminders enable row level security;
alter table public.meeting_turns enable row level security;
alter table public.meeting_messages enable row level security;
alter table public.meeting_minutes enable row level security;
alter table public.board_decisions enable row level security;
alter table public.action_items enable row level security;
alter table public.task_dependencies enable row level security;
alter table public.approval_requests enable row level security;
alter table public.task_executions enable row level security;
alter table public.tool_execution_logs enable row level security;
alter table public.intercompany_requests enable row level security;
alter table public.intercompany_events enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;

-- The server orchestrator writes agent output and execution evidence.
grant select on all tables in schema public to service_role;
grant insert, update on public.agent_model_runs, public.conversation_messages, public.meeting_messages,
  public.meeting_turns, public.meeting_minutes, public.board_decisions, public.action_items,
  public.approval_requests, public.task_executions, public.tool_execution_logs, public.intercompany_requests,
  public.intercompany_events, public.notifications, public.ai_budgets, public.meetings
to service_role;
grant usage on sequence public.board_decision_ref_seq, public.action_item_ref_seq to service_role;
grant usage on schema private to service_role;
grant execute on function private.has_portfolio_role(uuid, text[]) to service_role;

-- Reference catalogues: readable by any signed-in user.
grant select on public.agent_role_catalog, public.tool_catalog, public.meeting_templates to authenticated;
create policy role_catalog_read on public.agent_role_catalog for select to authenticated using (true);
create policy tool_catalog_read on public.tool_catalog for select to authenticated using (true);
create policy templates_read on public.meeting_templates for select to authenticated using (true);

-- Portfolio-member read access to group/boardroom records.
grant select on public.companies, public.executive_agents, public.agent_tool_grants, public.ai_budgets,
  public.agent_model_runs, public.meetings, public.meeting_companies, public.meeting_participants,
  public.meeting_agenda_items, public.meeting_schedule_changes, public.meeting_reminders, public.meeting_turns,
  public.meeting_messages, public.meeting_minutes, public.board_decisions, public.action_items,
  public.task_dependencies, public.approval_requests, public.task_executions, public.tool_execution_logs,
  public.intercompany_requests, public.intercompany_events
to authenticated;
grant select on public.agent_operational_status to authenticated;

create policy companies_member_read on public.companies for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy agents_member_read on public.executive_agents for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy tool_grants_member_read on public.agent_tool_grants for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy budgets_admin_read on public.ai_budgets for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy model_runs_admin_read on public.agent_model_runs for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy meetings_member_read on public.meetings for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy meeting_companies_member_read on public.meeting_companies for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy participants_member_read on public.meeting_participants for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy agenda_member_read on public.meeting_agenda_items for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy schedule_changes_member_read on public.meeting_schedule_changes for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy reminders_member_read on public.meeting_reminders for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy turns_member_read on public.meeting_turns for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy meeting_messages_member_read on public.meeting_messages for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy minutes_member_read on public.meeting_minutes for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy decisions_member_read on public.board_decisions for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy action_items_member_read on public.action_items for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy deps_member_read on public.task_dependencies for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy approvals_member_read on public.approval_requests for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy executions_member_read on public.task_executions for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy tool_logs_admin_read on public.tool_execution_logs for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));
create policy ic_requests_member_read on public.intercompany_requests for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor', 'viewer']));
create policy ic_events_admin_read on public.intercompany_events for select to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

-- Agent administration (owner/admin): configuration and availability only.
grant update (display_name, mandate, model_tier, max_output_tokens, configuration_status, availability,
              unavailability_reason, supervisor_agent_id)
  on public.executive_agents to authenticated;
create policy agents_admin_update on public.executive_agents for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']))
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

grant update (monthly_cap_usd, hard_stop) on public.ai_budgets to authenticated;
create policy budgets_owner_update on public.ai_budgets for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner']))
  with check (private.has_portfolio_role(portfolio_id, array['owner']));

-- Private conversations: visible only to their creator (and never to other agents).
grant select on public.agent_conversations, public.conversation_messages to authenticated;
grant insert (portfolio_id, agent_id, title, created_by) on public.agent_conversations to authenticated;
grant update (title, archived_at) on public.agent_conversations to authenticated;
grant insert (portfolio_id, conversation_id, speaker_kind, author_user_id, content) on public.conversation_messages to authenticated;

create policy conversations_owner_read on public.agent_conversations for select to authenticated
  using (created_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy conversations_owner_insert on public.agent_conversations for insert to authenticated
  with check (created_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));
create policy conversations_owner_update on public.agent_conversations for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy conversation_messages_owner_read on public.conversation_messages for select to authenticated
  using (exists (select 1 from public.agent_conversations c where c.id = conversation_id and c.created_by = auth.uid()));
create policy conversation_messages_founder_insert on public.conversation_messages for insert to authenticated
  with check (
    speaker_kind = 'founder' and author_user_id = auth.uid()
    and exists (select 1 from public.agent_conversations c
                where c.id = conversation_id and c.created_by = auth.uid() and c.archived_at is null)
  );

-- Founder meeting messages.
grant insert (portfolio_id, meeting_id, speaker_kind, author_user_id, message_type, content) on public.meeting_messages to authenticated;
create policy meeting_messages_founder_insert on public.meeting_messages for insert to authenticated
  with check (
    speaker_kind = 'founder' and author_user_id = auth.uid()
    and private.has_portfolio_role(portfolio_id, array['owner', 'admin'])
    and exists (select 1 from public.meetings m where m.id = meeting_id and m.status = 'in_progress')
  );

-- Decisions may be proposed directly by owner/admin; status changes go through boardroom_decide.
grant insert (portfolio_id, meeting_id, company_id, description, expected_outcome, decision_owner_agent_id,
              participating_agent_ids, authority_level, created_by)
  on public.board_decisions to authenticated;
create policy decisions_admin_insert on public.board_decisions for insert to authenticated
  with check (created_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

-- Action items: founder interventions (reassign, block, cancel) through limited columns.
grant update (assigned_agent_id, supervising_agent_id, priority, deadline, status, status_reason)
  on public.action_items to authenticated;
create policy action_items_admin_update on public.action_items for update to authenticated
  using (private.has_portfolio_role(portfolio_id, array['owner', 'admin']))
  with check (
    private.has_portfolio_role(portfolio_id, array['owner', 'admin'])
    and status in ('created', 'assigned', 'blocked', 'cancelled', 'under_review', 'failed')
  );

grant insert (portfolio_id, action_item_id, depends_on_action_item_id) on public.task_dependencies to authenticated;
create policy deps_editor_insert on public.task_dependencies for insert to authenticated
  with check (private.has_portfolio_role(portfolio_id, array['owner', 'admin', 'editor']));

-- Intercompany requests: drafted by owner/admin; status advanced by the server protocol.
grant insert (portfolio_id, from_company_id, to_company_id, request_type, summary, shared_payload,
              requires_approval, created_by)
  on public.intercompany_requests to authenticated;
create policy ic_requests_admin_insert on public.intercompany_requests for insert to authenticated
  with check (created_by = auth.uid() and private.has_portfolio_role(portfolio_id, array['owner', 'admin']));

-- Notifications: each user sees and acknowledges only their own.
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_self_read on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_self_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.notification_preferences to authenticated;
create policy notification_prefs_self on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

------------------------------------------------------------------------------
-- Reference data
------------------------------------------------------------------------------

insert into public.agent_role_catalog (role_key, company_code, title, department, is_executive, mandate, responsibilities, reports_to_role_key, model_tier, max_authority_level) values
  ('orion.group_ceo', 'orion', 'Group CEO', 'Group Executive', true,
   'Set group strategy, synthesise executive perspectives across Orion, AI Pulse Grow and Noctra Hours, and propose decisions for founder approval.',
   array['Group strategy', 'Synthesis of executive input', 'Portfolio priorities', 'Founder briefings'], null, 'complex', 2),
  ('orion.group_cfo', 'orion', 'Group CFO', 'Group Finance', true,
   'Consolidate verified financial information from the companies, evaluate group financial position and resource allocation.',
   array['Group financial reporting', 'Capital allocation analysis', 'Budget oversight', 'Financial risk'], 'orion.group_ceo', 'standard', 1),
  ('orion.group_coo', 'orion', 'Group COO', 'Group Operations', true,
   'Monitor operational health and execution across companies; coordinate intercompany delivery.',
   array['Operational health', 'Intercompany coordination', 'Execution monitoring'], 'orion.group_ceo', 'standard', 2),
  ('orion.group_strategy', 'orion', 'Group Strategy Agent', 'Group Strategy', false,
   'Identify strategic options, opportunities and trade-offs for the group with stated assumptions.',
   array['Opportunity identification', 'Scenario analysis', 'Strategic planning support'], 'orion.group_ceo', 'standard', 1),
  ('orion.group_intelligence', 'orion', 'Group Intelligence Agent', 'Group Intelligence', false,
   'Consolidate verified reports from the companies into group intelligence; flag gaps and stale data.',
   array['Report consolidation', 'Data gap identification', 'Executive reporting'], 'orion.group_ceo', 'routine', 1),
  ('orion.group_risk', 'orion', 'Group Risk and Governance Agent', 'Group Governance', false,
   'Identify legal, financial, operational, privacy (POPIA) and governance risks; check approval boundaries are respected.',
   array['Risk register', 'Governance checks', 'Approval boundary review'], 'orion.group_ceo', 'standard', 1),
  ('pulse.ceo', 'pulse', 'CEO', 'Executive', true,
   'Lead AI Pulse Grow: synthesise executive input on growth, marketing delivery and commercial performance; own company recommendations.',
   array['Company strategy', 'Executive synthesis', 'Client portfolio oversight'], 'orion.group_ceo', 'complex', 2),
  ('pulse.coo', 'pulse', 'COO', 'Operations', true,
   'Evaluate delivery capacity, operating procedures and efficiency of marketing service delivery.',
   array['Delivery operations', 'Process efficiency', 'Resource planning'], 'pulse.ceo', 'standard', 2),
  ('pulse.cfo', 'pulse', 'CFO', 'Finance', true,
   'Evaluate financial implications using only authorised, supplied financial records; identify missing data instead of estimating.',
   array['Revenue and cost analysis', 'Unit economics', 'Pricing analysis', 'Budget control'], 'pulse.ceo', 'standard', 1),
  ('pulse.cmo', 'pulse', 'CMO', 'Marketing', true,
   'Assess marketing strategy, campaign delivery quality and allocation of marketing resources.',
   array['Marketing strategy', 'Campaign planning', 'Content and SEO direction'], 'pulse.ceo', 'standard', 2),
  ('pulse.cro', 'pulse', 'CRO', 'Revenue', true,
   'Evaluate sales pipeline, revenue opportunities and conversion, citing only recorded pipeline data.',
   array['Sales pipeline', 'Lead qualification', 'Proposal strategy'], 'pulse.ceo', 'standard', 1),
  ('pulse.cto', 'pulse', 'CTO', 'Technology', true,
   'Evaluate marketing technology, analytics instrumentation and platform reliability.',
   array['MarTech stack', 'Analytics instrumentation', 'Data quality'], 'pulse.ceo', 'standard', 1),
  ('pulse.cco', 'pulse', 'CCO', 'Client', true,
   'Evaluate client experience, onboarding, communication and retention risks.',
   array['Client onboarding', 'Client communication', 'Retention'], 'pulse.ceo', 'standard', 1),
  ('pulse.market_intelligence', 'pulse', 'Marketing Intelligence Agent', 'Marketing', false,
   'Structure market research questions and analyse supplied research with cited sources and limitations.',
   array['Market research', 'Competitor analysis'], 'pulse.cmo', 'standard', 1),
  ('pulse.seo', 'pulse', 'SEO Specialist', 'Marketing', false,
   'Prepare search-intent and on-page recommendations without fabricated rankings or volumes.',
   array['SEO audits', 'Content structure'], 'pulse.cmo', 'routine', 1),
  ('pulse.sales', 'pulse', 'Sales Agent', 'Revenue', false,
   'Prepare qualified prospect reports from verified research; never invent prospects.',
   array['Prospect reports', 'Proposal drafts'], 'pulse.cro', 'routine', 1),
  ('noctra.ceo', 'noctra', 'CEO', 'Executive', true,
   'Lead Noctra Hours: synthesise feasibility, delivery and commercial input; present recommendations to the founder.',
   array['Studio strategy', 'Executive synthesis', 'Client commitments review'], 'orion.group_ceo', 'complex', 2),
  ('noctra.coo', 'noctra', 'COO', 'Operations', true,
   'Create project assessments, delivery plans and capacity checks.',
   array['Project assessment', 'Delivery planning', 'Capacity'], 'noctra.ceo', 'standard', 2),
  ('noctra.cfo', 'noctra', 'CFO', 'Finance', true,
   'Estimate costs, resource requirements and project profitability from supplied inputs with explicit assumptions.',
   array['Project estimation', 'Profitability analysis'], 'noctra.ceo', 'standard', 1),
  ('noctra.cto', 'noctra', 'CTO', 'Technology', true,
   'Review technical feasibility, architecture, security and deployment risk.',
   array['Technical feasibility', 'Architecture review', 'Security review'], 'noctra.ceo', 'complex', 2),
  ('noctra.cco', 'noctra', 'CCO', 'Client', true,
   'Own client discovery, requirements clarity and client communication quality.',
   array['Client discovery', 'Requirements analysis'], 'noctra.ceo', 'standard', 1),
  ('noctra.head_of_delivery', 'noctra', 'Head of Delivery', 'Delivery', true,
   'Prepare execution plans, milestones and dependency management for approved projects.',
   array['Execution plans', 'Milestones', 'Dependencies'], 'noctra.coo', 'standard', 2),
  ('noctra.head_of_qa', 'noctra', 'Head of Quality Assurance', 'Quality', true,
   'Define quality requirements, acceptance criteria and test strategy.',
   array['Quality requirements', 'Test strategy', 'Release readiness'], 'noctra.cto', 'standard', 1),
  ('noctra.software_architect', 'noctra', 'Software Architect', 'Engineering', false,
   'Propose technical architectures with trade-offs, risks and cost drivers.',
   array['Architecture proposals'], 'noctra.cto', 'complex', 1),
  ('noctra.cybersecurity', 'noctra', 'Cybersecurity Agent', 'Engineering', false,
   'Review threat models, data protection and security controls.',
   array['Threat modelling', 'Security review'], 'noctra.cto', 'standard', 1)
on conflict (role_key) do nothing;

insert into public.tool_catalog (tool_key, description, authority_level, implemented, dependency_note) values
  ('boardroom.read_scoped_context', 'Read records permitted by the agent''s company data boundary.', 1, true, ''),
  ('boardroom.propose_decision', 'Propose a decision for human review (never approves).', 1, true, ''),
  ('boardroom.propose_action_item', 'Propose an internal action item for founder confirmation.', 1, true, ''),
  ('research.web_search', 'Search the public web and return sources.', 1, false, 'Requires a configured search provider (e.g. model web-search tool) and budget.'),
  ('pulse.crm.read', 'Read AI Pulse Grow prospects and pipeline records.', 1, false, 'Requires authenticated access to the AI Pulse Grow Supabase project.'),
  ('pulse.intelligence.run', 'Run an AI Pulse Grow specialist task via its pulse-intelligence function.', 2, false, 'Requires a signed service channel to AI Pulse Grow.'),
  ('noctra.enquiries.read', 'Read Noctra Hours project enquiries.', 1, false, 'Requires authenticated access to the Noctra Hours Supabase project.'),
  ('noctra.repo.read', 'Read a Noctra Hours code repository.', 1, false, 'Requires a scoped GitHub App installation token.'),
  ('notify.email', 'Send an email notification.', 2, false, 'Requires a verified sender (e.g. Resend) and API key.'),
  ('notify.whatsapp', 'Send a WhatsApp notification.', 3, false, 'Requires WhatsApp Business API credentials and approved templates.'),
  ('calendar.create_event', 'Create a calendar event for a meeting.', 2, false, 'Requires a Google Calendar OAuth connection.')
on conflict (tool_key) do nothing;

insert into public.meeting_templates (template_key, title, category, recurrence, default_duration_minutes, participant_role_keys, objective) values
  ('daily_executive_briefing', 'Daily Executive Briefing', 'operational_review', 'weekdays', 20,
   array['orion.group_ceo', 'pulse.ceo', 'noctra.ceo'], 'Brief the founder on yesterday''s execution, today''s priorities and blockers.'),
  ('weekly_management_review', 'Weekly Management Review', 'operational_review', 'weekly', 60,
   array['orion.group_ceo', 'orion.group_coo', 'pulse.ceo', 'pulse.coo', 'noctra.ceo', 'noctra.coo'], 'Review weekly performance, action items and cross-company dependencies.'),
  ('monthly_financial_review', 'Monthly Financial Review', 'financial_review', 'monthly', 60,
   array['orion.group_cfo', 'pulse.cfo', 'noctra.cfo'], 'Review verified financial records, variances and budget.'),
  ('monthly_strategy_review', 'Monthly Strategy Review', 'group_strategic_planning', 'monthly', 90,
   array['orion.group_ceo', 'orion.group_strategy', 'pulse.ceo', 'noctra.ceo'], 'Review strategic direction and opportunities.'),
  ('project_delivery_review', 'Project Delivery Review', 'project_review', 'weekly', 45,
   array['noctra.cto', 'noctra.head_of_delivery', 'noctra.head_of_qa'], 'Review project milestones, quality and delivery risks.'),
  ('growth_performance_review', 'Growth Performance Review', 'marketing_strategy', 'weekly', 45,
   array['pulse.ceo', 'pulse.cmo', 'pulse.cro', 'pulse.market_intelligence'], 'Review growth performance, campaigns and pipeline.')
on conflict (template_key) do nothing;

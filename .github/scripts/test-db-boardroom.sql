\set ON_ERROR_STOP on
-- Executive Boardroom authorization and integrity tests (disposable PostgreSQL fixture only).
begin;

\set founder '61000000-0000-4000-8000-000000000001'
\set admin   '62000000-0000-4000-8000-000000000002'
\set outsider '63000000-0000-4000-8000-000000000003'
\set bp1 '71000000-0000-4000-8000-000000000001'
\set bp2 '72000000-0000-4000-8000-000000000002'

insert into auth.users (id) values (:'founder'), (:'admin'), (:'outsider') on conflict do nothing;

create or replace function pg_temp.expect_fail(p_sql text, p_label text) returns void language plpgsql as $f$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'PASS: % (%)', p_label, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % was allowed', p_label;
end;
$f$;
grant execute on function pg_temp.expect_fail(text, text) to authenticated, service_role;

create or replace function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $f$
begin
  if p_ok then raise notice 'PASS: %', p_label; else raise exception 'FAIL: %', p_label; end if;
end;
$f$;
grant execute on function pg_temp.check(boolean, text) to authenticated, service_role;

-- Founder creates the group portfolio; outsider has a separate portfolio.
set role authenticated;
select set_config('request.jwt.claim.sub', :'outsider', false);
insert into public.portfolios (id, name, created_by) values (:'bp2', 'Outsider Portfolio', :'outsider');
select set_config('request.jwt.claim.sub', :'founder', false);
insert into public.portfolios (id, name, created_by) values (:'bp1', 'Orion Group', :'founder');
reset role;
insert into public.portfolio_memberships (portfolio_id, user_id, role) values (:'bp1', :'admin', 'admin');

-- 1. Install group structure as UNCONFIGURED agents.
set role authenticated;
select set_config('request.jwt.claim.sub', :'admin', false);
select pg_temp.expect_fail(format('select public.boardroom_install_group(%L)', :'bp1'), 'admin cannot install group structure');
select set_config('request.jwt.claim.sub', :'founder', false);
select public.boardroom_install_group(:'bp1') as agent_count \gset
select pg_temp.check(:agent_count = (select count(*) from public.agent_role_catalog), 'full catalogue roster installed');
select pg_temp.check((select count(*) from public.companies where portfolio_id = :'bp1') = 3, 'three companies installed');
select pg_temp.check(not exists (select 1 from public.executive_agents where portfolio_id = :'bp1' and configuration_status <> 'unconfigured'),
  'installed agents start unconfigured (no simulated availability)');
select pg_temp.check((select supervisor_agent_id from public.executive_agents where role_key = 'pulse.cfo')
  = (select id from public.executive_agents where role_key = 'pulse.ceo'), 'reporting lines installed');

select id as orion_ceo from public.executive_agents where role_key = 'orion.group_ceo' \gset
select id as pulse_ceo from public.executive_agents where role_key = 'pulse.ceo' \gset
select id as pulse_cfo from public.executive_agents where role_key = 'pulse.cfo' \gset
select id as noctra_ceo from public.executive_agents where role_key = 'noctra.ceo' \gset
select id as noctra_cto from public.executive_agents where role_key = 'noctra.cto' \gset
select id as pulse_co from public.companies where portfolio_id = :'bp1' and code = 'pulse' \gset
select id as noctra_co from public.companies where portfolio_id = :'bp1' and code = 'noctra' \gset
select id as orion_co from public.companies where portfolio_id = :'bp1' and code = 'orion' \gset

-- Outsider cannot see the group.
select set_config('request.jwt.claim.sub', :'outsider', false);
select pg_temp.check((select count(*) from public.executive_agents where portfolio_id = :'bp1') = 0, 'outsider cannot read another portfolio''s agents');
update public.executive_agents set configuration_status = 'configured' where id = :'pulse_ceo';
reset role;
select pg_temp.check((select configuration_status from public.executive_agents where id = :'pulse_ceo') = 'unconfigured',
  'outsider cannot configure another portfolio''s agent');
set role authenticated;

-- Founder configures four agents; Noctra CTO stays unconfigured.
select set_config('request.jwt.claim.sub', :'founder', false);
update public.executive_agents set configuration_status = 'configured'
where id in (:'orion_ceo', :'pulse_ceo', :'pulse_cfo', :'noctra_ceo');

-- 2. Schedule a meeting: unconfigured agent recorded as unavailable with reason and alternative.
select public.boardroom_schedule_meeting(
  :'bp1', 'Group profitability review', 'Increase Pulse profitability while reducing cost', 'financial_review',
  now() + interval '3 days', array[:'orion_ceo', :'pulse_ceo', :'pulse_cfo', :'noctra_ceo', :'noctra_cto']::uuid[],
  array['Current financial position', 'Cost reduction options']) as meeting_id \gset

select pg_temp.check((select count(*) from public.meeting_participants where meeting_id = :'meeting_id' and invite_status = 'invited') = 4,
  'configured agents invited');
select pg_temp.check(exists (select 1 from public.meeting_participants where meeting_id = :'meeting_id' and agent_id = :'noctra_cto'
  and invite_status = 'unavailable' and unavailability_reason like '%unconfigured%' and suggested_alternative_agent_id = :'noctra_ceo'),
  'unconfigured agent shown as unavailable with documented alternative');
select pg_temp.check((select count(*) from public.meeting_reminders where meeting_id = :'meeting_id' and status = 'pending') = 2, 'reminders created');
select pg_temp.check((select count(*) from public.meeting_agenda_items where meeting_id = :'meeting_id') = 2, 'agenda recorded');
select pg_temp.expect_fail(format($q$select public.boardroom_schedule_meeting(%L, 'x', 'y', 'financial_review', now() - interval '1 day', array[%L]::uuid[])$q$, :'bp1', :'pulse_ceo'),
  'cannot schedule a non-emergency meeting in the past');

-- 3. Reschedule supersedes original reminders.
select public.boardroom_reschedule_meeting(:'meeting_id', now() + interval '4 days', 'Founder travel');
select pg_temp.check((select count(*) from public.meeting_reminders where meeting_id = :'meeting_id' and status = 'superseded') = 2
  and (select count(*) from public.meeting_reminders where meeting_id = :'meeting_id' and status = 'pending') = 2
  and (select count(*) from public.meeting_schedule_changes where meeting_id = :'meeting_id') = 1,
  'reschedule supersedes original schedule and creates new reminders');

-- 4. Founder messages only during an active meeting, and only as themselves.
select pg_temp.expect_fail(format($q$insert into public.meeting_messages (portfolio_id, meeting_id, speaker_kind, author_user_id, message_type, content)
  values (%L, %L, 'founder', %L, 'founder_prompt', 'Before start')$q$, :'bp1', :'meeting_id', :'founder'), 'founder cannot post before meeting starts');
select public.boardroom_set_meeting_status(:'meeting_id', 'in_progress');
insert into public.meeting_messages (portfolio_id, meeting_id, speaker_kind, author_user_id, message_type, content)
values (:'bp1', :'meeting_id', 'founder', :'founder', 'founder_prompt', 'How can we increase profitability?') returning id as founder_msg \gset
select pg_temp.expect_fail(format($q$insert into public.meeting_messages (portfolio_id, meeting_id, speaker_kind, author_user_id, message_type, content)
  values (%L, %L, 'founder', %L, 'founder_prompt', 'Impersonation')$q$, :'bp1', :'meeting_id', :'admin'), 'user cannot post as another founder');
select pg_temp.expect_fail(format($q$insert into public.meeting_messages (portfolio_id, meeting_id, speaker_kind, agent_id, message_type, content)
  values (%L, %L, 'agent', %L, 'assessment', 'Fake agent output')$q$, :'bp1', :'meeting_id', :'pulse_cfo'), 'browser cannot forge agent contributions');

-- 5. Server orchestrator: agent messages yes, founder impersonation no, duplicates no.
reset role;
set role service_role;
select set_config('request.jwt.claim.sub', '', false);
insert into public.meeting_turns (portfolio_id, meeting_id, founder_message_id, status) values (:'bp1', :'meeting_id', :'founder_msg', 'running')
returning id as turn_id \gset
insert into public.agent_model_runs (portfolio_id, agent_id, context_type, context_id, provider, model, status)
values (:'bp1', :'pulse_cfo', 'meeting', :'meeting_id', 'test', 'test-model', 'succeeded') returning id as run_id \gset
insert into public.meeting_messages (portfolio_id, meeting_id, turn_id, round, speaker_kind, agent_id, message_type, content, model_run_id)
values (:'bp1', :'meeting_id', :'turn_id', 1, 'agent', :'pulse_cfo', 'assessment', 'Financial assessment requires ledger access.', :'run_id');
select pg_temp.expect_fail(format($q$insert into public.meeting_messages (portfolio_id, meeting_id, turn_id, round, speaker_kind, agent_id, message_type, content)
  values (%L, %L, %L, 1, 'agent', %L, 'assessment', 'Duplicate')$q$, :'bp1', :'meeting_id', :'turn_id', :'pulse_cfo'), 'duplicate agent response in same round rejected');
select pg_temp.expect_fail(format($q$insert into public.meeting_messages (portfolio_id, meeting_id, speaker_kind, author_user_id, message_type, content)
  values (%L, %L, 'founder', %L, 'founder_prompt', 'Agent pretending to be founder')$q$, :'bp1', :'meeting_id', :'founder'), 'server agents cannot impersonate the founder');

-- 6. Company data boundaries in agent context.
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'founder', false);
select public.boardroom_create_action_item(:'bp1', :'noctra_co', 'Noctra private delivery plan for client X', 'Plan reviewed by Noctra CEO',
  :'noctra_ceo') as noctra_item \gset
select public.boardroom_create_action_item(:'bp1', :'pulse_co', 'Pulse cost review of campaign tooling', 'Cost table with sources',
  :'pulse_cfo') as pulse_item \gset
select pg_temp.expect_fail(format($q$select public.boardroom_create_action_item(%L, %L, 'Cross-boundary assignment', 'n/a', %L)$q$, :'bp1', :'noctra_co', :'pulse_cfo'),
  'cannot assign Noctra work to a Pulse agent');
select pg_temp.expect_fail(format('select public.boardroom_agent_context(%L)', :'pulse_cfo'), 'browser cannot assemble agent context');
reset role;
set role service_role;
select pg_temp.check(public.boardroom_agent_context(:'pulse_cfo', :'meeting_id')::text not like '%Noctra private delivery plan%'
  and public.boardroom_agent_context(:'pulse_cfo', :'meeting_id')::text like '%Pulse cost review%', 'Pulse agent context excludes Noctra records');
select pg_temp.check(public.boardroom_agent_context(:'orion_ceo', :'meeting_id')::text like '%Noctra private delivery plan%'
  and public.boardroom_agent_context(:'orion_ceo', :'meeting_id')::text like '%Pulse cost review%', 'Orion holding agent receives group-reportable summaries');
select pg_temp.expect_fail(format('select public.boardroom_agent_context(%L, %L)', :'noctra_cto', :'meeting_id'),
  'uninvited agent cannot receive meeting context');

-- 7. Approval boundary: level-3 task cannot execute until a person approves.
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'founder', false);
select public.boardroom_create_action_item(:'bp1', :'pulse_co', 'Commit external advertising spend for Q1 campaign', 'Signed-off media plan',
  :'pulse_ceo', null, :'meeting_id', null, null, 'high', null, 3::smallint) as l3_item \gset
select pg_temp.check((select status from public.action_items where id = :'l3_item') = 'waiting_for_approval', 'level-3 task waits for approval');
reset role;
set role service_role;
select pg_temp.expect_fail(format($q$update public.action_items set status = 'in_progress' where id = %L$q$, :'l3_item'), 'agent cannot bypass approval');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'founder', false);
select id as l3_approval from public.approval_requests where subject_id = :'l3_item' \gset
select public.boardroom_decide_approval(:'l3_approval', true, 'Approved with cap');
reset role;
set role service_role;
update public.action_items set status = 'in_progress' where id = :'l3_item';
select pg_temp.check(true, 'approved task can move to in_progress');

-- 8. Completion requires verified evidence; agents cannot self-verify.
reset role;
set role service_role;
update public.action_items set status = 'in_progress' where id = :'pulse_item';
select pg_temp.expect_fail(format($q$update public.action_items set status = 'completed' where id = %L$q$, :'pulse_item'), 'task cannot complete without verified execution');
insert into public.task_executions (portfolio_id, action_item_id, agent_id, idempotency_key, status, started_at, ended_at, result_summary)
values (:'bp1', :'pulse_item', :'pulse_cfo', 'exec:pulse_item:1', 'running', now(), null, '') returning id as exec_id \gset
select pg_temp.check((select operational_status from public.agent_operational_status where agent_id = :'pulse_cfo') = 'EXECUTING',
  'agent shows EXECUTING only while an execution runs');
select pg_temp.expect_fail(format($q$insert into public.task_executions (portfolio_id, action_item_id, agent_id, idempotency_key)
  values (%L, %L, %L, 'exec:pulse_item:1')$q$, :'bp1', :'pulse_item', :'pulse_cfo'), 'duplicate execution idempotency key rejected');
update public.task_executions set status = 'succeeded', ended_at = now(), result_summary = 'Cost table prepared' where id = :'exec_id';
update public.action_items set status = 'under_review' where id = :'pulse_item';
select pg_temp.expect_fail(format($q$update public.task_executions set verification_status = 'verified', verified_by = %L, verified_at = now() where id = %L$q$, :'founder', :'exec_id'),
  'agent cannot verify its own execution');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'founder', false);
select public.boardroom_verify_execution(:'exec_id', true, 'Matches acceptance criteria');
select pg_temp.check((select status from public.action_items where id = :'pulse_item') = 'completed', 'verified execution completes the task');

-- 9. Decisions: server cannot approve; level-4 requires founder.
reset role;
set role service_role;
insert into public.board_decisions (portfolio_id, meeting_id, company_id, description, authority_level)
values (:'bp1', :'meeting_id', :'orion_co', 'Approve borrowing facility for group expansion', 4) returning id as l4_decision \gset
select pg_temp.expect_fail(format($q$update public.board_decisions set status = 'approved' where id = %L$q$, :'l4_decision'), 'server agent cannot approve decisions');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'admin', false);
select pg_temp.expect_fail(format($q$select public.boardroom_decide(%L, 'approved')$q$, :'l4_decision'), 'admin cannot approve level-4 decision');
select pg_temp.expect_fail(format($q$update public.board_decisions set status = 'approved' where id = %L$q$, :'l4_decision'), 'direct decision status update not granted');
select set_config('request.jwt.claim.sub', :'founder', false);
select public.boardroom_decide(:'l4_decision', 'rejected', 'Not now');
select pg_temp.check((select status from public.board_decisions where id = :'l4_decision') = 'rejected', 'founder decides level-4 decision');

-- 10. Private conversations are restricted to their creator.
insert into public.agent_conversations (portfolio_id, agent_id, title, created_by)
values (:'bp1', :'pulse_cfo', 'Where are we losing money?', :'founder') returning id as conv_id \gset
insert into public.conversation_messages (portfolio_id, conversation_id, speaker_kind, author_user_id, content)
values (:'bp1', :'conv_id', 'founder', :'founder', 'Evaluate our current financial position.');
select set_config('request.jwt.claim.sub', :'admin', false);
select pg_temp.check((select count(*) from public.agent_conversations where id = :'conv_id') = 0
  and (select count(*) from public.conversation_messages where conversation_id = :'conv_id') = 0, 'admin cannot read founder''s private conversation');
select set_config('request.jwt.claim.sub', :'outsider', false);
select pg_temp.check((select count(*) from public.meetings where portfolio_id = :'bp1') = 0, 'outsider cannot read meetings');

-- 11. Reminder dispatch creates real in-app notifications.
reset role;
update public.meeting_reminders set remind_at = now() - interval '1 minute' where meeting_id = :'meeting_id' and status = 'pending';
update public.meetings set status = 'scheduled' where id = :'meeting_id';
set role service_role;
select private.dispatch_due_meeting_reminders() as dispatched \gset
reset role;
select pg_temp.check(:dispatched = 2 and (select count(*) from public.notifications where subject_id = :'meeting_id' and kind = 'meeting_reminder') = 4,
  'due reminders delivered in-app to owner and admin');

-- 12. Grants: browser has no write access to model runs or executions.
set role authenticated;
select set_config('request.jwt.claim.sub', :'founder', false);
select pg_temp.expect_fail(format($q$insert into public.agent_model_runs (portfolio_id, context_type, context_id, provider, model) values (%L, 'task', %L, 'x', 'y')$q$, :'bp1', :'bp1'),
  'browser cannot write model execution records');
select pg_temp.expect_fail(format($q$insert into public.task_executions (portfolio_id, action_item_id, agent_id, idempotency_key) values (%L, %L, %L, 'forged-exec')$q$, :'bp1', :'noctra_item', :'noctra_ceo'),
  'browser cannot forge execution evidence');
reset role;

-- 13. Budget hard stop is enforced in the database.
set role service_role;
select pg_temp.check(public.boardroom_reserve_budget(:'bp1', 0.01) = false, 'zero budget blocks model calls (hard stop)');
reset role;
update public.ai_budgets set monthly_cap_usd = 1.00 where portfolio_id = :'bp1';
set role service_role;
select pg_temp.check(public.boardroom_reserve_budget(:'bp1', 0.60) and not public.boardroom_reserve_budget(:'bp1', 0.60),
  'concurrent reservations cannot exceed the monthly cap');
select public.boardroom_settle_budget(:'bp1', 0.60, 0.25);
select pg_temp.check((select reserved_usd = 0 and spent_usd = 0.25 from public.ai_budgets where portfolio_id = :'bp1'), 'settlement records actual spend');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'founder', false);
select pg_temp.expect_fail(format('select public.boardroom_reserve_budget(%L, 0)', :'bp1'), 'browser cannot reserve budget');
reset role;

select pg_temp.check(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
), 'RLS enabled on every public table');

rollback;
\echo 'Boardroom suite complete.'

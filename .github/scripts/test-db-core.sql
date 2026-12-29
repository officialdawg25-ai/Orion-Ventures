\set ON_ERROR_STOP on
-- Orion intelligence core: authorization and integrity tests. Disposable fixture only.
begin;

\set founder '71000000-0000-4000-8000-000000000001'
\set admin   '72000000-0000-4000-8000-000000000002'
\set editor  '73000000-0000-4000-8000-000000000003'
\set viewer  '74000000-0000-4000-8000-000000000004'
\set outsider '75000000-0000-4000-8000-000000000005'
\set p1 'a1000000-0000-4000-8000-000000000001'
\set p2 'a2000000-0000-4000-8000-000000000002'

insert into auth.users (id) values (:'founder'), (:'admin'), (:'editor'), (:'viewer'), (:'outsider') on conflict do nothing;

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

create or replace function pg_temp.as_user(p_user uuid) returns void language sql as $f$
  select set_config('request.jwt.claim.sub', p_user::text, false), set_config('request.jwt.claim.role', 'authenticated', false);
$f$;
create or replace function pg_temp.as_server() returns void language sql as $f$
  select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', 'service_role', false);
$f$;
grant execute on function pg_temp.as_user(uuid) to authenticated, service_role;
grant execute on function pg_temp.as_server() to authenticated, service_role;

set role authenticated;
select pg_temp.as_user(:'outsider');
insert into public.portfolios (id, name, created_by) values (:'p2', 'Outsider Portfolio', :'outsider');
select pg_temp.as_user(:'founder');
insert into public.portfolios (id, name, created_by) values (:'p1', 'Orion Group', :'founder');
reset role;
insert into public.portfolio_memberships (portfolio_id, user_id, role) values
  (:'p1', :'admin', 'admin'), (:'p1', :'editor', 'editor'), (:'p1', :'viewer', 'viewer');

-- 1. Installation -------------------------------------------------------------
set role authenticated;
select pg_temp.as_user(:'admin');
select pg_temp.expect_fail($$select public.core_install('a1000000-0000-4000-8000-000000000001')$$, 'an admin cannot install the core');
select pg_temp.as_user(:'founder');
select public.boardroom_install_group(:'p1');
-- Simulate a boardroom installed before the CTO and Communications roles existed.
reset role;
delete from public.executive_agents where portfolio_id = :'p1' and role_key in ('orion.group_cto', 'orion.group_comms');
set role authenticated;
select pg_temp.as_user(:'founder');
select pg_temp.check(public.core_install(:'p1') = 8, 'eight subsidiaries are registered');
select pg_temp.check((select count(*) from public.executive_agents where portfolio_id = :'p1'
                      and role_key in ('orion.group_cto', 'orion.group_comms') and configuration_status = 'unconfigured') = 2,
  'installing adds the Group CTO and Communications executives, unconfigured');
select pg_temp.check(public.core_install(:'p1') = 0, 'installing again changes nothing');
select pg_temp.check(not exists (select 1 from public.group_subsidiaries where portfolio_id = :'p1'
                                 and (health_status <> 'unknown' or monitoring_enabled or integration_level <> 'none')),
  'every subsidiary starts unmonitored with health unknown');
select pg_temp.check(not exists (select 1 from public.group_subsidiaries where portfolio_id = :'p1' and infrastructure_verification = 'verified'),
  'no subsidiary infrastructure is presented as verified on install');
select pg_temp.check((select count(*) from public.group_subsidiaries where portfolio_id = :'p1' and company_id is not null) = 3,
  'Orion, AI Pulse Grow and Noctra Hours link to their boardroom companies');
select pg_temp.check((select autonomy_level from public.core_settings where portfolio_id = :'p1') = 1, 'autonomy starts at level 1 (advisory)');
select pg_temp.check((select count(*) from public.executive_agents e join public.companies c on c.id = e.company_id
                      where e.portfolio_id = :'p1' and e.role_key in ('orion.group_cto', 'orion.group_comms')) = 2,
  'the Group CTO and Group Communications executives are installed');
select pg_temp.check(not exists (select 1 from public.executive_agents where portfolio_id = :'p1'
                                 and role_key in ('orion.group_cto', 'orion.group_comms') and configuration_status <> 'unconfigured'),
  'the new executives start unconfigured');

-- 2. Autonomy -----------------------------------------------------------------
select pg_temp.as_user(:'admin');
select pg_temp.expect_fail($$update public.core_settings set autonomy_level = 3 where portfolio_id = 'a1000000-0000-4000-8000-000000000001'$$,
  'an admin cannot enable bounded autonomy');
update public.core_settings set autonomy_level = 2 where portfolio_id = :'p1';
select pg_temp.check((select autonomy_level from public.core_settings where portfolio_id = :'p1') = 2, 'an admin can set supervised execution');
select pg_temp.as_user(:'editor');
update public.core_settings set voice_rate = 1.5 where portfolio_id = :'p1';
select pg_temp.check((select voice_rate from public.core_settings where portfolio_id = :'p1') = 1.00, 'an editor cannot change core settings');
select pg_temp.as_user(:'founder');
update public.core_settings set autonomy_level = 3 where portfolio_id = :'p1';
select pg_temp.check((select autonomy_level from public.core_settings where portfolio_id = :'p1') = 3, 'the owner can enable bounded autonomy');
update public.core_settings set autonomy_level = 1 where portfolio_id = :'p1';

-- 3. Registry edits -----------------------------------------------------------
select pg_temp.expect_fail($$update public.group_subsidiaries set health_status = 'up' where code = 'vybe'$$, 'a person cannot set health');
select pg_temp.expect_fail($$update public.group_subsidiaries set infrastructure_verification = 'verified' where code = 'vybe'$$,
  'a person cannot mark infrastructure verified');
select pg_temp.expect_fail($$update public.group_subsidiaries set monitoring_enabled = true where code = 'pulse'$$,
  'monitoring needs a public URL');
update public.group_subsidiaries set monitoring_enabled = true where portfolio_id = :'p1' and code in ('vybe', 'noctra');
select pg_temp.check((select bool_and(integration_level = 'health_probe' and health_status = 'unknown') from public.group_subsidiaries
                      where portfolio_id = :'p1' and code in ('vybe', 'noctra')), 'enabling monitoring sets a health-probe integration, health still unknown');
select pg_temp.as_user(:'editor');
update public.group_subsidiaries set description = 'changed' where code = 'vybe';
select pg_temp.check((select description from public.group_subsidiaries where portfolio_id = :'p1' and code = 'vybe') <> 'changed',
  'an editor cannot change the registry');

-- 4. Health checks and alerts ----------------------------------------------------
select pg_temp.as_user(:'founder');
select pg_temp.expect_fail($$select public.core_record_health_check((select id from public.group_subsidiaries where code = 'vybe' limit 1), 'up', 200, 10, '', 'https://x.example')$$,
  'a person cannot record a health check');
reset role;
set role service_role;
select pg_temp.as_server();
select public.core_record_health_check((select id from public.group_subsidiaries where portfolio_id = 'a1000000-0000-4000-8000-000000000001' and code = 'vybe'),
  'down', 503, 120, '', 'https://vybe.officialdawg25.workers.dev');
select pg_temp.check(not exists (select 1 from public.core_alerts where portfolio_id = :'p1'), 'one failed check raises no alert');
select pg_temp.check((select health_status from public.group_subsidiaries where portfolio_id = :'p1' and code = 'vybe') = 'degraded',
  'one failed check marks the subsidiary as degraded, not down');
select public.core_record_health_check((select id from public.group_subsidiaries where portfolio_id = 'a1000000-0000-4000-8000-000000000001' and code = 'vybe'),
  'down', 503, 130, '', 'https://vybe.officialdawg25.workers.dev');
select pg_temp.check((select count(*) from public.core_alerts where portfolio_id = :'p1' and status = 'open' and severity = 'critical'
                      and dedup_key = 'health_down:vybe' and requires_human) = 1, 'two failures in a row raise one critical alert');
select pg_temp.check((select count(*) from public.notifications where portfolio_id = :'p1' and kind = 'core_alert') = 2,
  'the owner and the admin are notified, nobody else');
select public.core_record_health_check((select id from public.group_subsidiaries where portfolio_id = 'a1000000-0000-4000-8000-000000000001' and code = 'vybe'),
  'down', null, null, 'connection refused', 'https://vybe.officialdawg25.workers.dev');
select pg_temp.check((select occurrences from public.core_alerts where portfolio_id = :'p1' and dedup_key = 'health_down:vybe') = 2
                     and (select count(*) from public.core_alerts where portfolio_id = :'p1') = 1,
  'a repeat failure updates the same alert instead of creating another');
select pg_temp.check((select count(*) from public.notifications where portfolio_id = :'p1' and kind = 'core_alert') = 2,
  'a repeat at the same severity notifies nobody again');
select pg_temp.check((select jsonb_array_length(evidence) >= 2 from public.core_alerts where dedup_key = 'health_down:vybe'),
  'the alert carries the health checks as evidence');
select public.core_record_health_check((select id from public.group_subsidiaries where portfolio_id = 'a1000000-0000-4000-8000-000000000001' and code = 'vybe'),
  'up', 200, 180, '', 'https://vybe.officialdawg25.workers.dev');
select pg_temp.check((select status from public.core_alerts where dedup_key = 'health_down:vybe') = 'resolved'
                     and (select health_status from public.group_subsidiaries where portfolio_id = :'p1' and code = 'vybe') = 'up',
  'recovery resolves the alert and marks the subsidiary up');
select pg_temp.check((select infrastructure_verification from public.group_subsidiaries where portfolio_id = :'p1' and code = 'vybe') = 'verified',
  'a successful server check verifies the URL');
select public.core_record_health_check((select id from public.group_subsidiaries where portfolio_id = 'a1000000-0000-4000-8000-000000000001' and code = 'noctra'),
  'degraded', 200, 4200, '', 'https://noctra-hours.pages.dev');
select pg_temp.check((select severity = 'warning' and not requires_human from public.core_alerts where dedup_key = 'health_slow:noctra' and status = 'open'),
  'a slow response raises a warning that does not demand the founder');
reset role;

-- 5. Alert governance ---------------------------------------------------------
set role authenticated;
select pg_temp.as_user(:'admin');
select pg_temp.expect_fail($$update public.core_alerts set what_happened = 'nothing happened' where dedup_key = 'health_slow:noctra'$$,
  'nobody can rewrite what an alert recorded');
update public.core_alerts set status = 'acknowledged' where dedup_key = 'health_slow:noctra';
select pg_temp.check((select status from public.core_alerts where dedup_key = 'health_slow:noctra') = 'acknowledged', 'an admin can acknowledge an alert');
select pg_temp.as_user(:'viewer');
update public.core_alerts set status = 'dismissed' where dedup_key = 'health_slow:noctra';
select pg_temp.check((select status from public.core_alerts where dedup_key = 'health_slow:noctra') = 'acknowledged', 'a viewer cannot dismiss an alert');
select pg_temp.as_user(:'founder');
update public.core_alerts set status = 'resolved', resolution_note = 'CDN cache warmed' where dedup_key = 'health_slow:noctra';
select pg_temp.check((select resolved_by = :'founder'::uuid and resolved_at is not null from public.core_alerts where dedup_key = 'health_slow:noctra'),
  'resolving records who resolved it and when');

-- 6. Conversations ----------------------------------------------------------------
select pg_temp.as_user(:'founder');
insert into public.core_threads (id, portfolio_id, title) values ('b1000000-0000-4000-8000-000000000001', :'p1', 'Morning');
insert into public.core_messages (portfolio_id, thread_id, role, content, client_message_id)
values (:'p1', 'b1000000-0000-4000-8000-000000000001', 'founder', 'Good morning', 'c1000000-0000-4000-8000-000000000001');
select pg_temp.expect_fail($$insert into public.core_messages (portfolio_id, thread_id, role, content, client_message_id) values
  ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'founder', 'Good morning', 'c1000000-0000-4000-8000-000000000001')$$,
  'the same founder message cannot be recorded twice');
select pg_temp.expect_fail($$insert into public.core_messages (portfolio_id, thread_id, role, content) values
  ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'core', 'All systems nominal')$$,
  'a person cannot write the core''s answer');
select pg_temp.as_user(:'admin');
select pg_temp.check(not exists (select 1 from public.core_messages where thread_id = 'b1000000-0000-4000-8000-000000000001'),
  'another member cannot read the founder''s conversation');
select pg_temp.expect_fail($$insert into public.core_messages (portfolio_id, thread_id, role, content) values
  ('a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'founder', 'Pretending to be the founder')$$,
  'a member cannot write into someone else''s conversation');

-- 7. Corporate memory -----------------------------------------------------------
select pg_temp.as_user(:'viewer');
select pg_temp.expect_fail($$insert into public.corporate_memory (portfolio_id, kind, title, body) values
  ('a1000000-0000-4000-8000-000000000001', 'fact', 'Viewer note', 'Viewers cannot write memory')$$, 'a viewer cannot write memory');
select pg_temp.as_user(:'editor');
insert into public.corporate_memory (portfolio_id, kind, title, body, sensitivity)
values (:'p1', 'strategy', 'Vybe expansion plan', 'Expand Vybe events to Durban in Q2 once ticketing is stable.', 'confidential'),
       (:'p1', 'opportunity', 'Partnership with a Cape Town venue group', 'Venue group asked about Vybe ticketing for 12 venues.', 'internal');
select pg_temp.expect_fail($$insert into public.corporate_memory (portfolio_id, kind, title, body, sensitivity) values
  ('a1000000-0000-4000-8000-000000000001', 'fact', 'Board pay', 'Restricted detail', 'restricted')$$, 'an editor cannot write restricted memory');
select pg_temp.expect_fail($$insert into public.corporate_memory (portfolio_id, kind, title, body) values
  ('a1000000-0000-4000-8000-000000000001', 'procedure', 'Deploy', 'Use api_key: abc123 for the deploy')$$, 'memory refuses credentials');
select pg_temp.check((select source_type = 'founder' and created_by = :'editor'::uuid from public.corporate_memory where title = 'Vybe expansion plan'),
  'memory records who wrote it');
update public.corporate_memory set body = 'Expand Vybe events to Durban in Q3 once ticketing is stable.' where title = 'Vybe expansion plan';
select pg_temp.check((select version from public.corporate_memory where title = 'Vybe expansion plan') = 2, 'editing memory raises its version');
select pg_temp.as_user(:'founder');
insert into public.corporate_memory (portfolio_id, kind, title, body, sensitivity)
values (:'p1', 'decision', 'Founder-only salary decision', 'Restricted decision about remuneration.', 'restricted');
select pg_temp.as_user(:'viewer');
select pg_temp.check((select count(*) from public.corporate_memory where portfolio_id = :'p1') = 1, 'a viewer sees internal memory only');
select pg_temp.as_user(:'editor');
select pg_temp.check((select count(*) from public.corporate_memory where portfolio_id = :'p1') = 2, 'an editor also sees confidential memory, not restricted');
select pg_temp.as_user(:'outsider');
select pg_temp.check(not exists (select 1 from public.corporate_memory where portfolio_id = :'p1'), 'an outsider sees no memory');
reset role;
set role service_role;
select pg_temp.as_server();
select pg_temp.expect_fail($$insert into public.corporate_memory (portfolio_id, kind, title, body, source_type) values
  ('a1000000-0000-4000-8000-000000000001', 'fact', 'Fake founder note', 'The founder approved everything.', 'founder')$$,
  'the server cannot record memory as the founder''s');
insert into public.corporate_memory (portfolio_id, kind, title, body, source_type, source_ref)
values (:'p1', 'investigation', 'VYBE outage review', 'Two failed checks then recovery on 29 Dec.', 'core', 'core_alert:health_down:vybe');

-- 8. Core context (server only, filtered by the asker's role) ---------------------
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.core_context(:'p1', :'viewer', 'vybe expansion durban')->'memory') m
                                 where m->>'sensitivity' <> 'internal'),
  'the core does not give a viewer confidential memory');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.core_context(:'p1', :'editor', 'vybe expansion durban')->'memory') m
                             where m->>'title' = 'Vybe expansion plan'),
  'the core gives an editor the confidential plan that matches the question');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.core_context(:'p1', :'founder', 'salary remuneration decision')->'memory') m
                             where m->>'sensitivity' = 'restricted'),
  'the owner''s context includes restricted memory');
select pg_temp.expect_fail($$select public.core_context('a1000000-0000-4000-8000-000000000001', '75000000-0000-4000-8000-000000000005', 'anything')$$,
  'the core refuses context for a non-member');
select pg_temp.check((select (public.core_context(:'p1', :'founder', '')->>'finance_connected')::boolean) = false,
  'the core knows no financial account is connected');
reset role;
set role authenticated;
select pg_temp.as_user(:'founder');
select pg_temp.expect_fail($$select public.core_context('a1000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001', 'x')$$,
  'the browser cannot call the core''s context function');

-- 9. Situation and briefings ----------------------------------------------------
select pg_temp.check(jsonb_array_length(public.core_situation(:'p1')->'subsidiaries') = 8, 'the situation lists all eight subsidiaries');
select pg_temp.as_user(:'outsider');
select pg_temp.expect_fail($$select public.core_situation('a1000000-0000-4000-8000-000000000001')$$, 'an outsider cannot see the situation');
select pg_temp.as_user(:'viewer');
select pg_temp.expect_fail($$select public.core_generate_briefing('a1000000-0000-4000-8000-000000000001', 'daily')$$, 'a viewer cannot generate a briefing');
select pg_temp.as_user(:'editor');
select public.core_generate_briefing(:'p1', 'daily');
select public.core_generate_briefing(:'p1', 'daily');
select pg_temp.check((select count(*) from public.core_briefings where portfolio_id = :'p1' and kind = 'daily') = 1, 'one daily briefing per day');
select pg_temp.check((select markdown like '%not monitored yet%' and markdown like '%No financial accounts%' or markdown like '%none connected%'
                      from public.core_briefings where portfolio_id = :'p1'), 'the briefing says what it cannot see');
select pg_temp.check((select spoken like '%No financial accounts are connected.%' and spoken like '%1 recorded opportunity%'
                      from public.core_briefings where portfolio_id = :'p1'), 'the spoken briefing names the recorded opportunity and the missing finance data');
select pg_temp.check((select markdown not like '%Founder-only salary%' and markdown not like '%Durban%' from public.core_briefings where portfolio_id = :'p1'),
  'briefings carry only internal memory');

reset role;
update public.core_settings set briefing_hour_local = 0 where portfolio_id = :'p1';
delete from public.core_briefings where portfolio_id = :'p1';
set role service_role;
select pg_temp.as_server();
select pg_temp.check(private.generate_due_core_briefings() = 1, 'the scheduled job writes the daily briefing');
select pg_temp.check(private.generate_due_core_briefings() = 0, 'and only once a day');

-- 10. Record scans ---------------------------------------------------------------
reset role;
set role authenticated;
select pg_temp.as_user(:'founder');
select public.boardroom_create_action_item(:'p1', (select id from public.companies where portfolio_id = :'p1' and code = 'orion'),
  'Renew the Learnora SSL certificate', 'Certificate valid for 12 months', p_priority => 'high', p_deadline => now() + interval '1 hour');
reset role;
update public.action_items set deadline = now() - interval '1 day' where portfolio_id = :'p1';
set role service_role;
select pg_temp.as_server();
select public.core_scan_records(:'p1');
select public.core_scan_records(:'p1');
select pg_temp.check((select count(*) from public.core_alerts where portfolio_id = :'p1' and dedup_key like 'overdue:%') = 1
                     and (select occurrences from public.core_alerts where portfolio_id = :'p1' and dedup_key like 'overdue:%') = 2,
  'an overdue task raises one alert, however often the scan runs');
reset role;
set role authenticated;
select pg_temp.as_user(:'founder');
select pg_temp.expect_fail($$select public.core_scan_records('a1000000-0000-4000-8000-000000000001')$$, 'scans run on the server only');
select pg_temp.expect_fail($$select public.core_generate_due_briefings()$$, 'scheduled briefings are written by the server only');
reset role;
set role service_role;
select pg_temp.as_server();
select pg_temp.check(public.core_generate_due_briefings() >= 0, 'the server can run the scheduled briefing job');
reset role;

-- 11. RLS is on everywhere -----------------------------------------------------
reset role;
select pg_temp.check((select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                      where n.nspname = 'public' and c.relname in ('core_settings', 'group_subsidiaries', 'subsidiary_health_checks', 'core_alerts',
                        'core_threads', 'core_messages', 'corporate_memory', 'core_briefings')), 'row-level security is enabled on every core table');

rollback;
\echo 'Core suite complete.'

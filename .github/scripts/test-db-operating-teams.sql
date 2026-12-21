\set ON_ERROR_STOP on
-- Operating teams (36 agents per company, rules once, approval desk, analytics loop,
-- interrupts and morning brief): authorization and integrity tests. Disposable fixture only.
begin;

\set founder '81000000-0000-4000-8000-000000000001'
\set admin   '82000000-0000-4000-8000-000000000002'
\set editor  '83000000-0000-4000-8000-000000000003'
\set viewer  '84000000-0000-4000-8000-000000000004'
\set outsider '85000000-0000-4000-8000-000000000005'
\set p1 '91000000-0000-4000-8000-000000000001'
\set p2 '92000000-0000-4000-8000-000000000002'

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

set role authenticated;
select set_config('request.jwt.claim.sub', :'outsider', false);
insert into public.portfolios (id, name, created_by) values (:'p2', 'Outsider Portfolio', :'outsider');
select set_config('request.jwt.claim.sub', :'founder', false);
insert into public.portfolios (id, name, created_by) values (:'p1', 'Orion Group', :'founder');
reset role;
insert into public.portfolio_memberships (portfolio_id, user_id, role) values
  (:'p1', :'admin', 'admin'), (:'p1', :'editor', 'editor'), (:'p1', :'viewer', 'viewer');

-- 1. Installation: each company gets an orchestrator plus 7 departments x 5 agents, all unconfigured.
set role authenticated;
select set_config('request.jwt.claim.sub', :'founder', false);
select public.boardroom_install_group(:'p1');
select pg_temp.check((select count(*) = 3 from (
    select c.code from public.executive_agents a join public.companies c on c.id = a.company_id
    where a.portfolio_id = :'p1' and a.agent_kind <> 'executive' group by c.code having count(*) = 36) t),
  'each company has a 36-agent operating team');
select pg_temp.check((select count(*) from public.executive_agents where portfolio_id = :'p1' and agent_kind = 'operator'
                      and team_department is not null) = 105, 'every operator sits in one of seven departments');
select pg_temp.check(not exists (select 1 from public.executive_agents where portfolio_id = :'p1' and configuration_status <> 'unconfigured'),
  'operating agents start unconfigured');
select pg_temp.check(not exists (select 1 from public.executive_agents where portfolio_id = :'p1' and agent_kind <> 'executive'
                                 and supervisor_agent_id is null), 'every operating agent reports to an executive');
select pg_temp.check(not exists (select 1 from public.company_integrations where portfolio_id = :'p1' and status <> 'not_connected'),
  'no integration is shown as connected on install');
select pg_temp.check((select count(*) from public.growth_settings where portfolio_id = :'p1') = 3, 'loop settings per company');
select public.boardroom_install_group(:'p1');
select pg_temp.check((select count(*) from public.executive_agents where portfolio_id = :'p1' and agent_kind <> 'executive') = 108,
  're-running the install is idempotent');

select id as pulse_co from public.companies where portfolio_id = :'p1' and code = 'pulse' \gset
select id as noctra_co from public.companies where portfolio_id = :'p1' and code = 'noctra' \gset
select id as post_writer from public.executive_agents where role_key = 'pulse.team.research.post_writer' and portfolio_id = :'p1' \gset
select id as noctra_writer from public.executive_agents where role_key = 'noctra.team.research.post_writer' and portfolio_id = :'p1' \gset

-- 2. Integrations: a person can attest with evidence, never "verify".
select set_config('request.jwt.claim.sub', :'admin', false);
select pg_temp.expect_fail(format($q$update public.company_integrations set status = 'verified' where company_id = %L and integration_key = 'hubspot'$q$, :'pulse_co'),
  'a person cannot mark an integration verified');
select pg_temp.expect_fail(format($q$update public.company_integrations set status = 'owner_attested', evidence = 'yes' where company_id = %L and integration_key = 'hubspot'$q$, :'pulse_co'),
  'attestation requires evidence');
update public.company_integrations set status = 'owner_attested', evidence = 'Private app token created in HubSpot portal settings'
where company_id = :'pulse_co' and integration_key = 'hubspot' and placement = 'system_of_record';
select pg_temp.check((select attested_by = :'admin'::uuid from public.company_integrations
                      where company_id = :'pulse_co' and integration_key = 'hubspot' and placement = 'system_of_record'),
  'attestation records who attested');
select set_config('request.jwt.claim.sub', :'editor', false);
update public.company_integrations set status = 'disabled' where company_id = :'pulse_co' and integration_key = 'tiktok';
reset role;
select pg_temp.check((select status from public.company_integrations where company_id = :'pulse_co' and integration_key = 'tiktok') = 'not_connected',
  'editors cannot change integration status');

-- 3. Rules once.
set role authenticated;
select set_config('request.jwt.claim.sub', :'editor', false);
insert into public.knowledge_documents (portfolio_id, company_id, folder, title, body, updated_by)
values (:'p1', :'pulse_co', 'voice', 'Brand voice', 'Plain, direct, no hype. Short sentences.', :'editor');
update public.knowledge_documents set body = 'Plain, direct, no hype. Short sentences. South African English.'
where company_id = :'pulse_co' and folder = 'voice';
select pg_temp.check((select version from public.knowledge_documents where company_id = :'pulse_co' and folder = 'voice') = 2,
  'rule file edits are versioned');
select pg_temp.expect_fail(format($q$insert into public.knowledge_documents (portfolio_id, company_id, folder, title, body, updated_by) values (%L, %L, 'rules', 'Keys', 'api_key: abcdef123456', %L)$q$, :'p1', :'pulse_co', :'editor'),
  'rule files reject credentials');
select set_config('request.jwt.claim.sub', :'viewer', false);
select pg_temp.expect_fail(format($q$insert into public.knowledge_documents (portfolio_id, company_id, folder, title, body, updated_by) values (%L, %L, 'offer', 'Offer', 'x', %L)$q$, :'p1', :'pulse_co', :'viewer'),
  'viewers cannot write rule files');
reset role;

-- 4. Agent output: the server may draft, never approve or post.
set role service_role;
select pg_temp.check((public.growth_operator_context(:'post_writer')->'company'->>'code') = 'pulse', 'operator context is scoped to its company');
select pg_temp.check((public.growth_operator_context(:'post_writer')->'knowledge'->0->>'folder') = 'voice', 'operator context includes rule files');
select pg_temp.check(jsonb_array_length(public.growth_operator_context(:'noctra_writer')->'knowledge') = 0,
  'a Noctra agent does not receive Pulse rule files');
insert into public.growth_content_items (portfolio_id, company_id, kind, channel, title, body, status, created_by_agent_id)
values (:'p1', :'pulse_co', 'short_video', 'tiktok', 'Zone 2 myths', 'Script...', 'drafted', :'post_writer');
select id as draft from public.growth_content_items where title = 'Zone 2 myths' \gset
insert into public.growth_content_items (portfolio_id, company_id, kind, channel, title, body, status, risky_claim, created_by_agent_id)
values (:'p1', :'pulse_co', 'post', 'linkedin', 'Guaranteed 10x leads', 'Claim...', 'drafted', true, :'post_writer');
select id as risky from public.growth_content_items where title = 'Guaranteed 10x leads' \gset
select pg_temp.expect_fail(format($q$update public.growth_content_items set status = 'approved' where id = %L$q$, :'draft'),
  'the server cannot approve its own draft');
select pg_temp.expect_fail(format($q$insert into public.growth_content_items (portfolio_id, company_id, kind, title, status, created_by_agent_id) values (%L, %L, 'post', 'x', 'approved', %L)$q$, :'p1', :'pulse_co', :'post_writer'),
  'the server cannot insert pre-approved content');
select pg_temp.expect_fail(format($q$insert into public.growth_outcomes (portfolio_id, company_id, kind, amount, currency, occurred_at) values (%L, %L, 'sale', 100, 'ZAR', now())$q$, :'p1', :'pulse_co'),
  'the server cannot record revenue');
reset role;
select pg_temp.check(exists (select 1 from public.growth_interrupts where subject_id = :'risky' and rule_key = 'risky_claim' and status = 'open'),
  'a risky claim raises an interrupt');
select pg_temp.check((select count(*) from public.notifications where kind = 'loop_interrupt' and portfolio_id = :'p1') = 2,
  'owner and admin are notified of the interrupt');

-- 5. Approval desk.
set role authenticated;
select set_config('request.jwt.claim.sub', :'editor', false);
update public.growth_content_items set status = 'pending_approval' where id = :'draft';
select pg_temp.expect_fail(format($q$update public.growth_content_items set status = 'approved' where id = %L$q$, :'draft'),
  'editors cannot approve');
select set_config('request.jwt.claim.sub', :'admin', false);
select pg_temp.expect_fail(format($q$update public.growth_content_items set status = 'approved' where id = %L$q$, :'risky'),
  'content with an open risky claim cannot be approved');
select pg_temp.expect_fail(format($q$update public.growth_content_items set status = 'posted', posted_at = now(), external_url = 'https://tiktok.com/x' where id = %L$q$, :'draft'),
  'unapproved content cannot be marked posted');
update public.growth_content_items set status = 'approved' where id = :'draft';
select pg_temp.check((select approved_by = :'admin'::uuid from public.growth_content_items where id = :'draft'), 'approval records the approver');
update public.growth_content_items set body = 'Script v2' where id = :'draft';
select pg_temp.check((select status = 'pending_approval' and approved_by is null from public.growth_content_items where id = :'draft'),
  'editing approved content sends it back to the approval desk');
update public.growth_content_items set status = 'approved' where id = :'draft';
select pg_temp.expect_fail(format($q$update public.growth_content_items set status = 'posted', posted_at = now() where id = %L$q$, :'draft'),
  'posted requires a public URL as evidence');
update public.growth_content_items set status = 'posted', posted_at = now() - interval '2 days',
  external_url = 'https://www.tiktok.com/@pulse/video/1', views = 212000 where id = :'draft';

-- Risky claim resolution clears the flag only through an owner/admin decision.
select set_config('request.jwt.claim.sub', :'editor', false);
select pg_temp.expect_fail(format($q$update public.growth_content_items set risky_claim = false where id = %L$q$, :'risky'),
  'editors cannot clear a risky-claim flag');
select id as risky_int from public.growth_interrupts where subject_id = :'risky' \gset
select pg_temp.expect_fail(format($q$select public.growth_resolve_interrupt(%L, 'resolved', 'checked', true)$q$, :'risky_int'),
  'editors cannot resolve interrupts');
select set_config('request.jwt.claim.sub', :'founder', false);
select public.growth_resolve_interrupt(:'risky_int', 'resolved', 'Rewritten without the guarantee', true);
select pg_temp.check((select not risky_claim from public.growth_content_items where id = :'risky'), 'resolving the interrupt clears the flag');

-- 6. Leads, engagements and the remaining interrupts.
select set_config('request.jwt.claim.sub', :'editor', false);
select pg_temp.expect_fail(format($q$insert into public.growth_leads (portfolio_id, company_id, display_name, contact_ref, created_by) values (%L, %L, 'Sarah K', 'sarah@example.com', %L)$q$, :'p1', :'pulse_co', :'editor'),
  'raw email addresses are not stored on leads');
insert into public.growth_leads (portfolio_id, company_id, source_content_id, display_name, contact_ref, score, consent_basis, created_by)
values (:'p1', :'pulse_co', :'draft', 'Sarah K', 'hubspot:contact/101', 85, 'consent', :'editor');
select id as lead from public.growth_leads where display_name = 'Sarah K' \gset
update public.growth_leads set status = 'unsubscribed' where id = :'lead';
insert into public.growth_engagements (portfolio_id, company_id, content_id, kind, sentiment, wants_human, summary, created_by)
values (:'p1', :'pulse_co', :'draft', 'comment', 'negative', true, 'Says the advice is wrong', :'editor');
reset role;
select pg_temp.check((select count(*) from public.growth_interrupts where company_id = :'pulse_co' and status = 'open'
                      and rule_key in ('hot_lead', 'unsubscribed', 'angry_comment', 'customer_wants_person')) = 4,
  'hot lead, unsubscribe, angry comment and wants-a-person raise interrupts');
set role service_role;
insert into public.growth_content_items (portfolio_id, company_id, kind, title, status, compliance_flags, created_by_agent_id)
values (:'p1', :'pulse_co', 'short_video', 'Morning run edit', 'drafted', array['unlicensed_audio'], :'post_writer');
reset role;
select pg_temp.check(exists (select 1 from public.growth_interrupts where rule_key = 'unlicensed_music' and status = 'open'),
  'unlicensed music raises an interrupt');

-- 7. Outcomes and the analytics loop.
set role authenticated;
select set_config('request.jwt.claim.sub', :'editor', false);
select pg_temp.expect_fail(format($q$insert into public.growth_outcomes (portfolio_id, company_id, kind, amount, currency, occurred_at, recorded_by) values (%L, %L, 'sale', 4200, 'ZAR', now(), %L)$q$, :'p1', :'pulse_co', :'editor'),
  'editors cannot record revenue');
select set_config('request.jwt.claim.sub', :'admin', false);
insert into public.growth_outcomes (portfolio_id, company_id, lead_id, content_id, kind, occurred_at, recorded_by)
values (:'p1', :'pulse_co', :'lead', :'draft', 'call_booked', now() + interval '1 day', :'admin');
insert into public.growth_outcomes (portfolio_id, company_id, lead_id, content_id, kind, amount, currency, occurred_at, recorded_by)
values (:'p1', :'pulse_co', :'lead', :'draft', 'sale', 4200, 'ZAR', now(), :'admin');
select pg_temp.check((select calls = 1 and revenue = 4200 and leads = 1 from public.growth_content_performance where content_id = :'draft'),
  'performance attributes leads, calls and revenue to the post');
select pg_temp.check((public.growth_status_today(:'pulse_co')->>'calls_booked')::int = 1, 'status --today counts calls booked');
select set_config('request.jwt.claim.sub', :'editor', false);
select public.growth_feed_loop(:'pulse_co') as fed \gset
select pg_temp.check((select count(*) from public.growth_content_items where derived_from_content_id = :'draft' and status = 'idea') = 2,
  'the loop feeder puts the winner''s follow-ups into next week''s plan');
select pg_temp.expect_fail(format('select public.growth_feed_loop(%L)', :'pulse_co'), 'the loop is fed once per week');
select pg_temp.expect_fail(format('select public.growth_feed_loop(%L)', :'noctra_co'), 'no posted results means nothing to feed back');

-- 8. Morning brief.
select public.growth_generate_morning_brief(:'pulse_co') as brief \gset
select pg_temp.check((select markdown like '%What worked%Zone 2 myths%' and markdown like '%What''s booked%Sarah K%'
                      from public.growth_morning_briefs where id = :'brief'), 'morning brief reports what worked and what is booked');
reset role;
select private.generate_due_morning_briefs();
select pg_temp.check((select count(*) from public.growth_morning_briefs where portfolio_id = :'p1') between 1 and 3,
  'scheduled briefs are written at most once per company per day');

-- 9. Company and portfolio boundaries.
set role authenticated;
select set_config('request.jwt.claim.sub', :'outsider', false);
select pg_temp.check((select count(*) from public.growth_content_items where portfolio_id = :'p1') = 0, 'outsiders cannot read content');
select pg_temp.check((select count(*) from public.knowledge_documents where portfolio_id = :'p1') = 0, 'outsiders cannot read rule files');
select pg_temp.expect_fail(format('select public.growth_status_today(%L)', :'pulse_co'), 'outsiders cannot read status');
select set_config('request.jwt.claim.sub', :'viewer', false);
select pg_temp.check((select count(*) from public.growth_leads where portfolio_id = :'p1') = 0, 'viewers cannot read leads');
select pg_temp.check((select count(*) from public.growth_content_items where portfolio_id = :'p1') > 0, 'viewers can read content');
select pg_temp.expect_fail(format('select public.growth_operator_context(%L)', :'post_writer'), 'browsers cannot fetch agent context');
reset role;

-- 10. Credits running low.
update public.ai_budgets set monthly_cap_usd = 10 where portfolio_id = :'p1';
update public.ai_budgets set spent_usd = 8.5 where portfolio_id = :'p1';
select pg_temp.check(exists (select 1 from public.growth_interrupts where portfolio_id = :'p1' and rule_key = 'credits_low' and status = 'open'),
  'credits running low raises an interrupt');

select pg_temp.check(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
), 'RLS enabled on every public table');

rollback;
\echo 'Operating teams suite complete.'

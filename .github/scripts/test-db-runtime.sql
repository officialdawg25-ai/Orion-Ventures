-- Server-kept settings. A stand-in vault (plain table) replaces Supabase Vault for CI only.
create schema if not exists vault;
create table if not exists vault.secrets (id serial primary key, name text unique, secret text);
create or replace view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create or replace function vault.create_secret(p_secret text, p_name text) returns void language sql as
  'insert into vault.secrets (name, secret) values (p_name, p_secret)';
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as
$f$ begin if ok is not true then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $f$;

select pg_temp.check(not public.core_cron_secret_matches(repeat('a', 64)), 'no stored secret matches nothing');
select vault.create_secret(repeat('a', 64), 'orion_core_cron_secret');
select pg_temp.check(public.core_cron_secret_matches(repeat('a', 64)), 'the stored schedule secret is accepted');
select pg_temp.check(not public.core_cron_secret_matches(repeat('b', 64)), 'another secret is refused');
select pg_temp.check(not public.core_cron_secret_matches(null), 'a missing secret is refused');
select pg_temp.check(public.core_push_keys() is null, 'no push keys before the first run');
select pg_temp.check(public.core_store_push_keys(repeat('A', 87), repeat('B', 43))->>'public' = repeat('A', 87), 'push keys are stored');
select pg_temp.check(public.core_store_push_keys(repeat('C', 87), repeat('D', 43))->>'public' = repeat('A', 87), 'the first push keys are kept');

select pg_temp.check(not exists (
  select 1 from unnest(array['public.core_cron_secret_matches(text)', 'public.core_push_keys()', 'public.core_store_push_keys(text,text)']) f,
    unnest(array['anon', 'authenticated']) r where has_function_privilege(r, f, 'execute')), 'browsers cannot reach server-kept secrets');

select pg_temp.check(not public.core_is_trusted(gen_random_uuid()), 'a portfolio is not trusted unless listed');
select pg_temp.check(not exists (select 1 from unnest(array['anon', 'authenticated']) r
  where has_function_privilege(r, 'public.core_is_trusted(uuid)', 'execute') or has_table_privilege(r, 'private.trusted_portfolios', 'select,insert,update,delete')),
  'browsers cannot see or change the trusted list');

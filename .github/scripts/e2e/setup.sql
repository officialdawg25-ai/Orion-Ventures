-- Run after test-db-bootstrap.sql and before the migrations, for the API-level tests only.
-- PostgREST passes the token's claims as one JSON setting, as Supabase does.
create or replace function auth.uid()
returns uuid language sql stable set search_path = pg_catalog as $f$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid;
$f$;
create role authenticator login noinherit password 'authenticator';
grant anon, authenticated, service_role to authenticator;
insert into auth.users (id) values
  ('e1000000-0000-4000-8000-000000000001'),  -- founder
  ('e2000000-0000-4000-8000-000000000002'),  -- viewer
  ('e3000000-0000-4000-8000-000000000003');  -- outsider
-- Supabase grants its API roles access to new objects by default; the migrations must lock down what they create.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

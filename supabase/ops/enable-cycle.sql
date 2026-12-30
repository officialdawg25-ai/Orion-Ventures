-- Runs Rigel's cycle every five minutes: health checks, builds, reports, alerts, briefings,
-- notifications and calls. Used by the deploy workflow with psql variables project_url,
-- anon_key and cron_secret. Safe to run again: it replaces the secrets and the job.
\set ON_ERROR_STOP on
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.update_secret(id, :'cron_secret') from vault.secrets where name = 'orion_core_cron_secret';
select vault.create_secret(:'cron_secret', 'orion_core_cron_secret') where not exists (select 1 from vault.secrets where name = 'orion_core_cron_secret');
select vault.update_secret(id, :'anon_key') from vault.secrets where name = 'orion_anon_key';
select vault.create_secret(:'anon_key', 'orion_anon_key') where not exists (select 1 from vault.secrets where name = 'orion_anon_key');
select vault.update_secret(id, :'project_url') from vault.secrets where name = 'orion_project_url';
select vault.create_secret(:'project_url', 'orion_project_url') where not exists (select 1 from vault.secrets where name = 'orion_project_url');

select cron.schedule('orion-core-cycle', '*/5 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'orion_project_url') || '/functions/v1/boardroom',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'orion_anon_key'),
      'x-orion-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'orion_core_cron_secret')),
    body := '{"action":"core_cycle"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

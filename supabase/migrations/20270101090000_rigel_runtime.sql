-- Values the server generates and keeps for itself, held in Supabase Vault so that no
-- person has to copy them: the schedule's shared secret and the push-notification keys.
-- Only the service role can call these. plpgsql, so Vault is needed only when they run.

create or replace function public.core_cron_secret_matches(p_secret text)
returns boolean language plpgsql security definer set search_path = pg_catalog as $f$
begin
  return coalesce(length(p_secret) >= 32 and exists (
    select 1 from vault.decrypted_secrets where name = 'orion_core_cron_secret' and decrypted_secret = p_secret), false);
end $f$;

create or replace function public.core_push_keys()
returns jsonb language plpgsql security definer set search_path = pg_catalog as $f$
begin
  return (select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'orion_push_keys');
end $f$;

-- The first caller wins; later callers get the stored pair back, so subscriptions stay valid.
create or replace function public.core_store_push_keys(p_public text, p_private text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $f$
begin
  if p_public !~ '^[A-Za-z0-9_-]{80,100}$' or p_private !~ '^[A-Za-z0-9_-]{40,50}$' then
    raise exception 'invalid_push_keys';
  end if;
  perform pg_advisory_xact_lock(hashtext('orion_push_keys'));
  if not exists (select 1 from vault.secrets where name = 'orion_push_keys') then
    perform vault.create_secret(jsonb_build_object('public', p_public, 'private', p_private)::text, 'orion_push_keys');
  end if;
  return public.core_push_keys();
end $f$;

revoke all on function public.core_cron_secret_matches(text), public.core_push_keys(), public.core_store_push_keys(text, text)
  from public, anon, authenticated;
grant execute on function public.core_cron_secret_matches(text), public.core_push_keys(), public.core_store_push_keys(text, text)
  to service_role;

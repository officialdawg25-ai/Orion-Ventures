-- Anyone who signs up can create a portfolio of their own. The keys held by the server
-- (phone, email, AI model, code, logs, calendar, company status) belong to one business,
-- so only portfolios listed here may use them. The list starts empty and is changed only
-- by someone with direct database access:
--   insert into private.trusted_portfolios (portfolio_id) values ('<portfolio id>');

create table private.trusted_portfolios (
  portfolio_id uuid primary key references public.portfolios(id) on delete cascade,
  trusted_at timestamptz not null default now()
);
revoke all on private.trusted_portfolios from public, anon, authenticated;

create or replace function public.core_is_trusted(p_portfolio_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $f$
  select exists (select 1 from private.trusted_portfolios t where t.portfolio_id = p_portfolio_id);
$f$;
revoke all on function public.core_is_trusted(uuid) from public, anon, authenticated;
grant execute on function public.core_is_trusted(uuid) to service_role;

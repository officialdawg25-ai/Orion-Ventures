#!/usr/bin/env bash
# API-level tests of the intelligence core against a disposable, empty Postgres. Never point this at a real project.
set -euo pipefail
: "${PGHOST:=localhost}" "${PGPORT:=5432}" "${PGUSER:=postgres}" "${PGPASSWORD:=postgres}" "${PGDATABASE:=postgres}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE
cd "$(dirname "$0")/../.."
psql -q -v ON_ERROR_STOP=1 -f .github/scripts/test-db-bootstrap.sql
psql -q -v ON_ERROR_STOP=1 -f .github/scripts/e2e/setup.sql
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1 || psql -v ON_ERROR_STOP=1 -f "$f"; done
node .github/scripts/e2e/run.mjs

# Backup and restore drill: dump the database the run just filled, restore it elsewhere, compare.
count() { psql -d "$1" -Atc "select string_agg(t || '=' || n, ' ' order by t) from (select c.relname as t, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text as n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r') x"; }
dump="$(mktemp)"
pg_dump -Fc -f "$dump"
psql -q -c "drop database if exists restore_drill" -c "create database restore_drill"
pg_restore -d restore_drill --exit-on-error "$dump"
[ "$(count "$PGDATABASE")" = "$(count restore_drill)" ] && echo "PASS: a backup restores with every row" || { echo "FAIL: restore differs"; exit 1; }
rm -f "$dump"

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

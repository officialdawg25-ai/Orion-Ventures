#!/usr/bin/env bash
set -euo pipefail

: "${PGHOST:=localhost}"
: "${PGPORT:=5432}"
: "${PGUSER:=postgres}"
: "${PGPASSWORD:=postgres}"
: "${PGDATABASE:=postgres}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE

psql -v ON_ERROR_STOP=1 -f .github/scripts/test-db-bootstrap.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261026150000_initial_portfolio_schema.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261026151000_harden_rls_auto_enable.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261026152000_venture_stage_gates.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261221090000_executive_boardroom.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261222090000_operating_teams.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261229090000_orion_core.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261230090000_rigel.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261231090000_rigel_connections.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20270101090000_rigel_runtime.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20270101100000_rigel_trust.sql
psql -v ON_ERROR_STOP=1 -f .github/scripts/test-db-security.sql
psql -v ON_ERROR_STOP=1 -f .github/scripts/test-db-boardroom.sql
psql -v ON_ERROR_STOP=1 -f .github/scripts/test-db-operating-teams.sql
psql -v ON_ERROR_STOP=1 -f .github/scripts/test-db-core.sql
psql -v ON_ERROR_STOP=1 -f .github/scripts/test-db-runtime.sql

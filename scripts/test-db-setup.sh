#!/usr/bin/env bash
# Create a fresh database, apply the Supabase stub and all migrations.
# Usage: TEST_DATABASE_URL=postgres://user:pass@localhost:5432/batchflow_test scripts/test-db-setup.sh
set -euo pipefail
: "${TEST_DATABASE_URL:?set TEST_DATABASE_URL}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_NAME="${TEST_DATABASE_URL##*/}"; DB_NAME="${DB_NAME%%\?*}"
ADMIN_URL="${TEST_DATABASE_URL%/*}/postgres"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "drop database if exists \"$DB_NAME\" with (force)" -c "create database \"$DB_NAME\""
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$ROOT/tests/db/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
echo "test database ready: $DB_NAME"

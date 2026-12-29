#!/usr/bin/env bash
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c 'CREATE TABLE IF NOT EXISTS __diesel_schema_migrations (version VARCHAR(50) PRIMARY KEY NOT NULL, run_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);'
for dir in /migrations/*; do
  [ -f "$dir/up.sql" ] || continue
  ver="${dir##*/}"
  ver="${ver%%_*}"
  ver="${ver//-/}"
  psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f "$dir/up.sql"
  psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "INSERT INTO __diesel_schema_migrations (version) VALUES ('$ver') ON CONFLICT DO NOTHING;"
done
psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "INSERT INTO configs (key, config) VALUES ('payment_callback', '{\"mode\":\"migration\"}') ON CONFLICT (key) DO NOTHING;"

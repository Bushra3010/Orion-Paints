#!/usr/bin/env bash
# Disaster recovery: restore a nightly dump into a NEW database, then point the API at it.
#
#   deploy/restore.sh /var/backups/orion/orion_db_2026-12-01_0200.sql.gz orion_paints_db_restored
#
# It never touches the live database. After checking the restored copy, switch DATABASE_URL in
# apps/api/.env to the new database name and run `pm2 reload orion-api`.
set -Eeuo pipefail

file="${1:?Usage: restore.sh <dump.sql.gz> <new_database_name>}"
target="${2:?Usage: restore.sh <dump.sql.gz> <new_database_name>}"

[[ -f "$file" ]] || { echo "No such file: $file" >&2; exit 1; }
gzip -t "$file"
if psql -X -At -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '${target//\'/}'" | grep -q 1; then
  echo "Database ${target} already exists; choose a new name so nothing is overwritten." >&2
  exit 1
fi

createdb "$target"
gunzip -c "$file" | psql -X -q -v ON_ERROR_STOP=1 -d "$target" >/dev/null
echo "Restored ${file} into ${target}:"
psql -X -d "$target" -c "SELECT max(name) AS schema_version FROM schema_migrations" \
  -c "SELECT (SELECT count(*) FROM dealers) AS dealers, (SELECT count(*) FROM painters) AS painters,
             (SELECT count(*) FROM qr_scans) AS scans, (SELECT count(*) FROM dealer_credit_notes) AS credit_notes"

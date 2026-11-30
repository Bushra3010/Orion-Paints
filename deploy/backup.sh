#!/usr/bin/env bash
# Orion Paints nightly PostgreSQL backup (PRD §9.1) with restore verification.
#
#  1. pg_dump the live database to /var/backups/orion/orion_db_<date>.sql.gz
#  2. restore that file into a throwaway database and check it (schema version + row counts)
#  3. drop the throwaway database, delete dumps older than RETENTION_DAYS
#  4. optionally copy the dump off the server (rclone, e.g. Cloudflare R2)
#  5. record the run in backup_runs, which the HQ portal shows under System → Backups
#
# Cron (as the orion user, see deploy/crontab):  0 2 * * *  /var/www/orion/deploy/backup.sh >> /var/log/orion/backup.log 2>&1
# Connection: uses the standard libpq variables or ~/.pgpass (PGHOST, PGUSER, PGPASSWORD...), never a password on the command line.
set -Eeuo pipefail

DB_NAME="${DB_NAME:-orion_paints_db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/orion}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"           # e.g. r2:orion-backups (leave empty to keep backups on this server only)
CHECK_DB="orion_restore_check"
# Tables whose row counts are compared between the live database and the restored copy.
CHECK_TABLES=(internal_users dealers painters products qr_batches qr_codes qr_scans wallet_transactions
  dealer_credit_notes factory_orders dealer_ledger_entries reward_orders kawach_policies audit_logs)

started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
stamp="$(TZ=Asia/Kolkata date +%F_%H%M)"
file="orion_db_${stamp}.sql.gz"
path="${BACKUP_DIR}/${file}"
status="failed"
verified="false"
message=""
counts_json="null"

log() { echo "[$(date -u +%H:%M:%S)] $*"; }
sql_literal() { printf "'%s'" "${1//\'/\'\'}"; }

record() {
  # Never let a failure to record hide the backup result in the log.
  local size="null"
  [[ -f "$path" ]] && size="$(stat -c %s "$path" 2>/dev/null || stat -f %z "$path")"
  psql -X -q -v ON_ERROR_STOP=1 -d "$DB_NAME" -c \
    "INSERT INTO backup_runs (started_at, file_name, size_bytes, status, verified, table_counts, message, host)
     VALUES ($(sql_literal "$started_at"), $(sql_literal "$file"), ${size}, $(sql_literal "$status"), ${verified},
             $( [[ "$counts_json" == "null" ]] && echo null || sql_literal "$counts_json" )::jsonb,
             $(sql_literal "$message"), $(sql_literal "$(hostname)"))" \
    || log "WARNING: could not record the run in backup_runs"
}

cleanup() { dropdb --if-exists "$CHECK_DB" >/dev/null 2>&1 || true; }

on_error() {
  message="${message:-Failed at line $1: ${BASH_COMMAND}}"
  log "ERROR: $message"
  cleanup
  rm -f "$path.partial"
  record
  exit 1
}
trap 'on_error $LINENO' ERR

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

log "Dumping ${DB_NAME} to ${path}"
# Write to .partial first so a crashed dump is never mistaken for a good backup.
pg_dump --no-owner --no-privileges "$DB_NAME" | gzip -9 > "${path}.partial"
gzip -t "${path}.partial"
mv "${path}.partial" "$path"
chmod 600 "$path"

log "Restoring into ${CHECK_DB} to verify"
cleanup
createdb "$CHECK_DB"
gunzip -c "$path" | psql -X -q -v ON_ERROR_STOP=1 -d "$CHECK_DB" >/dev/null

live_mig="$(psql -X -At -d "$DB_NAME" -c 'SELECT max(name) FROM schema_migrations')"
restored_mig="$(psql -X -At -d "$CHECK_DB" -c 'SELECT max(name) FROM schema_migrations')"
if [[ "$live_mig" != "$restored_mig" ]]; then
  message="Restored schema version ${restored_mig} does not match live ${live_mig}"
  false
fi

counts_json="{"
for t in "${CHECK_TABLES[@]}"; do
  restored="$(psql -X -At -d "$CHECK_DB" -c "SELECT count(*) FROM ${t}")"
  live="$(psql -X -At -d "$DB_NAME" -c "SELECT count(*) FROM ${t}")"
  # The live database keeps taking writes after the dump, so it may have more rows, never fewer.
  if (( restored > live )); then
    message="Table ${t}: restored ${restored} rows but live has ${live}"
    false
  fi
  if (( live > 0 && restored == 0 )); then
    message="Table ${t} restored empty but live has ${live} rows"
    false
  fi
  counts_json+="\"${t}\": ${restored},"
done
counts_json="${counts_json%,}}"
cleanup
verified="true"
log "Verified: ${counts_json}"

if [[ -n "$RCLONE_REMOTE" ]]; then
  log "Copying off-site to ${RCLONE_REMOTE}"
  rclone copy "$path" "$RCLONE_REMOTE" --immutable
fi

log "Removing backups older than ${RETENTION_DAYS} days"
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'orion_db_*.sql.gz' -mtime "+${RETENTION_DAYS}" -print -delete

status="ok"
message="Backup restored and verified"
record
log "Done: ${file}"

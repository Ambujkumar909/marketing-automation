#!/bin/sh
# Scheduled Postgres backups for Relay, run by the `backup` service in compose.yaml.
#   (no argument)  loop: back up now, then every BACKUP_INTERVAL_HOURS; restore-test every BACKUP_RESTORE_TEST_DAYS
#   once           take one backup now
#   restore-test   restore the newest backup into a scratch database, check it, drop it
#   check          exit 0 if a backup newer than the interval (plus 2 hours) exists (used as the healthcheck)
# Dumps are pg_dump custom format: /backups/relay-YYYYMMDD-HHMMSS.dump. Never prints a password.
set -eu

DIR=${BACKUP_DIR:-/backups}
DB=${PGDATABASE:-relay}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
KEEP_MIN=${BACKUP_KEEP_MIN:-3}
EVERY_H=${BACKUP_INTERVAL_HOURS:-24}
RESTORE_DAYS=${BACKUP_RESTORE_TEST_DAYS:-7}
export PGHOST=${PGHOST:-db} PGUSER=${PGUSER:-postgres}
if [ -z "${PGPASSWORD:-}" ] && [ -r "${PGPASSWORD_FILE:-/run/secrets/db_root}" ]; then
  PGPASSWORD=$(cat "${PGPASSWORD_FILE:-/run/secrets/db_root}")
  export PGPASSWORD
fi

log() { printf '{"t":"%s","task":"backup","level":"%s","msg":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2"; }

newest() { ls -1t "$DIR"/relay-*.dump 2>/dev/null | head -n 1; }

backup_once() {
  mkdir -p "$DIR"
  ts=$(date -u +%Y%m%d-%H%M%S)
  part="$DIR/.relay-$ts.dump.partial"
  trap 'rm -f "$part"' EXIT
  pg_dump --format=custom --compress=6 --file="$part" "$DB"
  # A dump that pg_restore cannot list is useless: check before it replaces anything.
  pg_restore --list "$part" > /dev/null
  mv "$part" "$DIR/relay-$ts.dump"
  trap - EXIT
  log info "backup written relay-$ts.dump ($(du -h "$DIR/relay-$ts.dump" | cut -f1))"
  prune
}

# Delete dumps older than KEEP_DAYS, but always keep the KEEP_MIN newest whatever their age.
prune() {
  keep=$(ls -1t "$DIR"/relay-*.dump 2>/dev/null | head -n "$KEEP_MIN")
  find "$DIR" -maxdepth 1 -name 'relay-*.dump' -mtime +"$KEEP_DAYS" | while read -r f; do
    case "$keep" in *"$f"*) continue ;; esac
    rm -f "$f" && log info "deleted old backup $(basename "$f")"
  done
}

restore_test() {
  f=$(newest)
  [ -n "$f" ] || { log error "restore test: no backup to test"; return 1; }
  scratch=relay_restore_check
  dropdb --if-exists "$scratch"
  createdb "$scratch"
  # Restored, and the tables Relay needs are there with at least one applied migration.
  # (Checked explicitly: this function also runs where `set -e` does not apply.)
  if pg_restore --exit-on-error --no-owner --no-privileges --dbname="$scratch" "$f" &&
    counts=$(psql -v ON_ERROR_STOP=1 -tA -F ' ' -c 'select (select count(*) from schema_migrations), (select count(*) from users), (select count(*) from orgs)' "$scratch") &&
    [ "${counts%% *}" -gt 0 ] 2> /dev/null; then
    set -- $counts
    migrations=$1 users=$2 orgs=$3
    dropdb "$scratch"
    printf 'ok %s %s migrations=%s users=%s workspaces=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename "$f")" "$migrations" "$users" "$orgs" > "$DIR/last-restore-test.txt"
    log info "restore test passed for $(basename "$f"): $migrations migrations, $users users, $orgs workspaces"
  else
    dropdb --if-exists "$scratch"
    printf 'FAILED %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename "$f")" > "$DIR/last-restore-test.txt"
    log error "restore test FAILED for $(basename "$f")"
    return 1
  fi
}

check() {
  [ -n "$(find "$DIR" -maxdepth 1 -name 'relay-*.dump' -mmin -$((EVERY_H * 60 + 120)) 2>/dev/null)" ]
}

case "${1:-loop}" in
  once) backup_once ;;
  restore-test) restore_test ;;
  check) check ;;
  loop)
    log info "backups every ${EVERY_H}h to $DIR, kept ${KEEP_DAYS} days (at least ${KEEP_MIN}), restore test every ${RESTORE_DAYS} days"
    while :; do
      backup_once || log error "backup failed"
      if [ ! -f "$DIR/last-restore-test.txt" ] || [ -n "$(find "$DIR" -maxdepth 1 -name last-restore-test.txt -mtime +$((RESTORE_DAYS - 1)))" ] || grep -q '^FAILED' "$DIR/last-restore-test.txt"; then
        restore_test || true
      fi
      sleep $((EVERY_H * 3600))
    done
    ;;
  *) echo "usage: $0 [once|restore-test|check]" >&2; exit 2 ;;
esac

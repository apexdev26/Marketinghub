#!/bin/sh
# Restore a backup made by scripts/backup.sh into the database at TARGET_DATABASE_URL.
# DESTRUCTIVE for the target: existing objects are dropped and replaced. Practise on a scratch database first:
#   createdb marketinghub_restore_test
#   TARGET_DATABASE_URL=postgresql://user:pass@host:5432/marketinghub_restore_test scripts/restore.sh backups/marketinghub-….dump --yes
set -eu
FILE="${1:?usage: restore.sh <dump file> --yes}"
[ "${2:-}" = "--yes" ] || { echo "Refusing to restore without --yes (this replaces the target database's contents)"; exit 1; }
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL is required (deliberately not DATABASE_URL)}"
URL="$(printf '%s' "$TARGET_DATABASE_URL" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')"
pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$URL" "$FILE"
echo "{\"level\":\"info\",\"msg\":\"restore finished\",\"file\":\"$FILE\"}"
echo "Next: point the app at the restored database, then check /api/health and System Status."

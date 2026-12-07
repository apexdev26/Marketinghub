#!/bin/sh
# Nightly PostgreSQL backup: custom-format dump (compressed, restorable table by table) with retention.
#   DATABASE_URL=postgresql://user:pass@host:5432/marketinghub BACKUP_DIR=/backups KEEP_DAYS=14 scripts/backup.sh
# Uploaded files: back up the S3 bucket with versioning/replication, or the uploads volume with your volume snapshots.
set -eu
: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/marketinghub-$STAMP.dump"

# Prisma URLs may carry ?schema=… which libpq doesn't understand.
URL="$(printf '%s' "$DATABASE_URL" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')"
pg_dump --format=custom --no-owner --no-privileges --file="$FILE.partial" "$URL"
mv "$FILE.partial" "$FILE"
# Sanity check: the archive's table of contents must be readable.
pg_restore --list "$FILE" > /dev/null
echo "{\"level\":\"info\",\"msg\":\"backup written\",\"file\":\"$FILE\",\"bytes\":$(wc -c < "$FILE")}"

find "$BACKUP_DIR" -name 'marketinghub-*.dump' -type f -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/{"level":"info","msg":"old backup removed","file":"/;s/$/"}/'

#!/bin/sh
# Container entrypoint: optionally apply database migrations, then start the app (or run another command).
set -e

if [ "$RUN_MIGRATIONS" = "true" ]; then
  echo "[entrypoint] applying database migrations"
  npx prisma migrate deploy
fi

if [ "$#" -gt 0 ]; then
  exec "$@"
fi
exec node node_modules/next/dist/bin/next start -p "${PORT:-3000}"

#!/usr/bin/env bash
# Deploy or update Orion Paints on the VPS. Run as the orion user from /var/www/orion:
#   deploy/deploy.sh            # pulls main, builds, migrates, reloads with zero downtime
set -Eeuo pipefail
cd "$(dirname "$0")/.."

for f in apps/api/.env apps/admin/.env.local apps/app/.env.local; do
  [[ -f "$f" ]] || { echo "Missing $f (copy it from the matching .env.example and fill it in)" >&2; exit 1; }
done
grep -q '^NODE_ENV=production' apps/api/.env || { echo "apps/api/.env must set NODE_ENV=production" >&2; exit 1; }

git pull --ff-only
npm ci
npm run build -w @orion/api
npm run build -w @orion/admin
npm run build -w @orion/app

# Migrations run before the new code takes traffic; each one runs in its own transaction.
(cd apps/api && node dist/scripts/migrate.js)

if pm2 describe orion-api >/dev/null 2>&1; then
  pm2 reload deploy/ecosystem.config.cjs --update-env
else
  pm2 start deploy/ecosystem.config.cjs
  pm2 save
fi
pm2 status
curl -fsS http://127.0.0.1:3000/api/v1/health && echo " API healthy"

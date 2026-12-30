#!/usr/bin/env bash
# One-time Cloudflare + Supabase setup for Orion Paints. Safe to re-run: each step skips what already exists.
#   1. (no object storage: uploads live in Supabase, table stored_files)
#   2. Hyperdrive "orion-db" → Supabase      (its id is written into apps/api/wrangler.jsonc)
#   3. API secrets (JWT / QR / OTP)          generated here, stored only in Cloudflare and in .env.cloudflare
#   4. Database schema (migrations) and, with --demo, the demo data (demo files go into stored_files)
# Usage: deploy/cloudflare/setup.sh [--demo]
source "$(dirname "$0")/lib.sh"
load_env

echo "== Cloudflare account"
wr api whoami | grep -iE "logged in|account" | head -3

echo "== Hyperdrive"
HD_ID="$(wr api hyperdrive list 2>/dev/null | awk '/orion-db/ {for (i=1;i<=NF;i++) if ($i ~ /^[0-9a-f]{32}$/) print $i}' | head -1)"
if [[ -z "$HD_ID" ]]; then
  HD_ID="$(wr api hyperdrive create orion-db --connection-string="$SUPABASE_DB_URL" --caching-disabled 2>&1 | grep -oE '[0-9a-f]{32}' | head -1)"
fi
[[ -n "$HD_ID" ]] || { echo "Could not create or find the Hyperdrive config" >&2; exit 1; }
# Hyperdrive caches SELECTs for 60 s by default and never clears them on a write, so a saved password, a disabled staff
# account or an approved credit note would keep showing its old state. Every read here must be fresh.
wr api hyperdrive update "$HD_ID" --caching-disabled >/dev/null
sed -i.bak -E "s/\"id\": \"[^\"]*\"/\"id\": \"$HD_ID\"/" "$ROOT/apps/api/wrangler.jsonc" && rm -f "$ROOT/apps/api/wrangler.jsonc.bak"
echo "Hyperdrive $HD_ID"

echo "== API secrets"
for name in JWT_SECRET QR_HMAC_SECRET OTP_SECRET; do
  if ! grep -q "^${name}=" "$CF/.env.cloudflare"; then echo "${name}=$(openssl rand -hex 32)" >> "$CF/.env.cloudflare"; fi
done
set -a; . "$CF/.env.cloudflare"; set +a
# The Worker must exist before secrets can be attached, so deploy once (deploy.sh redeploys later).
wr api deploy >/dev/null
for name in JWT_SECRET QR_HMAC_SECRET OTP_SECRET; do printf '%s' "${!name}" | wr api secret put "$name" >/dev/null; echo "$name set"; done

echo "== Database schema"
(cd "$ROOT/apps/api" && DATABASE_URL="$DB_URL_TLS" npx tsx src/scripts/migrate.ts)

if [[ "${1:-}" == "--demo" ]]; then
  echo "== Demo data"
  # Same QR secret as production, so the demo QR codes verify on the live scanner; demo PDFs go into stored_files.
  (cd "$ROOT/apps/api" && export DATABASE_URL="$DB_URL_TLS" FILE_STORE=database JWT_SECRET QR_HMAC_SECRET OTP_SECRET &&
    npx tsx src/scripts/seed.ts && npx tsx src/scripts/seed-demo.ts && npx tsx src/scripts/seed-phase3.ts)
fi
echo "Setup done. Next: deploy/cloudflare/deploy.sh"

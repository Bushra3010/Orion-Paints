#!/usr/bin/env bash
# Deploy the static UI demo: the HQ portal (orion-hq) and the dealer / painter app (orion-app) as Cloudflare
# Workers that answer from recorded sample data. No API, database or Supabase is involved; nothing is saved.
# Re-record the sample data first if the screens changed:  npx tsx deploy/demo/record-fixtures.mts
source "$(dirname "$0")/lib.sh"
for app in admin app; do
  echo "== $app"
  (cd "$ROOT/apps/$app" && NEXT_PUBLIC_DEMO_STATIC=true npx opennextjs-cloudflare build && npx opennextjs-cloudflare deploy) 2>&1 \
    | grep -E "https://|Uploaded|Deployed|Error|error" || true
done

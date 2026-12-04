#!/usr/bin/env bash
# Build and deploy all three Workers: orion-api, then orion-hq (HQ portal) and orion-app (dealer / painter app)
# pointed at the API's URL. Re-run after every code change.
source "$(dirname "$0")/lib.sh"

echo "== API"
API_URL="$(wr api deploy 2>&1 | tee /dev/stderr | grep -oE 'https://orion-api\.[a-z0-9-]+\.workers\.dev' | head -1)"
[[ -n "$API_URL" ]] || { echo "Could not read the API URL from the deploy output" >&2; exit 1; }
curl -fsS "$API_URL/api/v1/health" >/dev/null && echo "API healthy at $API_URL"

for app in admin app; do
  echo "== $app"
  sed -i.bak -E "s#\"ORION_API_URL\": \"[^\"]*\"#\"ORION_API_URL\": \"$API_URL/api/v1\"#" "$ROOT/apps/$app/wrangler.jsonc" && rm -f "$ROOT/apps/$app/wrangler.jsonc.bak"
  (cd "$ROOT/apps/$app" && NEXT_PUBLIC_DEMO_MODE=true npx opennextjs-cloudflare build && npx opennextjs-cloudflare deploy) 2>&1 | grep -E "https://|Error|error" || true
done
echo "Deployed. URLs are listed above (orion-api, orion-hq, orion-app)."

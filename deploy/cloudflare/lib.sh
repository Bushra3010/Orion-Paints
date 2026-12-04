# Shared helpers for the Cloudflare scripts (sourced, not run).
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CF="$ROOT/deploy/cloudflare"
# Wrangler needs Node 22+; use ~/.local/node22 when the default node is older.
if [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 && -x "$HOME/.local/node22/bin/node" ]]; then
  export PATH="$HOME/.local/node22/bin:$PATH"
fi
wr() { (cd "$ROOT/apps/$1" && shift && npx wrangler "$@"); }
load_env() {
  [[ -f "$CF/.env.cloudflare" ]] || { echo "Missing deploy/cloudflare/.env.cloudflare (copy .env.cloudflare.example)" >&2; exit 1; }
  set -a; . "$CF/.env.cloudflare"; set +a
  [[ "${SUPABASE_DB_URL:-}" == postgres* && "$SUPABASE_DB_URL" != *YOUR_DB_PASSWORD* ]] || { echo "Set SUPABASE_DB_URL in deploy/cloudflare/.env.cloudflare" >&2; exit 1; }
  # Local scripts (migrations, seeds) talk to Supabase over TLS; libpq-style sslmode=require (encrypted, no CA pinning).
  case "$SUPABASE_DB_URL" in *\?*) DB_URL_TLS="$SUPABASE_DB_URL&sslmode=require&uselibpqcompat=true" ;; *) DB_URL_TLS="$SUPABASE_DB_URL?sslmode=require&uselibpqcompat=true" ;; esac
  export DB_URL_TLS
}

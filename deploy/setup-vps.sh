#!/usr/bin/env bash
# One-time setup of a fresh Hostinger KVM 2 (Ubuntu 22.04 / 24.04) for Orion Paints (PRD §9.1).
# Run as root:  bash deploy/setup-vps.sh
# It installs Node.js 20, PostgreSQL 16 (bound to 127.0.0.1), Nginx, Certbot and PM2, opens only ports 22/80/443,
# and creates the "orion" user, database and directories. It does not deploy code (see deploy/deploy.sh).
set -Eeuo pipefail

APP_DIR=/var/www/orion
DB_NAME=orion_paints_db
DB_USER=orion_admin

[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "== Base packages"
apt-get update -y
apt-get install -y ca-certificates curl gnupg git ufw nginx certbot python3-certbot-nginx rclone

echo "== Node.js 20 LTS (NodeSource)"
if ! command -v node >/dev/null || [[ "$(node -v)" != v20* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
npm install -g pm2

echo "== PostgreSQL 16 (PGDG)"
if ! command -v psql >/dev/null; then
  install -d /usr/share/postgresql-common/pgdg
  curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(. /etc/os-release && echo "$VERSION_CODENAME")-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list
  apt-get update -y
  apt-get install -y postgresql-16
fi
# Listen on localhost only; never exposed publicly.
sed -i "s/^#\?listen_addresses.*/listen_addresses = 'localhost'/" /etc/postgresql/16/main/postgresql.conf
systemctl restart postgresql

echo "== Database role and database"
if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}'" | grep -q 1; then
  DB_PASS="$(openssl rand -hex 24)"
  # CREATEDB lets the nightly backup restore into a scratch database to verify itself.
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE ROLE ${DB_USER} LOGIN CREATEDB PASSWORD '${DB_PASS}'"
  sudo -u postgres createdb -O "$DB_USER" "$DB_NAME"
  echo
  echo "  Database password for ${DB_USER} (put it in apps/api/.env DATABASE_URL and deploy/backup.env; shown once):"
  echo "  ${DB_PASS}"
  echo
fi

echo "== App user and directories"
id orion >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash orion
install -d -o orion -g orion -m 755 "$APP_DIR"
install -d -o orion -g orion -m 750 /var/www/orion-uploads   # PRD §9.2: private uploads outside any web root
install -d -o orion -g orion -m 700 /var/backups/orion
install -d -o orion -g orion -m 755 /var/log/orion

echo "== Firewall: SSH, HTTP, HTTPS only"
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "== Nginx"
rm -f /etc/nginx/sites-enabled/default
echo "Copy deploy/nginx/orion.conf to /etc/nginx/sites-available/orion and deploy/nginx/orion-proxy.conf to"
echo "/etc/nginx/snippets/, enable the site, then run certbot (commands in the README)."

echo "Done. Next: clone the repo into ${APP_DIR} as the orion user and run deploy/deploy.sh."

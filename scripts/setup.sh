#!/bin/sh
# First step of self-hosting (docs/self-hosting.md): writes .env with fresh
# secrets. Needs openssl only. Never touches an existing .env.
#
#   ./scripts/setup.sh                              http://localhost:3000
#   ./scripts/setup.sh https://kanban.example.org   behind your HTTPS proxy
set -eu
cd "$(dirname "$0")/.."
url=${1:-http://localhost:3000}

case $url in
  https://* | http://localhost | http://localhost:* | http://127.0.0.1:*) ;;
  *)
    echo "The address must start with https:// (or be http://localhost): sign-in needs it." >&2
    exit 1
    ;;
esac
if [ -e .env ]; then
  echo ".env already exists: nothing changed. Its secrets open your data, keep them." >&2
  exit 1
fi

# Generated here and now: gitleaks takes the longer form for a stored value
secret=$(openssl rand -hex 32)
umask 077
cat > .env <<END
# Made by scripts/setup.sh. Keep a copy of this file away from this machine:
# without TASKS_ENCRYPTION_KEY, neither the tasks nor their backups can be read.
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=docker-compose.yml:docker-compose.selfhost.yml

BETTER_AUTH_URL=${url%/}
# The port on this machine. Only this machine can reach it: put an HTTPS proxy in front.
KANBAN_PORT=3000

BETTER_AUTH_SECRET=$secret
TASKS_ENCRYPTION_KEY=$(openssl rand -base64 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
APP_DB_PASSWORD=$(openssl rand -hex 24)

# Optional: without it, no email is sent. See "Email" in docs/self-hosting.md.
SMTP_HOST=
SMTP_PORT=
SMTP_USER=
SMTP_PASSWORD=
EMAIL_FROM=
END
echo ".env written. Copy it somewhere safe, then: docker compose up -d --build --wait"

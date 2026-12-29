#!/usr/bin/env bash
# CI: someone outside our infrastructure hosts the app, then loses the server.
# Follows docs/self-hosting.md and docs/restore.md; keep them in step.
#
# Works on the archive of a release, in an empty folder. The image is the one of
# this commit, under the published name: built here, or given in TEST_IMAGE.
set -euo pipefail
api=http://localhost:3000
work=$(mktemp -d)
published=ghcr.io/philippe-arnd/kanbanvibecoded:latest
finish() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then docker compose logs --tail 80 || true; fi
  docker compose down -v > /dev/null 2>&1 || true
  exit "$rc"
}
trap finish EXIT

echo '::group::Image and archive'
if [ -n "${TEST_IMAGE:-}" ]; then docker tag "$TEST_IMAGE" "$published"; else docker build -t "$published" .; fi
mirror=$PWD/scripts/kanban-mirror.mjs
./scripts/bundle.sh "$work/kanban-selfhost.tar.gz"
mkdir "$work/kanban" && cd "$work/kanban"
tar -xzf "$work/kanban-selfhost.tar.gz"
echo '::endgroup::'

echo '::group::Set up and start'
if ./scripts/setup.sh http://localhost:3000 --with-https 2> /dev/null; then echo 'HTTPS on http://'; exit 1; fi
./scripts/setup.sh
if ./scripts/setup.sh 2> /dev/null; then echo 'setup.sh overwrote .env'; exit 1; fi
docker compose up -d --wait
echo '::endgroup::'

echo 'Row level security applies to the app role'
docker compose logs app | grep -q 'DML granted to app role "kanban_app"'
if docker compose logs app | grep -q 'WARNING: the app role'; then exit 1; fi

echo 'First account, without email'
docker compose exec -T app node scripts/create-user.js me@example.org > "$work/account"
password=$(sed -n 's/^Password: //p' "$work/account")
if docker compose exec -T app node scripts/create-user.js me@example.org 2> /dev/null; then exit 1; fi
sign_in() {
  curl -fsS -o /dev/null -c "$work/cookies" -H 'Content-Type: application/json' \
    -d "{\"email\":\"me@example.org\",\"password\":\"$password\"}" "$api/api/auth/sign-in/email"
}
sign_in

echo 'Import a file from another instance, read it back with a token'
cat > "$work/board.json" << 'END'
{
  "format": "kanban-export", "version": 1, "exportedAt": "2026-12-29T10:00:00.000Z", "appVersion": "ci",
  "tasks": [
    { "id": "11111111-1111-4111-8111-111111111111", "title": "From elsewhere é 🥖", "columnId": "today",
      "type": "pro", "completed": false, "position": 1, "createdAt": null,
      "subtasks": [{ "id": "a", "title": "step", "completed": true }] }
  ],
  "unreadable": []
}
END
curl -fsS -b "$work/cookies" -H 'Content-Type: application/json' --data-binary @"$work/board.json" \
  "$api/api/v1/import" | jq -e '.added == 1' > /dev/null
token=$(curl -fsS -b "$work/cookies" -H 'Content-Type: application/json' \
  -d '{"name":"ci","access":"read","expiresInDays":1}' "$api/api/v1/tokens" | jq -r .token)
KANBAN_URL=$api KANBAN_TOKEN=$token KANBAN_DIR="$work/mirror" node "$mirror"
jq -e --slurpfile given "$work/board.json" '.tasks == $given[0].tasks' "$work/mirror/board.json" > /dev/null

echo 'A forgotten password'
docker compose exec -T app node scripts/create-user.js me@example.org --new-password > "$work/account"
password=$(sed -n 's/^Password: //p' "$work/account")
sign_in

echo 'Back up, then prove that the backup restores'
docker compose exec -T postgres pg_dump -U postgres -Fc kanban_prod > "$work/kanban.dmp"
sed -n 's/^TASKS_ENCRYPTION_KEY=//p' .env > "$work/key"
KANBAN_IMAGE=$(docker compose images app --format json | jq -r '.[0] | .Repository + ":" + .Tag')
export KANBAN_IMAGE
KANBAN_KEY_FILE="$work/key" ./scripts/restore-test.sh "$work/kanban.dmp" | tee "$work/result"
grep -q '1 accounts, 1 tasks, all readable' "$work/result"

must_fail() { # <why> <key file> <dump>
  if KANBAN_KEY_FILE=$2 ./scripts/restore-test.sh "$3" > "$work/result" 2>&1; then
    echo "The restore test passed with $1"; exit 1
  fi
  grep -q 'RESTORE TEST FAILED' "$work/result" || { cat "$work/result"; exit 1; }
  if grep -q 'elsewhere' "$work/result"; then echo 'It printed content'; exit 1; fi
  echo "With $1: $(grep 'RESTORE TEST FAILED' "$work/result")"
}
openssl rand -base64 32 > "$work/other-key"
must_fail 'the wrong key' "$work/other-key" "$work/kanban.dmp"
size=$(stat -c %s "$work/kanban.dmp")
head -c $((size * 3 / 4)) "$work/kanban.dmp" > "$work/cut.dmp"
must_fail 'a truncated dump' "$work/key" "$work/cut.dmp"
if docker ps -a --format '{{.Names}}' | grep -q kanban-restore-test; then echo 'Something was left'; exit 1; fi

echo 'Real restore, after losing the database'
docker compose stop app > /dev/null
docker compose rm -sf postgres > /dev/null
docker volume rm "$(docker volume ls -q | grep postgres19_data)" > /dev/null
docker compose up -d --wait postgres
docker compose exec -T postgres psql -q -U postgres -d kanban_prod -c 'CREATE ROLE kanban_app LOGIN'
docker compose exec -T postgres pg_restore -U postgres -d kanban_prod --exit-on-error < "$work/kanban.dmp"
app_password=$(sed -n 's/^APP_DB_PASSWORD=//p' .env)
docker compose exec -T postgres psql -q -U postgres -d kanban_prod \
  -c "ALTER ROLE kanban_app PASSWORD '$app_password'"
docker compose up -d --wait
curl -fsS -H "Authorization: Bearer $token" "$api/api/v1/tasks" |
  jq -e '.items[0].title == "From elsewhere é 🥖"' > /dev/null
echo 'Everything is back.'

echo 'On a bare server: the HTTPS proxy comes with it'
docker compose down -v > /dev/null 2>&1
rm .env
# Caddy signs *.localhost itself: no real certificate asked from here
./scripts/setup.sh https://kanban.localhost --with-https
echo 'FIRST_USER_EMAIL=me@example.org' >> .env
echo "FIRST_USER_PASSWORD=$password" >> .env
docker compose up -d --wait
through_caddy=(--resolve kanban.localhost:443:127.0.0.1 --resolve kanban.localhost:80:127.0.0.1)
curl -fsSk --retry 10 --retry-all-errors --retry-delay 1 "${through_caddy[@]}" \
  https://kanban.localhost/api/health > /dev/null
curl -sS -o /dev/null -w '%{redirect_url}' "${through_caddy[@]}" http://kanban.localhost/ |
  grep -q '^https://kanban.localhost'
# The first account, made without a terminal, signs in with a secure cookie
curl -fsSk -o /dev/null -D "$work/headers" "${through_caddy[@]}" \
  -H 'Content-Type: application/json' -H 'Origin: https://kanban.localhost' \
  -d "{\"email\":\"me@example.org\",\"password\":\"$password\"}" \
  https://kanban.localhost/api/auth/sign-in/email
grep -qi '^set-cookie: __Secure-.*Secure' "$work/headers"
echo 'Signed in over HTTPS.'

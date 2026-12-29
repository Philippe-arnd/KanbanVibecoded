#!/usr/bin/env bash
# Proves that a backup can be restored: into a throwaway database, never a real
# one. Nothing of it is left afterwards, also on failure. See docs/restore.md.
#
#   KANBAN_KEY_FILE=/path/to/key ./scripts/restore-test.sh backup.dmp
#
# The key file holds TASKS_ENCRYPTION_KEY, from the copy kept AWAY from the
# server: after a disaster, that copy is all you would have.
set -euo pipefail

dump=${1:-}
key_file=${KANBAN_KEY_FILE:-}
postgres_image=${POSTGRES_IMAGE:-postgres:19-alpine}
app_role=${APP_ROLE:-kanban_app}
owner_role=${OWNER_ROLE:-postgres}

if [ ! -f "$dump" ] || [ ! -f "$key_file" ]; then
  echo "Usage: KANBAN_KEY_FILE=<file holding the key> $0 <dump made by pg_dump -Fc>" >&2
  exit 2
fi
if ! [[ $app_role =~ ^[a-z_][a-z0-9_]*$ && $owner_role =~ ^[a-z_][a-z0-9_]*$ ]]; then
  echo "APP_ROLE or OWNER_ROLE is not a role name." >&2
  exit 2
fi

cd "$(dirname "$0")/.." && root=$PWD && cd - > /dev/null
started=$SECONDS
name="kanban-restore-test-$$"
work=$(mktemp -d)
# shellcheck disable=SC2329 # called by the trap
clean_up() {
  docker rm -f -v "$name" > /dev/null 2>&1 || true
  docker network rm "$name" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap clean_up EXIT
trap 'exit 130' INT TERM

# In memory and on its own network without access to the outside: no copy of the
# data on the disk, and no way to reach a real database.
docker network create --internal "$name" > /dev/null
docker run -d --name "$name" --network "$name" --network-alias db \
  --tmpfs /var/lib/postgresql -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=restored \
  "$postgres_image" > /dev/null
ready=
for _ in $(seq 60); do
  # Over TCP: the image's own set-up phase only listens on the socket
  if docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres -d restored; then
    ready=1
    break
  fi
  sleep 1
done
[ -n "$ready" ] || { echo "RESTORE TEST FAILED: the test database did not start." >&2; exit 1; }

# A dump holds no roles: without them, pg_restore stops on its grants. The owner
# is only missing when the backup comes from a managed database.
docker exec "$name" psql -q -U postgres -d restored -v ON_ERROR_STOP=1 \
  -c "CREATE ROLE \"$app_role\" LOGIN"
if [ "$owner_role" != postgres ]; then
  docker exec "$name" psql -q -U postgres -d restored -v ON_ERROR_STOP=1 \
    -c "CREATE ROLE \"$owner_role\""
fi
if ! docker exec -i "$name" pg_restore -U postgres -d restored --no-owner --exit-on-error < "$dump" \
  2> "$work/errors"; then
  # The first line only: the next ones can quote the data
  echo "RESTORE TEST FAILED: this dump cannot be restored. $(head -n 1 "$work/errors" | cut -c1-200)" >&2
  exit 1
fi

# The check runs in the app's image, which has the code and its dependencies
image=${KANBAN_IMAGE:-}
if [ -z "$image" ] && [ -e "$root/Dockerfile" ]; then
  image=kanban-restore-check
  docker build -q -t "$image" "$root" > /dev/null
fi
image=${image:-ghcr.io/philippe-arnd/kanbanvibecoded:latest}
(umask 077 && printf 'TASKS_ENCRYPTION_KEY=%s\n' "$(tr -d '[:space:]' < "$key_file")" > "$work/env")
docker run --rm --network "$name" --env-file "$work/env" \
  -e RESTORED_DATABASE_URL=postgresql://postgres@db:5432/restored \
  "$image" node scripts/check-restore.js
echo "Restore test passed in $((SECONDS - started)) s."

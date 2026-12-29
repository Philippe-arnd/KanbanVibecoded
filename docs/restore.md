# Restore a backup

You need two things: **the dump** (`.dmp`) and **the key** (`TASKS_ENCRYPTION_KEY`). Without the key the tasks cannot be read. Take a breath: nothing here changes the backup.

## The server is lost: bring everything back

On a new machine with Docker, in a folder made as in [Self-hosting, step 1](self-hosting.md#1-start) (or a clone of this repository):

1. Put your saved `.env` in the folder. No `.env` left, but you have the key? Run `./scripts/setup.sh`, then replace `TASKS_ENCRYPTION_KEY` in it with yours.
2. Start an empty database and create the app's role, which dumps do not contain:

```bash
docker compose up -d --wait postgres
docker compose exec -T postgres psql -U postgres -d kanban_prod \
  -c "CREATE ROLE kanban_app LOGIN PASSWORD '<APP_DB_PASSWORD from .env>'"
```

3. Load the dump:

```bash
docker compose exec -T postgres pg_restore -U postgres -d kanban_prod --exit-on-error < kanban.dmp
```

4. Start the app: `docker compose up -d --wait` (with `--build` in a clone). It refuses to start if the key is not the right one.
5. Sign in and look at your board.

Do this into an empty database only. If step 3 fails halfway, remove the volume (`docker compose down -v` **deletes this machine's database**) and start again from step 2.

### Without Compose

On a platform or a managed Postgres, the steps are the same: create an empty database of the same major version, create the role `kanban_app` with the password found in `DATABASE_URL`, load the dump with `pg_restore` or your platform's import, point `DATABASE_URL` and `ADMIN_DATABASE_URL` at it, redeploy.

## Test a backup

A backup counts once it has been restored. This restores a dump into a throwaway database, checks it, and removes everything:

```bash
KANBAN_KEY_FILE=~/kanban-key ./scripts/restore-test.sh kanban.dmp
```

The file holds the key alone. **Take it from the copy you keep away from the server**, not from the server: that copy is what a disaster would leave you with, so it is the one to test.

A backup from a managed database: add `OWNER_ROLE=<the role in ADMIN_DATABASE_URL>` in front, unless it is `postgres`.

It checks that the dump loads, that row level security is there, and that every task opens with the key. It prints counts only, never a title, and exits with an error otherwise. It never touches an existing database: it starts its own, in memory, on a network without access to anything else.

Do it every month, and before each new major version of Postgres. CI runs the same command on fake data at each change, including with a wrong key and a truncated dump. Real dumps and keys never go to GitHub.

| Date       | Backup  | Result                                                           |
| ---------- | ------- | ---------------------------------------------------------------- |
| 2026-12-19 | S3 copy | Every task decrypted, by hand into Postgres 17, before this tool |

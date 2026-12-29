# Host it yourself

You need a machine with Docker (Compose 2.24 or later), `git` and `openssl`. No mail server, no account anywhere. CI follows the Compose steps from a clean clone, so they work as written.

No machine of your own, or a Postgres already? Go to [On a platform, or with your own Postgres](#on-a-platform-or-with-your-own-postgres).

## 1. Start

```bash
git clone https://github.com/Philippe-arnd/KanbanVibecoded.git && cd KanbanVibecoded
./scripts/setup.sh                 # or: ./scripts/setup.sh https://kanban.example.org
docker compose up -d --build --wait
```

`setup.sh` writes `.env` with fresh secrets. **Copy that file somewhere away from this machine now.** Without its `TASKS_ENCRYPTION_KEY`, neither your tasks nor your backups can be read, by anyone.

## 2. Create your account

```bash
docker compose exec app node scripts/create-user.js you@example.org
```

It prints a password, once. Open http://localhost:3000, sign in, and change it in Settings, Password. Password forgotten? Same command with `--new-password`.

## 3. Open it to your other devices

The app only answers on `127.0.0.1`, port `KANBAN_PORT`. To reach it from elsewhere, put a reverse proxy that handles HTTPS in front, on the same machine. With Caddy, this is the whole configuration:

```
kanban.example.org {
  reverse_proxy 127.0.0.1:3000
}
```

`BETTER_AUTH_URL` in `.env` must be the exact address people type, with `https://`. After a change: `docker compose up -d`.

## On a platform, or with your own Postgres

Anything that builds a `Dockerfile` and keeps a container running will do: Coolify (what runs our own instance), Dokploy, CapRover, Railway, Render, Fly.io, plain `docker run`… The container keeps nothing on its disk: everything is in Postgres.

| Setting           | Value                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| Build             | The `Dockerfile` at the root, no argument needed                                                         |
| Port              | `3000`, or what `SERVER_PORT` or `PORT` says                                                             |
| Health check      | `GET /api/health`: 200 once the app and its database answer. Host `127.0.0.1`, not `localhost`, if asked |
| Time to stop      | 30 seconds after `SIGTERM`: the app finishes the requests in flight                                      |
| Proxy             | HTTPS, and one proxy in front of the app                                                                 |
| Copies of the app | One. Two at the same time during an update is fine                                                       |
| Database          | Postgres 19 is what we test and run                                                                      |

And these variables, all required:

| Variable               | Value                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| `DATABASE_URL`         | `postgresql://kanban_app:<a new password>@<host>:5432/<database>`: the app's restricted role |
| `ADMIN_DATABASE_URL`   | Same host and database, with the role that owns the database: migrations                     |
| `BETTER_AUTH_URL`      | The exact address people type, with `https://`                                               |
| `BETTER_AUTH_SECRET`   | `openssl rand -hex 32`                                                                       |
| `TASKS_ENCRYPTION_KEY` | `openssl rand -base64 32`. **Keep a copy elsewhere**: nothing can be read without it         |

You do not create the `kanban_app` role: the first start does, with the password in `DATABASE_URL`. If a setting is missing or wrong, the app stops at once and its log lists all of them.

**First account.** With a terminal in the container: `node scripts/create-user.js you@example.org`. Without one: set `FIRST_USER_EMAIL` and `FIRST_USER_PASSWORD` (8 characters or more), start, sign in, change the password, then remove both variables.

### A managed database

- The role in `ADMIN_DATABASE_URL` must own the database and be allowed to create roles. It does not need to be a superuser. If it cannot create roles, create `kanban_app` yourself (`LOGIN`, with a password), then start.
- Two different roles are needed. With the same one in both variables, the app refuses to start, unless that role is a superuser: row level security then protects nothing.
- TLS: add `?sslmode=verify-full` to both addresses. If your provider signs with its own authority, put its certificate in the container and add `&sslrootcert=/path/to/ca.pem`.
- Use the direct address for `ADMIN_DATABASE_URL`, not a connection pooler. Both must name the same host for the role to be created for you; otherwise, create it yourself.

## Email

Without `SMTP_HOST`, no email is sent. People who use the sign-up page then get no confirmation link and stay out until you run `create-user.js` with their address: nobody gets in without you.

To let people sign up alone and reset their password, fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `EMAIL_FROM` (a sender your mail server accepts) in `.env`, then `docker compose up -d`. Emails are confirmed as soon as SMTP is set; there is no option to skip that.

## Back up

```bash
docker compose exec -T postgres pg_dump -U postgres -Fc kanban_prod > kanban-$(date +%F).dmp
```

Run it every day (cron) and copy the file to another machine. Keep the encryption key somewhere else than the backups: together, they open everything. [Test and restore a backup](restore.md).

Each person can also keep [a readable copy of their own board](mirror.md), without you.

## Upgrade

Read the [release notes](https://github.com/Philippe-arnd/KanbanVibecoded/releases), back up, then:

```bash
git pull
docker compose up -d --build --wait
```

The database is migrated at start. A new major version of Postgres is the exception: the release notes say so, and you go through a backup and a restore.

## Move in or out

Export from one instance (Settings, Your data, Export my board) and import the file in the other. It works both ways between `kanban.philapps.com` and yours. Your account, API tokens and trash do not follow; the tasks do.

## Statistics

None. Without `VITE_OPENLENS_HOST` and `VITE_OPENLENS_KEY`, the app contains no analytics and calls no other server.

## If you change the code

The license is AGPL-3.0: people who use your changed version over a network must be able to get its source. Set `VITE_SOURCE_URL` to where it is, and rebuild.

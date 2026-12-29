# Host it yourself

You need a machine with Docker (Compose 2.24 or later), `git` and `openssl`. No mail server, no account anywhere. CI follows this page from a clean clone, so it works as written.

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

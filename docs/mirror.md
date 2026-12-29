# Keep a copy of your board, automatically

An export button only helps if someone clicked it in time. `scripts/kanban-mirror.mjs` fetches your board on a schedule and writes it to a folder you control: a disk, a synced folder, a Git repository, a mounted bucket.

Your machine fetches the copy. The server never stores the address or the keys of your storage.

## What you get

| File                      | Content                                                                 |
| ------------------------- | ----------------------------------------------------------------------- |
| `board.json`              | The whole board. Import it in any instance: Settings, Your data, Import |
| `pro.md`, `perso.md`      | The same, to read: columns, checkboxes, subtasks                        |
| `history/YYYY-MM-DD.json` | One dated copy per day the board changed, the last 30 by default        |

- **No change, nothing written.** Two runs in a row leave the same files.
- **A failure keeps the previous copy**, says why, and exits with code 1. Files are replaced in one step, never half-written.
- **A bad deletion does not wipe the copy**: that morning's dated copy still has the tasks.

The files are not encrypted. They are only readable by the user running the script; choose the folder accordingly.

## Set it up

1. In the app: Settings, API tokens. Create a token that can **read**.
2. Copy `scripts/kanban-mirror.mjs` to your machine. It needs Node.js 20 or later and nothing else.
3. Put the token in a file that only you can read. Never pass it on the command line, where other users of the machine can see it.

```bash
mkdir -p ~/.config/kanban && chmod 700 ~/.config/kanban
(umask 077 && cat > ~/.config/kanban/token)   # paste the token, Enter, then Ctrl-D
```

4. Try it:

```bash
KANBAN_URL=https://kanban.example.org \
KANBAN_TOKEN_FILE=~/.config/kanban/token \
KANBAN_DIR=~/kanban-mirror \
node kanban-mirror.mjs
```

`KANBAN_KEEP=90` keeps more dated copies.

## Every hour with cron

```cron
17 * * * * KANBAN_URL=https://kanban.example.org KANBAN_TOKEN_FILE=$HOME/.config/kanban/token KANBAN_DIR=$HOME/kanban-mirror node $HOME/bin/kanban-mirror.mjs >/dev/null
```

Errors go to the mail cron sends you, if your machine sends mail.

## Every hour with systemd

`~/.config/systemd/user/kanban-mirror.service`:

```ini
[Unit]
Description=Copy my Kanban board

[Service]
Type=oneshot
Environment=KANBAN_URL=https://kanban.example.org
Environment=KANBAN_TOKEN_FILE=%h/.config/kanban/token
Environment=KANBAN_DIR=%h/kanban-mirror
ExecStart=/usr/bin/env node %h/bin/kanban-mirror.mjs
```

`~/.config/systemd/user/kanban-mirror.timer`:

```ini
[Unit]
Description=Copy my Kanban board every hour

[Timer]
OnCalendar=hourly
RandomizedDelaySec=10min
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl --user enable --now kanban-mirror.timer
systemctl --user list-units --failed     # shows it when the last run failed
```

A token with an expiry stops working on that day: the run then fails and says so. Create a new token and replace the file.

## Get your board back

In any instance: Settings, Your data, Import a file, and choose `board.json` or a dated copy. Tasks already there are skipped, nothing is replaced.

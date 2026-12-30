<p align="center">
  <img src="client/public/favicon.svg" width="80" height="80" alt="Kanban Logo" />
</p>

<h1 align="center">Kanban Vibecodé</h1>

<p align="center">
  A time-based Kanban app with dual Pro / Personal workspaces, task encryption at rest,<br/>
  and a retro Neo-brutalism aesthetic.
</p>

<p align="center">
  <a href="https://github.com/Philippe-arnd/KanbanVibecoded/actions/workflows/ci.yml">
    <img alt="CI" src="https://github.com/Philippe-arnd/KanbanVibecoded/actions/workflows/ci.yml/badge.svg" />
  </a>
  <a href="https://github.com/Philippe-arnd/KanbanVibecoded/actions/workflows/docker-validation.yml">
    <img alt="Docker Validation" src="https://github.com/Philippe-arnd/KanbanVibecoded/actions/workflows/docker-validation.yml/badge.svg" />
  </a>
  <a href="https://github.com/Philippe-arnd/KanbanVibecoded/releases">
    <img alt="Latest Release" src="https://img.shields.io/github/v/tag/Philippe-arnd/KanbanVibecoded?label=release&color=blue" />
  </a>
</p>

---

## ✨ Features

- **Time-based columns** — Today, Tomorrow, This Week, This Month, Later
- **Dual workspace** — Pro (Indigo) and Personal (Emerald) modes, instantly switchable
- **Drag & drop** — fluid reordering powered by `@dnd-kit`
- **Undo instead of confirm** — deleting a task or clearing a column shows a toast with Undo
- **Encryption at rest** — task titles stored with AES-256-GCM, one key per user derived from `TASKS_ENCRYPTION_KEY` (server-side, never sent to the browser)
- **RLS isolation** — PostgreSQL Row Level Security enforces per-user data boundaries at the database level
- **Open to agents and scripts** — connect claude.ai or another assistant in one click (MCP), with the board drawn in the conversation; documented API with personal tokens; read-only if you like, an activity log, and a 30-day trash to undo what they did
- **Bring your own front-end** — the official app uses the public API and nothing else; so can yours
- **No lock-in** — export and import in an open format, automatic mirror to your own disk, self-hosting, account deletion that leaves nothing behind
- **Private by default** — anonymous statistics on our instance, none on yours. [What is collected](https://kanban.philapps.com/privacy)
- **K-Liwy 📎** — Pixel Art retro assistant that analyses your productivity
- **PWA** — installable on mobile and desktop; the app shell loads offline (service worker)
- **Runs anywhere Docker does** — one container and a Postgres, with a health check, versioned migrations at start and a graceful stop, ready for rolling updates

---

## 🛠️ Stack

| Layer         | Technology                                |
| ------------- | ----------------------------------------- |
| 🖥️ Frontend   | React 19 + Vite, Tailwind CSS 4, @dnd-kit |
| ⚙️ Backend    | Node.js + Express 5                       |
| 🗄️ Database   | PostgreSQL + Drizzle ORM + RLS            |
| 🔐 Auth       | Better Auth + Nodemailer (SMTP)           |
| 🐳 Deployment | Docker: Compose, or any container host    |
| 🔄 CI/CD      | GitHub Actions                            |

---

## 🚪 Your data, your tools

| You want to                         | Read                                                  |
| ----------------------------------- | ----------------------------------------------------- |
| Connect an AI agent, or use the API | [API guide](docs/api.md), also at `/llms.txt`         |
| Build another view of your board    | [Build your own front-end](docs/build-a-front-end.md) |
| Keep a copy on your own machine     | [Automatic mirror](docs/mirror.md)                    |
| Host it yourself                    | [Self-hosting](docs/self-hosting.md)                  |
| Test or restore a backup            | [Restore](docs/restore.md)                            |
| Read or write an export file        | [JSON Schema](docs/board-file.schema.json)            |

---

## 🚀 Getting Started

**Look around in one minute** (Node.js 26, no Docker, no settings, fake data in memory):

```bash
npm ci
npm run sandbox
```

**Run it for real** (Docker, nothing to build):

```bash
mkdir kanban && cd kanban
curl -fsSL https://github.com/Philippe-arnd/KanbanVibecoded/releases/latest/download/kanban-selfhost.tar.gz | tar -xz
./scripts/setup.sh
docker compose up -d --wait
docker compose exec app node scripts/create-user.js you@example.org
```

More in [Self-hosting](docs/self-hosting.md): HTTPS, email, backups, upgrades.

### ⚡ Local development (hot reload)

```bash
cp .env.example .env   # DATABASE_URL, ADMIN_DATABASE_URL, BETTER_AUTH_SECRET, TASKS_ENCRYPTION_KEY
npm install
npm run dev            # Vite (5173) + Express (3000), needs a Postgres
```

---

## 🧪 Testing

```bash
npm test                              # Vitest unit & integration tests
npm run test:coverage                 # With coverage report
node --test server/tests/test-rls.js  # RLS isolation tests (needs a Postgres, see CLAUDE.md)
```

---

## 🔄 CI/CD

| Workflow               | Trigger                                  | Purpose                                                        |
| ---------------------- | ---------------------------------------- | -------------------------------------------------------------- |
| Build check            | Push to main/dev                         | Build only                                                     |
| CI                     | PR → main / dev                          | All the checks below, ending with `gate`                       |
| Security & Performance | In CI                                    | Secret scan, SAST, bundle size                                 |
| Dependency Review      | In CI                                    | CVE and license compliance                                     |
| Self-hosting           | In CI                                    | Follows the self-hosting and restore guides in an empty folder |
| Docker Validation      | In CI (Docker files), main, release tags | Docker build + Trivy CVE scan + SBOM + health check            |
| Auto Merge             | All checks green                         | Squash merge                                                   |
| OpenLens release       | Merge to main                            | Records the release in OpenLens (comparison, notes)            |
| Weekly pipeline        | Sundays 03:00 UTC                        | Full PR pipeline on `main`, Docker via compose                 |
| Release                | Manual dispatch                          | Tag `YYYY.MM.DD` + changelog + GitHub release + Docker image   |

---

## ☁️ Deployment

| You have                                              | Use                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A machine with Docker                                 | [Docker Compose](docs/self-hosting.md#1-start): app and database, secrets made for you, HTTPS if you want it |
| A platform that runs containers (Coolify, Dokploy, …) | [The image or the Dockerfile, and a Postgres](docs/self-hosting.md#on-a-platform-or-with-your-own-postgres)  |
| A managed Postgres                                    | [The same, with two database roles](docs/self-hosting.md#a-managed-database)                                 |

Whatever you choose: serve it over `https://` (sign-in needs it), and keep a copy of `TASKS_ENCRYPTION_KEY` away from the server.

---

## 📄 License

[GNU AGPL-3.0](LICENSE). You can run, change and share it. If you offer a changed version over a network, you must offer its source too: set `VITE_SOURCE_URL` so that the link in the app points to it. Releases before 2026-12-29 were published under the MIT licence and stay available under it.

[Contributing](CONTRIBUTING.md) · [Report a security flaw](SECURITY.md) · [What we learned](docs/lessons.md)

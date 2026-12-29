# Contributing

Bug reports, ideas and code are welcome. For a flaw that could put users at risk, read [SECURITY.md](SECURITY.md) first.

## Propose a change

1. For anything larger than a fix, open an issue first, so that nobody builds something that will not be merged.
2. Branch from `main`, and open a **draft** pull request. A green pull request that is not a draft is merged and deployed automatically.
3. Every check must pass. `gate` sums them up.

## Run it

```bash
npm install
npm run dev     # needs a Postgres and a .env: see .env.example
```

The README describes the Docker stack, which brings its own database.

## Test it

```bash
npm test            # server and client, no database to install
npm run lint
npm run build
npm run docs:generate   # after changing the board file or the API
```

Row level security is tested on a real Postgres by CI (`node --test server/tests/test-rls.js`).

## Conventions

- JavaScript (ESM), no TypeScript. Prettier decides the format: `npm run format`.
- Schema changes: edit `server/db/schema.js`, run `npm run db:generate`, commit the SQL. Migrations only add: the previous version is still running while a new one starts.
- Never log, report or show the text of a user's tasks. Counts only.
- What is collected about usage and what the privacy page says change together.

[CLAUDE.md](CLAUDE.md) holds the detailed notes on the architecture. It is written for coding agents and useful to people too.

## Licence

The project is under the [GNU AGPL-3.0](LICENSE). By contributing, you agree that your contribution is published under the same licence.

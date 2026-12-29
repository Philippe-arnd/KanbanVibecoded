# GitHub Actions Workflows

Jobs live in [reusable-workflow-vibecoded](https://github.com/Philippe-arnd/reusable-workflow-vibecoded), called at `@v1`. No workflow deploys: Coolify builds the `Dockerfile` on every merge to `main`.

```
PR → CI (pr-validation, security-performance, dependency-review, api-contract, docker-validation, self-host) → gate → Auto Merge → main
```

| File                    | Trigger                                         | Purpose                                                                                              |
| ----------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `ci.yml`                | pull request to `main` / `dev`, drafts included | Every PR check, ending with `gate`                                                                   |
| `auto-merge.yml`        | `CI` completed                                  | Squash-merges a non-draft PR to `main` whose `gate` passed; files an issue for a failing Renovate PR |
| `build-check.yml`       | push to `main` / `dev`                          | Build only                                                                                           |
| `docker-validation.yml` | push to `main`, release tags                    | Docker build, Trivy, health check                                                                    |
| `weekly-pipeline.yml`   | Sunday 03:00 UTC, manual                        | Everything, in compose mode                                                                          |
| `openlens-release.yml`  | after Auto Merge, push, manual                  | Records the release in OpenLens                                                                      |
| `release.yml`           | manual                                          | Tag, GitHub release, self-hosting archive, then `publish-image.yml`                                  |
| `publish-image.yml`     | called by `release.yml`, manual                 | Builds and tests the image on amd64 and arm64, publishes it on ghcr.io                               |

## Gate

`gate` fails if any other job of `ci.yml` failed or was cancelled; skipped jobs pass. **A new job must be added to `gate.needs`**, or auto-merge ignores it.

The Docker job of a PR only runs when `Dockerfile`, a compose file, `.dockerignore` or `ci.yml` changes. Its `postgres-image` is the production major: upgrade production, `docker-compose.yml` and this input together.

The `self-host` job builds the image, then starts it from the release archive in an empty folder as `docs/self-hosting.md` says, then loses the server and restores it as `docs/restore.md` says. It runs when the server, the scripts, the dependencies or the Docker files change.

A PR labelled `needs-manual-migration` is never auto-merged.

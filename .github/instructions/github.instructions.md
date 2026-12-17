---
description: "GitHub Actions, GoReleaser, and Renovate conventions for gateway-lens."
applyTo: ".github/**,.goreleaser.yml"
---

# GitHub Config Conventions

## Workflows (`.github/workflows/`)

- Top-level `permissions: contents: read` (never `read-all`); elevate per job only as needed.
- Every workflow has `concurrency: {group: <workflow-slug>-${{ github.ref }}, cancel-in-progress: true}`, except `f5_cla.yml`.
- `runs-on:` uses the same pinned `ubuntu-XX.04` label as the rest of the repo (not `ubuntu-latest`). helm, kubectl, kind, yq, and docker come preinstalled on hosted runners; no setup actions are needed for them.
- Pin actions by full SHA with a version comment: `uses: actions/checkout@<sha> # v7.0.1`. Reuse the SHA already used elsewhere in the repo.
- Title Case step names ("Checkout Repository", "Setup Golang Environment"), no blank lines between steps.
- `on:` triggers in block form with YAML lists (`- main`), never `on: [pull_request]` or inline arrays.
- Quote only scalars that need it (globs like `"**"`, tag regexes, cron).
- New checks are usually one Makefile target, and the CI job just runs `make <target>` after checkout.

## GoReleaser (`.goreleaser.yml`)

- Snapshot builds (PRs) run `release --snapshot --skip=publish,sign --clean`. `sboms` uses `disable: "{{ .IsSnapshot }}"`. `signs` has no `disable` field; skip it via the CLI.
- Check config fields against the GoReleaser JSON schema; fields aren't symmetric across pipes.
- Docker tags drop the `v` prefix, and `latest` is pushed on every tag, including older patch releases.

## Renovate (`.github/renovate.json`)

- `labeler.yml` uses `sync-labels: true`, so labels added by Renovate that the labeler doesn't define get stripped. Don't add `labels`/`addLabels`.
- Makefile tool versions are bumped via a `customManagers` regex over `# renovate: datasource=... depName=...` comments (supports `?=`). Keep that comment format when adding a pinned tool.
- Don't add `rangeStrategy: "update-lockfile"` for npm. It opens one PR per in-range bump and starves the weekly lock file maintenance PR.

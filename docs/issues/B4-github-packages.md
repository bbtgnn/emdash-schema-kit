---
id: B4
title: Public packages + GitHub Packages publish
status: done
depends_on: [M0-M7, B1-B3]
plan: docs/plans/B4-plan.md
---

# B4 — Public packages + GitHub Packages publish

## Goal

Make `@bbtgnn/emdash-schema-kit-*` installable from GitHub Packages (npm registry). Packages are no longer `"private": true`. Document install for consumers.

## Acceptance

- [x] Workspace packages publishable (not `"private": true`); versions/semver policy documented
- [x] `workspace:*` deps resolved for publish (real versions or npm-compatible replacement)
- [x] Built artifacts suitable for consume (`exports` point at publishable files; plugin `dist` included)
- [x] CI workflow publishes to GitHub Packages on tag and/or `workflow_dispatch` / release
- [x] README / getting-started: how to auth + `pnpm add @bbtgnn/emdash-schema-kit-…` from `npm.pkg.github.com`
- [x] Dry-run or live publish verified for at least one package (or documented gate if secrets block live)

## Log

- 2026-12-01: opened; coordinator dispatched
- 2026-12-01: plan written (`docs/plans/B4-plan.md`); scope decision = `@bbtgnn/emdash-schema-kit-*` (GHP owner-bound scopes); implementing
- 2026-12-01: implementer — Tracks A+B+C: rename to `@bbtgnn/emdash-schema-kit-*` @ `0.1.0`, dist emit for core/cli/openapi, publish workflow, docs
- 2026-12-01: review CHANGES_REQUESTED — tag↔version gate, deploy `pnpm build`, README wording, plugin README
- 2026-12-01: fixer resolved findings; re-review **APPROVE**; dry-run publish all four packages OK (`workspace:*` → `0.1.0`); status **done**

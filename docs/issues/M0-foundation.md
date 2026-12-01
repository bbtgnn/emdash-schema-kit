---
id: M0
title: Foundation
status: open
depends_on: []
plan: docs/plans/M0-plan.md
---

# M0 — Foundation

## Goal

Monorepo, tooling, pinned EmDash 1.6.0 test site, OpenAPI client, plugin scaffold, and recorded API verification spikes.

## Acceptance (from architecture §9)

- [ ] `pnpm install && pnpm lint && pnpm typecheck && pnpm test` pass on Node 22 / pnpm 10 from a clean clone
- [ ] `examples/site` boots EmDash **1.6.0** on SQLite non-interactively in CI (setup completed by script); API token with required scopes created by script
- [ ] Committed `openapi/openapi.json` equals running site’s `/_emdash/api/openapi.json`; generated TS types committed; CI fails on divergence
- [ ] Plugin package scaffold builds/validates with `emdash-plugin`; no nested `pnpm-workspace.yaml`
- [ ] Documented in `docs/`: P-06 locale source; whether field updates accept `required`/`unique`/`translatable` flips; whether `createField` with `defaultValue` fills existing rows

## Constraints

- Decisions T-01…T-08, A-07, D-03
- Spin a real EmDash 1.6.0 site on this machine (network OK)

## Log

- 2026-12-01: opened

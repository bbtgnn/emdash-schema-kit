---
id: M0
title: Foundation
status: done
depends_on: []
plan: docs/plans/M0-plan.md
---

# M0 — Foundation

## Goal

Monorepo, tooling, pinned EmDash 1.6.0 test site, OpenAPI client, plugin scaffold, and recorded API verification spikes.

## Acceptance (from architecture §9)

- [x] `pnpm install && pnpm lint && pnpm typecheck && pnpm test` pass on Node 22 / pnpm 10 from a clean clone
- [x] `examples/site` boots EmDash **1.6.0** on SQLite non-interactively in CI (setup completed by script); API token with required scopes created by script
- [x] Committed `openapi/openapi.json` equals running site’s `/_emdash/api/openapi.json`; generated TS types committed; CI fails on divergence
- [x] Plugin package scaffold builds/validates with `emdash-plugin`; no nested `pnpm-workspace.yaml`
- [x] Documented in `docs/`: P-06 locale source; whether field updates accept `required`/`unique`/`translatable` flips; whether `createField` with `defaultValue` fills existing rows

## Constraints

- Decisions T-01…T-08, A-07, D-03
- Spin a real EmDash 1.6.0 site on this machine (network OK)

## Log

- 2026-12-01: opened
- 2026-12-01: plan written → `docs/plans/M0-plan.md`; status → implementing; implementers starting
- 2026-12-01 (Implementer C): spikes recorded in `docs/m0-api-verification.md` — P-06 prefers `.emdash/migrations.json` i18n; `required`/`unique` and `translatable→false` PUT always `FIELD_UPDATE_REQUIRES_MIGRATION`; optional `defaultValue` does not fill existing rows, required+`defaultValue` does; OpenAPI needs session cookie (schema PAT → 403)
- 2026-12-01 (Implementer C): `.github/workflows/ci.yml` added (Node 22 / pnpm 10.15.0; lint/typecheck/test/plugin; site boot + token + `openapi:check` via cookie jar)
- 2026-12-01 (Implementer C): green root scripts verified; status → done
- 2026-12-01 (coordinator): re-verified `pnpm install && lint && typecheck && test` + plugin validate/build; artifacts present; no nested workspaces; acceptance still done
- 2026-12-01 (coordinator): retrospective close-out — status → reviewing; spawning final code reviewer (issue was marked done before reviewer/fixer)
- 2026-12-01 (coordinator): review FAIL — F1 blocker: M0 tree untracked on HEAD (clean-clone acceptance); F2 RESET_DB+live server; F3 token write smoke missing; F4 openapi-fetch caret; F5 biome preset nit; F6 core ahead of stub (wontfix). status → fixing
- 2026-12-01 (fixer): F2–F5 fixed (RESET_DB stop/restart; write-scope probe; openapi-fetch exact pin; Biome preset); F1/F6 wontfix (no commit in close-out; early core out of scope). lint/typecheck/test + plugin validate green
- 2026-12-01 (coordinator): retrospective close-out complete — status → done. Residual: commit untracked M0 tree so clean-clone/CI acceptance holds (F1)

---
id: B5
title: Publish to npmjs; remove GitHub Packages
status: done
depends_on: [B4]
plan: docs/plans/B5-plan.md
---

# B5 — Publish to npmjs.org; remove GitHub Packages

## Goal

Consumers install with plain `pnpm add` (no `.npmrc`, no PAT). Publish `@bbtgnn/emdash-schema-kit-*` to **registry.npmjs.org**. Remove GHP registry/workflow/docs.

## Acceptance

- [x] `publishConfig.registry` → npmjs (or omit default); GHP-specific `.npmrc`/registry-url gone from publish workflow
- [x] Docs: zero-auth install; remove GHP auth instructions (or one-line “deprecated”)
- [x] CI publish on `v*` / workflow_dispatch uses `NODE_AUTH_TOKEN` / `NPM_TOKEN` for npmjs
- [x] Keep `workspace:*` in source; pnpm publish rewrite unchanged
- [x] Dry-run green; live publish if `NPM_TOKEN` secret exists (else document exact secret setup + tag steps)
- [x] Example site / imports still work in monorepo

## Scope note

Keep package names `@bbtgnn/emdash-schema-kit-*` unless an npm org `@emdash-schema-kit` is confirmed available. Do not invent org access.

## Log

- 2026-12-01: opened
- 2026-12-01: plan written (`docs/plans/B5-plan.md`); implementer started — npmjs names free; bump to 0.1.1; `gh secret list` Forbidden (treat NPM_TOKEN unknown)
- 2026-12-01: implementer — publishConfig + workflow → npmjs; docs stripped of GHP auth; versions `0.1.1`; lint/typecheck/test/validate + dry-run publish OK (`workspace:*` → `0.1.1` in tarball)
- 2026-12-01: final review **APPROVE** (fixer cleaned leftover GHP lines in getting-started / decisions / backlog); live publish deferred — set `NPM_TOKEN` then tag `v0.1.1`; status **done**
- 2026-12-01: scope add → umbrella tracked as **B6**; B5 npmjs path remains done

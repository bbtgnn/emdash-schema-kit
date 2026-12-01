---
id: B6
title: Umbrella package @bbtgnn/emdash-schema-kit
status: done
depends_on: [B5]
plan: docs/plans/B6-plan.md
---

# B6 — Umbrella meta-package `@bbtgnn/emdash-schema-kit`

## Goal

One install: `pnpm add @bbtgnn/emdash-schema-kit` pulls core + cli + plugin. Main entry re-exports core DSL; `./plugin` for EmDash sandboxed plugin; `schema-kit` bin available via meta package.

## Acceptance

- [x] Package `@bbtgnn/emdash-schema-kit@0.1.1` with `workspace:*` deps on core, cli, plugin
- [x] Exports: `.` → core; `./plugin` → plugin default
- [x] `bin.schema-kit` on meta (reliable for consumers)
- [x] Publish workflow publishes meta **last**
- [x] README + getting-started recommend single-package install; individuals as advanced
- [x] Dry-run green; live publish only if `NPM_TOKEN` usable

## Log

- 2026-12-01: opened (scope add after B5)
- 2026-12-01: implementer — `packages/schema-kit` umbrella; workflow last; docs; dry-run OK; bin via `import.meta.resolve`; CLI version reads package.json
- 2026-12-01: review **APPROVE** (bin resolve + VERSION sync fixed); live publish deferred (`gh secret list` Forbidden / `NPM_TOKEN` unknown); status **done**

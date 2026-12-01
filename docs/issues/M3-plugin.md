---
id: M3
title: Plugin ledger, lock, drift
status: done
depends_on: [M0]
plan: docs/plans/M3-plan.md
---

# M3 — Plugin: ledger, lock, drift

## Goal

Sandboxed plugin for ledger/step persistence, lease lock with fence tokens, drift report + admin widget. Never writes schema.

## Acceptance

- [x] Installs on `examples/site`; capabilities only `schema:read` + own storage/KV
- [x] Ledger/step routes persist; stale fence token rejected
- [x] Lock: one winner under concurrency; expired lease takeover; renew works (plugin-test)
- [x] Drift route + admin widget show live vs submitted snapshot / ledger status

## Log

- 2026-12-01: opened
- 2026-12-01: plan written (`docs/plans/M3-plan.md`); implementing
- 2026-12-01: implementation complete; plugin-test green (9); reviewing
  - Thin drift adapter (no core import); plain Block Kit JSON (no `@emdash-cms/blocks`)
- 2026-12-01: review+fix — typecheck/`formatVersion` alignment; status **done**

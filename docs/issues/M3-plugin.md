---
id: M3
title: Plugin ledger, lock, drift
status: open
depends_on: [M0]
plan: docs/plans/M3-plan.md
---

# M3 — Plugin: ledger, lock, drift

## Goal

Sandboxed plugin for ledger/step persistence, lease lock with fence tokens, drift report + admin widget. Never writes schema.

## Acceptance

- [ ] Installs on `examples/site`; capabilities only `schema:read` + own storage/KV
- [ ] Ledger/step routes persist; stale fence token rejected
- [ ] Lock: one winner under concurrency; expired lease takeover; renew works (plugin-test)
- [ ] Drift route + admin widget show live vs submitted snapshot / ledger status

## Log

- 2026-12-01: opened

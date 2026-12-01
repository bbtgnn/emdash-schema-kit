---
id: M4
title: migrate non-destructive E2E
status: open
depends_on: [M2, M3]
plan: docs/plans/M4-plan.md
---

# M4 — `migrate` (non-destructive) end to end

## Goal

Apply engine: lock → checksum → baseline → idempotent step apply → ledger.

## Acceptance

- [ ] Fresh site: `migrate` applies safe migrations; `check` passes
- [ ] Interrupted run resumes without duplicating ops / “already exists” failures
- [ ] Concurrent migrates: one applies, other locked; ledger consistent
- [ ] Edited applied migration → checksum failure on migrate/check
- [ ] Seed-bootstrapped site → baseline; applies nothing

## Log

- 2026-12-01: opened

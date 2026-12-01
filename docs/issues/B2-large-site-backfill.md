---
id: B2
title: Large-site / in-process backfill executor
status: done
depends_on: [M7]
plan: docs/plans/B2-plan.md
---

# B2 — Large-site / in-process backfill executor

## Goal

Replace or augment the naive HTTP pagination backfill runner for large sites: higher throughput, bounded memory, resumable checkpoints, without violating P-04/P-05.

## Acceptance

- [x] Executor interface pluggable from M7 runner (HTTP remains default)
- [x] In-process or batched mode with configurable concurrency / page size
- [x] Resumable progress (ledger or cursor checkpoints) survives interrupt
- [x] Same locale / `_rev` / draft / translation-group semantics as M7
- [x] Docs for when to use large-site mode; tests with simulated large catalogs

## Log

- 2026-12-01: opened
- 2026-12-01: plan written (`docs/plans/B2-plan.md`); implementer started (TDD)
- 2026-12-01: **done** — pluggable `BackfillExecutor` (`http` default + `batched`); shared `processEntry` (all kinds incl. `migrateBlocks`); plugin checkpoint routes + apply/CLI wiring; playbook section; large-catalog tests (≥1000 entries). Lint/typecheck/cli+plugin tests green. No commit/push.

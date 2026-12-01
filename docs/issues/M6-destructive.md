---
id: M6
title: Destructive changes + human gate
status: done
depends_on: [M5]
plan: docs/plans/M6-plan.md
---

# M6 — Destructive changes with automated checks and human gate

## Goal

P-02/P-03 destructive gating, impact counts, GitHub Environments approval path, staging rehearsal for production.

## Acceptance

- [x] `plan` reports destructive ops with per-locale impact counts
- [x] All P-03 checks pass → apply without human gate; evidence in ledger
- [x] Any check fails → “approval required”; Environment gate; approved rerun records approver
- [x] Production migrate refuses migrations not applied with same checksum on staging

## Log

- 2026-12-01: opened
- 2026-12-01: plan written → [`docs/plans/M6-plan.md`](../plans/M6-plan.md); status → **planned**
- 2026-12-01: implementation started (wave 1: foundation modules)
- 2026-12-01: Final Code Review **PASS_WITH_FIXES**; fixer landed: real-`evaluateP03` production staging hard-gate tests on `runApply` (null ledger + checksum mismatch → exit 1 / `code: "staging"`, no apply); `resolveStagingAuth` unit coverage; `--approved-by` without backup-ref refuse; `deleteCollection` always-page counting; staging failure code `"staging"` (was `"usage"`). Optional gated e2e deferred until site available. Acceptance met via unit proofs → **done**.

---
id: M6
title: Destructive changes + human gate
status: open
depends_on: [M5]
plan: docs/plans/M6-plan.md
---

# M6 — Destructive changes with automated checks and human gate

## Goal

P-02/P-03 destructive gating, impact counts, GitHub Environments approval path, staging rehearsal for production.

## Acceptance

- [ ] `plan` reports destructive ops with per-locale impact counts
- [ ] All P-03 checks pass → apply without human gate; evidence in ledger
- [ ] Any check fails → “approval required”; Environment gate; approved rerun records approver
- [ ] Production migrate refuses migrations not applied with same checksum on staging

## Log

- 2026-12-01: opened

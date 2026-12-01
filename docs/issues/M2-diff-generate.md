---
id: M2
title: Diff & migration generation
status: open
depends_on: [M1]
plan: docs/plans/M2-plan.md
---

# M2 — Diff & migration generation

## Goal

Snapshot diff → classified ops → immutable checksummed migrations; `generate` / `check --local`.

## Acceptance

- [ ] Diff yields ordered ops with correct §5.4 classification (table-driven tests)
- [ ] `generate` writes migration + snapshot + seed; no-op when unchanged
- [ ] Unsupported changes fail with guidance; rename → expand (+ later contract) via prompt/`--hints`
- [ ] Destructive ops need generate-time confirmation + approved impact record
- [ ] `check --local` proves replaying migrations from empty = committed snapshot

## Log

- 2026-12-01: opened

---
id: M7
title: Content backfills
status: open
depends_on: [M6]
plan: docs/plans/M7-plan.md
---

# M7 — Content backfills (MVP mandatory)

## Goal

Declare backfill steps between expand and contract; runner with i18n/revision/`_rev` semantics. Automate simple backfills; provide guidance so humans+agents can author complex ones.

## Acceptance

- [ ] Backfill steps declarable in a migration between expand and contract
- [ ] Runner: every locale, cursor pagination, DB ids, always `_rev`, conflict retry, reference writes once per translation group
- [ ] Publish policy P-04 (draft-aware)
- [ ] Rename-as-copy (expand → backfill → contract) E2E on `examples/site` with i18n + revisions
- [ ] needs-data-migration ops enabled when backed by backfill + data precondition
- [ ] Docs/playbook for human/agent-authored complex backfills; simple copy/transform automated

## Log

- 2026-12-01: opened

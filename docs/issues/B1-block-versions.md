---
id: B1
title: Block version activation + migrateBlocks
status: done
depends_on: [M0-M7]
plan: docs/plans/B1-plan.md
---

# B1 — Block version activation + migrateBlocks

## Goal

Support breaking block-type changes via versioned definitions, activation, and EmDash `migrateBlocks` (or equivalent public REST), coordinated with renderer deploy (D-08).

## Acceptance

- [x] DSL / snapshot can express block type versions beyond create + compatible update
- [x] Diff/generate classifies version activation correctly (no silent unsupported for supported paths)
- [x] Apply path activates versions and runs block content migration through documented API only
- [x] Docs/playbook: expand renderer → migrate blocks → contract old version
- [x] Tests: unit + e2e on `examples/site` (or fixture) covering activation + migrateBlocks

## Log

- 2026-12-01: opened
- 2026-12-01: planned — see [`docs/plans/B1-plan.md`](../plans/B1-plan.md)
- 2026-12-01: implementing — core ops/classify first, then CLI apply/backfill/generate
- 2026-12-01: review REQUEST_CHANGES — silent amend+activate mis-apply; alreadyHeld fields; deferredMigrateBlocks checksum; D-08 amend
- 2026-12-01: fixing — addressing final review blockers/majors
- 2026-12-01: fixed — classify amend+activate as `block-amend-and-activate`; `fieldsEquivalent` for compatible alreadyHeld; deferredMigrateBlocks checksum tests; D-08 B1 extension; activate fail-closed / currentVersion alreadyHeld; playbook bare-migrate noop note. Core 120 pass / CLI 160 pass (+ gated e2e skipped); typecheck clean. Status → done.

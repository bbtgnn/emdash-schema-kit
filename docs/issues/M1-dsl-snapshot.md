---
id: M1
title: DSL, normalization, snapshot
status: open
depends_on: [M0]
plan: docs/plans/M1-plan.md
---

# M1 — DSL, normalization, snapshot (core)

## Goal

v1 DSL with TS inference, validator, deterministic snapshot, seed round-trip.

## Acceptance

- [ ] DSL expresses full v1 surface (architecture §5.1) with entry-shape inference
- [ ] Validator rejects what EmDash would reject (actionable messages)
- [ ] Snapshot deterministic: any declaration order → byte-identical JSON + checksum
- [ ] Generated seed on fresh `examples/site` → live schema equals snapshot

## Log

- 2026-12-01: opened

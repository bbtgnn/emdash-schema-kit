---
id: M5
title: Drift check & CI pipeline
status: open
depends_on: [M4]
plan: docs/plans/M5-plan.md
---

# M5 — Drift check & CI pipeline

## Goal

Fail deploy/CI on live≠snapshot; GitHub Actions PR + deploy workflows per architecture §8.

## Acceptance

- [ ] Outside-kit schema change → `check --env` fails with named diffs
- [ ] PR workflow: lint/typecheck/tests/`check --local`/e2e + `plan` PR comment
- [ ] Deploy workflow: migrate → deploy → check per environment

## Log

- 2026-12-01: opened

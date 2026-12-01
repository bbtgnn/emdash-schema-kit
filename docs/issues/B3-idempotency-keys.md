---
id: B3
title: Server-side idempotency keys
status: done
depends_on: [M4]
plan: docs/plans/B3-plan.md
---

# B3 — Server-side idempotency keys

## Goal

Adopt EmDash server-side idempotency keys for schema/content apply when the public API exposes them; otherwise document a feature request and ship client-side hooks ready to enable.

## Acceptance

- [x] Spike recorded: whether EmDash 1.6.0 (or newer pin) supports idempotency keys on relevant routes
- [x] If supported: kit sends keys on migrate/backfill writes; resume is key-safe — **N/A** (not supported on content/schema in 1.6.0); do not send by default
- [x] If not: `docs/` feature-request note + client adapter seam stubbed behind flag
- [x] Tests for key generation stability per (migration id, step index) and replay behavior

## Log

- 2026-12-01: opened
- 2026-12-01: plan written (`docs/plans/B3-plan.md`) — spike: Idempotency-Key only on transfer import/export in EmDash 1.6.0 OpenAPI; content/schema mutate routes unsupported → feature-request + flag-gated client seam (default off)
- 2026-12-01: implemented — `idempotency/*` helpers, content update/publish header pass-through, process-entry + op-apply stubs gated by `resolveIdempotencyEnabled` / `EMDASH_SCHEMA_KIT_IDEMPOTENCY`, feature-request + playbook pointer; tests green
- 2026-12-01: final review **APPROVE** (no fixes); acceptance all PASS; status → done

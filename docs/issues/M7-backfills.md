---
id: M7
title: Content backfills
status: done
depends_on: [M6]
plan: docs/plans/M7-plan.md
---

# M7 — Content backfills (MVP mandatory)

## Goal

Declare backfill steps between expand and contract; runner with i18n/revision/`_rev` semantics. Automate simple backfills; provide guidance so humans+agents can author complex ones.

## Acceptance

- [x] Backfill steps declarable in a migration between expand and contract
- [x] Runner: every locale, cursor pagination, DB ids, always `_rev`, conflict retry, reference writes once per translation group
- [x] Publish policy P-04 (draft-aware)
- [x] Rename-as-copy (expand → backfill → contract) E2E on `examples/site` with i18n + revisions
- [x] needs-data flips enabled via expand→backfill→contract rewrite when backed (never in-place PUT; apply refuses leftover needs-data ops)
- [x] Docs/playbook for human/agent-authored complex backfills; simple copy/transform automated

## Log

- 2026-12-01: opened
- 2026-12-01: plan written (`docs/plans/M7-plan.md`); implementing
- 2026-12-01: **Implementer A** — core `BackfillStep`/`DataPrecondition` + checksum; content helpers; backfill runner/transforms/precondition/`isNeedsDataBacked` + unit tests
- 2026-12-01: **Implementer B** — apply-engine backfills + generate flags; playbook; gated rename e2e
- 2026-12-01: **Review REJECT** — in-place needs-data PUT impossible on EmDash 1.6.0 (m0); e2e impact; `isNeedsDataBacked` looseness
- 2026-12-01: **Fixer** — rewrite needs-data → expand create + remapped backfill + deferredContract; apply refuses needs-data; tighten backed checks; e2e impact; tipSnapshot sibling ops; plan/playbook apply-order
- 2026-12-01: **Re-review APPROVE** — acceptance met; status → done. No commit/push.
- 2026-12-01: post-review Biome cleanup applied (`pnpm lint` green). Status remains done. No commit/push.

## How to test

```bash
# Unit (required)
pnpm --filter @bbtgnn/emdash-schema-kit-core test
pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run \
  tests/backfill \
  tests/apply/apply-engine.test.ts \
  tests/generate/generate-backfill.test.ts \
  tests/generate/rewrite-needs-data.test.ts

# E2E (gated — needs live EmDash)
EMDASH_URL=… EMDASH_TOKEN=… pnpm --filter @bbtgnn/emdash-schema-kit-cli exec \
  vitest run tests/e2e/rename-backfill.e2e.test.ts
```

## Key paths

| Area | Path |
|------|------|
| Plan | `docs/plans/M7-plan.md` |
| Playbook | `docs/backfills-playbook.md` |
| Types | `packages/core/src/ops/types.ts` (`BackfillStep`, `DataPrecondition`) |
| Runner | `packages/cli/src/backfill/runner.ts` |
| Content API helpers | `packages/cli/src/content/{get,update,publish,compare}-content.ts` |
| Apply | `packages/cli/src/apply/apply-engine.ts` |
| Generate rewrite | `packages/cli/src/generate/rewrite-needs-data.ts` |
| E2E | `packages/cli/tests/e2e/rename-backfill.e2e.test.ts` |

## Backlog handoff

Unblocks scheduling of large-site / in-process backfill executor and server-side idempotency keys — see `docs/issues/backlog.md` items 2–3.
